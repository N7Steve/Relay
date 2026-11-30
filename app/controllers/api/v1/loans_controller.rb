# frozen_string_literal: true

# Read-only view of the loans the user can read: the debt, the instalment in
# force, how the rate is built and the amortization schedule. Every figure is
# read off the loan's own engine (schedule, rate reviewer, payoff projection),
# as the web loan page does, for one reference date per request so the parts
# of a response agree with each other.
#
# `scenario` is the web Scenarios tab as an endpoint: a stateless what-if
# (index shift, change of terms, extra repayment) computed by Loan::Scenario
# and never saved.
class Api::V1::LoansController < Api::V1::BaseController
  SCENARIO_DECIMALS = %i[index_shift change_rate change_spread change_cost prepayment_amount prepayment_fee].freeze
  SCENARIO_DATES = %i[change_on prepayment_on].freeze
  SCENARIO_FIELDS = (SCENARIO_DECIMALS + SCENARIO_DATES + %i[change_kind prepayment_mode keep_bonuses]).freeze

  # The loan's own terms, as the classic loan form edits them (LoansController).
  TERM_DECIMALS = %i[initial_balance interest_rate down_payment insurance_rate].freeze
  TERM_DATES = %i[start_date].freeze
  TERM_STRINGS = %i[subtype rate_type interest_accrual insurance_rate_type].freeze

  before_action :ensure_read_scope
  before_action :ensure_write_scope, only: %i[create update]
  before_action :set_loan_account, only: %i[show scenario update payoff_chart interest_entries]
  before_action -> { api_access.require_account!(@account, :write) }, only: :update

  def index
    @as_of = Date.current
    @accounts = loan_accounts.alphabetically.to_a

    render :index
  end

  def show
    @can_edit = @account.permission_for(current_resource_owner).in?(%i[owner full_control])

    render :show
  end

  # A new loan account with its terms, as the classic "new loan" form: the
  # current debt opens the account and the terms describe the contract.
  def create
    details = account_details
    opening_date = details.delete(:opening_balance_date) || (Date.current - 2.years)
    Account.transaction do
      @account = current_resource_owner.family.accounts.create_and_sync(
        details.merge(accountable_type: "Loan", accountable_attributes: loan_terms, owner: current_resource_owner),
        opening_balance_date: opening_date
      )
      @account.lock_saved_attributes!
    end
    @as_of = Date.current
    @viewer = current_resource_owner
    @loan = @account.loan
    @can_edit = true

    render :show, status: :created
  rescue ActiveRecord::RecordInvalid => e
    render_record_errors(e.record)
  end

  # Changes the loan's terms (and its name). Terms that move the posted
  # interest resync the account on their own (Loan#resync_interest_ledger);
  # the revisions due and the Agenda instalment follow here.
  def update
    attributes = { accountable_attributes: loan_terms }
    attributes[:name] = params.dig(:loan, :name).to_s.strip if params[:loan]&.key?(:name)

    saved = Account.transaction do
      raise ActiveRecord::Rollback unless @account.update(attributes)

      @account.lock_saved_attributes!
      true
    end
    return render_record_errors(@account) unless saved

    @loan = @account.loan
    @loan.terms_changed! if @loan.structured_rate? || @loan.instalment_series
    @can_edit = true

    render :show
  end

  # The balance chart's series: the recorded debt, the original contract and
  # where today's debt is heading, over one of the chart's periods.
  def payoff_chart
    period_key = params[:period].presence
    if period_key && !Loan::PayoffChart::WINDOW_KEYS.include?(period_key)
      return render_validation_error("period must be one of #{Loan::PayoffChart::WINDOW_KEYS.join(', ')}")
    end

    payload = Loan::PayoffChart.new(@loan, as_of: @as_of, period: period_key && Period.from_key(period_key)).payload
    render_json({ periods: Loan::PayoffChart::WINDOW_KEYS, period: period_key || "all_time", chart: payload&.except(:labels, :aria_description, :locale) })
  end

  # The interest the loan posted to its account, newest first, each with how
  # it was worked out (Loan::InterestLedger): the read-only entry detail.
  def interest_entries
    entries = @account.entries.where(source: Loan::InterestLedger::SOURCE, entryable_type: "Transaction")
                      .includes(:entryable).order(date: :desc)
    render_json({
      currency: @account.currency,
      interest_entries: entries.map { |entry| interest_entry_json(entry) }
    })
  end

  def scenario
    @scenario = Loan::Scenario.new(loan: @loan, as_of: @as_of, **scenario_params)

    unless @scenario.applicable?
      return render_validation_error("This loan cannot be simulated: it has no complete terms (principal, rate and term)")
    end

    if @scenario.changes_anything? && !@scenario.valid?
      return render_json({
        error: "validation_failed",
        message: @scenario.errors.full_messages.to_sentence,
        errors: @scenario.errors.full_messages
      }, status: :unprocessable_entity)
    end

    render :scenario
  end

  private

    def ensure_read_scope
      authorize_scope!(:read)
    end

    def ensure_write_scope
      authorize_scope!(:write)
    end

    def render_record_errors(record)
      messages = record.errors.full_messages
      render_json({ error: "validation_failed", message: messages.to_sentence, errors: messages }, status: :unprocessable_entity)
    end

    def account_details
      raw = params.require(:loan).permit(:name, :balance, :currency, :institution_name, :opening_balance_date).to_h.symbolize_keys.compact_blank
      raw[:balance] = Api::Input.decimal(raw[:balance], name: :balance) if raw.key?(:balance)
      raw[:balance] ||= 0
      raw[:currency] ||= current_resource_owner.family.currency
      raw[:opening_balance_date] = Api::Input.date(raw[:opening_balance_date], name: :opening_balance_date) if raw.key?(:opening_balance_date)
      raw
    end

    # The loan's terms from `loan`, typed strictly; a blank value clears the
    # field. `rate_changes` (rows of effective_date and rate) replaces the
    # recorded rate changes of a loan without rate periods.
    def loan_terms
      raw = params.require(:loan).permit(*(TERM_DECIMALS + TERM_DATES + TERM_STRINGS), :term_months, :interest_tracking,
                                         rate_changes: %i[effective_date rate]).to_h.symbolize_keys
      raw.each_with_object({}) do |(key, value), terms|
        terms[key] = case key
        when :rate_changes then Array(value).map { |row| row.to_h.symbolize_keys }
        when :interest_tracking then ActiveModel::Type::Boolean.new.cast(value) == true
        else
          if value.blank? then nil
          elsif key.in?(TERM_DECIMALS) then Api::Input.decimal(value, name: key)
          elsif key.in?(TERM_DATES) then Api::Input.date(value, name: key)
          elsif key == :term_months
            raise Api::Input::Invalid, "term_months must be an integer" unless value.to_s.match?(/\A\d+\z/)
            value.to_i
          else value.to_s
          end
        end
      end
    end

    def interest_entry_json(entry)
      detail = entry.entryable.extra.to_h["loan_interest"] || {}
      {
        id: entry.id,
        date: entry.date.iso8601,
        name: entry.name,
        amount: entry.amount_money.as_json,
        from: detail["from"],
        to: detail["to"],
        days: detail["days"],
        average_balance: detail["average_balance"]&.to_s,
        rates: Array(detail["rates"]).map { |from, rate| { from: from.to_s, rate: rate.to_s } },
        accrual: detail["accrual"]
      }
    end

    def set_loan_account
      raise ActiveRecord::RecordNotFound, "Loan not found" unless valid_uuid?(params[:id])

      @as_of = Date.current
      @viewer = current_resource_owner
      @account = loan_accounts.find(params[:id])
      @loan = @account.loan
    end

    # The same accounts GET /accounts lists, narrowed to loans.
    def loan_accounts
      current_resource_owner.family.accounts
                            .accessible_by(current_resource_owner)
                            .visible
                            .where(accountable_type: "Loan")
                            .includes(:accountable, account_providers: :provider)
                            .with_attached_logo.with_attached_custom_logo
    end

    # Query parameters, typed strictly: a value that does not parse is a 422
    # rather than the silent nil/zero ActiveModel casting would give.
    def scenario_params
      params.permit(*SCENARIO_FIELDS).to_h.symbolize_keys.compact_blank.each_with_object({}) do |(key, value), attributes|
        attributes[key] = case key
        when *SCENARIO_DECIMALS then Api::Input.decimal(value, name: key)
        when *SCENARIO_DATES then Api::Input.date(value, name: key)
        when :keep_bonuses then ActiveModel::Type::Boolean.new.cast(value)
        else value.to_s
        end
      end
    end
end
