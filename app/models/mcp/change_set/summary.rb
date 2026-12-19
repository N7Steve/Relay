# frozen_string_literal: true

# A review summary, not a domain preview. Resolve labels only through the
# reviewer's current account permissions, never by trusting proposed IDs.
class Mcp::ChangeSet::Summary
  SCHEDULE_FIELDS = %w[title amount currency frequency start_date end_date account_id target_account_id category_id merchant_id
    payment_type auto_confirm amount_estimated tag_ids status].freeze

  def initialize(change_sets:, actor:)
    @change_sets = change_sets.to_a
    access = Api::Access.new(user: actor, scopes: %w[read])
    @accounts = access.accounts.pluck(:id, :name, :currency).to_h do |id, name, currency|
      [ id, { name: name, currency: currency } ]
    end
    transaction_ids = @change_sets.flat_map { |set| set.operations.flat_map { |row| Array(row.dig("arguments", "transaction_id")) + Array(row.dig("arguments", "transaction_ids")) } }
      .reject { |id| id.start_with?("pending:") }
    @transactions = Entry.where(account_id: access.accounts.select(:id), entryable_type: "Transaction", entryable_id: transaction_ids)
      .includes(entryable: :tags).to_h do |entry|
        [ entry.entryable_id, { account_id: entry.account_id, amount: entry.amount, currency: entry.currency,
          snapshot: entry.attributes.slice(*Mcp::Catalog::TRANSACTION.keys.map(&:to_s)).merge(
            entry.transaction.attributes.slice(*Mcp::Catalog::TRANSACTION.keys.map(&:to_s)),
            "tag_ids" => entry.transaction.visible_tag_ids(actor), "account_id" => entry.account_id) } ]
      end
    @schedules = load_schedules(actor)
    @knowledge = load_knowledge(actor, access)
    @labels = {
      "account_id" => @accounts.transform_values { |account| account[:name] },
      "category_id" => actor.family.categories.pluck(:id, :name).to_h,
      "merchant_id" => actor.family.available_merchants_for(actor).pluck(:id, :name).to_h,
      "tag_ids" => actor.family.personal_tags_for(actor).pluck(:id, :name).to_h,
      "contributor_id" => actor.family.users.to_h { |member| [ member.id, member.display_name ] }
    }
    @labels["user_ids"] = @labels["contributor_id"]
  end

  def groups(change_set)
    @groups ||= {}
    @groups[change_set.id] ||= change_set.operations.map { |operation| describe(operation, change_set) }
      .group_by { |row| row.values_at(:type, :action, :accounts, :currency) }
      .map do |_, rows|
        amounts = rows.map { |row| row[:amount] }
        rows.first.slice(:type, :action, :accounts, :currency).merge(
          count: rows.sum { |row| row[:details].size }, names: rows.flat_map { |row| row[:names] }.uniq,
          amount: amounts.all? ? amounts.sum : nil,
          details: rows.flat_map { |row| row[:details] },
          states: rows.flat_map { |row| row[:details] }.group_by { |detail| detail[:state] }.transform_values(&:size)
        )
      end
  end

  private
    def describe(operation, change_set)
      name = operation.fetch("name")
      args = operation.fetch("arguments")
      transaction = @transactions[args["transaction_id"]]
      schedule = @schedules[args["scheduled_payment_id"]]
      account_id = args["account_id"] || transaction&.fetch(:account_id) || schedule&.dig(:snapshot, "account_id")
      type = type_for(name, args, transaction)
      account_ids = name.include?("transfer") ? [ args["source_account_id"], args["destination_account_id"] ].compact : Array(account_id)
      currency = args["currency"] || schedule&.dig(:snapshot, "currency") || @accounts[account_ids.first]&.fetch(:currency) || transaction&.fetch(:currency)
      # Only sum new, explicit amounts. Edits, deletions and dependent amounts
      # must not be presented as a known financial delta.
      amount = decimal(args["amount"]) if name.in?(%w[create_transaction create_transfer])
      state = operation.fetch("status")
      state = "rejected" if change_set.status == "rejected" && state != "applied"
      {
        type: type, action: Mcp::ChangeSet.action_for(name), currency: currency,
        accounts: account_ids.map { |id| account_label(id, change_set) },
        names: type.in?(%w[categories merchants tags rules accounts goals agenda knowledge]) ? Array(args["name"] || args["title"] || schedule&.dig(:snapshot, "title")).reject { |value| value.start_with?("pending:") } : [],
        amount: currency.present? ? amount&.abs : nil, state: state,
        details: details_for(operation, change_set, transaction, state)
      }
    end

    KNOWLEDGE_FIELDS = %w[title body examples concepts topic status].freeze

    # Explicit display fields avoid exposing upload tokens, passwords or other
    # secrets from the much wider administration/process tool arguments.
    REVIEW_FIELDS = (Mcp::Catalog::TRANSACTION.keys.map(&:to_s) + %w[account_id source_account_id destination_account_id title color icon] +
      SCHEDULE_FIELDS + %w[confirm_date reason contributor_id purpose user_ids] + KNOWLEDGE_FIELDS + %w[as_of balance balance_source]).uniq.freeze

    def details_for(operation, change_set, transaction, state)
      args = operation.fetch("arguments")
      if operation["name"].in?(%w[bulk_update_transactions bulk_delete_transactions]) && args["transaction_ids"].is_a?(Array)
        return args["transaction_ids"].map do |id|
          row = operation.merge("arguments" => args.fetch("attributes", {}).merge("transaction_id" => id))
          detail(row, change_set, @transactions[id], state)
        end
      end
      [ detail(operation, change_set, transaction, state) ]
    end

    def detail(operation, change_set, transaction, state)
      args = operation.fetch("arguments")
      schedule = @schedules[args["scheduled_payment_id"]]
      before = transaction&.fetch(:snapshot) || schedule_snapshot(schedule, args) || @knowledge[args["entry_id"]]
      organization_field = { "merchant_id" => "merchant_id", "category_id" => "category_id", "tag_id" => "tag_ids" }.find { |key, _| args.key?(key) }
      if !before && organization_field && operation["name"].match?(/\A(update|delete)_(merchant|category|tag)\z/)
        key, label_key = organization_field
        label = @labels[label_key][args[key]]
        before = { "name" => label } if label
      end
      fields = args.slice(*REVIEW_FIELDS)
      fields["currency"] ||= transaction&.fetch(:currency) || schedule&.dig(:snapshot, "currency") || args["currency"] || @accounts[args["account_id"]]&.fetch(:currency) if fields.key?("amount")
      if operation["name"].in?(%w[delete_transaction bulk_delete_transactions delete_scheduled_payment delete_knowledge_entry])
        fields = before || {}
      end
      # A schedule snapshot is complete: fields it lacks (confirmation date,
      # reason) have no current value rather than an unknown one.
      missing = before && schedule && !transaction ? nil : { unavailable: true }
      changes = fields.map do |field, value|
        { field: field, before: before && before.key?(field) ? display_value(field, before[field], change_set) : (operation["name"].start_with?("create_") ? nil : missing),
          after: operation["name"].in?(%w[delete_transaction bulk_delete_transactions delete_scheduled_payment delete_knowledge_entry]) ? nil : display_value(field, value, change_set) }
      end
      { name: before&.fetch("name", nil) || before&.fetch("title", nil) || args["name"] || args["title"],
        operation: operation.fetch("name"), state: state, changes: changes,
        context: (before ? before.merge(args.slice("scheduled_date")) : args).slice("date", "scheduled_date", "amount", "currency", "account_id")
          .map { |field, value| display_value(field, value, change_set) },
        error: operation["error_message"] }
    end

    def display_value(field, value, change_set)
      return nil if value.nil?
      return value.map { |item| display_value(field, item, change_set) } if value.is_a?(Array)
      reference = Mcp::ChangeSet::REFERENCE.match(value.to_s)
      if reference
        source = change_set.operations.find { |row| row["id"] == reference[1] }
        return { proposed: source&.dig("arguments", "name") || source&.dig("arguments", "title") }
      end
      label_field = field.in?(%w[source_account_id destination_account_id target_account_id]) ? "account_id" : field
      return { label: @labels[label_field][value] } if @labels.key?(label_field)
      value
    end

    def type_for(name, args, transaction)
      return "transfers" if name.include?("transfer")
      return "accounts" if name.include?("household")
      if name.include?("transaction")
        amount = decimal(args["amount"]) || transaction&.fetch(:amount)
        return "expenses" if amount&.positive?
        return "income" if amount&.negative?
        return "transactions"
      end
      case name
      when /knowledge/ then "knowledge"
      when /consolidation/ then "consolidations"
      when /review_point/ then "review_points"
      when /categor/ then "categories"
      when /merchant/ then "merchants"
      when /tag/ then "tags"
      when /rule/ then "rules"
      when /scheduled|occurrence/ then "agenda"
      when /goal|pledge/ then "goals"
      when /trade/ then "trades"
      when /holding/ then "holdings"
      when /valuation/ then "valuations"
      else Mcp::ChangeSet.domain_for(name)
      end
    end

    # Agenda operations name a schedule, not a transaction. Only schedules whose
    # accounts the reviewer can currently read are described.
    def load_schedules(actor)
      ids = @change_sets.flat_map { |set| set.operations.map { |row| row.dig("arguments", "scheduled_payment_id") } }
        .select { |id| id.is_a?(String) && !id.start_with?("pending:") }.uniq
      return {} if ids.empty?

      schedules = actor.family.scheduled_payments.accessible_by(actor).where(id: ids)
        .select { |record| @accounts.key?(record.account_id) && (record.target_account_id.nil? || @accounts.key?(record.target_account_id)) }
      occurrence_ids = @change_sets.flat_map { |set| set.operations.map { |row| row.dig("arguments", "occurrence_id") } }.select { |id| id.is_a?(String) }
      occurrences = ScheduledPaymentEntry.where(scheduled_payment_id: schedules.map(&:id), id: occurrence_ids).to_h { |row| [ row.id, row ] }
      schedules.to_h do |record|
        amount = record.amount&.to_d&.to_s("F")
        [ record.id, { snapshot: record.attributes.slice(*SCHEDULE_FIELDS).merge("amount" => amount, "tag_ids" => record.visible_tag_ids(actor),
          "start_date" => record.start_date&.iso8601, "end_date" => record.end_date&.iso8601),
          occurrences: occurrences.values.select { |row| row.scheduled_payment_id == record.id } } ]
      end
    end

    # The reviewer's own knowledge entries, for their current values.
    def load_knowledge(actor, access)
      ids = @change_sets.flat_map { |set| set.operations.map { |row| row.dig("arguments", "entry_id") } }
        .select { |id| id.is_a?(String) && UuidFormat.valid?(id) }.uniq
      return {} if ids.empty?

      entries = actor.knowledge_entries.where(family_id: actor.family_id, id: ids)
      entries.where(account_id: nil).or(entries.where(account_id: access.accounts.select(:id))).to_h do |entry|
        [ entry.id, entry.attributes.slice(*KNOWLEDGE_FIELDS).merge("account_id" => entry.account_id) ]
      end
    end

    def schedule_snapshot(schedule, args)
      return unless schedule

      snapshot = schedule.fetch(:snapshot)
      occurrence = schedule.fetch(:occurrences).find { |row| row.id == args["occurrence_id"] }
      snapshot = snapshot.merge("scheduled_date" => occurrence.scheduled_date.iso8601, "status" => occurrence.status) if occurrence
      snapshot
    end

    def account_label(id, change_set)
      return { name: @accounts.fetch(id).fetch(:name), proposed: false } if @accounts.key?(id)

      reference = Mcp::ChangeSet::REFERENCE.match(id.to_s)
      if reference
        source = change_set.operations.find { |row| row["id"] == reference[1] && row["name"] == "create_account" }
        proposed_name = source&.dig("arguments", "name")
        return { name: proposed_name, proposed: true } if proposed_name.present? && !proposed_name.start_with?("pending:")
      end
      { name: nil, proposed: false }
    end

    def decimal(value)
      return unless value.is_a?(String) && value.match?(/\A-?\d+(\.\d+)?\z/)
      BigDecimal(value)
    end
end
