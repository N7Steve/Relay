class Loan < ApplicationRecord
  include Accountable

  # Structured interest terms: the rate periods the loan moves through, the
  # bonuses discounting them, and the revisions each review date froze. A loan
  # with none of them reads `interest_rate` and `variable_rate_schedule` as it
  # always has.
  has_many :rate_periods, -> { order(:starts_on) }, class_name: "Loan::RatePeriod", inverse_of: :loan, dependent: :destroy
  has_many :rate_bonuses, class_name: "Loan::RateBonus", inverse_of: :loan, dependent: :destroy
  has_many :rate_revisions, -> { order(:effective_on) }, class_name: "Loan::RateRevision", inverse_of: :loan, dependent: :destroy
  # Extra repayments and the borrower's choice for each: shorter term or lower
  # instalment. The schedule re-sizes from them.
  has_many :prepayments, -> { order(:paid_on, :created_at) }, class_name: "Loan::Prepayment", inverse_of: :loan, dependent: :destroy
  # The Agenda series that pays the instalment, owned by the loan: its amount
  # for every occurrence is the schedule's, never a figure typed in Agenda.
  has_one :instalment_series, class_name: "ScheduledPayment", inverse_of: :loan, dependent: :nullify

  # How interest accrues between payments. "monthly" charges rate / 12 on the
  # balance each period, the convention schedules have always used. "daily"
  # charges each day at rate / 365 (366 in a leap year), as Spanish mortgage
  # deeds define it, which is what reproduces a lender's statement to the cent.
  INTEREST_ACCRUALS = %w[monthly daily].freeze

  SUBTYPES = {
    "mortgage" => { short: "Mortgage", long: "Mortgage" },
    "student" => { short: "Student Loan", long: "Student Loan" },
    "auto" => { short: "Auto Loan", long: "Auto Loan" },
    "home_equity" => { short: "Home Equity", long: "Home Equity Loan" },
    "line_of_credit" => { short: "Line of Credit", long: "Line of Credit" },
    "business" => { short: "Business Loan", long: "Business Loan" },
    "other" => { short: "Other Loan", long: "Other Loan" }
  }.freeze

  # Mortgages stay out of net worth (see Account.included_in_net_worth).
  MORTGAGE_SUBTYPE = "mortgage".freeze

  # The rate types the form offers. They are not the only ones a loan can
  # carry: PlaidAccount::Liabilities::MortgageProcessor writes Plaid's raw
  # `interest_rate.type` straight through ("arm", among others), and a loan
  # whose rate can move is variable whatever the provider's word for it.
  # So the predicates below read the column as: "fixed" is fixed, any other
  # non-blank value is variable, and blank says nothing -- such a loan is
  # not amortizable and gets what it got before schedules existed: no
  # schedule, no tab. VARIABLE_RATE_TYPES is the form's vocabulary only,
  # for the rate-change editor to know which of its options to open for.
  FIXED_RATE_TYPE = "fixed".freeze
  VARIABLE_RATE_TYPES = %w[variable adjustable].freeze

  # An annual percentage, matching the bound the rate-change input declares.
  MAX_INTEREST_RATE = 100

  validates :subtype, inclusion: { in: SUBTYPES.keys }, allow_blank: true
  # The form caps the date picker at today; this is the same bound where a
  # crafted request cannot skip it. A loan drawn down in the future has no
  # history to chart and would schedule a first payment months away while
  # charging a month's interest for the gap.
  validates :start_date, comparison: { less_than_or_equal_to: -> { Date.current } }, allow_nil: true

  # What the borrower put in up front. Not part of the amortisation -- the loan
  # amortises what was actually lent -- but it is what makes leverage readable:
  # a 20,000 deposit against an 80,000 loan is a different position from the
  # same loan against 5,000.
  validates :down_payment, numericality: { greater_than_or_equal_to: 0 }, allow_nil: true

  validates :interest_accrual, inclusion: { in: INTEREST_ACCRUALS }

  # The interest this loan posts depends on these. Changing them (or turning
  # posting on or off) recalculates the account, so the posted entries and the
  # balance follow straight away rather than at the next sync.
  INTEREST_LEDGER_INPUTS = %w[interest_tracking interest_accrual interest_rate rate_type term_months start_date
                              initial_balance variable_rate_schedule].freeze
  after_update_commit :resync_interest_ledger, if: :interest_ledger_inputs_changed?
  # Posting interest needs payment dates to post it on.
  validate :interest_tracking_requires_terms

  validates :insurance_rate, numericality: { greater_than_or_equal_to: 0 }, allow_nil: true
  # The form's "None" option submits an empty string, which means no type
  # recorded (read as decreasing). Stored as NULL: the column's check
  # constraint admits NULL but not '', so allowing blank here would only move
  # the rejection from a validation error to a database error.
  normalizes :insurance_rate_type, with: ->(value) { value.presence }
  validates :insurance_rate_type, inclusion: { in: Loan::Insurance::RATE_TYPES }, allow_nil: true

  # How much was borrowed for every unit the borrower put in. Nil without a
  # down payment recorded: a loan with no deposit is not infinitely leveraged,
  # it is a loan whose leverage nobody has told us.
  LEVERAGE_BANDS = {
    conservative: 0..4,
    moderate: 4..8,
    high: 8..
  }.freeze

  # The contracted repayment, for a loan that has exactly one.
  #
  # Deliberately still nil for a variable loan even though it now has a
  # schedule: such a loan does not HAVE a single monthly payment, and quoting
  # the one it opened with would be a stale figure presented as a current one.
  # Answering it properly means re-amortising today's balance at today's rate,
  # which needs the projection this engine does not yet carry.
  def monthly_payment
    return nil if term_months.nil? || interest_rate.nil? || rate_type.nil? || rate_type != FIXED_RATE_TYPE
    # Non-positive, not just zero: `amortizable?` rejects both, so anything that
    # slips past here would fall through to a nil schedule instead of a payment.
    return Money.new(0, account.currency) if original_balance.amount <= 0 || term_months <= 0

    amortization_schedule&.periodic_payment
  end

  # A loan can be amortised once we know what was borrowed, at what rate, and
  # over how long.
  #
  # Variable loans are included. They were excluded while a schedule could only
  # be built off a single rate -- "a schedule built off today's rate would be
  # fiction" -- but the schedule now re-amortises at each recorded rate change,
  # so the objection no longer holds. A variable loan with no changes recorded
  # yet simply runs at its base rate, which is what it is actually doing.
  def mortgage?
    subtype == MORTGAGE_SUBTYPE
  end

  def amortizable?
    # `account` first: original_balance reads through it, and a Loan can exist
    # without one (Loan.new in a form, a fixture built in isolation). #2984's
    # `rate_type == "fixed"` guard happened to short-circuit before that read;
    # widening the rate types removed the accident, so the requirement is
    # stated rather than relied upon.
    # A structured loan takes its rates from its periods, so it needs neither
    # column to be amortised.
    account.present? &&
      (structured_rate? || (rate_type.present? && interest_rate.present?)) &&
      term_months.to_i.positive? &&
      term_months.to_i <= Loan::Simulator::MAX_PERIODS &&
      original_balance.amount.positive?
  end

  private def interest_ledger_inputs_changed?
    changed = saved_changes.keys & INTEREST_LEDGER_INPUTS
    changed.include?("interest_tracking") || (interest_tracking? && changed.any?)
  end

  private def resync_interest_ledger
    account&.sync_later
  end

  private def interest_tracking_requires_terms
    return unless interest_tracking?

    errors.add(:interest_tracking, :requires_terms) if start_date.blank? || term_months.to_i <= 0
  end

  private def rate_changes_must_be_parseable
    Array(invalid_rate_changes).each do |row|
      errors.add(:base, I18n.t("activerecord.errors.models.loan.invalid_rate_change"))
      break
    end
  end

  private def rate_changes_must_not_precede_origination
    errors.add(:base, :rate_change_before_origination) if rate_changes_precede_origination?
  end

  private def rate_changes_precede_origination?
    return false unless variable_rate_type?
    rate_changes = variable_rates
    return false if rate_changes.empty?

    loan_origination_date = start_date
    unless loan_origination_date.present?
      # Do not call `account` here. Loan validations can run before a separate
      # Account is attached; caching that missing has_one result leaves the
      # later persisted Loan unable to see its Account through the association.
      loan_account = association(:account).target || association(:account).scope.first
      return false unless loan_account

      loan_origination_date = loan_account.first_valuation&.date || loan_account.opening_anchor_date
    end

    loan_origination_date.present? && rate_changes.any? { |date, _rate| date < loan_origination_date }
  end

  # Whether this loan's rate can move over its life. The one place the answer
  # is defined -- callers must not compare rate_type to a string. Anything
  # non-blank that is not "fixed" counts, so a provider's own vocabulary is
  # variable rather than unknown (see the constants above).
  def variable_rate_type?
    rate_type.present? && rate_type != FIXED_RATE_TYPE
  end

  # Recorded rate changes as [Date, BigDecimal] pairs, oldest first. The one
  # place the column is parsed: RateResolver and the form rows read these
  # pairs rather than the raw JSON, so every reader agrees on what a row means.
  def variable_rates
    (variable_rate_schedule || {})
      .map { |date, rate| [ Date.iso8601(date.to_s), BigDecimal(rate.to_s) ] }
      .sort_by(&:first)
  end

  # The rate in force on a given date: the latest change effective on or before
  # it, falling back to the loan's own rate before any change applies. One
  # implementation of that lookup, RateResolver's, so the Overview tab and the
  # schedule cannot disagree about which rate a date carries.
  def current_variable_rate(as_of = Date.current)
    RateResolver.for(self).accrual_rate_for(as_of)
  end

  # Rows the form submitted that could not be parsed. Kept so the save can be
  # rejected and the form re-rendered with what the user actually typed --
  # dropping them silently loses a typo'd row between submit and redisplay,
  # and the user is never told which one went.
  attr_reader :invalid_rate_changes

  validate :rate_changes_must_be_parseable
  validate :rate_changes_must_not_precede_origination

  # Assembles variable_rate_schedule from the form's rows.
  #
  # Keyed by effective date, so re-entering a date replaces that row rather
  # than adding a second one for the same day -- two rates in force on one date
  # is not a state the schedule can represent, and silently keeping both would
  # make which one wins depend on hash ordering.
  #
  # A submission from the form always carries its hidden sentinel, a bare
  # `rate_changes[]` with no value. Rack parses that as "" and strong
  # parameters drop it, so what arrives here when the user removed every row
  # is an empty array -- which correctly clears the schedule. Absent the
  # sentinel, removing the last row would send no `rate_changes` key at all,
  # nested assignment would never call this, and the removed rows would stay
  # persisted. Blank rows that do reach this method (a row the user added and
  # left empty) are skipped for the same reason.
  def rate_changes=(rows)
    invalid = []

    parsed = Array(rows).each_with_object({}) do |row, acc|
      next unless row.respond_to?(:[]) && !row.is_a?(String)

      date = row[:effective_date].presence || row["effective_date"].presence
      rate = row[:rate].presence || row["rate"].presence
      next if date.blank? && rate.blank?

      begin
        raise ArgumentError, "incomplete" if date.blank? || rate.blank?

        # The form's own input already declares `min="0" max="100"`, so this is
        # the same contract enforced where a crafted PATCH cannot skip it. A
        # negative or absurd rate parses perfectly well and then produces a
        # schedule nobody can act on, which is worse than a rejected row.
        parsed_rate = BigDecimal(rate.to_s)
        unless parsed_rate.finite? && parsed_rate >= 0 && parsed_rate <= MAX_INTEREST_RATE
          raise ArgumentError, "rate out of range"
        end

        # ISO 8601 only, as variable_rates reads it back. Date.parse would
        # accept "1" as the first of the current month.
        acc[Date.iso8601(date.to_s).iso8601] = parsed_rate.to_s("F")
      rescue ArgumentError, TypeError, Date::Error, FloatDomainError
        invalid << { effective_date: date.to_s, rate: rate.to_s }
      end
    end

    @invalid_rate_changes = invalid
    self.variable_rate_schedule = parsed
  end

  # The form reaches this record through Account's nested attributes, which
  # validate it only when it has changes. Resubmitting the stored rows plus a
  # typo'd one leaves `variable_rate_schedule` equal to its stored value, so
  # without this the account saved, the typo'd row vanished, and the
  # validation above only fired when some other field happened to change.
  #
  # Autosave asks this on every save of the parent Account. The origination
  # check can load the Account and its first valuation, but only for a variable
  # loan that has recorded rate changes and no start date; every other loan
  # answers from its own attributes.
  def changed_for_autosave?
    super || invalid_rate_changes.present? || rate_changes_precede_origination?
  end

  # Form rows, in a shape the form can render without parsing anything.
  #
  # Rendered for every rate type, including fixed: switching a loan to fixed
  # leaves its recorded changes in the column, `current_variable_rate` ignores
  # them, and the form hides and disables the section. They are retained rather
  # than deleted so switching back reveals them, and a save then resubmits them
  # instead of the sentinel alone, which would clear them.
  #
  # Invalid rows come back too, so a rejected save redisplays what was typed.
  def rate_change_rows
    variable_rates.map { |date, rate| { effective_date: date.iso8601, rate: rate.to_s("F") } } +
      Array(invalid_rate_changes)
  end

  def amortization_schedule
    @amortization_schedule ||= AmortizationSchedule.for(self)
  end

  # The columns AmortizationSchedule.for reads from the loan itself. Assigning
  # any of them drops the memoised schedule, as reload does, so a read after the
  # change answers with the new terms rather than the ones it was built from.
  SCHEDULE_INPUTS = %i[interest_rate term_months rate_type start_date variable_rate_schedule interest_accrual].freeze

  SCHEDULE_INPUTS.each do |input|
    define_method(:"#{input}=") do |value|
      @amortization_schedule = nil
      @insurance = nil
      super(value)
    end
  end

  # The premium is charged against the schedule, so it goes stale for both its
  # own inputs and the schedule's.
  INSURANCE_INPUTS = %i[insurance_rate insurance_rate_type].freeze

  INSURANCE_INPUTS.each do |input|
    define_method(:"#{input}=") do |value|
      @insurance = nil
      super(value)
    end
  end

  def reload(*)
    @amortization_schedule = nil
    @insurance = nil
    @rate_reviewer = nil
    @structured_rate = nil
    super
  end

  # Whether the rate comes from structured periods rather than from
  # `interest_rate` and the recorded changes. Read through the association so a
  # form-built period counts before it is saved.
  #
  # Memoised: the simulator asks through RateResolver on every period, and an
  # unloaded association would query each time. `reload` clears it.
  def structured_rate?
    return rate_periods.any? if rate_periods.loaded? || rate_periods.target.any?
    return @structured_rate unless @structured_rate.nil?

    @structured_rate = new_record? ? false : rate_periods.exists?
  end

  def daily_accrual?
    interest_accrual == "daily"
  end

  # A loan that posts its interest is a closed contract: its account only
  # takes the loan's own movements. See Loan::ContractWrites.
  def contract_managed?
    interest_tracking?
  end

  # Hands an existing Agenda transfer series to the loan, or creates one from
  # `source_account`. From then on its amount is the schedule's and the loan
  # account accepts its instalments; its history is kept as it is.
  def adopt_instalment_series!(scheduled_payment: nil, source_account: nil, title: nil)
    transaction do
      series = scheduled_payment || build_instalment_series_from(source_account, title)
      series.loan = self
      series.save!
      account.update!(enable_transfer_matcher: false)
      sync_scheduled_payments!
      series
    end
  end

  # Movements on the account that the contract does not account for: left
  # over from before the loan was managed, or written around it. The loan's
  # page lists them so they can be removed.
  def foreign_entries
    return Entry.none unless account

    linked = ScheduledPaymentEntry.where(entry_id: account.entries.select(:id)).pluck(:entry_id) +
      ScheduledPaymentEntry.where(transfer_entry_id: account.entries.select(:id)).pluck(:transfer_entry_id) +
      prepayments.where.not(entry_id: nil).pluck(:entry_id)
    account.entries.where("entries.source IS DISTINCT FROM ?", Loan::InterestLedger::SOURCE)
      .where.not(id: linked.compact)
      .where.not(id: account.entries.joins("INNER JOIN valuations ON valuations.id = entries.entryable_id")
                                   .where(entryable_type: "Valuation", valuations: { kind: "opening_anchor" }).select(:id))
      .order(:date)
  end

  # The account the instalment is paid from: the one the loan's own Agenda
  # series draws on, or else the source of the latest transfer into the loan.
  # Lets a shared household account show the mortgage it pays.
  def paying_account
    return instalment_series.account if instalment_series
    return nil unless account

    Transfer.joins(inflow_transaction: :entry)
            .where(entries: { account_id: account.id })
            .order("entries.date DESC")
            .first&.outflow_transaction&.entry&.account
  end

  # The terms changed (a period, a bonus, an index value, a revision): record
  # any revision now due, bring the Agenda instalment along and recalculate the
  # account so the posted interest follows. `recalculate_from` is set when a
  # period changed: its calculated revisions from that date are recorded again
  # from the corrected terms. Confirmed revisions are never touched.
  def terms_changed!(recalculate_from: nil)
    reload
    rate_reviewer.prune!(from: recalculate_from)
    rate_reviewer.record_due!
    sync_scheduled_payments!
    account.sync_later
  end

  # Active monthly transfer series into this loan's account that could be
  # adopted as its instalment.
  def instalment_series_candidates
    return ScheduledPayment.none unless account

    ScheduledPayment.active.transfer.monthly.where(target_account_id: account.id, loan_id: nil)
  end

  # The simulator's name for this loan's accrual convention.
  def day_count
    daily_accrual? ? :actual_365 : :monthly
  end

  def rate_reviewer
    @rate_reviewer ||= RateReviewer.new(self)
  end

  # Recorded prepayments as the simulator takes them.
  def prepayment_events
    prepayments.map(&:to_event)
  end

  # The revision in force today, or nil for a loan without rate periods.
  def current_rate_revision(as_of = Date.current)
    structured_rate? ? rate_reviewer.revision_on(as_of, as_of: as_of) : nil
  end

  # Contractual payment dates: one a month from origination, for the term.
  def payment_dates
    origin = origination_date
    return [] if origin.nil? || term_months.to_i <= 0 || term_months.to_i > Loan::Simulator::MAX_PERIODS

    (1..term_months.to_i).map { |number| origin >> number }
  end

  # The date of the last contractual payment.
  def maturity_date
    origin = origination_date
    origin && term_months.to_i.positive? ? origin >> term_months.to_i : nil
  end

  # The contractual instalment falling in the month of `date`, from the
  # schedule: on a structured loan, sized at every recorded revision and at
  # the projected ones. Read by month, as the schedule reconciles real
  # payments, so an Agenda series a day off the contractual date still finds
  # it. Nil without a schedule or a payment that month.
  def payment_due_on(date)
    amortization_schedule&.payment_for(date)&.payment
  end

  # Keeps the Agenda transfers that pay this loan at the instalment due on
  # their next occurrence, so a revision reaches the cash forecast and the
  # generated transfer without the borrower re-typing the new figure. Past
  # occurrences are never touched. Returns the payments changed.
  #
  # Only the monthly series that pays the instalment: one whose amount is
  # within INSTALMENT_SERIES_TOLERANCE of an instalment due around its next
  # date. A yearly extra-repayment transfer into the same loan is left alone.
  # Nothing moves while a revision is waiting for its index value.
  #
  # The series the loan owns also ends with the schedule's last payment, so a
  # loan paid off early (or one whose term changes) is not paid beyond it.
  INSTALMENT_SERIES_TOLERANCE = BigDecimal("0.4")

  def sync_scheduled_payments!(as_of: Date.current)
    return [] unless account && (structured_rate? || instalment_series)

    gap = structured_rate? ? rate_reviewer.first_index_gap(as_of: as_of) : nil
    ended = instalment_series && sync_instalment_series_end!(gap)

    series = if instalment_series
      [ instalment_series ]
    else
      ScheduledPayment.active.transfer.monthly.where(target_account_id: account.id, currency: account.currency)
    end
    changed = series.filter_map do |scheduled|
      # An instalment whose period runs at a rate not known yet keeps its
      # amount until the index value arrives.
      next if gap && gap < scheduled.next_run_date

      due = instalment_with_premium(scheduled.next_run_date)
      next if due.nil? || (scheduled.amount - due).abs < BigDecimal("0.01")
      next unless scheduled.loan_id == id || instalment_series?(scheduled)

      scheduled.update!(amount: due)
      scheduled
    end
    ended ? changed | [ instalment_series ] : changed
  end

  # The instalment due in the month of `date`, plus any premium charged
  # alongside it, as one transfer pays both.
  def instalment_with_premium(date)
    payment = amortization_schedule&.payment_for(date)
    return nil if payment.nil?

    payment.payment.amount + (insurance&.premium_for(payment.number)&.amount || 0)
  end

  private def build_instalment_series_from(source_account, title)
    raise ArgumentError, "source account required" if source_account.nil?

    first_date = payment_dates.find { |date| date > Date.current } || Date.current
    ScheduledPayment.new(
      family: account.family, account: source_account, target_account: account, payment_type: "transfer",
      title: title.presence || I18n.t("loans.instalment_series.default_title", account: account.name),
      amount: instalment_with_premium(first_date) || 0, currency: account.currency, frequency: "monthly",
      start_date: first_date, next_run_date: first_date, auto_confirm: true
    )
  end

  # Ends the owned series with the schedule's last payment, completes it once
  # there is nothing left to pay and reopens it when a removed prepayment or a
  # longer term brings payments back. While an index value is missing before
  # the payoff the payoff is not known, so only the contract's maturity caps it.
  # Returns whether the series changed.
  private def sync_instalment_series_end!(gap)
    # A prepayment of everything owed on a payment date leaves a last row of zero.
    payoff = amortization_schedule&.payments&.rindex { |payment| payment.payment.positive? }
    return false if payoff.nil?

    payoff = amortization_schedule.payments[payoff].date

    series = instalment_series
    payoff = [ series.end_date, maturity_date ].compact.max if gap && gap < payoff
    # Read by month, as the instalments are: the series may run on another day.
    last = Date.new(payoff.year, payoff.month, [ series.frequency_day || payoff.day, payoff.end_of_month.day ].min)
    status = if series.next_run_date > last
      series.paused? ? "paused" : "completed"
    else
      series.completed? ? "active" : series.status
    end

    series.scheduled_payment_entries.pending.where("scheduled_date > ?", last).destroy_all
    series.update!(end_date: [ last, series.start_date ].max, status: status)
    series.saved_changes?
  end

  private def instalment_series?(scheduled)
    [ scheduled.next_run_date, scheduled.next_run_date << 1 ].any? do |date|
      due = instalment_with_premium(date)
      due&.positive? && (scheduled.amount - due).abs <= due * INSTALMENT_SERIES_TOLERANCE
    end
  end

  # Interest posted to the account so far, and the principal those payments
  # repaid: what the borrower has actually put into the loan, split. Nil when
  # the loan does not post its interest.
  def repayment_split(as_of: Date.current)
    return nil unless interest_tracking?

    interest = account.entries.where(source: Loan::InterestLedger::SOURCE).where(date: ..as_of).sum(:amount)
    principal_repaid = original_balance.amount - (account.balance || 0)
    {
      interest: Money.new(interest, account.currency),
      principal: Money.new(principal_repaid, account.currency),
      paid: Money.new(principal_repaid + interest, account.currency)
    }
  end

  # The insurance policy charged alongside this loan's instalments, or nil when
  # no premium is recorded. Read #total_insurance for a figure that is always
  # money.
  def insurance
    @insurance ||= Loan::Insurance.for(self)
  end

  def total_insurance
    insurance&.total || Money.new(0, account.currency)
  end

  # Everything the loan costs the borrower: what the schedule has them repay
  # (principal and interest, the Schedule tab's own "Total Cost") plus the
  # premium charged alongside. Read off the schedule rather than re-added from
  # its parts, so with no premium the two figures are the same figure. Nil when
  # there is no schedule to read an interest figure from, because a cost
  # without interest in it would understate the loan rather than decline to
  # answer.
  def total_cost
    schedule = amortization_schedule
    return nil if schedule.nil?

    schedule.total_paid + total_insurance
  end

  # How far into the term the loan is, measured from origination rather than
  # from `start_date` alone: a loan drawn down before the account tracking it
  # was created has no start_date, and #origination_date already answers that
  # from the account's first valuation.
  #
  # A month counts once it has been served in full, so a loan originated on the
  # 15th is one month in on the 15th of the next month, not on the 1st. Clamped
  # to the term: a loan running past its last payment is finished, not further
  # in than it can be.
  def months_elapsed(as_of: Date.current)
    origin = origination_date
    return 0 if origin.nil? || term_months.nil? || as_of < origin

    months = (as_of.year * 12 + as_of.month) - (origin.year * 12 + origin.month)
    months -= 1 if origin + months.months > as_of

    months.clamp(0, term_months)
  end

  def remaining_months(as_of: Date.current)
    return nil if term_months.nil?

    [ term_months - months_elapsed(as_of: as_of), 0 ].max
  end

  def finished?(as_of: Date.current)
    return nil if term_months.nil?

    months_elapsed(as_of: as_of) >= term_months
  end

  # What is still owed after a given scheduled payment, read off the schedule
  # rather than re-derived, so it cannot drift from the table beside it.
  def remaining_balance_at(payment_number)
    return nil unless payment_number&.positive?

    amortization_schedule&.payments&.dig(payment_number - 1)&.ending_balance
  end

  # One instalment, split into what it repays, what it costs and what it
  # insures, with each part as a share of the whole. Defaults to the payment
  # the loan is on as of `as_of`, which the caller supplies so the instalment
  # agrees with every other figure it shows for that date.
  #
  # The ratios are for a progress bar, so they are floats summing to 1 rather
  # than money. A zero payment -- an interest-free loan repaid in full by its
  # opening instalment -- gives zeroes rather than a division by zero.
  def payment_breakdown(payment_number: nil, as_of: Date.current)
    schedule = amortization_schedule
    return nil if schedule.nil?

    if payment_number.nil?
      # A finished loan is on no instalment; the clamp below would otherwise
      # answer with the final, already-paid one as though it were current. The
      # same holds once a schedule that rounding cleared early has run out,
      # though the term has not.
      elapsed = months_elapsed(as_of: as_of)
      return nil if elapsed >= term_months || elapsed >= schedule.payments.size

      payment_number = elapsed + 1
    end

    payment = schedule.payments[payment_number.clamp(1, schedule.payments.size) - 1]
    return nil if payment.nil?

    premium = insurance&.premium_for(payment.number)&.amount || Money.new(0, account.currency)
    total = payment.principal + payment.interest + premium

    {
      number: payment.number,
      date: payment.date,
      principal: payment.principal,
      interest: payment.interest,
      insurance: premium,
      total: total,
      ratios: payment_ratios(payment, premium, total)
    }
  end

  # How much of what was borrowed has been repaid, as a fraction, measured
  # against the account's current balance rather than the schedule: the
  # schedule says what was promised, the balance says what happened.
  def balance_paid_ratio
    borrowed = original_balance.amount
    return nil unless borrowed.positive?

    balance = account&.balance
    return nil if balance.nil?

    (1 - balance.abs.fdiv(borrowed)).clamp(0.0, 1.0)
  end

  # Segments for the repayment ring, in the shape the shared donut-chart
  # controller takes. Nil when the paydown cannot be computed, which is the
  # view's cue to leave the ring out rather than draw an empty one.
  def to_donut_segments
    ratio = balance_paid_ratio
    return nil if ratio.nil?

    [
      { color: "var(--color-success)", amount: ratio, id: "paid" },
      { color: "var(--budget-unused-fill)", amount: 1 - ratio, id: "unused" }
    ]
  end

  # The same segments as JSON, which is what the shared donut-chart controller
  # reads. Mirrors Budget#to_donut_segments_json so the two ring call sites
  # hand the controller the same shape.
  def to_donut_segments_json
    to_donut_segments&.to_json
  end

  # Nil for a negative opening balance too: imports can record one, and it is
  # no amount borrowed to measure a deposit against.
  def initial_leverage_ratio
    return nil unless down_payment&.positive?

    borrowed = original_balance.amount
    return nil unless borrowed.positive?

    borrowed.fdiv(down_payment)
  end

  def leverage_band
    ratio = initial_leverage_ratio
    return nil if ratio.nil?

    LEVERAGE_BANDS.find { |_band, range| range.cover?(ratio) }&.first
  end

  # Where the loan is heading from today's balance. Not memoised: `as_of`
  # makes each call a different question.
  def payoff_projection(as_of: Date.current)
    PayoffProjection.new(self, as_of: as_of)
  end

  # The date the loan was drawn down. Recorded explicitly when the borrower
  # knows it -- a loan is often drawn down before the account tracking it is
  # created -- and otherwise taken from the account's first valuation (the
  # opening balance), falling back to the opening anchor.
  def origination_date
    start_date || account.first_valuation&.date || account.opening_anchor_date
  end

  # What the loan was written for, which is not always what the account has
  # been seen holding.
  #
  # `initial_balance` is the recorded contractual principal. The account form
  # writes it beside the opening valuation, so for anything created here the
  # two agree. Plaid's student-loan
  # import writes `origination_principal_amount` into it, and there they can
  # disagree by the whole of the repayment history: a loan imported after
  # years of payments has a first tracked valuation part way down the curve,
  # not the amount borrowed.
  #
  # Every figure measured against what was borrowed reads this: the schedule's
  # principal, the insurance base, how much has been repaid, and the leverage
  # against the deposit. Taking the first valuation instead understated all of
  # them, for the whole life of the loan, and the wrong principal was
  # amortised from the real origination date -- so the error was spread across
  # the loan's actual history rather than being visibly recent.
  #
  # Falls back to the first tracked valuation when no principal was recorded,
  # which is every loan whose import does not send one. Non-positive counts as
  # unrecorded: an import can write a zero or a negative, and neither is an
  # amount borrowed.
  def original_balance
    recorded_principal = initial_balance
    return Money.new(recorded_principal, account.currency) if recorded_principal&.positive?

    Money.new(account.first_valuation_amount, account.currency)
  end

  private def payment_ratios(payment, premium, total)
    return { principal: 0.0, interest: 0.0, insurance: 0.0 } unless total.amount.positive?

    whole = total.amount.to_f

    {
      principal: payment.principal.amount.to_f / whole,
      interest: payment.interest.amount.to_f / whole,
      insurance: premium.amount.to_f / whole
    }
  end

  class << self
    def color
      "#D444F1"
    end

    def icon
      "hand-coins"
    end

    def classification
      "liability"
    end
  end
end
