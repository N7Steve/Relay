class Account < ApplicationRecord
  include AASM, Syncable, Monetizable, Chartable, Linkable, Enrichable, Anchorable, Reconcileable, TaxTreatable
  include CustomLogoAttachable, Household

  after_save :invalidate_family_caches, if: -> {
    saved_change_to_cashflow_boundary? || saved_change_to_archived? || saved_change_to_exclude_from_reports?
  }
  after_update :reclassify_boundary_transfers, if: :saved_change_to_cashflow_boundary?
  after_update :normalize_managed_transfer_names, if: :saved_change_to_name?
  before_validation :assign_default_owner, if: -> { owner_id.blank? }
  before_validation :normalize_financial_treatment

  # Unlink scheduled entries before cleanup_transfers/entries tries to delete
  # them. Destination accounts must release their schedules' foreign keys too.
  has_many :scheduled_payments, dependent: :destroy
  has_many :inbound_scheduled_payments, class_name: "ScheduledPayment",
           foreign_key: :target_account_id, dependent: :destroy

  before_destroy :capture_account_statement_ids_to_move
  before_destroy :cleanup_transfers

  after_destroy_commit :move_account_statements_to_inbox

  validates :name, :balance, :currency, presence: true
  validate :cashflow_boundary_requires_report_exclusion
  validate :financial_treatment_is_known
  validate :owner_belongs_to_family, if: -> { owner_id.present? && family_id.present? }

  belongs_to :family
  belongs_to :owner, class_name: "User", optional: true
  belongs_to :import, optional: true

  has_many :account_shares, dependent: :destroy
  has_many :shared_users, through: :account_shares, source: :user
  has_many :import_mappings, as: :mappable, dependent: :destroy, class_name: "Import::Mapping"
  has_many :entries, dependent: :destroy
  has_many :transactions, through: :entries, source: :entryable, source_type: "Transaction"
  has_many :valuations, through: :entries, source: :entryable, source_type: "Valuation"
  has_many :trades, through: :entries, source: :entryable, source_type: "Trade"
  has_many :holdings, dependent: :destroy
  has_many :balances, dependent: :destroy
  has_many :goal_accounts, dependent: :destroy
  has_many :goals, through: :goal_accounts
  has_many :goal_pledges, dependent: :destroy
  # Bank evidence outlives the account: deleting it only unlinks the source.
  has_one :bank_evidence_source, class_name: "BankEvidence::Source", dependent: :nullify
  monetize :balance, :cash_balance

  enum :classification, { asset: "asset", liability: "liability" }, validate: { allow_nil: true }

  VISIBLE_STATUSES = %w[draft active].freeze
  HISTORICAL_STATUSES = (VISIBLE_STATUSES + %w[disabled]).freeze
  FINANCIAL_TREATMENTS = %w[included tracking outside_finances].freeze

  scope :visible, -> { where(status: VISIBLE_STATUSES) }
  scope :navigation_visible, -> { visible.where(archived: false) }
  scope :default_transaction_visible, -> { navigation_visible.where(cashflow_boundary: false) }
  scope :data_visible, -> { visible }
  scope :sidebar_visible, -> { navigation_visible }
  scope :sync_enabled, -> { visible }
  scope :historical, -> { where(status: HISTORICAL_STATUSES) }
  # Accounts whose data should be included in financial reports, dashboards,
  # and exports. Excludes accounts where the user has opted to suppress them.
  scope :included_in_reports, -> { where(exclude_from_reports: false) }
  # Mortgages belong to the user's finances (reports, Agenda, the loans list)
  # but are left out of net worth: owing the house's loan while saving would
  # otherwise read as a negative net worth that only moves with the savings.
  scope :mortgage_loans, -> { where(accountable_type: "Loan", accountable_id: Loan.where(subtype: Loan::MORTGAGE_SUBTYPE).select(:id)) }
  scope :included_in_net_worth, -> { included_in_reports.where.not(id: Account.unscoped.mortgage_loans.select(:id)) }
  scope :assets, -> { where(classification: "asset") }
  scope :liabilities, -> { where(classification: "liability") }
  scope :alphabetically, -> { order(:name) }
  # Loan accounts closed to everything but the loan's own movements.
  scope :contract_managed_loans, -> { where(accountable_type: "Loan", accountable_id: Loan.where(interest_tracking: true).select(:id)) }
  scope :manual, -> {
    left_joins(:account_providers)
      .where(account_providers: { id: nil })
  }
  scope :archived, -> { where(archived: true) }
  scope :not_archived, -> { where(archived: false) }

  scope :visible_manual, -> {
    navigation_visible.manual
  }

  scope :listable_manual, -> {
    manual.where.not(status: :pending_deletion)
  }

  # Historical provider links retain reverse financial history, but no longer
  # have a connector card. Keep those accounts visible in the ordinary groups.
  scope :listable_without_active_connector, -> {
    where.not(status: :pending_deletion).where.not(
      id: AccountProvider.where(provider_type: "EnableBankingAccount").select(:account_id)
    )
  }

  def financial_treatment
    return @invalid_financial_treatment if defined?(@invalid_financial_treatment)
    return self[:financial_treatment] if self[:financial_treatment].present? && !will_save_change_to_cashflow_boundary? && !will_save_change_to_exclude_from_reports?
    return "outside_finances" if cashflow_boundary?
    return "tracking" if exclude_from_reports?

    "included"
  end

  def financial_treatment=(value)
    treatment = value.to_s
    unless treatment.in?(FINANCIAL_TREATMENTS)
      @invalid_financial_treatment = treatment
      return
    end

    remove_instance_variable(:@invalid_financial_treatment) if defined?(@invalid_financial_treatment)
    self[:financial_treatment] = treatment

    case treatment
    when "included"
      self.cashflow_boundary = false
      self.exclude_from_reports = false
    when "tracking"
      self.cashflow_boundary = false
      self.exclude_from_reports = true
    when "outside_finances"
      self.cashflow_boundary = true
      self.exclude_from_reports = true
    end
  end

  def tracking_only?
    exclude_from_reports? && !cashflow_boundary?
  end

  def outside_finances?
    cashflow_boundary?
  end

  def mortgage_loan?
    accountable_type == "Loan" && accountable&.mortgage?
  end

  # Counted in the family's net worth (and the balance sheet totals built on
  # it). Mortgages stay in the user's finances but never in net worth.
  def excluded_from_net_worth?
    exclude_from_reports? || mortgage_loan?
  end

  # All accounts a user can access (owned + shared with them)
  scope :accessible_by, ->(user) {
    left_joins(:account_shares)
      .where("accounts.owner_id = :uid OR account_shares.user_id = :uid", uid: user.id)
      .distinct
  }

  # Accounts a user can write to (owned or shared with full_control)
  scope :writable_by, ->(user) {
    left_joins(:account_shares)
      .where("accounts.owner_id = :uid OR (account_shares.user_id = :uid AND account_shares.permission = 'full_control')", uid: user.id)
      .distinct
  }

  # Accounts a user can annotate (category, tags, notes, merchant): owned,
  # or shared with full_control or read_write
  scope :annotatable_by, ->(user) {
    left_joins(:account_shares)
      .where("accounts.owner_id = :uid OR (account_shares.user_id = :uid AND account_shares.permission IN (:permissions))",
             uid: user.id, permissions: AccountShare::ANNOTATE_PERMISSIONS)
      .distinct
  }

  # Accounts that count in a user's financial calculations
  scope :included_in_finances_for, ->(user) {
    left_joins(:account_shares)
      .where(
        "accounts.owner_id = :uid OR " \
        "(account_shares.user_id = :uid AND account_shares.include_in_finances = true)",
        uid: user.id
      )
      .distinct
  }

  # Accounts a family manager reaches only through the Family section:
  # another member's accounts that are neither owned by nor shared with the
  # manager. They stay outside every personal scope above, so they never
  # count in the manager's reports, budgets, agenda or lists.
  scope :family_managed_by, ->(user) {
    if user&.family_manager?
      where(family_id: user.family_id)
        .where("accounts.owner_id IS DISTINCT FROM ?", user.id)
        .where.not(id: AccountShare.where(user_id: user.id).select(:account_id))
    else
      none
    end
  }

  # Accounts a user may open and operate on: their personal accounts plus
  # the accounts they manage for their family. Use it to authorize a lookup,
  # never to build a list or total.
  scope :reachable_by, ->(user) {
    where(id: Account.accessible_by(user).select(:id))
      .or(where(id: Account.family_managed_by(user).select(:id)))
  }

  has_one_attached :logo, dependent: :purge_later
  # No dependent: option; before_destroy captures IDs, after_destroy_commit moves statements back to inbox.
  has_many :account_statements

  delegated_type :accountable, types: Accountable::TYPES, dependent: :destroy
  delegate :subtype, to: :accountable, allow_nil: true

  # Writer for subtype that delegates to the accountable, allowing forms to set
  # subtype directly on the account.
  #
  # On create the accountable is not built yet, and the chosen subtype is easy to
  # drop because of mass-assignment ordering. Two cases:
  #
  #   1. `subtype` is applied while `accountable_type` is already known — build
  #      the accountable from the delegated type so the value lands on it. The
  #      later `accountable_attributes` assignment (update_only) then updates that
  #      same record instead of building a new one.
  #   2. `subtype` is applied *before* `accountable_type` — this is the real
  #      controller path: strong-params `permit` preserves filter order, and
  #      `account_params` lists `:subtype` before `:accountable_type`, so the
  #      writer runs while the type (and thus `accountable_class`) is still
  #      unknown. We can't build the accountable yet, so stash the value and
  #      apply it from `accountable_type=` once the type is set.
  def subtype=(value)
    self.accountable = accountable_class.new if accountable.nil? && accountable_type.present?

    if accountable
      accountable.subtype = value
    else
      @deferred_subtype = value
    end
  end

  # Applies a subtype that arrived before the type was known (see `subtype=`
  # case 2). `super` resolves `accountable_type`/`accountable_class` first, then
  # the re-entrant `subtype=` builds the accountable and assigns the value.
  def accountable_type=(value)
    super

    if defined?(@deferred_subtype)
      pending = @deferred_subtype
      remove_instance_variable(:@deferred_subtype)
      self.subtype = pending
    end
  end

  accepts_nested_attributes_for :accountable, update_only: true

  # Account state machine
  aasm column: :status, timestamps: true do
    state :active, initial: true
    state :draft
    state :disabled
    state :pending_deletion

    event :activate do
      transitions from: [ :draft, :disabled ], to: :active
    end

    event :disable do
      transitions from: [ :draft, :active ], to: :disabled
    end

    event :enable do
      transitions from: :disabled, to: :active
    end

    event :mark_for_deletion do
      transitions from: [ :draft, :active, :disabled ], to: :pending_deletion
    end
  end

  class << self
    def human_attribute_name(attribute, options = {})
      options = { moniker: Current.family&.moniker_label || "Family" }.merge(options)
      super(attribute, options)
    end

    def create_and_sync(attributes, skip_initial_sync: false, opening_balance_date: nil)
      attributes[:accountable_attributes] ||= {} # Ensure accountable is created, even if empty
      # Default cash_balance to balance unless explicitly provided (e.g., Crypto sets it to 0)
      attrs = attributes.dup
      attrs[:cash_balance] = attrs[:balance] unless attrs.key?(:cash_balance)
      account = new(attrs)
      # Presence is read from the raw value: a blank form field arrives as ""
      # and would convert to a very present-looking 0.
      raw_initial_balance = attributes.dig(:accountable_attributes, :initial_balance)
      initial_balance = raw_initial_balance.to_d if raw_initial_balance.present?

      transaction do
        account.save!

        manager = Account::OpeningBalanceManager.new(account)
        result = manager.set_opening_balance(
          balance: initial_balance || account.balance,
          date: opening_balance_date
        )
        raise result.error if result.error

        # When the opening balance differs from the entered current balance
        # (a loan created with its original principal), the opening anchor is
        # the account's only entry — the initial sync would recalculate
        # today's balance back to it, silently discarding what the user just
        # typed. Anchor today's balance too so both survive.
        #
        # Only when the opening anchor is on an earlier day: the opening date
        # is user-supplied and may be today, and a same-day reconciliation
        # would be matched to the opening anchor by date and overwrite it.
        # On its own date the opening balance wins.
        if initial_balance && initial_balance != account.balance && manager.opening_date < Date.current
          # An explicit reconciliation, not CurrentBalanceManager: for cash
          # accounts its transaction-adjustment strategy computes a zero delta
          # here (account.balance already holds the entered value) and would
          # only rewrite the opening anchor, leaving today's balance unanchored
          # for the first sync.
          reconciliation = Account::ReconciliationManager.new(account).reconcile_balance(
            balance: account.balance,
            date: Date.current
          )
          raise reconciliation.error_message unless reconciliation.success?
        end

        account.auto_share_with_family! if account.family.share_all_by_default?
      end

      # Skip initial sync for linked accounts - the provider sync will handle balance creation
      # after the correct currency is known
      account.sync_later unless skip_initial_sync
      account
    end



    def create_from_enable_banking_account(enable_banking_account, account_type, subtype = nil, owner: nil)
      # Get the balance from Enable Banking
      balance = enable_banking_account.current_balance || 0

      # Enable Banking may return negative balances for liabilities
      # Sure expects positive balances for liabilities
      if account_type == "CreditCard" || account_type == "Loan"
        balance = balance.abs
      end

      cash_balance = balance

      family = enable_banking_account.enable_banking_item.family
      attributes = {
        family: family,
        name: enable_banking_account.name,
        balance: balance,
        cash_balance: cash_balance,
        currency: enable_banking_account.currency || "EUR"
      }
      attributes[:owner] = owner if owner

      accountable_attributes = {}
      accountable_attributes[:subtype] = subtype if subtype.present?

      # Skip initial sync - provider sync will handle balance creation with correct currency
      create_and_sync(
        attributes.merge(
          accountable_type: account_type,
          accountable_attributes: accountable_attributes
        ),
        skip_initial_sync: true
      )
    end


    TRADE_REPUBLIC_ACCOUNT_TYPES = {
      "portfolio" => [ "Investment", "brokerage", "Trade Republic Portfolio" ],
      "cash" => [ "Depository", "checking", "Trade Republic Cash" ],
      # The exchange subtype is the Crypto subtype that supports trades.
      "crypto" => [ "Crypto", "exchange", "Trade Republic Crypto" ]
    }.freeze


    # Creates a manual Crypto account for a newly-selected CoinSpot account,
    # owned by the connection's family.

    # Self-custody assets are wallets, not exchanges: no trade entry by hand,
    # and no cash side. The balance is written by the provider sync, which is
    # the only thing that knows what the chain says.

    private

      def create_from_crypto_exchange_account(provider_account, family:)
        attributes = {
          family: family,
          name: provider_account.name,
          balance: (provider_account.current_balance || 0).to_d,
          cash_balance: 0,
          currency: provider_account.currency.presence || family.currency,
          accountable_type: "Crypto",
          accountable_attributes: {
            subtype: "exchange",
            tax_treatment: "taxable"
          }
        }

        create_and_sync(attributes, skip_initial_sync: true)
      end
  end

  def institution_name
    read_attribute(:institution_name).presence || provider&.institution_name
  end

  def institution_domain
    read_attribute(:institution_domain).presence || provider&.institution_domain
  end

  def manual_crypto_exchange?
    accountable_type == "Crypto" &&
      accountable&.subtype == "exchange" &&
      manual?
  end

  # True when the account has no live sync provider attached. Mirrors the
  # `Account.manual` scope so per-instance checks don't drift from the query.
  def manual?
    account_providers.none?
  end

  # Default GoalPledge kind for this account. Manual accounts get
  # `manual_save` (resolves on the next valuation), live-synced accounts
  # get `transfer` (resolves when the synced deposit posts). Keeps the
  # decision in one place so the new-pledge controller / preview helper
  # can't disagree on what they're going to save.
  def default_pledge_kind
    # Investment accounts never use manual_save: a positive valuation delta on a
    # brokerage is usually a market move, not a deposit, and would false-match a
    # pledge. They resolve on transfer (cash-inflow) entries only.
    manual? && !investment? ? "manual_save" : "transfer"
  end

  # Total fixed earmark this account currently has reserved across every goal
  # still holding its money (unallocated/whole-balance links reserve no fixed
  # slice). Mirrors Budget#allocated_spending. Scoped to Goal::RELEASED_STATES
  # so this and Goal.pooled_allocations_for never disagree — if they did,
  # free_to_earmark would contradict the figures the goals themselves show.
  def goal_earmarked_total
    GoalAccount.joins(:goal)
               .where(account_id: id)
               .where.not(allocated_amount: nil)
               .where.not(goals: { state: Goal::RELEASED_STATES })
               .sum(:allocated_amount)
               .to_d
  end

  # Headroom left to earmark toward goals before fixed allocations exceed the
  # balance. Negative means the account is over-earmarked. Intended to back a
  # non-blocking over-allocation warning (UI is a follow-up). Mirrors
  # Budget#available_to_allocate.
  def free_to_earmark
    balance.to_d - goal_earmarked_total
  end

  def logo_url(proxy: false)
    (custom_logo_url(proxy: proxy) if custom_logo_available?) || automatic_logo_url(proxy: proxy)
  end

  def automatic_logo_url(proxy: false)
    if ExternalAccess.enabled?(:logos)
      if institution_domain.present? && Setting.brand_fetch_client_id.present?
        logo_size = Setting.brand_fetch_logo_size
        return "https://cdn.brandfetch.io/#{institution_domain}/icon/fallback/lettermark/w/#{logo_size}/h/#{logo_size}?c=#{Setting.brand_fetch_client_id}"
      end

      institution_logo = provider&.logo_url
      return institution_logo if institution_logo.present?
    end

    return unless logo.attached?

    routes = Rails.application.routes.url_helpers
    proxy ? routes.rails_storage_proxy_path(logo.blob, only_path: true) : routes.rails_blob_path(logo, only_path: true)
  end

  def destroy_later
    transaction do
      mark_for_deletion!
      DestroyJob.perform_later(self)
    end
  end

  # Override destroy to handle error recovery for accounts
  def destroy
    super
  rescue => e
    # If destruction fails, transition back to disabled state
    # This provides a cleaner recovery path than the generic scheduled_for_deletion flag
    disable! if may_disable?
    raise e
  end

  def current_holdings
    if (provider_snapshot_date = latest_provider_holdings_snapshot_date)
      holdings
        .authoritative
        .where(date: provider_snapshot_date)
        .where.not(qty: 0)
        .order(amount: :desc)
    else
      holdings
        .where(currency: currency)
        .where.not(qty: 0)
        .where(
          id: holdings.select("DISTINCT ON (security_id) id")
                      .where(currency: currency)
                      .order(:security_id, date: :desc)
        )
        .order(amount: :desc)
    end
  end

  def latest_provider_holdings_snapshot_date
    holdings.authoritative.maximum(:date)
  end

  def start_date
    first_entry_date = entries.minimum(:date) || Date.current
    first_entry_date - 1.day
  end

  def lock_saved_attributes!
    super
    accountable.lock_saved_attributes!
  end

  def first_valuation
    entries.valuations.order(:date).first
  end

  def first_valuation_amount
    first_valuation&.amount_money || balance_money
  end

  # Get short version of the subtype label
  def short_subtype_label
    accountable_class.short_subtype_label_for(subtype) || accountable_class.display_name
  end

  # Get long version of the subtype label
  def long_subtype_label
    accountable_class.long_subtype_label_for(subtype) || accountable_class.display_name
  end

  def supports_default?
    depository? || credit_card?
  end

  def eligible_for_transaction_default?
    supports_default? && active? && !linked? && !archived? && !cashflow_boundary?
  end

  # Determines if this account supports manual trade entry
  # Investment accounts always support trades (except generic funds); Crypto only if subtype is "exchange"
  def supports_trades?
    current_subtype = accountable&.subtype || subtype
    return false if managed_portfolio?
    return true if investment?
    return accountable.supports_trades? if crypto? && accountable.respond_to?(:supports_trades?)
    false
  end

  # Managed portfolios are identified by product semantics, not only subtype.
  # Indexa pension accounts, for example, must keep their pension tax subtype
  # while still behaving as roboadvisors for performance and trading surfaces.
  def managed_portfolio?
    return false unless investment?
    return accountable.tracking_mode == "managed" if accountable.tracking_mode.present?
    return true if Investment::MANAGED_PORTFOLIO_SUBTYPES.include?(subtype)

    self[:managed_portfolio]
  end

  def traded_standard_securities
    Security.where(id: holdings.select(:security_id))
            .standard
            .distinct
            .order(:ticker)
  end

  # The balance type determines which "component" of balance is being tracked.
  # This is primarily used for balance related calculations and updates.
  #
  # "Cash" = "Liquid"
  # "Non-cash" = "Illiquid"
  # "Investment" = A mix of both, including brokerage cash (liquid) and holdings (illiquid)
  def balance_type
    case accountable_type
    when "Depository", "CreditCard"
      :cash
    when "Property", "Vehicle", "OtherAsset", "Loan", "OtherLiability"
      :non_cash
    when "Investment", "Crypto"
      :investment
    else
      raise "Unknown account type: #{accountable_type}"
    end
  end

  def owned_by?(user)
    user.present? && owner_id == user.id
  end

  def shared_with?(user)
    return false if user.nil?

    owned_by?(user) || share_for(user).present? || family_managed_by?(user)
  end

  # Another member's account that a family manager reaches through the
  # Family section, without an ownership or share of their own.
  def family_managed_by?(user)
    user.present? && user.family_manager? && user.family_id == family_id &&
      !owned_by?(user) && share_for(user).nil?
  end

  def shared?
    account_shares.any?
  end

  def permission_for(user)
    return :owner if owned_by?(user)
    return :full_control if family_managed_by?(user)

    share_for(user)&.permission&.to_sym
  end

  def share_with!(user, permission: "read_only", include_in_finances: true)
    account_shares.create!(user: user, permission: permission, include_in_finances: include_in_finances)
  end

  def unshare_with!(user)
    account_shares.where(user: user).destroy_all
  end

  def auto_share_with_family!
    # Guests get read_only, everyone else read_write. This mirrors
    # Family#auto_share_existing_accounts_with so a guest's permission on an
    # account is the same whether they joined before or after it was created.
    records = family.users.where(active: true).where.not(id: owner_id).pluck(:id, :role).map do |user_id, role|
      { account_id: id, user_id: user_id,
        permission: role == "guest" ? "read_only" : "read_write",
        include_in_finances: true, created_at: Time.current, updated_at: Time.current }
    end

    AccountShare.insert_all(records, unique_by: %i[account_id user_id]) if records.any?
  end

  private
    def share_for(user)
      return if user.nil?

      if account_shares.loaded?
        account_shares.find { |share| share.user_id == user.id }
      else
        account_shares.find_by(user_id: user.id)
      end
    end

    def normalize_financial_treatment
      # A mortgage is part of the user's finances; it is kept out of net worth
      # by its subtype, not by sitting outside the finances boundary.
      self.financial_treatment = "included" if cashflow_boundary? && mortgage_loan? && !defined?(@invalid_financial_treatment)
      self[:financial_treatment] = financial_treatment unless defined?(@invalid_financial_treatment)
    end


    def custom_logo_available?
      if Current.family&.id == family_id
        Current.family.account_custom_logo?(self)
      else
        custom_logo.attached?
      end
    end

    def cashflow_boundary_requires_report_exclusion
      return unless cashflow_boundary? && !exclude_from_reports?

      errors.add(:exclude_from_reports, :inclusion)
    end

    def financial_treatment_is_known
      return unless defined?(@invalid_financial_treatment)

      errors.add(:financial_treatment, :inclusion)
    end

    def normalize_managed_transfer_names
      transaction_ids = entries.where(entryable_type: "Transaction").select(:entryable_id)
      Transfer.where(inflow_transaction_id: transaction_ids)
        .or(Transfer.where(outflow_transaction_id: transaction_ids))
        .includes(inflow_transaction: { entry: :account }, outflow_transaction: { entry: :account })
        .find_each(&:normalize_managed_legs!)
      if managed_portfolio?
        transactions.where(kind: "investment_contribution").includes(:entry).find_each(&:save!)
      end
    end

    def reclassify_boundary_transfers
      transaction_ids = entries.where(entryable_type: "Transaction").select(:entryable_id)
      transfers = Transfer
        .where(inflow_transaction_id: transaction_ids)
        .or(Transfer.where(outflow_transaction_id: transaction_ids))
        .includes(inflow_transaction: { entry: :account }, outflow_transaction: { entry: :account })

      transfers.find_each do |transfer|
        source = transfer.from_account
        destination = transfer.to_account
        next unless source && destination

        transfer.reclassify_transactions!
      end
    end

    def invalidate_family_caches
      top_entry_id = entries.order(updated_at: :desc).limit(1).pluck(:id).first
      entries.where(id: top_entry_id).touch_all if top_entry_id
    end

    def assign_default_owner
      return if owner.present?

      if Current.user.present? && Current.user.family_id == family_id
        self.owner = Current.user
      else
        # `id` breaks ties on `created_at`. Two users of the same role can share
        # a timestamp (they are created in one transaction, or the column is
        # backfilled), and ordering on `created_at` alone leaves the winner to
        # the query plan — so the same family can get a different default owner
        # from one call to the next.
        self.owner =
          family&.users&.where(role: "admin")&.order(:created_at, :id)&.first ||
          family&.users&.where(role: "super_admin")&.order(:created_at, :id)&.first ||
          family&.users&.order(:created_at, :id)&.first
      end
    end

    def owner_belongs_to_family
      owner_user = User.lock.find_by(id: owner_id)
      return if owner_user&.family_id == family_id

      errors.add(:owner, :invalid, message: "must belong to the same family as the account")
    end

    def capture_account_statement_ids_to_move
      @statement_ids_to_move = account_statements.ids
    end

    def move_account_statements_to_inbox
      statement_ids = Array(@statement_ids_to_move).compact
      return if statement_ids.empty?

      # Bypass callbacks deliberately: the account was destroyed, so linked statements need a direct inbox move.
      AccountStatement.where(id: statement_ids).update_all(
        account_id: nil,
        review_status: "unmatched",
        match_confidence: nil,
        updated_at: Time.current
      )
    end

    def cleanup_transfers
      transaction_ids = entries.where(entryable_type: "Transaction").pluck(:entryable_id)

      transfers = Transfer.where(inflow_transaction_id: transaction_ids).or(Transfer.where(outflow_transaction_id: transaction_ids))
                         .includes(inflow_transaction: { entry: { account: :family } }, outflow_transaction: { entry: { account: :family } })

      Loan::ContractWrites.allow { transfers.find_each(&:destroy!) }
    end
end
