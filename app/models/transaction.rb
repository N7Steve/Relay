class Transaction < ApplicationRecord
  include PersonallyTaggable
  include Entryable, Transferable, Ruleable, Splittable

  belongs_to :category, optional: true
  belongs_to :merchant, optional: true
  belongs_to :fee_transfer, class_name: "Transfer", foreign_key: :transfer_id,
             inverse_of: :fee_transactions, optional: true

  has_many :taggings, as: :taggable, dependent: :destroy
  has_many :tags, through: :taggings
  has_one :recorded_household_contribution, class_name: "HouseholdContribution",
          foreign_key: :inflow_transaction_id, inverse_of: :inflow_transaction

  # File attachments (receipts, invoices, etc.) using Active Storage
  # Supports images (JPEG, PNG, GIF, WebP) and PDFs up to 10MB each
  # Maximum 10 attachments per transaction, family-scoped access
  has_many_attached :attachments do |attachable|
    attachable.variant :thumbnail, resize_to_limit: [ 150, 150 ]
  end

  # Attachment validation constants
  MAX_ATTACHMENTS_PER_TRANSACTION = 10
  MAX_ATTACHMENT_SIZE = 10.megabytes
  ALLOWED_CONTENT_TYPES = %w[
    image/jpeg image/jpg image/png image/gif image/webp
    application/pdf
  ].freeze

  validate :validate_attachments, if: -> { attachments.attached? }

  accepts_nested_attributes_for :taggings, allow_destroy: true

  after_save :clear_merchant_unlinked_association, if: :merchant_id_previously_changed?

  # Accepts the original amount or its equivalent in the report currency.
  # Shared inflows are settlements and keep their full amount.
  def personal_expense_amount(amount = entry.amount)
    shared_expense? && entry.amount.positive? ? amount / 2 : amount
  end

  def investment_value_target
    value = extra&.dig("investment_value", "target")
    BigDecimal(value.to_s) if investment_value_adjustment? && value.present?
  end

  before_validation -> { Investment::NativeOperation.normalize_entry(entry) }
  after_save -> { entry.save! if entry&.changed? && native_managed_operation.present? }

  def native_managed_operation
    return "valuation" if investment_value_adjustment?
    return unless transfer? || extra&.key?("native_managed_operation") || entry&.account&.managed_portfolio?
    operation = paired_transfer&.managed_operation
    return operation if operation
    if investment_contribution? && entry&.account&.managed_portfolio?
      entry.amount&.negative? ? "contribution" : "withdrawal"
    end
  end

  # Accessors for exchange_rate stored in extra jsonb field
  def exchange_rate
    extra&.dig("exchange_rate")
  end

  def exchange_rate=(value)
    if value.blank?
      self.extra = (extra || {}).merge("exchange_rate" => nil, "exchange_rate_invalid" => false)
    else
      begin
        normalized_value = Float(value)
        raise ArgumentError unless normalized_value.finite?

        self.extra = (extra || {}).merge("exchange_rate" => normalized_value, "exchange_rate_invalid" => false)
      rescue ArgumentError, TypeError
        # Store the raw value for validation error reporting
        self.extra = (extra || {}).merge("exchange_rate" => value, "exchange_rate_invalid" => true)
      end
    end
  end

  validate :exchange_rate_must_be_valid

  private

    def exchange_rate_must_be_valid
      if extra&.dig("exchange_rate_invalid")
        errors.add(:exchange_rate, "must be a number")
      elsif exchange_rate.present?
        numeric_rate = Float(exchange_rate) rescue nil
        if numeric_rate.nil? || !numeric_rate.finite? || numeric_rate <= 0
          errors.add(:exchange_rate, "must be greater than 0")
        end
      end
    end

  public

  enum :kind, {
    investment_value_adjustment: "investment_value_adjustment", # Native managed-portfolio market movement
    standard: "standard", # A regular transaction, included in budget analytics
    funds_movement: "funds_movement", # Movement of funds between accounts, excluded from budget analytics
    cc_payment: "cc_payment", # A CC payment, excluded from budget analytics (CC payments offset the sum of expense transactions)
    loan_payment: "loan_payment", # A payment to a Loan account, treated as an expense in budgets
    one_time: "one_time", # Legacy input/storage value; new writes use forecast_behavior
    investment_contribution: "investment_contribution", # Transfer to investment/crypto account, excluded from budget analytics
    transfer_to_excluded: "transfer_to_excluded", # Crossing out of the user's financial boundary; treated as an expense
    transfer_from_excluded: "transfer_from_excluded", # Crossing into the user's financial boundary; treated as income
    loan_interest: "loan_interest" # Interest a loan charges to its own account (Loan::InterestLedger); excluded from budget analytics
  }

  enum :forecast_behavior, {
    normal: "normal",
    exceptional_once: "exceptional_once",
    irregular_recurring: "irregular_recurring"
  }, prefix: :forecast, validate: true

  before_validation :normalize_legacy_one_time_kind
  # Interest a loan posts, and the legs of a contract-managed loan's own
  # movements, take no category or merchant: they are the contract's, and
  # Entry::LoanContractGuard keeps them as the loan wrote them.
  validate :loan_contract_transaction_unchanged, on: :update
  validate :household_users_are_members, if: -> { household_user_ids.present? }
  validate :household_adjustment_belongs_to_household, if: -> { household_adjustment? && will_save_change_to_household_adjustment? }
  before_validation -> { self.household_user_ids = Array(household_user_ids).compact_blank.presence }
  before_validation :clear_household_contribution_category, if: :will_save_change_to_category_id?
  after_save :clear_forecast_behavior_assignment

  # A transfer into a household account that a member said is not a
  # contribution to the fund (an adjustment, a refund...). It is never
  # recorded or suggested again.
  def household_contribution_declined?
    extra.is_a?(Hash) && extra["household_contribution_declined"] == true
  end

  # Explicitly selecting normal must also override a historical one_time row
  # whose stored forecast_behavior was already normal (and hence is not dirty).
  def forecast_behavior=(value)
    @forecast_behavior_explicitly_assigned = true
    super
  end

  def household_contribution
    return recorded_household_contribution if recorded_household_contribution

    transfer = transfer_as_outflow
    transfer.inflow_transaction.recorded_household_contribution if transfer&.confirmed?
  end

  def household_contribution?
    household_contribution.present?
  end

  # The member behind a movement, shown as its avatar. For money coming into a
  # household account it is the contributor of a recorded contribution, or else
  # the owner on the other side of a transfer, even when that is the viewer:
  # every member's contributions must be told apart. Elsewhere (including the
  # household's own payments out) it is only another member's side of a
  # transfer (e.g. a partner paying into a shared account), never the owner
  # of a household account on the other side (see #counterparty_household?).
  def counterparty_member_for(viewer)
    if entry&.account&.household? && entry.amount.negative?
      recorded_household_contribution&.contributor || transfer_counterparty_owner
    elsif !counterparty_household?
      owner = transfer_counterparty_owner
      owner unless owner == viewer
    end
  end

  # A movement outside a household account whose other side is in one (a
  # contribution sent to it, or money it paid out): clients show the household,
  # not whoever happens to own that account.
  def counterparty_household?
    return false if entry&.account&.household?

    xfer = paired_transfer
    return false unless xfer

    sibling = xfer.inflow_transaction_id == id ? xfer.outflow_transaction : xfer.inflow_transaction
    sibling&.entry&.account&.household? || false
  end

  # All kinds where money moves between accounts (transfer? returns true).
  # Used for search filters, rule conditions, and UI display.
  TRANSFER_KINDS = %w[funds_movement cc_payment loan_payment investment_contribution transfer_to_excluded transfer_from_excluded].freeze

  # Kinds excluded from budget/income-statement analytics.
  # loan_payment and transfer_to_excluded are intentionally NOT here —
  # they represent real cash outflow from a budgeting perspective.
  # loan_interest IS here for the same reason: the instalment that settles it
  # is already the loan_payment expense, so counting the interest as well
  # would report it twice.
  BUDGET_EXCLUDED_KINDS = %w[funds_movement one_time cc_payment investment_contribution investment_value_adjustment loan_interest].freeze

  scope :budget_reportable, -> { where(budget_inclusion_sql) }
  scope :exceptional_for_forecast, -> { where(exceptional_forecast_sql) }
  scope :non_exceptional_for_forecast, -> { where.not(exceptional_forecast_sql) }
  # The paying account's side of transfers into (or out of) a contract-managed
  # loan: the instalment and prepayments leaving the account that pays them.
  scope :loan_contract_payment_legs, -> {
    loan_legs = Transaction.joins(:entry).where(entries: { account_id: Account.contract_managed_loans.select(:id) }).select(:id)
    where(id: Transfer.where(inflow_transaction_id: loan_legs).select(:outflow_transaction_id))
      .or(where(id: Transfer.where(outflow_transaction_id: loan_legs).select(:inflow_transaction_id)))
  }

  # SQL aliases are supplied only by the internal report query builders.
  def self.budget_inclusion_sql(table_alias = "transactions")
    kinds = BUDGET_EXCLUDED_KINDS.map { |kind| connection.quote(kind) }.join(", ")
    "#{table_alias}.kind NOT IN (#{kinds}) AND #{table_alias}.forecast_behavior != 'exceptional_once'"
  end

  def self.exceptional_forecast_sql(table_alias = "transactions")
    "#{table_alias}.kind = 'one_time' OR #{table_alias}.forecast_behavior = 'exceptional_once'"
  end

  def exceptional_for_forecast?
    forecast_exceptional_once? || one_time?
  end

  def effective_forecast_behavior
    self.class.forecast_behavior_for_import(kind: kind, behavior: forecast_behavior)
  end

  # Old exports can contain one_time plus the default normal behavior. Preserve
  # their analytical exclusion when importing through the validating model path.
  def self.forecast_behavior_for_import(kind:, behavior:)
    return "exceptional_once" if kind == "one_time" && (behavior.blank? || behavior == "normal")

    behavior.presence || "normal"
  end

  # Kinds that never belong in the "Uncategorized" bucket, whichever surface
  # asks for it (the Transactions category filter, the uncategorized badge
  # count, the Quick Categorize wizard). These are the paired legs of a
  # Transfer between the user's own accounts, so they have nothing to
  # categorize. Every other kind with a NULL category does.
  #
  # This is deliberately neither of the two lists above:
  #   - vs TRANSFER_KINDS: loan_payment and ordinary investment_contribution remain
  #     categorizable (native managed operations are excluded separately), even
  #     though contributions are excluded from budget analytics by BUDGET_EXCLUDED_KINDS.
  #   - vs BUDGET_EXCLUDED_KINDS: one_time is a real, categorizable
  #     expense/income that is only excluded from budget *analytics* so it
  #     doesn't skew medians. "Has no category" and "counts toward the
  #     budget" are different questions; only the former belongs here.
  UNCATEGORIZED_EXCLUDED_KINDS = %w[funds_movement cc_payment investment_value_adjustment loan_interest].freeze
  WITHOUT_HOUSEHOLD_CONTRIBUTION_SQL = <<~SQL.squish.freeze
    NOT EXISTS (
      SELECT 1 FROM household_contributions
      WHERE household_contributions.inflow_transaction_id = transactions.id
    )
    AND NOT EXISTS (
      SELECT 1 FROM transfers
      INNER JOIN household_contributions
        ON household_contributions.inflow_transaction_id = transfers.inflow_transaction_id
      WHERE transfers.outflow_transaction_id = transactions.id AND transfers.status = 'confirmed'
    )
  SQL

  # All valid investment activity labels (for UI dropdown)
  ACTIVITY_LABELS = [
    "Buy", "Sell", "Sweep In", "Sweep Out", "Dividend", "Reinvestment",
    "Interest", "Fee", "Transfer", "Contribution", "Withdrawal", "Exchange", "Other"
  ].freeze

  # Internal movement labels that should be excluded from budget (auto cash management)
  INTERNAL_MOVEMENT_LABELS = [ "Transfer", "Sweep In", "Sweep Out", "Exchange" ].freeze

  # Providers that support pending transaction flags
  PENDING_PROVIDERS = %w[simplefin plaid lunchflow enable_banking akahu up monobank mercury redbark financekit].freeze

  # DataEnrichment sources that represent automatic category assignment
  AUTO_CATEGORY_SOURCES = %w[ai bayes].freeze

  # Pre-computed SQL fragment for subqueries that check if a transaction (aliased as "t") is pending.
  # Stored as a constant so static analysis can verify it contains no user input.
  PENDING_CHECK_SQL = PENDING_PROVIDERS
    .map { |p| "(t.extra -> '#{p}' ->> 'pending')::boolean = true" }
    .join(" OR ")
    .freeze

  # Overarching grouping method for all transfer-type transactions
  def transfer?
    TRANSFER_KINDS.include?(kind)
  end

  def set_category!(category)
    if category.is_a?(String)
      category = entry.account.family.categories.find_or_create_by!(
        name: category
      )
    end

    update!(category: category)
  end

  # Adds or removes one tag while holding the row lock. Assigning tag_ids
  # replaces the whole set, so two quick toggles computed from the same
  # snapshot would drop one of them; per-tagging writes under the lock can't.
  def toggle_tag!(tag)
    with_lock do
      existing = taggings.where(tag: tag)
      existing.exists? ? existing.destroy_all : taggings.create!(tag: tag)
    end
    tags.reset
  end

  # Marks a category as recently used. Called explicitly from the manual
  # category-assignment controllers (picker, edit form, categorization
  # wizard, create-and-assign) after a successful save — not wired to a
  # blanket after_save callback because rule and import auto-assignment
  # also go through `category_id=`, and those shouldn't count as a "recent"
  # pick. See Category.recently_used_for.
  def record_category_usage!
    category.touch(:last_used_at) if saved_change_to_category_id? && category.present?
  end

  def legacy_pending?
    extra_data = extra.is_a?(Hash) ? extra : {}
    PENDING_PROVIDERS.any? do |provider|
      ActiveModel::Type::Boolean.new.cast(extra_data.dig(provider, "pending"))
    end
  rescue StandardError
    false
  end

  def activity_security_id
    extra&.dig("security_id").presence || extra&.dig("security", "id").presence
  end

  def activity_security
    security_id = activity_security_id.to_s
    return @activity_security = nil if security_id.blank?
    return @activity_security if defined?(@activity_security_id) && @activity_security_id == security_id

    @activity_security_id = security_id
    @activity_security = Security.find_by(id: security_id)
  end

  def set_preloaded_activity_security(security)
    @activity_security_id = security&.id&.to_s
    @activity_security = security
  end

  # Potential duplicate matching methods
  # These help users review and resolve fuzzy-matched pending/posted pairs

  def has_potential_duplicate?
    potential_posted_match_data.present? && !potential_duplicate_dismissed?
  end

  def potential_duplicate_entry
    return nil unless has_potential_duplicate?
    Entry.find_by(id: potential_posted_match_data["entry_id"])
  end

  def potential_duplicate_reason
    potential_posted_match_data&.dig("reason")
  end

  def potential_duplicate_confidence
    potential_posted_match_data&.dig("confidence") || "medium"
  end

  def low_confidence_duplicate?
    potential_duplicate_confidence == "low"
  end

  def potential_duplicate_posted_amount
    potential_posted_match_data&.dig("posted_amount")&.to_d
  end

  def potential_duplicate_dismissed?
    potential_posted_match_data&.dig("dismissed") == true
  end

  # Merge this pending transaction with its suggested posted match.
  # The pending entry is destroyed; the posted entry survives with attributes inherited from both sides.
  # Attribute inheritance: Date + Category from pending, Name + Merchant from posted (booked).
  def merge_with_duplicate!
    return false unless legacy_pending?
    return false unless has_potential_duplicate?

    posted_entry = potential_duplicate_entry
    return false unless posted_entry

    pending_entry = entry

    # Guard: cross-account merges are never valid
    if posted_entry.account_id != pending_entry.account_id
      Rails.logger.warn("merge_with_duplicate! rejected: posted_entry #{posted_entry.id} belongs to different account than pending entry #{pending_entry.id}")
      return false
    end

    pending_entry_id = pending_entry.id
    merge_succeeded = false

    ApplicationRecord.transaction(requires_new: true) do
      # Row-level locks prevent concurrent merges on the same pair of entries.
      # If a concurrent request already destroyed the pending entry, lock! raises
      # RecordNotFound — treat that as an idempotent success.
      begin
        pending_entry.lock!
      rescue ActiveRecord::RecordNotFound
        Rails.logger.info("Pending entry #{pending_entry_id} already destroyed (concurrent merge), skipping")
        return true
      end

      begin
        posted_entry.lock!
      rescue ActiveRecord::RecordNotFound
        Rails.logger.info("Posted entry #{posted_entry.id} deleted concurrently; aborting merge")
        raise ActiveRecord::Rollback
      end

      # Capture after lock! (which reloads) to guarantee DB-fresh values and avoid
      # stale in-memory cached associations (e.g., loaded via touch: true).
      external_id        = pending_entry.external_id
      pending_entry_date = pending_entry.date

      # Batch all changes to the surviving posted Transaction into a single update!
      # to avoid firing after_save callbacks twice on the same row.
      # Lock the Transaction row so concurrent merges into the same posted entry
      # cannot race on reading/writing extra (e.g., the manual_merge array).
      posted_tx = posted_entry.entryable
      posted_tx.lock! if posted_tx.is_a?(Transaction)
      if posted_tx.is_a?(Transaction)
        tx_attrs = {}

        # Merge metadata — always written so the sync engine can skip re-importing.
        # Stored as an array so multiple pending entries merged into the same posted
        # transaction each preserve their external_id for future sync exclusion.
        # Legacy records written as a plain Hash are migrated to a single-element array
        # on first append, maintaining backward compatibility.
        if external_id.present?
          new_record = {
            "merged_from_entry_id"    => pending_entry_id,
            "merged_from_external_id" => external_id,
            "merged_at"               => Time.current.iso8601,
            "source"                  => pending_entry.source
          }
          prior = case posted_tx.extra["manual_merge"]
          when Array then posted_tx.extra["manual_merge"]
          when Hash  then [ posted_tx.extra["manual_merge"] ]
          else []
          end
          tx_attrs[:extra] = posted_tx.extra.merge("manual_merge" => prior + [ new_record ])
        end

        # Attribute inheritance — only when the posted entry is not already user-protected.
        unless posted_entry.protected_from_sync?
          pending_transaction = pending_entry.entryable
          if pending_transaction.is_a?(Transaction) && pending_transaction.category_id.present?
            tx_attrs[:category_id] = pending_transaction.category_id
          end
        end

        posted_tx.update!(tx_attrs) if tx_attrs.any?
      end

      # Date inheritance on the Entry row — separate from the Transaction update above.
      unless posted_entry.protected_from_sync?
        # Date: pending dates reflect actual transaction initiation time
        posted_entry.update!(date: pending_entry_date) if posted_entry.date != pending_entry_date
        # Name + Merchant intentionally NOT inherited — booked values are canonical
      end

      # Lock the posted entry so future syncs cannot overwrite the merged state
      posted_entry.mark_user_modified!

      Rails.logger.info("User merged pending entry #{pending_entry_id} (ext: #{external_id}) into posted entry #{posted_entry.id}")
      pending_entry.destroy!
      merge_succeeded = true
    end

    merge_succeeded
  end

  # Dismiss the duplicate suggestion - user says these are NOT the same transaction
  def dismiss_duplicate_suggestion!
    return false unless potential_posted_match_data.present?

    updated_extra = (extra || {}).deep_dup
    updated_extra["potential_posted_match"]["dismissed"] = true
    update!(extra: updated_extra)

    Rails.logger.info("User dismissed duplicate suggestion for entry #{entry.id}")
    true
  end

  # Clear the duplicate suggestion entirely
  def clear_duplicate_suggestion!
    return false unless potential_posted_match_data.present?

    updated_extra = (extra || {}).deep_dup
    updated_extra.delete("potential_posted_match")
    update!(extra: updated_extra)
    true
  end

  # Find potential posted transactions that might be duplicates of this pending transaction
  # Returns entries (not transactions) for UI consistency with transfer matcher
  # Lists recent posted transactions from the same account for manual merging
  def pending_duplicate_candidates(limit: 20, offset: 0)
    return Entry.none unless legacy_pending? && entry.present?

    account = entry.account
    currency = entry.currency

    # Find recent posted transactions from the same account
    conditions = PENDING_PROVIDERS.map { |provider| "(transactions.extra -> '#{provider}' ->> 'pending')::boolean IS NOT TRUE" }

    account.entries
      .joins("INNER JOIN transactions ON transactions.id = entries.entryable_id AND entries.entryable_type = 'Transaction'")
      .where.not(id: entry.id)
      .where(currency: currency)
      .where(conditions.join(" AND "))
      .order(date: :desc, created_at: :desc)
      .limit(limit)
      .offset(offset)
  end

  private

    # Who shares this movement of a household account; nil means everyone.
    def household_users_are_members
      account = entry&.account
      member_ids = account&.household? ? account.household_members.map(&:user_id) : []
      errors.add(:household_user_ids, :invalid) unless household_user_ids.uniq.size == household_user_ids.size && (household_user_ids - member_ids).empty?
    end

    def household_adjustment_belongs_to_household
      errors.add(:household_adjustment, :invalid) unless entry&.account&.household?
    end

    def clear_household_contribution_category
      self.category_id = nil if persisted? && category_id.present? && household_contribution?
    end

    def normalize_legacy_one_time_kind
      return unless kind == "one_time"

      unless @forecast_behavior_explicitly_assigned || will_save_change_to_forecast_behavior?
        self.forecast_behavior = "exceptional_once"
      end
      self.kind = "standard"
    end

    def clear_forecast_behavior_assignment
      @forecast_behavior_explicitly_assigned = false
    end

    def validate_attachments
      # Check attachment count limit
      if attachments.size > MAX_ATTACHMENTS_PER_TRANSACTION
        errors.add(:attachments, :too_many, max: MAX_ATTACHMENTS_PER_TRANSACTION)
      end

      # Validate each attachment
      attachments.each_with_index do |attachment, index|
        # Check file size
        if attachment.byte_size > MAX_ATTACHMENT_SIZE
          errors.add(:attachments, :too_large, index: index + 1, max_mb: MAX_ATTACHMENT_SIZE / 1.megabyte)
        end

        # Check content type
        unless ALLOWED_CONTENT_TYPES.include?(attachment.content_type)
          errors.add(:attachments, :invalid_format, index: index + 1, file_format: attachment.content_type)
        end
      end
    end

    def potential_posted_match_data
      return nil unless extra.is_a?(Hash)
      extra["potential_posted_match"]
    end

    def clear_merchant_unlinked_association
      return unless merchant_id.present? && merchant.is_a?(ProviderMerchant)

      family = entry&.account&.family
      return unless family

      FamilyMerchantAssociation.where(family: family, merchant: merchant).delete_all
    end

    # A contract movement keeps its classification and stays part of its
    # transfer: unlinking (kind back to standard) would orphan the instalment.
    def loan_contract_transaction_unchanged
      return if Loan::ContractWrites.allowed?
      reclassified = (changes.keys & %w[category_id merchant_id]).any?
      unlinked = will_save_change_to_kind? && kind == "standard"
      return unless reclassified || unlinked
      return unless kind_in_database == "loan_interest" || loan_interest? || entry&.loan_contract_locked? ||
        (unlinked && entry&.loan_contract_payment_leg?)

      errors.add(:base, :loan_contract_closed)
    end
end
