class Account::Household::Dashboard
  attr_reader :accounts, :period, :account

  # history_start: first day of the wealth history (default: one year ago);
  # it never starts before the first recorded balance.
  def initialize(user, period:, account_id: nil, history_start: nil)
    @user = user
    @period = period
    @history_start = history_start
    @accounts = user.household_accounts.includes(:accountable).alphabetically.to_a
    raise ActiveRecord::RecordNotFound if accounts.empty?

    @account = if account_id.present?
      activity_accounts.find { |item| item.id == account_id } || raise(ActiveRecord::RecordNotFound)
    else
      activity_accounts.find(&:depository?) || activity_accounts.first
    end
  end

  def activity_accounts
    @activity_accounts ||= accounts.reject(&:mortgage_loan?)
  end

  def currency
    @user.family.currency
  end

  def portfolio
    return if wealth_accounts.empty?

    amounts = wealth_accounts.group_by(&:classification).transform_values do |records|
      records.sum { |record| record.balance_money.exchange_to(currency).amount }
    end
    assets = amounts.fetch("asset", 0)
    liabilities = amounts.fetch("liability", 0)
    { assets: Money.new(assets, currency), liabilities: Money.new(liabilities, currency), net: Money.new(assets - liabilities, currency) }
  end

  def history
    account_ids = wealth_accounts.map(&:id)
    first_balance = Balance.where(account_id: account_ids).minimum(:date)
    return unless first_balance && first_balance < Date.current

    start = [ [ first_balance, @history_start || 1.year.ago.to_date ].max, Date.current.prev_day ].min
    chart_period = Period.custom(start_date: start, end_date: Date.current)
    Balance::ChartSeriesBuilder.new(account_ids: account_ids, currency: currency, period: chart_period).balance_series
  end

  def wealth_accounts?
    wealth_accounts.any?
  end

  def lifetime_report
    today = Date.current
    first_date = account.entries.where(entryable_type: "Transaction", date: ..today).minimum(:date) || today
    account.household_report(period: Period.custom(start_date: first_date, end_date: today))
  end

  CHART_MONTHS = 12

  # Each member's common fund contributions per month, in the account
  # currency, for the twelve months up to the selected one (or since the first
  # contribution): [{ month: Date, members: { user_id => BigDecimal } }].
  def contribution_months
    last = [ period.end_date, Date.current ].min.beginning_of_month
    scope = account.household_contributions.where(purpose: "common").joins(inflow_transaction: :entry).where(entries: { excluded: false })
    first = scope.where(entries: { date: ..last.end_of_month }).minimum("entries.date")
    return [] unless first

    start = [ first.beginning_of_month, last << (CHART_MONTHS - 1) ].max
    member_ids = account.household_members.map(&:user_id)
    months = {}
    month = start
    while month <= last
      months[month] = member_ids.index_with { 0.to_d }
      month = month.next_month
    end

    scope.where(entries: { date: start..last.end_of_month })
      .group(Arel.sql("DATE_TRUNC('month', entries.date)::date"), :contributor_id, "entries.currency").sum("entries.amount")
      .each do |(bucket, contributor_id, entry_currency), amount|
        totals = months[bucket.to_date]
        next unless totals&.key?(contributor_id)

        money = Money.new(-amount, entry_currency)
        money = money.exchange_to(account.currency, date: [ bucket.to_date.end_of_month, Date.current ].min) unless entry_currency == account.currency
        totals[contributor_id] += money.amount
      end
    months.map { |date, totals| { month: date, members: totals } }
  end

  def adjustments
    account.entries.where(entryable_type: "Transaction", date: period.start_date..period.end_date)
      .excluding_split_parents.where(entryable_id: Transaction.where(household_adjustment: true).select(:id))
      .order(date: :desc, id: :asc)
  end

  def contributions
    account.household_contributions.chronological.includes(:contributor, :funded_transaction, inflow_transaction: :entry)
      .where(entries: { date: period.start_date..period.end_date })
  end

  def candidates
    HouseholdContribution.candidates_for(account).where(date: period.start_date..period.end_date)
      .includes(entryable: :transfer_as_inflow).order(date: :desc, id: :asc).limit(50)
  end

  private
    def wealth_accounts
      @wealth_accounts ||= member_wealth_scope.to_a
    end

    # Household membership grants access to the aggregate through this dashboard.
    # Individual accounts still use their usual access rules.
    def member_wealth_scope
      member_ids = (account || accounts.first).household_members.select(:user_id)
      shared_ids = AccountShare.where(user_id: member_ids, include_in_finances: true).select(:account_id)
      scope = @user.family.accounts.visible.included_in_net_worth
      # The household's own accounts count in full here, even when someone
      # keeps them outside their finances.
      member_account_ids = scope.where(owner_id: member_ids).or(scope.where(id: shared_ids)).pluck(:id)
      @user.family.accounts.visible.where(id: member_account_ids + activity_accounts.map(&:id))
    end
end
