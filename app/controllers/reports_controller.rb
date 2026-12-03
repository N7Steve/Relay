class ReportsController < ApplicationController
  include Periodable

  # Allow API key authentication for exports (for Google Sheets integration)
  # Note: We run authentication_for_export which handles both session and API key auth
  skip_authentication only: :export_transactions
  before_action :authenticate_for_export, only: :export_transactions

  def index
    setup_report_data(show_flash: true)

    # Build reports sections for collapsible/reorderable UI
    @reports_sections = build_reports_sections

    @breadcrumbs = [ [ t("breadcrumbs.home"), root_path ], [ t("breadcrumbs.reports"), nil ] ]
  end

  def print
    setup_report_data(show_flash: false)

    render layout: "print"
  end

  def update_preferences
    if Current.user.update_reports_preferences(preferences_params)
      head :ok
    else
      head :unprocessable_entity
    end
  end

  def export_transactions
    @period_type = params[:period_type]&.to_sym || :monthly
    @start_date = parse_date_param(:start_date) || default_start_date
    @end_date = parse_date_param(:end_date) || default_end_date

    # Validate and fix date range if end_date is before start_date
    # Don't show flash message since we're returning CSV data
    validate_and_fix_date_range(show_flash: false)

    @period = Period.custom(start_date: @start_date, end_date: @end_date)

    # Build monthly breakdown data for export
    @export_data = build_monthly_breakdown_for_export

    respond_to do |format|
      format.csv do
        csv_data = generate_transactions_csv
        send_data csv_data,
                  filename: "transactions_breakdown_#{@start_date.strftime('%Y%m%d')}_to_#{@end_date.strftime('%Y%m%d')}.csv",
                  type: "text/csv"
      end
    end
  end

  def google_sheets_instructions
    # Re-build the params needed for the export URL
    base_params = {
      period_type: params[:period_type],
      start_date: params[:start_date],
      end_date: params[:end_date],
      sort_by: params[:sort_by],
      sort_direction: params[:sort_direction]
    }.compact

    # Build the full URL with the API key, if present
    @csv_url = export_transactions_reports_url(base_params.merge(format: :csv))
    @api_key_present = @csv_url.include?("api_key=")

    # This action will render `app/views/reports/google_sheets_instructions.html.erb`
    # It will render *inside* the modal frame.
  end

  def picker
    @period_type = params[:period_type]&.to_sym || :monthly
    @start_date = parse_date_param(:start_date) || Date.current.beginning_of_month
    render partial: "reports/period_picker", locals: {
      period_type: @period_type,
      start_date: @start_date
    }
  end

  private
    def setup_report_data(show_flash: false)
      @adjust_shared_expenses = params[:adjust_shared_expenses] == "1"
      @period_type = params[:period_type]&.to_sym || :monthly
      @start_date = parse_date_param(:start_date) || default_start_date
      @end_date = parse_date_param(:end_date) || default_end_date

      # Validate and fix date range if end_date is before start_date
      validate_and_fix_date_range(show_flash: show_flash)

      @period_nav = build_period_navigation

      # Build the period
      @period = Period.custom(start_date: @start_date, end_date: @end_date)
      @previous_period = build_previous_period

      # Get aggregated data
      @current_report_totals = report_activity.totals(period: @period)
      @previous_report_totals = report_activity.totals(period: @previous_period)

      # Calculate summary metrics
      @summary_metrics = build_summary_metrics

      # Build trend data (last 6 months)
      @trends_data = build_trends_data

      # Net worth metrics
      @net_worth_metrics = build_net_worth_metrics

      # Transactions breakdown
      @transactions = build_transactions_breakdown

      # Investment metrics
      @investment_metrics = build_investment_metrics if action_name == "print"

      # Roboadvisor metrics
      @roboadvisor_metrics = build_roboadvisor_metrics

      # Investment flows (contributions/withdrawals)
      @investment_flows = InvestmentFlowStatement.new(Current.family, user: Current.user).period_totals(period: @period)

      # Flags for view rendering
      @has_accounts = accessible_accounts.any?

      calculator = SharedExpensesCalculator.new(Current.family, accounts: Current.user.personal_finance_accounts, transactions: report_activity.cash_transactions)
      @shared_expenses = calculator.calculate_debt
      @adjusted_expenses = calculator.calculate_adjusted_expenses(@period)
      @summary_metrics[:adjusted_savings] = @summary_metrics[:current_income] - @adjusted_expenses
      @rent_income = calculator.calculate_rent_income(@period)
      previous_rent_income = calculator.calculate_rent_income(@previous_period)
      @summary_metrics[:rent_income] = @rent_income
      @summary_metrics[:rent_income_change] = calculate_percentage_change(previous_rent_income, @rent_income)
      @summary_metrics[:investment_return] = @current_report_totals.investment_return
      @summary_metrics[:previous_investment_return] = @previous_report_totals.investment_return

      # Market movements of managed portfolios, apart from income and expenses
      @valuations = build_valuations_breakdown

      # The user's part of each shared household account
      @household_reports = build_household_reports
    end

    def build_household_reports
      Current.user.accessible_accounts.visible.households
        .where(id: HouseholdMember.where(user_id: Current.user.id).select(:account_id))
        .includes(:household_members).order(:name, :id)
        .map { |account| account.household_report(period: @period) }
    end

    def report_activity
      @report_activity ||= Reports::Activity.new(Current.family, user: Current.user, accounts: Current.user.personal_finance_accounts)
    end

    def preferences_params
      prefs = params.require(:preferences)
      {}.tap do |permitted|
        permitted["reports_collapsed_sections"] = prefs[:reports_collapsed_sections].to_unsafe_h if prefs[:reports_collapsed_sections]
        permitted["reports_section_order"] = prefs[:reports_section_order] if prefs[:reports_section_order]
      end
    end

    def build_reports_sections
      all_sections = [
        {
          key: "net_worth",
          title: "reports.net_worth.title",
          partial: "reports/net_worth",
          locals: { net_worth_metrics: @net_worth_metrics },
          visible: accessible_accounts.any?,
          collapsible: true
        },
        {
          key: "trends_insights",
          title: "reports.trends.title",
          partial: "reports/trends_insights",
          locals: { trends_data: @trends_data },
          visible: @has_accounts,
          collapsible: true
        },
        {
          key: "roboadvisor_performance",
          title: "reports.roboadvisor_performance.title",
          partial: "reports/roboadvisor_performance",
          locals: { roboadvisor_metrics: @roboadvisor_metrics },
          visible: @roboadvisor_metrics[:has_roboadvisors],
          collapsible: true
        },
        {
          key: "investment_flows",
          title: "reports.investment_flows.title",
          partial: "reports/investment_flows",
          locals: { investment_flows: @investment_flows },
          visible: @investment_flows.contributions.amount > 0 || @investment_flows.withdrawals.amount > 0,
          collapsible: true
        },
        {
          key: "household",
          title: "reports.household.title",
          partial: "reports/household",
          locals: { household_reports: @household_reports, period: @period },
          visible: @household_reports.any?,
          collapsible: true
        },
        {
          key: "transactions_breakdown",
          title: "reports.transactions_breakdown.title",
          partial: "reports/transactions_breakdown",
          locals: {
            transactions: @transactions,
            valuations: @valuations,
            period_type: @period_type,
            start_date: @start_date,
            end_date: @end_date
          },
          visible: @has_accounts,
          collapsible: true
        }
      ]

      # Order sections according to user preference
      section_order = Current.user.reports_section_order
      ordered_sections = section_order.map do |key|
        all_sections.find { |s| s[:key] == key }
      end.compact

      # Add any new sections that aren't in the saved order (future-proofing)
      all_sections.each do |section|
        ordered_sections << section unless ordered_sections.include?(section)
      end

      ordered_sections
    end

    def validate_and_fix_date_range(show_flash: false)
      return unless @start_date > @end_date

      # Swap the dates to maintain user's intended date range
      @start_date, @end_date = @end_date, @start_date
      flash.now[:alert] = t("reports.invalid_date_range") if show_flash
    end

    def parse_date_param(param_name)
      date_string = params[param_name]
      return nil if date_string.blank?

      Date.parse(date_string)
    rescue Date::Error
      nil
    end

    def default_start_date
      case @period_type
      when :monthly
        Current.family.custom_month_start_for(Date.current)
      when :quarterly
        Current.family.custom_month_start_for(Date.current.beginning_of_quarter.to_date)
      when :ytd
        Date.current.beginning_of_year.to_date
      when :last_6_months
        Current.family.custom_month_start_for(5.months.ago.to_date)
      when :custom
        1.month.ago.to_date
      else
        Current.family.custom_month_start_for(Date.current)
      end
    end

    def default_end_date
      case @period_type
      when :monthly, :last_6_months
        Current.family.custom_month_end_for(Date.current)
      when :quarterly
        quarter_start = Current.family.custom_month_start_for(Date.current.beginning_of_quarter.to_date)
        (quarter_start + 3.months - 1.day).to_date
      when :ytd
        Date.current
      when :custom
        Date.current
      else
        Current.family.custom_month_end_for(Date.current)
      end
    end

    def build_previous_period
      @period.previous
    end

    def build_period_navigation
      return nil if @period_type == :custom

      prev_params = { period_type: @period_type, adjust_shared_expenses: params[:adjust_shared_expenses] }
      next_params = { period_type: @period_type, adjust_shared_expenses: params[:adjust_shared_expenses] }

      case @period_type
      when :monthly
        prev_start = Current.family.custom_month_start_for(@start_date - 15.days)
        prev_params[:start_date] = prev_start
        prev_params[:end_date] = Current.family.custom_month_end_for(prev_start)

        next_start = Current.family.custom_month_start_for(@end_date + 15.days)
        next_params[:start_date] = next_start
        next_params[:end_date] = Current.family.custom_month_end_for(next_start)

      when :quarterly
        prev_start = Current.family.custom_month_start_for(@start_date - 2.months - 15.days)
        prev_params[:start_date] = prev_start
        prev_params[:end_date] = (prev_start + 3.months - 1.day).to_date

        next_start = Current.family.custom_month_start_for(@end_date + 15.days)
        next_params[:start_date] = next_start
        next_params[:end_date] = (next_start + 3.months - 1.day).to_date

      when :last_6_months
        prev_start = Current.family.custom_month_start_for(@start_date - 5.months - 15.days)
        prev_params[:start_date] = prev_start
        prev_params[:end_date] = Current.family.custom_month_end_for(@start_date - 15.days)

        next_start = Current.family.custom_month_start_for(@end_date + 15.days)
        next_params[:start_date] = next_start
        next_end_month_start = Current.family.custom_month_start_for(next_start + 5.months + 15.days)
        next_params[:end_date] = Current.family.custom_month_end_for(next_end_month_start)
        current_month_start = Current.family.custom_month_start_for(Date.current)
        if next_params[:end_date] + 1.day >= current_month_start
          next_params[:start_date] = current_month_start - 5.months
          next_params[:end_date] = Current.family.custom_month_end_for(current_month_start)
        end

      when :ytd
        prev_start = (@start_date - 1.year).beginning_of_year.to_date
        prev_params[:start_date] = prev_start
        prev_params[:end_date] = prev_start.end_of_year.to_date

        next_start = (@start_date + 1.year).beginning_of_year.to_date
        next_params[:start_date] = next_start
        next_params[:end_date] = next_start.year == Date.current.year ? Date.current : next_start.end_of_year.to_date
      end

      # Don't show next if next_start is in the future
      has_next = next_params[:start_date] <= Date.current

      {
        prev_url: reports_path(prev_params),
        next_url: has_next ? reports_path(next_params) : nil
      }
    end

    def build_summary_metrics
      # Ensure we always have Money objects
      current_income = @current_report_totals.income
      current_expenses = @current_report_totals.expenses
      net_savings = current_income - current_expenses

      previous_income = @previous_report_totals.income
      previous_expenses = @previous_report_totals.expenses

      # Calculate percentage changes
      income_change = calculate_percentage_change(previous_income, current_income)
      expense_change = calculate_percentage_change(previous_expenses, current_expenses)

      # Get budget performance for current period
      budget_percent = calculate_budget_performance

      {
        current_income: current_income,
        income_change: income_change,
        current_expenses: current_expenses,
        expense_change: expense_change,
        net_savings: net_savings,
        budget_percent: budget_percent
      }
    end

    def calculate_percentage_change(previous_value, current_value)
      return 0 if previous_value.zero?

      ((current_value - previous_value) / previous_value * 100).round(1)
    end

    def calculate_budget_performance
      # Only calculate if we're looking at current month
      is_current_month = @period_type == :monthly && @start_date == Current.family.custom_month_start_for(Date.current)
      return nil unless is_current_month

      budget = Budget.find_or_bootstrap(Current.family, start_date: @start_date, user: Current.user)
      return 0 if budget.nil? || budget.allocated_spending.zero?

      (budget.actual_spending / budget.allocated_spending * 100).round(1)
    rescue StandardError
      nil
    end

    def build_trends_data
      # Generate month-by-month data based on the current period filter
      trends = []

      # Start with the custom month that contains @start_date
      current_month_start = Current.family.custom_month_start_for(@start_date)

      while current_month_start <= @end_date
        month_start = current_month_start
        month_end = Current.family.custom_month_end_for(current_month_start)

        # Ensure we don't go beyond the bounds of the overall period
        month_start = @start_date if month_start < @start_date
        month_end = @end_date if month_end > @end_date

        period = Period.custom(start_date: month_start, end_date: month_end)

        totals = report_activity.totals(period: period)
        income = totals.income.amount
        expenses = totals.expenses.amount

        # Use a mid-month display date so e.g. Mar 25 - Apr 24 correctly identifies as "Apr"
        display_date = current_month_start + 15.days

        trends << {
          month: display_date.strftime("%b %Y"),
          is_current_month: (display_date.month == Date.current.month && display_date.year == Date.current.year),
          income: income,
          expenses: expenses,
          net: income - expenses
        }

        current_month_start = current_month_start + 1.month
      end

      trends
    end

    def build_transactions_breakdown
      transactions_breakdown.groups(sort_by: params[:sort_by], sort_direction: params[:sort_direction])
    end

    # One row per managed portfolio with its market movement in the period.
    def build_valuations_breakdown
      transactions_breakdown.valuations
    end

    def transactions_breakdown
      @transactions_breakdown ||= Reports::TransactionsBreakdown.new(
        Current.family, user: Current.user, period: @period, activity: report_activity,
        filters: params.permit(*Reports::TransactionsBreakdown::FILTER_KEYS).to_h,
        adjust_shared_expenses: @adjust_shared_expenses
      )
    end

    def build_investment_metrics
      investment_statement = Current.family.investment_statement
      investment_accounts = investment_statement.investment_accounts

      return { has_investments: false } unless investment_accounts.any?

      period_totals = investment_statement.totals(period: @period)
      {
        has_investments: true,
        portfolio_value: investment_statement.portfolio_value_money, # Note: this includes roboadvisors
        unrealized_trend: investment_statement.unrealized_gains_trend,
        period_return_trend: investment_statement.period_return_trend(period: @period),
        period_contributions: period_totals.contributions,
        period_withdrawals: period_totals.withdrawals,
        top_holdings: investment_statement.top_holdings(limit: 5),
        accounts: investment_accounts.to_a,
        gains_by_tax_treatment: investment_statement.gains_by_tax_treatment(period: @period)
      }
    end

    def build_roboadvisor_metrics
      investment_statement = Current.family.investment_statement
      robo_accounts = investment_statement.roboadvisor_accounts

      return { has_roboadvisors: false } unless robo_accounts.any?

      account_return_trends = robo_accounts.each_with_object({}) do |account, hash|
        hash[account.id] = investment_statement.roboadvisor_account_return_trend(account)
      end

      {
        has_roboadvisors: true,
        portfolio_value: investment_statement.roboadvisor_portfolio_value_money,
        total_return_trend: investment_statement.roboadvisor_total_return_trend,
        period_contributions: investment_statement.roboadvisor_period_contributions(period: @period),
        period_withdrawals: investment_statement.roboadvisor_period_withdrawals(period: @period),
        period_return: investment_statement.roboadvisor_period_return(period: @period),
        accounts: robo_accounts.to_a,
        account_return_trends: account_return_trends,
        transfers: investment_statement.roboadvisor_transfers_grouped(period: @period)
      }
    end

    def build_net_worth_metrics
      balance_sheet = Current.family.balance_sheet
      currency = Current.family.currency
      net_worth_period = Period.last_365_days

      # Current net worth
      current_net_worth = balance_sheet.net_worth
      total_assets = balance_sheet.assets.total
      total_liabilities = balance_sheet.liabilities.total

      # Get net worth series for the period to calculate change
      # The series.trend gives us the change from first to last value in the period
      net_worth_series = balance_sheet.net_worth_series(period: net_worth_period)
      trend = net_worth_series&.trend

      # Get asset and liability groups for breakdown
      asset_groups = balance_sheet.assets.account_groups.map do |group|
        { name: group.name, total: Money.new(group.total, currency) }
      end.reject { |g| g[:total].zero? }

      liability_groups = balance_sheet.liabilities.account_groups.map do |group|
        { name: group.name, total: Money.new(group.total, currency) }
      end.reject { |g| g[:total].zero? }

      # Monthly net worth series with per-account-group breakdown for the chart
      breakdown_series = BalanceSheet::NetWorthBreakdownSeriesBuilder
        .new(Current.family, user: Current.user)
        .breakdown_series(period: net_worth_period)

      {
        current_net_worth: Money.new(current_net_worth, currency),
        total_assets: Money.new(total_assets, currency),
        total_liabilities: Money.new(total_liabilities, currency),
        trend: trend,
        asset_groups: asset_groups,
        liability_groups: liability_groups,
        breakdown_series: breakdown_series
      }
    end

    def build_monthly_breakdown_for_export
      transactions_breakdown.monthly
    end

    def generate_transactions_csv
      transactions_breakdown.to_csv(@export_data)
    end

    # Export Authentication - handles both session and API key auth
    def authenticate_for_export
      if api_key_present?
        # Use API key authentication
        authenticate_with_api_key
      else
        # Use normal session authentication
        authenticate_user!
      end
    end

    # API Key Authentication Methods
    def api_key_present?
      params[:api_key].present? || request.headers["X-Api-Key"].present?
    end

    def authenticate_with_api_key
      api_key_value = params[:api_key] || request.headers["X-Api-Key"]

      unless api_key_value
        render plain: "API key is required", status: :unauthorized
        return false
      end

      @api_key = ApiKey.find_by_value(api_key_value)

      unless @api_key && @api_key.active?
        render plain: "Invalid or expired API key", status: :unauthorized
        return false
      end

      # Check if API key has read permissions
      unless @api_key.scopes&.include?("read") || @api_key.scopes&.include?("read_write")
        render plain: "API key does not have read permission", status: :forbidden
        return false
      end

      # Set up the current user and session context
      @current_user = @api_key.user
      @api_key.update_last_used!

      # Set up Current context for API requests (similar to Api::V1::BaseController)
      # Return false if setup fails to halt the filter chain
      return false unless setup_current_context_for_api_key

      true
    end

    def setup_current_context_for_api_key
      unless @current_user
        render plain: "User not found for API key", status: :internal_server_error
        return false
      end

      unless @current_user.active?
        render plain: "Invalid or expired API key", status: :unauthorized
        return false
      end

      # Build a fresh unsaved session so API key exports never reuse an existing
      # web session that may already carry impersonation state.
      Current.session = @current_user.sessions.build(
        user_agent: request.user_agent,
        ip_address: request.ip
      )
      Current.session.active_impersonator_session = nil

      # Verify the delegation chain works
      unless Current.user
        render plain: "Failed to establish user context", status: :internal_server_error
        return false
      end

      # Ensure we have a valid family context
      unless Current.family
        render plain: "User does not have an associated family", status: :internal_server_error
        return false
      end

      true
    end
end
