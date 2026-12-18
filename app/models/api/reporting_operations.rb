# frozen_string_literal: true

require "csv"

module Api::ReportingOperations
  def get_report_accounts(args)
    cash_ids = IncomeStatement.new(family, user: user).eligible_accounts.pluck(:id).to_set
    finance_ids = access.accounts.visible.included_in_reports.merge(Account.included_in_finances_for(user)).pluck(:id).to_set
    paginate(access.accounts.order(:name, :id), args) do |record|
      { id: record.id, name: record.name, currency: record.currency, type: record.accountable_type,
        financial_treatment: record.financial_treatment, tax_treatment: record.tax_treatment,
        cash_report_eligible: cash_ids.include?(record.id), finance_eligible: finance_ids.include?(record.id),
        investment_report_eligible: finance_ids.include?(record.id) && record.accountable_type.in?(%w[Investment Crypto]) }
    end
  end

  def get_activity_report(args)
    period = report_period(args)
    previous = period.previous
    accounts = report_accounts(args, include_tax_advantaged: true)
    activity = Reports::Activity.new(family, user: user, accounts: accounts)
    current, prior = activity.totals(period: period), activity.totals(period: previous)
    shared = SharedExpensesCalculator.new(family, accounts: accounts, transactions: activity.cash_transactions)
    adjusted = shared.calculate_adjusted_expenses(period)
    household_share = household_share_expenses(period)
    if args["include_household_share"]
      current = current.with(expenses: current.expenses + household_share)
      prior = prior.with(expenses: prior.expenses + household_share_expenses(previous))
      adjusted += household_share
    end
    report_envelope(period, accounts).merge(
      household_share: financial_json(household_share), includes_household_share: args["include_household_share"] == true,
      current: financial_json(current.to_h), previous: financial_json(prior.to_h),
      previous_period: { start_date: previous.start_date.iso8601, end_date: previous.end_date.iso8601 },
      net_savings: financial_json(current.income - current.expenses), adjusted_expenses: financial_json(adjusted),
      adjusted_savings: financial_json(current.income - adjusted),
      income_change_percent: report_percentage_change(prior.income, current.income),
      expense_change_percent: report_percentage_change(prior.expenses, current.expenses))
  end

  # Cumulative daily spending of a period against the month before it, as the
  # dashboard's spending chart. The comparison total stops at the same day count.
  # `average` is the 12-month average pace on the period's days (see spending_average).
  def get_spending_trend(args)
    period = report_period(args, max_days: 92)
    previous = Period.custom(start_date: period.start_date.prev_month, end_date: period.start_date - 1)
    accounts = report_accounts(args, include_tax_advantaged: true)
    statement = IncomeStatement.new(family, user: user, accounts: accounts)
    current, prior = spending_series(statement, period), spending_series(statement, previous)
    comparison = prior[[ current.size, prior.size ].min - 1]
    current_total, comparison_total = current.last.fetch(:amount).to_d, comparison.fetch(:amount).to_d
    average, average_periods = spending_average(statement, period, accounts)
    report_envelope(period, accounts).merge(
      previous_period: { start_date: previous.start_date.iso8601, end_date: previous.end_date.iso8601 },
      current_total: current_total.to_s("F"), comparison_total: comparison_total.to_s("F"),
      comparison_end_date: comparison.fetch(:date), delta: (current_total - comparison_total).to_s("F"),
      current: current, previous: prior, average: average, average_periods: average_periods)
  end

  def get_category_report(args)
    period, accounts = report_period(args), report_accounts(args)
    statement = IncomeStatement.new(family, user: user, accounts: accounts)
    categories = statement.net_category_totals(period: period)
    # Subcategories keep their gross amount on the parent's side of the report.
    children = ->(totals) do
      totals.category_totals.select { |row| row.category.subcategory? && row.total.to_d.positive? }.group_by { |row| row.category.parent_id }
    end
    expense_children, income_children = children.call(statement.expense_totals(period: period)), children.call(statement.income_totals(period: period))
    serialize = ->(rows, subcategories) do
      rows.sort_by { |row| -row.total.to_d }.map do |row|
        subs = subcategories.fetch(row.category.id, []).sort_by { |sub| -sub.total.to_d }
        { category_id: row.category.id, name: row.category.name, amount: row.total.to_d.to_s("F"), weight: row.weight,
          subcategories: subs.map { |sub| { category_id: sub.category.id, name: sub.category.name, amount: sub.total.to_d.to_s("F") } } }
      end
    end
    report_envelope(period, accounts).merge(income: serialize.call(categories.net_income_categories, income_children),
      expenses: serialize.call(categories.net_expense_categories, expense_children),
      total_income: categories.total_net_income.to_d.to_s("F"), total_expenses: categories.total_net_expense.to_d.to_s("F"))
  end

  def get_merchant_report(args)
    period, accounts = report_period(args), report_accounts(args)
    limit = args.fetch("limit", 25)
    filter_type = args["type"]
    rows = IncomeStatement.new(family, user: user, accounts: accounts).merchant_totals(period: period)
    expense_rows = filter_type == "income" ? [] : rows.select { |row| row.classification == "expense" }
    income_rows = filter_type == "expense" ? [] : rows.select { |row| row.classification == "income" }
    total_expenses = expense_rows.sum(&:total)
    total_income = income_rows.sum(&:total)
    serialize = ->(list, grand_total) {
      list.first(limit).map do |row|
        {
          merchant_id: row.merchant_id,
          name: row.merchant_name,
          amount: row.total.to_d.to_s("F"),
          transactions_count: row.transactions_count,
          average: (row.total / row.transactions_count).round(2).to_d.to_s("F"),
          weight: grand_total.zero? ? 0.0 : (row.total / grand_total * 100).round(2).to_f
        }
      end
    }
    report_envelope(period, accounts).merge(
      total_expenses: total_expenses.to_d.to_s("F"),
      total_income: total_income.to_d.to_s("F"),
      expenses: serialize.call(expense_rows, total_expenses),
      income: serialize.call(income_rows, total_income),
      limit: limit,
      expenses_truncated: expense_rows.length > limit,
      income_truncated: income_rows.length > limit
    )
  end

  def get_tag_report(args)
    period, accounts = report_period(args), report_accounts(args)
    limit = args.fetch("limit", 25)
    filter_type = args["type"]
    tag_ids = family.personal_tags_for(user).pluck(:id)
    rows = IncomeStatement.new(family, user: user, accounts: accounts).tag_totals(period: period, tag_ids: tag_ids)
    expense_rows = filter_type == "income" ? [] : rows.select { |row| row.classification == "expense" }
    income_rows = filter_type == "expense" ? [] : rows.select { |row| row.classification == "income" }
    serialize = ->(list) {
      list.first(limit).map do |row|
        {
          tag_id: row.tag_id,
          name: row.tag_name,
          amount: row.total.to_d.to_s("F"),
          transactions_count: row.transactions_count,
          average: (row.total / row.transactions_count).round(2).to_d.to_s("F")
        }
      end
    }
    report_envelope(period, accounts).merge(
      expenses: serialize.call(expense_rows),
      income: serialize.call(income_rows),
      limit: limit,
      expenses_truncated: expense_rows.length > limit,
      income_truncated: income_rows.length > limit,
      note: "Transactions with multiple tags are counted under each tag; totals across tags may overlap."
    )
  end

  def get_monthly_summary(args)
    months_count = args.fetch("months", 12)
    end_month = args["end_month"] ? date(args["end_month"]) : Date.current.beginning_of_month
    invalid!("end_month must be the first day of a non-future month") unless end_month.day == 1 && end_month <= Date.current.beginning_of_month
    selected_category = args["category_id"] ? family.categories.find(args["category_id"]) : nil
    include_categories = args.fetch("include_categories", false)

    accounts = report_accounts(args, include_tax_advantaged: true)
    activity = Reports::Activity.new(family, user: user, accounts: accounts)
    shared = SharedExpensesCalculator.new(family, accounts: accounts, transactions: activity.cash_transactions)
    category_statement = (include_categories || selected_category) ? IncomeStatement.new(family, user: user, accounts: report_accounts(args)) : nil

    month_starts = (0...months_count).map { |offset| end_month.prev_month(offset) }.reverse
    today = Date.current
    monthly_rows = month_starts.map do |month_start|
      month_end = [ month_start.end_of_month, today ].min
      period = Period.custom(start_date: month_start, end_date: month_end)
      totals = activity.totals(period: period)
      adjusted = shared.calculate_adjusted_expenses(period)
      income = totals.income.amount
      expenses = totals.expenses.amount
      net_savings = income - expenses
      adjusted_savings = income - adjusted.amount
      row = {
        month: month_start.iso8601,
        start_date: period.start_date.iso8601,
        end_date: period.end_date.iso8601,
        partial: month_end < month_start.end_of_month,
        income: income.to_d.to_s("F"),
        expenses: expenses.to_d.to_s("F"),
        adjusted_expenses: adjusted.amount.to_d.to_s("F"),
        net_savings: net_savings.to_d.to_s("F"),
        adjusted_savings: adjusted_savings.to_d.to_s("F"),
        savings_rate: report_savings_rate(income, net_savings),
        adjusted_savings_rate: report_savings_rate(income, adjusted_savings),
        investment_return: totals.investment_return.amount.to_d.to_s("F")
      }
      if category_statement
        net_categories = category_statement.net_category_totals(period: period)
        if include_categories
          row[:expense_categories] = net_categories.net_expense_categories.sort_by { |cat| -cat.total.to_d }.first(10).map do |cat|
            { category_id: cat.category.id, name: cat.category.name, amount: cat.total.to_d.to_s("F"), weight: cat.weight }
          end
          row[:income_categories] = net_categories.net_income_categories.sort_by { |cat| -cat.total.to_d }.first(10).map do |cat|
            { category_id: cat.category.id, name: cat.category.name, amount: cat.total.to_d.to_s("F"), weight: cat.weight }
          end
        end
        if selected_category
          exp_match = net_categories.net_expense_categories.find { |cat| cat.category.id == selected_category.id }
          inc_match = net_categories.net_income_categories.find { |cat| cat.category.id == selected_category.id }
          row[:category_expense] = (exp_match&.total || 0).to_d.to_s("F")
          row[:category_income] = (inc_match&.total || 0).to_d.to_s("F")
        end
      end
      row
    end

    completed_rows = monthly_rows.reject { |row| row[:partial] }
    avg_source = completed_rows.any? ? completed_rows : monthly_rows
    count = avg_source.length
    avg_income = avg_source.sum { |row| row[:income].to_d } / count
    avg_expenses = avg_source.sum { |row| row[:expenses].to_d } / count
    avg_adjusted_expenses = avg_source.sum { |row| row[:adjusted_expenses].to_d } / count
    avg_net_savings = avg_income - avg_expenses
    avg_adjusted_savings = avg_income - avg_adjusted_expenses

    full_period = Period.custom(start_date: month_starts.first, end_date: [ end_month.end_of_month, today ].min)
    result = report_envelope(full_period, accounts).merge(
      months: monthly_rows,
      averages: {
        months_counted: count,
        excludes_partial_current_month: completed_rows.any? && monthly_rows.any? { |row| row[:partial] },
        income: avg_income.round(2).to_d.to_s("F"),
        expenses: avg_expenses.round(2).to_d.to_s("F"),
        adjusted_expenses: avg_adjusted_expenses.round(2).to_d.to_s("F"),
        net_savings: avg_net_savings.round(2).to_d.to_s("F"),
        adjusted_savings: avg_adjusted_savings.round(2).to_d.to_s("F"),
        savings_rate: report_savings_rate(avg_income, avg_net_savings),
        adjusted_savings_rate: report_savings_rate(avg_income, avg_adjusted_savings)
      }
    )
    result[:category] = { id: selected_category.id, name: selected_category.name } if selected_category
    result
  end

  def get_financial_overview(args)
    months_count = args.fetch("months", 3)
    today = Date.current
    # The family's month start day (e.g. the 25th) defines "this month", as in Informes.
    current_month_start = family.custom_month_start_for(today)
    current_period = Period.custom(start_date: current_month_start, end_date: today)
    # Same elapsed days of the previous family month, capped at its end.
    previous_month_start = current_month_start.prev_month
    previous_period = Period.custom(
      start_date: previous_month_start,
      end_date: [ previous_month_start + (today - current_month_start), family.custom_month_end_for(previous_month_start) ].min
    )

    finance_accounts = report_accounts({}, include_tax_advantaged: true)
    cash_accounts = report_accounts({})
    balance_sheet = BalanceSheet.new(family, user: user)
    activity = Reports::Activity.new(family, user: user, accounts: finance_accounts)
    shared = SharedExpensesCalculator.new(family, accounts: finance_accounts, transactions: activity.cash_transactions)

    current_totals = activity.totals(period: current_period)
    previous_totals = activity.totals(period: previous_period)
    current_adjusted = shared.calculate_adjusted_expenses(current_period)
    current_net_savings = current_totals.income - current_totals.expenses
    current_adjusted_savings = current_totals.income - current_adjusted

    recent_months = (0...months_count).map { |offset| current_month_start.prev_month(offset) }.reverse.map do |month_start|
      full_end = family.custom_month_end_for(month_start)
      month_end = [ full_end, today ].min
      period = Period.custom(start_date: month_start, end_date: month_end)
      totals = activity.totals(period: period)
      adjusted = shared.calculate_adjusted_expenses(period)
      net_savings = totals.income.amount - totals.expenses.amount
      {
        month: overview_display_month(month_start).iso8601,
        start_date: period.start_date.iso8601,
        end_date: period.end_date.iso8601,
        partial: month_end < full_end,
        income: totals.income.amount.to_d.to_s("F"),
        expenses: totals.expenses.amount.to_d.to_s("F"),
        adjusted_expenses: adjusted.amount.to_d.to_s("F"),
        net_savings: net_savings.to_d.to_s("F"),
        savings_rate: report_savings_rate(totals.income.amount, net_savings)
      }
    end

    categories = IncomeStatement.new(family, user: user, accounts: cash_accounts).net_category_totals(period: current_period)
    top_expense_categories = categories.net_expense_categories.sort_by { |row| -row.total.to_d }.first(10).map do |row|
      { category_id: row.category.id, name: row.category.name, amount: row.total.to_d.to_s("F"), weight: row.weight }
    end

    has_investments = finance_accounts.where(accountable_type: %w[Investment Crypto]).exists?
    investments = if has_investments
      inv = InvestmentStatement.new(family, user: user, accounts: finance_accounts)
      {
        portfolio_value: financial_json(inv.portfolio_value_money),
        cash: financial_json(inv.cash_balance_money),
        holdings: financial_json(inv.holdings_value_money),
        unrealized_gains: financial_json(inv.unrealized_gains_money)
      }
    end

    budgets = visible_budgets.where(start_date: current_month_start).order(:id).limit(5).map { |record| budget_json(record) }
    goals = if user.preview_features_enabled?
      planning_goals.where(state: %w[active paused]).order(:name, :id).limit(10).map do |record|
        {
          id: record.id, name: record.name, state: record.state, status: record.display_status,
          currency: record.currency, balance: record.current_balance.to_d.to_s("F"),
          target_amount: record.target_amount.to_d.to_s("F"), progress_percent: record.progress_percent,
          target_date: record.target_date&.iso8601
        }
      end
    else
      []
    end

    agenda = ScheduledPayment::Agenda.new(family: family, user: user, month: today.beginning_of_month.iso8601)
    recent_insights = if user.preview_features_enabled? && access.complete_account_visibility?
      family.insights.for_product_frontend.visible.ordered.order(:id).limit(5).map { |row| insight_json(row) }
    else
      []
    end

    ordered_accounts = finance_accounts.order(:accountable_type, :name, :id).to_a
    {
      as_of: today.iso8601,
      currency: family.currency,
      net_worth: {
        net_worth: financial_json(balance_sheet.net_worth_money),
        assets: financial_json(balance_sheet.assets.total_money),
        liabilities: financial_json(balance_sheet.liabilities.total_money)
      },
      accounts: {
        count: ordered_accounts.length,
        by_type: ordered_accounts.group_by(&:accountable_type).transform_values(&:length),
        items: ordered_accounts.first(50).map do |record|
          { id: record.id, name: record.name, type: record.accountable_type, balance: record.balance.to_s("F"), currency: record.currency, financial_treatment: record.financial_treatment }
        end
      },
      current_month: {
        period: { start_date: current_period.start_date.iso8601, end_date: current_period.end_date.iso8601 },
        previous_period: { start_date: previous_period.start_date.iso8601, end_date: previous_period.end_date.iso8601 },
        income: financial_json(current_totals.income),
        expenses: financial_json(current_totals.expenses),
        adjusted_expenses: financial_json(current_adjusted),
        net_savings: financial_json(current_net_savings),
        adjusted_savings: financial_json(current_adjusted_savings),
        savings_rate: report_savings_rate(current_totals.income.amount, current_net_savings.amount),
        adjusted_savings_rate: report_savings_rate(current_totals.income.amount, current_adjusted_savings.amount),
        investment_return: financial_json(current_totals.investment_return),
        income_change_percent: report_percentage_change(previous_totals.income, current_totals.income),
        expense_change_percent: report_percentage_change(previous_totals.expenses, current_totals.expenses)
      },
      recent_months: recent_months,
      top_expense_categories: top_expense_categories,
      investments: investments,
      shared_expenses: {
        debt: financial_json(shared.calculate_debt),
        adjusted_expenses: financial_json(current_adjusted),
        rent_income: financial_json(shared.calculate_rent_income(current_period))
      },
      budgets: budgets,
      goals: goals,
      agenda: {
        month: current_month_start.iso8601,
        remaining_expenses: financial_json(agenda.remaining_expenses),
        recurring_monthly_expenses: financial_json(agenda.recurring_monthly_expenses),
        active_count: agenda.active_count,
        pending_count: agenda.pending_count
      },
      recent_insights: recent_insights,
      households: household_overview(current_period),
      freshness: report_freshness(finance_accounts)
    }
  end

  def get_shared_expenses(args)
    period, accounts = report_period(args), report_accounts(args, include_tax_advantaged: true)
    activity = Reports::Activity.new(family, user: user, accounts: accounts)
    calculator = SharedExpensesCalculator.new(family, accounts: accounts, transactions: activity.cash_transactions)
    report_envelope(period, accounts).merge(debt: financial_json(calculator.calculate_debt),
      adjusted_expenses: financial_json(calculator.calculate_adjusted_expenses(period)), rent_income: financial_json(calculator.calculate_rent_income(period)))
  end

  def get_investment_report(args)
    period, accounts = report_period(args), report_accounts(args, include_tax_advantaged: true)
    statement = InvestmentStatement.new(family, user: user, accounts: accounts)
    managed = statement.roboadvisor_accounts.map do |record|
      { account_id: record.id, name: record.name, tax_treatment: record.tax_treatment,
        period_return: financial_json(statement.roboadvisor_account_period_return(record, period: period)),
        total_return_trend: financial_json(statement.roboadvisor_account_return_trend(record)&.as_json) }
    end
    managed_totals = if managed.any?
      { portfolio_value: financial_json(statement.roboadvisor_portfolio_value_money),
        period_contributions: financial_json(statement.roboadvisor_period_contributions(period: period)),
        period_withdrawals: financial_json(statement.roboadvisor_period_withdrawals(period: period)),
        period_return: financial_json(statement.roboadvisor_period_return(period: period)),
        total_return_trend: financial_json(statement.roboadvisor_total_return_trend&.as_json) }
    end
    report_envelope(period, accounts).merge(totals: financial_json(statement.totals(period: period).to_h), managed_totals: managed_totals,
      period_return: financial_json(statement.period_return(period: period)),
      portfolio_value: financial_json(statement.portfolio_value_money), cash: financial_json(statement.cash_balance_money),
      holdings: financial_json(statement.holdings_value_money), unrealized_gains: financial_json(statement.unrealized_gains_money),
      return_trend: financial_json(statement.period_return_trend(period: period).as_json), managed_accounts: managed,
      top_holdings: statement.top_holdings(limit: 5).map { |row| report_holding_json(row) })
  end

  def get_net_worth(_args)
    statement = BalanceSheet.new(family, user: user)
    groups = ->(classification) do
      classification.account_groups.filter_map do |group|
        total = group.total.to_d
        { key: group.key, name: group.name, color: group.color, total: total.to_s("F"), accounts_count: group.accounts.size } unless total.zero?
      end
    end
    { currency: family.currency, net_worth: financial_json(statement.net_worth_money), assets: financial_json(statement.assets.total_money),
      liabilities: financial_json(statement.liabilities.total_money), asset_groups: groups.call(statement.assets),
      liability_groups: groups.call(statement.liabilities), freshness: report_freshness(access.accounts) }
  end

  def get_net_worth_series(args)
    period = report_period(args)
    series = BalanceSheet.new(family, user: user).net_worth_series(period: period)
    report_envelope(period, access.accounts).merge(points: financial_series(series))
  end

  def get_account_balance_series(args)
    period = report_period(args, max_days: 731)
    record = account(args.fetch("account_id"))
    { account_id: record.id, currency: record.currency, points: financial_series(record.balance_series(period: period, view: args.fetch("view", "balance").to_sym)), freshness: report_freshness(access.accounts.where(id: record.id)) }
  end

  def export_transactions(args)
    report_period(args)
    data = search_transactions(args)
    csv = CSV.generate do |rows|
      rows << %w[id account_id date name amount currency notes]
      data[:data].each do |row|
        safe_text = ->(value) { value.to_s.match?(/\A[=+\-@\t\r]/) ? "'#{value}" : value }
        rows << [ row["id"], row["account_id"], row["date"], safe_text.call(row["name"]), row["amount"], row["currency"], safe_text.call(row["notes"]) ]
      end
    end
    { content_type: "text/csv", csv: csv, pagination: data[:pagination], denomination: "original ledger currency; positive amounts are outflows" }
  end

  # Income, expenses and transfers grouped by category (with subcategories and
  # their largest entries) and managed portfolio movements, as the classic
  # reports' transactions breakdown.
  def get_transactions_breakdown(args)
    period, accounts = report_period(args), report_accounts(args)
    breakdown = Reports::TransactionsBreakdown.new(family, user: user, period: period, accounts: accounts,
      adjust_shared_expenses: args.fetch("adjust_shared_expenses", false))
    groups = breakdown.groups(sort_by: args.fetch("sort_by", "amount"), sort_direction: args.fetch("sort_direction", "desc")).map { |row| breakdown_group_json(row) }
    totals = %w[income expense transfer].index_with { |type| groups.select { |row| row[:type] == type }.sum(BigDecimal("0")) { |row| row[:total].to_d }.to_s("F") }
    report_envelope(period, accounts).merge(groups: groups, totals: totals,
      valuations: breakdown.valuations.map { |row| { account_id: row[:account].id, name: row[:account].name, amount: financial_json(row[:amount]) } },
      household_expenses: (household_expenses_json(period) unless args["account_ids"]))
  end

  # Every movement behind one row of the transactions breakdown (a category,
  # transfer pair or built-in bucket, or one of its subcategories), newest
  # first, with the same amounts the row adds up. Empty when the period has no
  # such row.
  def get_transactions_breakdown_entries(args)
    period = report_period(args)
    limit = args.fetch("limit", 200)
    selection = { key: args.fetch("group_key"), subcategory_id: args["subcategory_id"] }
    if args["type"] == "household"
      invalid!("Household breakdown does not accept account filters") if args["account_ids"]
      accounts = my_household_accounts
      records = household_expenses(period, accounts).group_entries(**selection)
      selected = records.first(limit)
      transactions = selected.map { |record| record[:entry].transaction }
      ActiveRecord::Associations::Preloader.new(records: transactions, associations: :merchant).call
      entries = selected.zip(transactions).map do |record, transaction|
        breakdown_entry_json(record.merge(transaction: transaction, category: transaction.category, merchant: transaction.merchant))
      end
    else
      accounts = report_accounts(args)
      breakdown = Reports::TransactionsBreakdown.new(family, user: user, period: period, accounts: accounts,
        adjust_shared_expenses: args.fetch("adjust_shared_expenses", false))
      records = breakdown.group_entries(**selection, type: args.fetch("type")) || []
      entries = records.first(limit).map { |record| breakdown_entry_json(record) }
    end
    report_envelope(period, accounts).merge(
      group_key: args.fetch("group_key"), type: args.fetch("type"), subcategory_id: args["subcategory_id"],
      count: records.length, total: records.sum(BigDecimal("0")) { |record| record[:amount].to_d }.to_s("F"),
      truncated: records.length > limit, entries: entries)
  end

  # The classic reports' monthly CSV: one row per category and a column per month.
  def export_transactions_breakdown(args)
    period, accounts = report_period(args), report_accounts(args)
    breakdown = Reports::TransactionsBreakdown.new(family, user: user, period: period, accounts: accounts)
    { content_type: "text/csv", filename: breakdown.csv_filename, csv: breakdown.to_csv }
  end

  def get_account_forecast(args)
    record = account(args.fetch("account_id"))
    forecast = ScheduledPayment::Forecast.new(family: family, user: user, account: record, horizon_months: args.fetch("horizon_months", 3))
    forecast_result(forecast).merge(account_id: record.id)
  end

  def get_wealth_forecast(args)
    forecast = ScheduledPayment::WealthForecast.new(family: family, user: user, horizon_months: args.fetch("horizon_months", 3), include_agenda: args.fetch("include_agenda", true))
    forecast_result(forecast)
  end

  private
    # The actor's part of each household account this month; details come
    # from get_household_report.
    def household_overview(period)
      my_household_accounts.filter_map do |record|
        mine = record.household_report(period: period).member_for(user)
        next unless mine
        { account_id: record.id, account_name: record.name, currency: record.currency,
          my_share: mine.share.round(2).to_s("F"), contributed: mine.contributed.round(2).to_s("F"),
          withdrawn: mine.withdrawn.round(2).to_s("F"), balance: mine.balance.round(2).to_s("F") }
      end
    end

    def my_household_accounts
      access.accounts.visible.households.where(id: HouseholdMember.where(user_id: user.id).select(:account_id)).order(:name, :id)
    end

    # The actor's share of household expenses by category, apart from the
    # personal breakdown; nil when they belong to no household account.
    def household_expenses_json(period)
      expenses = household_expenses(period, my_household_accounts)
      return if expenses.accounts.empty?

      { total: expenses.total.to_s("F"), household_total: expenses.household_total.to_s("F"),
        accounts: expenses.accounts.map { |record| { account_id: record.id, name: record.name } },
        categories: expenses.rows.map do |row|
          category = row.category || Category.uncategorized
          { key: row.category&.id || "uncategorized", category_id: row.category&.id, name: category.name,
            color: category.color || Category::UNCATEGORIZED_COLOR, icon: category.lucide_icon,
            total: row.amount.to_s("F"), household_total: row.household_amount.to_s("F"), account_ids: row.account_ids,
            count: row.entries.size, subcategories: household_subcategories_json(row) }
        end }
    end

    def household_expenses(period, accounts)
      Reports::HouseholdExpenses.new(family, user: user, period: period, accounts: accounts.to_a)
    end

    def household_subcategories_json(row)
      row.entries.group_by { |record| record[:entry].transaction.category }.filter_map do |category, entries|
        next unless category&.subcategory?

        total = entries.sum { |record| record[:amount] }
        { category_id: category.id, name: category.name, color: category.color, icon: category.lucide_icon,
          total: total.to_s("F"), count: entries.length }
      end.sort_by { |sub| [ -sub[:total].to_d, sub[:name], sub[:category_id] ] }
    end

    # Calendar month a family month represents: periods starting after the
    # 15th are named after the month they end in (25 Nov – 24 Dec is December).
    def overview_display_month(period_start)
      month = period_start.beginning_of_month
      family.month_start_day > 15 ? month.next_month : month
    end

    def report_period(args, max_days: 3660)
      first, last = date(args.fetch("start_date")), date(args.fetch("end_date"))
      invalid!("Period must be ordered and contain at most #{max_days} days") unless first <= last && (last - first).to_i < max_days
      Period.custom(start_date: first, end_date: last)
    end

    def report_accounts(args, include_tax_advantaged: false)
      scope = access.accounts.visible.included_in_reports.merge(Account.included_in_finances_for(user))
      scope = scope.where.not(id: family.tax_advantaged_account_ids) unless include_tax_advantaged
      if args["account_ids"]
        ids = args["account_ids"]
        invalid!("account_ids contains unavailable or excluded report accounts") unless scope.where(id: ids).count == ids.length
        scope = scope.where(id: ids)
      else
        scope = scope.excluding_households_of(user)
      end
      scope
    end

    # The actor's share of the expenses of the household accounts they belong
    # to (Account::Household::Report), in the family currency. Household
    # activity stays out of personal totals unless a report adds this.
    def household_share_expenses(period)
      amount = user.household_accounts.to_a.sum(0.to_d) do |record|
        mine = record.household_report(period: period).member_for(user)
        next 0.to_d unless mine

        Money.new(mine.share, record.currency).exchange_to(family.currency, date: [ period.end_date, Date.current ].min).amount
      end
      Money.new(amount, family.currency)
    end

    def report_envelope(period, accounts)
      { currency: family.currency, period: { start_date: period.start_date.iso8601, end_date: period.end_date.iso8601 }, account_ids: accounts.pluck(:id), freshness: report_freshness(accounts) }
    end

    def report_freshness(accounts)
      latest = Sync.where(syncable_type: "Account", syncable_id: accounts.select(:id)).maximum(:updated_at)
      { generated_at: Time.current.iso8601, latest_account_sync_update: latest&.iso8601,
        recalculating: Sync.where(syncable_type: "Account", syncable_id: accounts.select(:id)).visible.exists? }
    end

    def spending_series(statement, period)
      daily = statement.daily_expense_series(period: period).index_by(&:date)
      cumulative = BigDecimal("0")
      period.date_range.map do |date|
        cumulative += daily[date]&.total || 0
        { date: date.iso8601, amount: cumulative.to_d.to_s("F") }
      end
    end

    # Average cumulative spending of the last 12 months, day by day on the
    # period's dates. The windows are the period moved back by whole months:
    # by as many as it takes to end before the period starts, then each of the
    # 11 months before. A monthly period averages the previous 12 months; a
    # quarter (or any custom range up to 92 days) averages the 12 rolling
    # windows of its length ending in the months before it. Each window's
    # cumulative curve is read at the same day offset, holding its total past
    # its last day when it is shorter (February against a 31-day month).
    # Windows that start before the month of the accounts' first transaction
    # stay out, so a recent history is not diluted with empty months. Returns
    # [points, windows counted], or [nil, 0] without any window.
    def spending_average(statement, period, accounts)
      first = family.entries.where(account_id: accounts.select(:id), entryable_type: "Transaction", excluded: false).minimum(:date)
      return [ nil, 0 ] unless first

      shift = 1
      shift += 1 until period.end_date.prev_month(shift) < period.start_date
      windows = (shift...(shift + 12)).filter_map do |months|
        start_date = period.start_date.prev_month(months)
        Period.custom(start_date: start_date, end_date: period.end_date.prev_month(months)) if start_date >= first.beginning_of_month
      end
      return [ nil, 0 ] if windows.empty?

      span = Period.custom(start_date: windows.last.start_date, end_date: windows.first.end_date)
      daily = statement.daily_expense_series(period: span).to_h { |row| [ row.date, row.total.to_d ] }
      curves = windows.map do |window|
        cumulative = BigDecimal("0")
        window.date_range.map { |date| cumulative += daily.fetch(date, 0) }
      end
      points = period.date_range.each_with_index.map do |date, index|
        total = curves.sum { |curve| curve[[ index, curve.size - 1 ].min] }
        { date: date.iso8601, amount: (total / curves.size).round(2).to_s("F") }
      end
      [ points, curves.size ]
    end

    def financial_series(series)
      series.map { |point| { date: point.date.iso8601, value: financial_json(point.value) } }
    end

    def financial_json(value)
      case value
      when Money then { amount: value.amount.to_s("F"), currency: value.currency.iso_code }
      when BigDecimal then value.to_s("F")
      when Date, Time, ActiveSupport::TimeWithZone then value.iso8601
      when Hash then value.transform_values { |item| financial_json(item) }
      when Array then value.map { |item| financial_json(item) }
      else value
      end
    end

    def forecast_result(forecast)
      data = forecast.chart_data
      invalid!("Forecast has missing conversion data") if forecast.conversion_failures.positive?
      { start_date: forecast.start_date.iso8601, end_date: forecast.end_date.iso8601,
        current_balance: financial_json(forecast.current_balance), projected_monthly_savings: financial_json(forecast.projected_monthly_savings),
        history_months: forecast.history_months, scheduled_event_count: forecast.scheduled_event_count, chart: financial_json(data),
        ending_balances: %i[pessimistic normal optimistic].index_with { |scenario| financial_json(forecast.ending_balance(scenario)) },
        historical_monthly_savings: financial_json(forecast.historical_monthly_savings),
        scheduled_monthly_change: financial_json(forecast.scheduled_monthly_change),
        irregular_reserve: financial_json(forecast.irregular_reserve), ignored_one_time_count: forecast.ignored_one_time_count }
        .merge(forecast_investment_return(forecast))
    end

    # Only the wealth forecast models investment returns; nil when there is no
    # investment history to estimate them from.
    def forecast_investment_return(forecast)
      return {} unless forecast.respond_to?(:investment_return_available?)
      return { expected_investment_return: nil, expected_investment_return_equivalent: nil } unless forecast.investment_return_available?

      { expected_investment_return: BigDecimal(forecast.expected_investment_return.to_s).round(6).to_s("F"),
        expected_investment_return_equivalent: financial_json(forecast.expected_investment_return_equivalent) }
    end

    def breakdown_group_json(row)
      transfer = row[:outflow_account] && row[:inflow_account]
      { key: row[:category_id].to_s, type: row[:type], category_id: (row[:category_id] if row[:category_id].is_a?(String) && !transfer),
        name: row[:category_name], color: row[:category_color], icon: row[:category_icon], total: row[:total].to_d.to_s("F"), count: row[:count],
        transfer: (transfer ? { from: { account_id: row[:outflow_account].id, name: row[:outflow_account].name },
          to: { account_id: row[:inflow_account].id, name: row[:inflow_account].name }, direction: row[:color_class] == "text-destructive" ? "out" : "in" } : nil),
        subcategories: row[:subcategories].map do |sub|
          { category_id: sub[:category_id], name: sub[:category_name], color: sub[:category_color], icon: sub[:category_icon],
            total: sub[:total].to_d.to_s("F"), count: sub[:count],
            entries: sub[:entries].map do |item|
              { entry_id: item[:entry].id, date: item[:entry].date.iso8601, name: item[:entry].name, amount: item[:amount].to_d.to_s("F"),
                account_name: item[:entry].account.name, merchant_name: item[:merchant]&.name }
            end }
        end }
    end

    def breakdown_entry_json(record)
      entry, transaction, category, merchant = record[:entry], record[:transaction], record[:category], record[:merchant]
      { entry_id: entry.id, transaction_id: transaction&.id, entryable_type: entry.entryable_type, date: entry.date.iso8601, name: entry.name,
        amount: record[:amount].to_d.to_s("F"), account: { id: entry.account.id, name: entry.account.name },
        merchant: (merchant && { id: merchant.id, name: merchant.name, logo_url: merchant.display_logo_url(family: family, proxy: true) }),
        category: (category && { id: category.id, name: category.name, color: category.color, icon: category.lucide_icon }),
        shared_expense: transaction&.shared_expense || false }
    end

    def report_holding_json(row)
      percent = row.trend&.percent
      { ticker: row.ticker, name: row.name, weight: row.weight.to_d.to_s("F"), value: financial_json(row.amount_money),
        return_percent: (percent.to_d.to_s("F") if percent&.finite?) }
    end

    def report_percentage_change(previous, current)
      previous.zero? ? "0.0" : ((current - previous) / previous * 100).round(1).to_d.to_s("F")
    end

    def report_savings_rate(income, savings)
      income.positive? ? (savings / income * 100).round(1).to_d.to_s("F") : nil
    end
end
