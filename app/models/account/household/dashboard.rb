class Account::Household::Dashboard
  attr_reader :accounts, :period, :account

  def initialize(user, period:, account_id: nil)
    @user = user
    @period = period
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
    amounts = activity_accounts.group_by(&:classification).transform_values do |records|
      records.sum { |record| record.balance_money.exchange_to(currency).amount }
    end
    assets = amounts.fetch("asset", 0)
    liabilities = amounts.fetch("liability", 0)
    { assets: Money.new(assets, currency), liabilities: Money.new(liabilities, currency), net: Money.new(assets - liabilities, currency) }
  end

  def history
    account_ids = activity_accounts.map(&:id)
    first_balance = Balance.where(account_id: account_ids).minimum(:date)
    return unless first_balance && first_balance < Date.current

    chart_period = Period.custom(start_date: [ first_balance, 1.year.ago.to_date ].max, end_date: Date.current)
    Balance::ChartSeriesBuilder.new(account_ids: account_ids, currency: currency, period: chart_period).balance_series
  end

  def mortgages
    scope = @user.accessible_accounts.visible.mortgage_loans
    source_transactions = Entry.where(account_id: activity_accounts.map(&:id), entryable_type: "Transaction").select(:entryable_id)
    destinations = Transfer.confirmed.where(outflow_transaction_id: source_transactions).select(:inflow_transaction_id)
    paid_loans = Entry.where(entryable_id: destinations, entryable_type: "Transaction").select(:account_id)
    scheduled_loans = @user.family.scheduled_payments.transfer.where(account_id: activity_accounts.map(&:id)).select(:target_account_id)

    scope.where(id: paid_loans).or(scope.where(id: scheduled_loans)).or(scope.where(id: accounts.map(&:id)))
      .alphabetically.includes(:accountable).to_a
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
end
