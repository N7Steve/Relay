# frozen_string_literal: true

class Mcp::ReportingCatalog
  def self.definitions
    c = Mcp::Catalog
    period = { start_date: c::DATE, end_date: c::DATE }
    filter = period.merge(account_ids: c::IDS)
    breakdown = filter.merge(
      type: { type: "string", enum: %w[expense income] },
      limit: { type: "integer", minimum: 1, maximum: 100 }
    )
    [
      c.definition("get_financial_overview", { months: { type: "integer", minimum: 1, maximum: 12 } }, read: true,
        description: "Start here for financial analysis: single-call executive snapshot with net worth, finance accounts, current month activity and comparison, recent monthly trend (default 3 months), top expense categories, investments, shared expenses, active budgets, goals, agenda summary, recent insights, and the user's part of each household account (use get_household_report for details)."),
      c.definition("get_monthly_summary", {
        months: { type: "integer", minimum: 1, maximum: 24 },
        end_month: c::DATE,
        account_ids: c::IDS,
        include_categories: c::BOOLEAN,
        category_id: c::ID
      }, read: true,
        description: "Multi-month time series (1 to 24 months, default 12) of income, expenses, adjusted expenses, net and adjusted savings, savings rates, and managed investment returns, plus completed-month averages. Optionally include top monthly categories or track a specific category_id across months."),
      c.definition("get_report_accounts", c::PAGE, read: true,
        description: "List accessible accounts with their financial_treatment, tax_treatment, and eligibility flags for cash, finance, and investment reports."),
      c.definition("get_activity_report", filter.merge(include_household_share: c::BOOLEAN), required: %w[start_date end_date], read: true,
        description: "Income, expenses, net savings, adjusted expenses/savings (accounting for shared expenses), and managed portfolio investment_return for a custom period, compared against the immediately preceding period of equal length. Household accounts the caller belongs to are left out of personal totals; household_share is the caller's share of their expenses, added to expenses and adjusted expenses when include_household_share is true."),
      c.definition("get_spending_trend", filter, required: %w[start_date end_date], read: true,
        description: "Cumulative daily spending of a period (at most 92 days) against the previous month at the same day count, plus average, the average cumulative spending of the last 12 months on the period's days (the period moved back by whole months, 12 windows ending before it starts; average_periods counts the windows with history, null average without any). Uses authenticated account permissions and Relay financial rules."),
      c.definition("get_category_report", filter, required: %w[start_date end_date], read: true,
        description: "Net income and net expense totals grouped by top-level category (with percentage weights and gross subcategory amounts, sorted descending) for a period in family currency. Use this instead of summing search_transactions."),
      c.definition("get_merchant_report", breakdown, required: %w[start_date end_date], read: true,
        description: "Expense and income totals grouped by merchant (with transaction counts, average ticket, and percentage weights, sorted descending) for a period in family currency. Use this instead of paginating search_transactions."),
      c.definition("get_tag_report", breakdown, required: %w[start_date end_date], read: true,
        description: "Expense and income totals grouped by personal tag (with transaction counts and averages, sorted descending) for a period in family currency. Note: multi-tag transactions count under each tag."),
      c.definition("get_shared_expenses", filter, required: %w[start_date end_date], read: true,
        description: "Shared-expense balance/debt, adjusted expenses for the period, and rent income computed by Relay's native SharedExpensesCalculator."),
      c.definition("get_investment_report", filter, required: %w[start_date end_date], read: true,
        description: "Investment statement for a period: portfolio value, cash, holdings, unrealized gains, period_return and its trend (market flows of traded accounts plus managed portfolio P&L), totals whose contributions and withdrawals add traded accounts' buys and sells to managed portfolios' transfers in and out, managed portfolio totals (value, flows, period and lifetime return), and per-account managed portfolio returns with tax treatment."),
      c.definition("get_net_worth", {}, read: true,
        description: "Current balance sheet snapshot in family currency: net worth, total assets, total liabilities, and their totals per account type across finance-eligible accounts."),
      c.definition("get_net_worth_series", period, required: %w[start_date end_date], read: true,
        description: "Historical net worth time series in family currency for up to 3660 days: daily up to one year, weekly up to five, monthly beyond."),
      c.definition("get_account_balance_series", period.merge(account_id: c::ID, view: { type: "string", enum: %w[balance cash_balance holdings_balance gains] }), required: %w[account_id start_date end_date], read: true,
        description: "Historical daily series for one account in its native currency (up to 731 days): balance, cash_balance, holdings_balance, or gains."),
      c.definition("export_transactions", c.transaction_search_properties, required: %w[start_date end_date], read: true,
        description: "Paginated CSV export of filtered transactions in their original ledger currency and signed amounts (positive = outflow, negative = inflow)."),
      c.definition("get_transactions_breakdown", filter.merge(
        sort_by: { type: "string", enum: Reports::TransactionsBreakdown::SORT_KEYS },
        sort_direction: { type: "string", enum: Reports::TransactionsBreakdown::SORT_DIRECTIONS },
        adjust_shared_expenses: c::BOOLEAN
      ), required: %w[start_date end_date], read: true,
        description: "Gross income, expenses and transfers to excluded accounts of a period grouped by top-level category in family currency, with subcategories, their largest entries and transaction counts, plus each managed portfolio's market movement (neither income nor expense). adjust_shared_expenses counts only the user's part of shared expenses. household_expenses (null when the caller belongs to no household account or account_ids is given) lists the caller's share of household expenses by category and subcategory with movement counts, apart from the personal groups and totals."),
      c.definition("get_transactions_breakdown_entries", filter.merge(
        group_key: { type: "string", minLength: 1, maxLength: 120, description: "The key of a get_transactions_breakdown group (a category id, uncategorized, other_investments, transfer_fallback or a transfer pair key)." },
        type: { type: "string", enum: %w[income expense transfer household] },
        subcategory_id: c::ID,
        adjust_shared_expenses: c::BOOLEAN,
        limit: { type: "integer", minimum: 1, maximum: 500 }
      ), required: %w[start_date end_date group_key type], read: true,
        description: "Every movement behind one get_transactions_breakdown row (or one of its subcategories) in the period, newest first, in family currency with the same amounts the row adds up (default limit 200, truncated flag when there are more). Use type household for the caller's shares of household expenses, without account_ids."),
      c.definition("export_transactions_breakdown", filter, required: %w[start_date end_date], read: true,
        description: "CSV of income and expense categories with one column per (custom) month of the period and totals, as the classic reports export."),
      c.definition("get_account_forecast", { account_id: c::ID, horizon_months: { type: "integer", enum: ScheduledPayment::Forecast::HORIZONS } }, required: [ "account_id" ], read: true,
        description: "Projected future balance and monthly savings for a single account over the selected horizon, incorporating history and scheduled Agenda payments."),
      c.definition("get_wealth_forecast", { horizon_months: { type: "integer", enum: ScheduledPayment::WealthForecast::HORIZONS }, include_agenda: c::BOOLEAN }, read: true,
        description: "Projected future net worth and monthly savings across finance accounts over the selected horizon, optionally including scheduled Agenda payments.")
    ]
  end
end
