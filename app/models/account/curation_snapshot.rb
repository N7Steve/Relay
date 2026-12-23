# The curated state of an account's movements in a date window, stored as
# plain JSON so it can be compared later with the live ledger. Review points
# use it to show an agent what the user corrected after a sync; consolidations
# extend it (Account::CertifiedSnapshot) to detect retroactive changes. It is a
# picture of the ledger, not a log of decisions, and never blocks editing.
#
# Keys ending in _id/_ids are remapped by complete family backups.
class Account::CurationSnapshot
  COMPARED_FIELDS = %w[date amount currency name notes excluded category_id merchant_id tag_ids kind transfer_id parent_entry_id].freeze
  ASSOCIATIONS = %i[category merchant taggings transfer_as_outflow transfer_as_inflow].freeze
  NOTES_LIMIT = 500

  def self.rows(account, from:, to:)
    scope = account.entries.where("entries.date <= ?", to)
    scope = scope.where("entries.date >= ?", from) if from
    scope.includes(entryable: self::ASSOCIATIONS)
      .order(:date, :id).map { |entry| row(entry) }
  end

  def self.row(entry)
    transaction = entry.transaction? ? entry.entryable : nil
    transfer = transaction && (transaction.transfer_as_outflow || transaction.transfer_as_inflow)
    {
      "entry_id" => entry.id,
      "entryable_type" => entry.entryable_type,
      "transaction_id" => transaction&.id,
      "date" => entry.date.iso8601,
      "amount" => entry.amount.to_d.to_s("F"),
      "currency" => entry.currency,
      "name" => entry.name,
      "notes" => entry.notes&.truncate(NOTES_LIMIT),
      "excluded" => entry.excluded,
      "category_id" => transaction&.category_id,
      "category" => transaction&.category&.name,
      "merchant_id" => transaction&.merchant_id,
      "merchant" => transaction&.merchant&.name,
      "tag_ids" => transaction ? transaction.taggings.map(&:tag_id).sort : [],
      "kind" => transaction&.kind,
      "transfer_id" => transfer&.id,
      "parent_entry_id" => entry.parent_entry_id
    }
  end

  def self.digest(rows)
    Digest::SHA256.hexdigest(JSON.generate(rows.map { |row| row.slice(*COMPARED_FIELDS, "entry_id") }))
  end

  def self.no_changes
    { modified_count: 0, deleted_count: 0, added_count: 0, modified: [], deleted: [], added: [], truncated: false }
  end

  # Compares stored rows with the live ledger in the same window, or with
  # current_rows, a later stored picture of it. Tags are personal: only the
  # viewer's own tags are compared and named.
  def initialize(account:, rows:, from:, to:, viewer:, current_rows: nil)
    @account = account
    @rows = rows
    @from = from
    @to = to
    @viewer = viewer
    @current_rows = current_rows
  end

  def changes(limit: nil)
    current = (@current_rows || self.class.rows(@account, from: @from, to: @to)).index_by { |row| row["entry_id"] }
    before = @rows.index_by { |row| row["entry_id"] }
    modified = before.filter_map do |id, row|
      now = current[id]
      next unless now

      fields = field_changes(row, now)
      { entry_id: id, transaction_id: now["transaction_id"], entryable_type: now["entryable_type"], date: now["date"], name: now["name"],
        amount: now["amount"], currency: now["currency"], changes: fields } if fields.any?
    end
    deleted = before.except(*current.keys).values.map { |row| summary(row) }
    added = current.except(*before.keys).values.map { |row| summary(row) }
    {
      modified_count: modified.size, deleted_count: deleted.size, added_count: added.size,
      modified: limit ? modified.first(limit) : modified,
      deleted: limit ? deleted.first(limit) : deleted,
      added: limit ? added.first(limit) : added,
      truncated: limit.present? && [ modified, deleted, added ].any? { |list| list.size > limit }
    }
  end

  def changed?
    counts = changes(limit: 0)
    counts[:modified_count].positive? || counts[:deleted_count].positive? || counts[:added_count].positive?
  end

  private
    # Only what the stored row recorded can be compared.
    def field_changes(row, now)
      self.class::COMPARED_FIELDS.filter_map do |field|
        next unless row.key?(field)

        old_value, new_value = comparable(field, row), comparable(field, now)
        next if old_value == new_value

        { field: field, before: display(field, row, old_value), after: display(field, now, new_value) }
      end
    end

    def comparable(field, row)
      value = row[field]
      case field
      when "tag_ids" then (Array(value) & visible_tag_ids).sort
      when "amount" then value.to_d
      when "notes", "name" then value.presence
      else value
      end
    end

    def display(field, row, value)
      case field
      when "category_id" then { id: value, name: value && (row["category"] || category_names[value]) }
      when "merchant_id" then { id: value, name: value && (row["merchant"] || merchant_names[value]) }
      when "tag_ids" then value.map { |id| { id: id, name: tag_names[id] } }
      when "amount" then value.to_s("F")
      else value
      end
    end

    def summary(row)
      tags = (Array(row["tag_ids"]) & visible_tag_ids).map { |id| { id: id, name: tag_names[id] } }
      row.slice("entry_id", "transaction_id", "entryable_type", "date", "amount", "currency", "name", "notes", "excluded", "kind", "transfer_id", "parent_entry_id")
        .merge("category" => row["category"], "merchant" => row["merchant"], "tags" => tags).symbolize_keys
    end

    def visible_tag_ids
      @visible_tag_ids ||= tag_names.keys
    end

    def tag_names
      @tag_names ||= @account.family.personal_tags_for(@viewer).pluck(:id, :name).to_h
    end

    def category_names
      @category_names ||= @account.family.categories.pluck(:id, :name).to_h
    end

    def merchant_names
      @merchant_names ||= Merchant.where(id: (@rows + Array(@current_rows)).filter_map { |row| row["merchant_id"] }).pluck(:id, :name).to_h
    end
end
