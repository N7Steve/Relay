# The user's share of the expenses of the household accounts they belong to,
# by top-level category, as Account::Household::Report divides them (by weight
# or by each movement's own members), in the family currency. Reports show it
# apart: household activity never enters personal income, expenses or savings.
class Reports::HouseholdExpenses
  Row = Data.define(:category, :amount, :household_amount, :account_ids, :entries)

  # accounts: the household accounts to read; those the user is not a member
  # of are skipped.
  def initialize(family, user:, period:, accounts:)
    @family = family
    @user = user
    @period = period
    @accounts = accounts
  end

  # Household accounts where the user has a share.
  def accounts
    reports.map(&:account)
  end

  # Categories with a share for the user, largest first.
  def rows
    @rows ||= begin
      grouped = {}
      reports.each do |report|
        report.categories.each do |category_row|
          mine = category_row.shares.fetch(@user.id, 0).to_d
          next if mine.zero?

          row = grouped[category_row.category&.id] ||= { category: category_row.category, amount: 0.to_d, household_amount: 0.to_d, account_ids: [], entries: [] }
          row[:amount] += convert(mine, report.currency)
          row[:household_amount] += convert(category_row.amount, report.currency)
          row[:account_ids] |= [ report.account.id ]
          report.expense_movements(category_row.category&.id).each do |entry, amount|
            row[:entries] << { entry: entry, amount: convert(amount, report.currency) }
          end
        end
      end
      grouped.values.map { |row| Row.new(**row) }.sort_by { |row| -row.amount }
    end
  end

  def total
    rows.sum(0.to_d, &:amount)
  end

  def household_total
    reports.sum(0.to_d) { |report| convert(report.expenses, report.currency) }
  end

  def group_entries(key:, subcategory_id: nil)
    row = rows.find { |item| (item.category&.id || "uncategorized") == key }
    return [] unless row

    entries = row.entries
    entries = entries.select { |record| record[:entry].transaction.category_id == subcategory_id } if subcategory_id
    entries.sort_by { |record| [ record[:entry].date, record[:entry].id ] }.reverse
  end

  private
    def reports
      @reports ||= @accounts.map { |account| Account::Household::Report.new(account, period: @period, detail_user: @user) }
        .select { |report| report.member_for(@user) }
    end

    # One rate per currency for the period: its last day, or today while the
    # period is still running (no rate exists for a future date).
    def convert(amount, currency)
      @rates ||= {}
      rate = @rates[currency] ||= Money.new(1, currency).exchange_to(@family.currency, date: [ @period.end_date, Date.current ].min).amount
      amount * rate
    end
end
