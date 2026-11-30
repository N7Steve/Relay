# Money a member puts into a household account. It points at the inflow in
# the household account; when that inflow is one leg of a transfer, both legs
# receive the same name and each owner's "household contribution" tag.
#
# A common contribution funds whatever the household shares. A specific one
# funds a particular expense (optionally linked) that only some members share.
class HouseholdContribution < ApplicationRecord
  PURPOSES = %w[common specific].freeze

  belongs_to :account
  belongs_to :inflow_transaction, class_name: "Transaction"
  belongs_to :contributor, class_name: "User"
  belongs_to :funded_transaction, class_name: "Transaction", optional: true

  validates :purpose, inclusion: { in: PURPOSES }
  validates :inflow_transaction_id, uniqueness: true
  validates :notes, length: { maximum: 2000 }
  validate :inflow_belongs_to_household
  validate :contributor_is_member
  validate :funded_transaction_is_household_expense

  before_validation -> { self.funded_transaction = nil unless purpose == "specific" }
  after_save :normalize_legs!
  after_destroy :remove_tags!

  scope :chronological, -> { joins(inflow_transaction: :entry).order("entries.date DESC, household_contributions.id") }

  class << self
    # Records an unambiguous contribution: a confirmed transfer from an account
    # owned by a household member into the household account.
    def record_from_transfer(transfer)
      return unless transfer.confirmed?
      account = transfer.to_account
      return unless account&.household? && !exists?(inflow_transaction_id: transfer.inflow_transaction_id)
      contributor = transfer.from_account&.owner
      return unless contributor && account.household_member?(contributor)

      create!(account: account, inflow_transaction: transfer.inflow_transaction, contributor: contributor, purpose: "common")
    rescue ActiveRecord::RecordInvalid, ActiveRecord::RecordNotUnique => error
      DebugLogEntry.capture(category: "household", level: "warn", source: "household_contribution",
        message: "Household contribution not recorded: #{error.message}", account: account, metadata: { transfer_id: transfer.id })
      nil
    end

    # Inflows into the household account that are not yet contributions.
    def candidates_for(account)
      account.entries.where(entryable_type: "Transaction", parent_entry_id: nil).where("entries.amount < 0")
        .excluding_split_parents
        .where.not(entryable_id: account.household_contributions.select(:inflow_transaction_id))
    end

    # Records every candidate whose contributor is unambiguous, as common.
    def record_suggested!(account)
      candidates_for(account).includes(:entryable).filter_map do |entry|
        contributor = suggested_contributor(entry)
        create!(account: account, inflow_transaction: entry.transaction, contributor: contributor) if contributor
      end
    end

    def suggested_contributor(entry)
      owner = entry.transaction.transfer_counterparty_owner
      owner if owner && entry.account.household_member?(owner)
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
    [ inflow_transaction, transfer&.outflow_transaction ].compact
  end

  def tag_name
    I18n.with_locale(account.family.locale) { I18n.t("households.contribution_tag") }
  end

  def normalized_name
    I18n.with_locale(account.family.locale) { I18n.t("households.contribution_name", account: account.name) }
  end

  private
    def inflow_belongs_to_household
      return unless account && inflow_transaction
      errors.add(:account, :invalid) unless account.household?
      leg = inflow_transaction.entry
      errors.add(:inflow_transaction, :invalid) unless leg && leg.account_id == account.id && leg.amount.negative? && !leg.split_parent?
    end

    def contributor_is_member
      errors.add(:contributor, :invalid) if account && contributor && !account.household_member?(contributor)
    end

    def funded_transaction_is_household_expense
      return unless funded_transaction
      leg = funded_transaction.entry
      errors.add(:funded_transaction, :invalid) unless leg && leg.account_id == account_id && leg.amount.positive?
    end

    def normalize_legs!
      legs.each do |transaction|
        entry = transaction.entry
        if entry.name != normalized_name
          entry.update!(name: normalized_name, user_modified: true)
          entry.lock_attr!(:name)
        end
        tag = tag_for(entry.account)
        next if tag.nil? || transaction.tag_ids.include?(tag.id)
        transaction.tags << tag
        transaction.lock_attr!(:tag_ids)
      end
    end

    def remove_tags!
      legs.each do |transaction|
        tag = existing_tag_for(transaction.entry.account)
        transaction.taggings.where(tag_id: tag.id).destroy_all if tag
      end
    end

    def tag_owner(leg_account)
      leg_account.owner || leg_account.family.personal_tag_owner
    end

    def existing_tag_for(leg_account)
      owner = tag_owner(leg_account)
      owner && leg_account.family.personal_tags_for(owner).find_by(name: tag_name)
    end

    def tag_for(leg_account)
      owner = tag_owner(leg_account)
      return unless owner
      existing_tag_for(leg_account) || leg_account.family.tags.create!(user: owner, name: tag_name, color: Tag::COLORS[1])
    end
end
