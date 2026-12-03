require "test_helper"

class Reports::TransactionsBreakdownTest < ActiveSupport::TestCase
  include EntriesTestHelper

  setup do
    @user = users(:family_admin)
    @family = @user.family
    @account = accounts(:depository)
    @period = Period.custom(start_date: Date.current.beginning_of_month, end_date: Date.current)
  end

  test "filters narrow groups and drop portfolio movements" do
    @account.entries.create!(name: "Groceries", date: Date.current, amount: "45", currency: "USD", entryable: Transaction.new(category: categories(:food_and_drink)))
    @account.entries.create!(name: "Salary", date: Date.current, amount: "-900", currency: "USD", entryable: Transaction.new(category: categories(:income)))

    breakdown = Reports::TransactionsBreakdown.new(@family, user: @user, period: @period, filters: { filter_category_id: categories(:food_and_drink).id, ignored: "x" })
    assert_equal [ categories(:food_and_drink).id ], breakdown.groups.map { |row| row[:category_id] }.uniq
    assert_equal [], breakdown.valuations
  end

  test "trades are neither spending nor income" do
    investment = accounts(:investment)
    before = Reports::TransactionsBreakdown.new(@family, user: @user, period: @period).groups

    create_trade(securities(:aapl), account: investment, qty: 2, date: Date.current, price: 100)
    create_trade(securities(:aapl), account: investment, qty: -1, date: Date.current, price: 120)

    assert_equal before, Reports::TransactionsBreakdown.new(@family, user: @user, period: @period).groups
  end

  test "accounts narrow the user's finance accounts" do
    @account.entries.create!(name: "Groceries", date: Date.current, amount: "45", currency: "USD", entryable: Transaction.new(category: categories(:food_and_drink)))

    breakdown = Reports::TransactionsBreakdown.new(@family, user: @user, period: @period, accounts: @family.accounts.where.not(id: @account.id))
    assert_not breakdown.groups.any? { |row| row[:category_id] == categories(:food_and_drink).id }
  end

  test "foreign movements convert at their own date and never at parity" do
    travel_to Date.new(2026, 6, 20) do
      period = Period.custom(start_date: Date.new(2026, 6, 1), end_date: Date.current)
      ExchangeRate.create!(from_currency: "CAD", to_currency: @family.currency, date: Date.new(2026, 6, 5), rate: "0.7")
      ExchangeRate.create!(from_currency: "CAD", to_currency: @family.currency, date: Date.current, rate: "0.9")
      @account.entries.create!(name: "Hotel", date: Date.new(2026, 6, 5), amount: "100", currency: "CAD",
        entryable: Transaction.new(category: categories(:food_and_drink)))

      group = Reports::TransactionsBreakdown.new(@family, user: @user, period: period).groups
        .find { |row| row[:category_id] == categories(:food_and_drink).id && row[:type] == "expense" }
      assert_equal BigDecimal("70"), group[:total]

      @account.entries.create!(name: "Ryokan", date: Date.new(2026, 6, 6), amount: "5000", currency: "JPY",
        entryable: Transaction.new(category: categories(:food_and_drink)))
      assert_raises(Money::ConversionError) { Reports::TransactionsBreakdown.new(@family, user: @user, period: period).groups }
    end
  end

  test "CSV neutralizes spreadsheet formulas in category names" do
    category = @family.categories.create!(name: "=HYPERLINK(1)", color: "#000000", lucide_icon: "shapes")
    @account.entries.create!(name: "Odd", date: Date.current, amount: "10", currency: "USD", entryable: Transaction.new(category: category))

    rows = CSV.parse(Reports::TransactionsBreakdown.new(@family, user: @user, period: @period).to_csv)
    assert_includes rows.map(&:first), "'=HYPERLINK(1)"
  end

  test "group entries list every entry of a row or subcategory newest first" do
    lunch = @account.entries.create!(name: "Lunch", date: Date.current, amount: "40", currency: "USD", entryable: Transaction.new(category: categories(:subcategory)))
    groceries = @account.entries.create!(name: "Groceries", date: Date.current.beginning_of_month, amount: "45", currency: "USD", entryable: Transaction.new(category: categories(:food_and_drink)))
    breakdown = Reports::TransactionsBreakdown.new(@family, user: @user, period: @period)
    group = breakdown.groups.find { |row| row[:category_id] == categories(:food_and_drink).id && row[:type] == "expense" }

    entries = breakdown.group_entries(key: categories(:food_and_drink).id, type: "expense")
    assert_equal group[:count], entries.size
    assert_equal group[:total], entries.sum { |record| record[:amount] }
    assert_includes entries.map { |record| record[:entry] }, lunch
    assert_includes entries.map { |record| record[:entry] }, groceries
    assert_operator entries.index { |record| record[:entry] == lunch }, :<, entries.index { |record| record[:entry] == groceries } unless Date.current.day == 1

    sub = breakdown.group_entries(key: categories(:food_and_drink).id, type: "expense", subcategory_id: categories(:subcategory).id)
    assert_includes sub.map { |record| record[:entry] }, lunch
    assert_not_includes sub.map { |record| record[:entry] }, groceries
    assert_equal categories(:subcategory), sub.find { |record| record[:entry] == lunch }[:category]

    assert_nil breakdown.group_entries(key: categories(:food_and_drink).id, type: "income")
    assert_nil breakdown.group_entries(key: categories(:food_and_drink).id, type: "expense", subcategory_id: SecureRandom.uuid)
    assert_not group.key?(:records)
  end
end
