# Money a member puts into a household account. It points at the inflow in
# the household account; when that inflow is one leg of a transfer, both legs
# receive the same name and have no category.
#
# A common contribution funds whatever the household shares. A specific one
# funds a particular expense (optionally linked) that only some members share.
class HouseholdContribution < ApplicationRecord
  PURPOSES = %w[common specific].freeze

  belongs_to :account
  belongs_to :inflow_transaction, class_name: "Transaction", inverse_of: :recorded_household_contribution
  belongs_to :contributor, class_name: "User"
  belongs_to :funded_transaction, class_name: "Transaction", optional: true

  validates :purpose, inclusion: { in: PURPOSES }
  validates :inflow_transaction_id, uniqueness: true
  validates :notes, length: { maximum: 2000 }
  validate :inflow_belongs_to_household
  validate :contributor_is_member
  validate :funded_transaction_is_household_expense, if: :will_save_change_to_funded_transaction_id?

  before_validation -> { self.funded_transaction = nil unless purpose == "specific" }
  after_save :normalize_legs!
  after_save :clear_declined_marker

  scope :chronological, -> { joins(inflow_transaction: :entry).order("entries.date DESC, household_contributions.id") }

  class << self
    # Records an unambiguous contribution: a confirmed transfer from an account
    # owned by a household member into the household account.
    def record_from_transfer(transfer, strict: false)
      return unless transfer.confirmed?
      account = transfer.to_account
      return unless account&.household?

      transaction(requires_new: true) do
        existing = find_by(inflow_transaction_id: transfer.inflow_transaction_id)
        if existing
          existing.normalize_legs!
          next existing
        end

        next if transfer.inflow_transaction.household_contribution_declined?

        inflow = transfer.inflow_transaction.entry
        contributor = suggested_contributor(inflow, transfer: transfer)
        next unless contributor && !inflow.excluded? && !inflow.split_child? && !inflow.split_parent?

        create!(account: account, inflow_transaction: transfer.inflow_transaction, contributor: contributor, purpose: "common")
      end
    rescue ActiveRecord::RecordInvalid, ActiveRecord::RecordNotUnique => error
      raise if strict

      DebugLogEntry.capture(category: "household", level: "warn", source: "household_contribution",
        message: "Household contribution not recorded: #{error.message}", account: account, metadata: { transfer_id: transfer.id })
      nil
    end

    def unrecorded_inflows_for(account)
      account.entries.where(entryable_type: "Transaction", excluded: false).where("entries.amount < 0")
        .excluding_split_parents
        .where.not(entryable_id: Transaction.where(kind: %w[investment_value_adjustment loan_interest]).select(:id))
        .where.not(entryable_id: account.household_contributions.select(:inflow_transaction_id))
    end

    # The inflow does not fund the household (a member unticked "Aportación al
    # hogar"): its contribution, if any, goes away and it is never recorded or
    # suggested again until someone records it by hand.
    def decline!(inflow_transaction)
      transaction do
        find_by(inflow_transaction_id: inflow_transaction.id)&.destroy!
        inflow_transaction.update!(extra: (inflow_transaction.extra || {}).merge("household_contribution_declined" => true))
      end
      inflow_transaction.entry.sync_account_later
    end

    # Inflows to review, leaving out those a member declined.
    def candidates_for(account)
      inflows = unrecorded_inflows_for(account)
        .where.not(entryable_id: Transaction.where("transactions.extra @> ?", { household_contribution_declined: true }.to_json).select(:id))
      inflows.where(entryable_id: Transaction.where(category_id: nil).or(Transaction.where(kind: Transaction::TRANSFER_KINDS)).select(:id))
        .or(inflows.where(entryable_id: Transfer.select(:inflow_transaction_id)))
    end

    # Records every candidate whose contributor is unambiguous, as common.
    def record_suggested!(account, period:)
      candidates_for(account).where(date: period.start_date..period.end_date).includes(entryable: :transfer_as_inflow).filter_map do |entry|
        transfer = entry.transaction.transfer_as_inflow
        record_from_transfer(transfer) if transfer
      end
    end

    # The contribution's name from the contributor's first name (then last
    # name, then the email's local part). Also used by the backup restorer,
    # which only has the backup's attributes.
    def name_for(first_name:, last_name:, email:, locale:)
      label = first_name.to_s.strip.presence || last_name.to_s.strip.presence || email.to_s.split("@").first.presence || email.to_s
      I18n.with_locale(locale.presence || I18n.default_locale) { I18n.t("households.contribution_name", contributor: label) }
    end

    def suggested_contributor(entry, transfer: entry.transaction.paired_transfer)
      return unless transfer&.confirmed?

      contributor_for_accounts(transfer.from_account, entry.account)
    end

    def common_from_transfer?(transfer)
      transfer&.confirmed? && transfer.inflow_transaction.recorded_household_contribution&.purpose == "common"
    end

    def contributor_for_accounts(source, destination)
      return if source.nil? || source.household? || !destination&.household?

      owner = source.owner
      owner if destination.household_member?(owner)
    end
  end

  def entry
    inflow_transaction.entry
  end

  def amount_money
    -entry.amount_money
  end

  def date
    entry.date
  end

  def transfer
    inflow_transaction.paired_transfer
  end

  # The household leg plus, for a transfer, the contributor's own leg.
  def legs
    paired = transfer
    paired&.confirmed? ? [ inflow_transaction, paired.outflow_transaction ] : [ inflow_transaction ]
  end

  # "Aportación · Daniel": named after the member who put the money in, so the
  # household's movements tell its members apart. Changes with the contributor.
  def normalized_name
    self.class.name_for(first_name: contributor.first_name, last_name: contributor.last_name,
      email: contributor.email, locale: account.family.locale)
  end

  def normalize_legs!
    movements = legs
    name = normalized_name
    Transaction.where(id: movements.map(&:id)).where.not(category_id: nil).update_all(category_id: nil)
    movements.each do |transaction|
      transaction.category_id = nil
      entry = transaction.entry
      next if entry.name == name && entry.locked?(:name)

      entry.update!(name: name, relay_naming: true, user_modified: true,
        locked_attributes: entry.locked_attributes.merge("name" => Time.current))
    end
  end

  private
    def clear_declined_marker
      return unless inflow_transaction.household_contribution_declined?

      inflow_transaction.update!(extra: inflow_transaction.extra.except("household_contribution_declined"))
    end

    def inflow_belongs_to_household
      return unless account && inflow_transaction
      errors.add(:account, :invalid) unless account.household?
      leg = inflow_transaction.entry
      valid = leg && leg.account_id == account.id && leg.amount.negative? && !leg.split_parent? &&
        !inflow_transaction.investment_value_adjustment? && !inflow_transaction.loan_interest? &&
        (!leg.excluded? || !will_save_change_to_inflow_transaction_id?)
      errors.add(:inflow_transaction, :invalid) unless valid
    end

    def contributor_is_member
      errors.add(:contributor, :invalid) if account && contributor && !account.household_member?(contributor)
    end

    def funded_transaction_is_household_expense
      return unless funded_transaction
      leg = funded_transaction.entry
      errors.add(:funded_transaction, :invalid) unless leg && leg.account_id == account_id && !leg.split_parent? && Account::Household.expense?(leg)
    end
end
