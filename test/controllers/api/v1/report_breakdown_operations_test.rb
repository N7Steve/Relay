# frozen_string_literal: true

require "test_helper"

class Api::V1::ReportBreakdownOperationsTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_admin)
    @key = ApiKey.create!(user: @user, name: "Breakdown", scopes: %w[read], source: "web", display_key: "breakdown_#{SecureRandom.hex(12)}")
    @period = { start_date: Date.current.beginning_of_month.iso8601, end_date: Date.current.iso8601 }
    @account = accounts(:depository)
  end

  test "transactions breakdown groups categories with subcategories entries counts and totals" do
    @account.entries.create!(name: "Lunch", date: Date.current, amount: "40", currency: "USD", entryable: Transaction.new(category: categories(:subcategory)))
    @account.entries.create!(name: "Dinner", date: Date.current, amount: "60", currency: "USD", entryable: Transaction.new(category: categories(:subcategory), shared_expense: true))
    @account.entries.create!(name: "Salary", date: Date.current, amount: "-1000", currency: "USD", entryable: Transaction.new(category: categories(:income)))

    invoke("get_transactions_breakdown", @period)
    assert_response :success, response.body
    body = response.parsed_body
    period = Period.custom(start_date: Date.current.beginning_of_month, end_date: Date.current)
    expected = Reports::TransactionsBreakdown.new(@user.family, user: @user, period: period).groups
    assert_equal expected.size, body.fetch("groups").size
    food = body.fetch("groups").find { |row| row["category_id"] == categories(:food_and_drink).id && row["type"] == "expense" }
    assert_equal expected.find { |row| row[:category_id] == categories(:food_and_drink).id && row[:type] == "expense" }[:total].to_d, food.fetch("total").to_d
    sub = food.fetch("subcategories").find { |row| row["category_id"] == categories(:subcategory).id }
    assert_equal 2, sub.fetch("count")
    assert_equal %w[Dinner Lunch], sub.fetch("entries").map { |row| row.fetch("name") }
    assert_equal "60.0", sub.fetch("entries").first.fetch("amount")
    assert_equal @account.name, sub.fetch("entries").first.fetch("account_name")
    assert body.dig("totals", "income").to_d >= 1000
    assert_kind_of Array, body.fetch("valuations")

    invoke("get_transactions_breakdown", @period.merge(adjust_shared_expenses: true, sort_by: "count", sort_direction: "asc"))
    assert_response :success, response.body
    adjusted = response.parsed_body.fetch("groups").find { |row| row["category_id"] == categories(:food_and_drink).id && row["type"] == "expense" }
    assert_operator adjusted.fetch("total").to_d, :<, food.fetch("total").to_d
  end

  test "transactions breakdown lists managed portfolio movements apart from income and expenses" do
    user = users(:empty)
    @key.update!(user: user)
    user.family.accounts.create!(name: "Cash", balance: 0, currency: "USD", accountable: Depository.new)
    portfolio = user.family.accounts.create!(name: "Managed", balance: 0, currency: "USD", accountable: Investment.new(subtype: "roboadvisor"))
    Reports::Activity.any_instance.stubs(:investment_returns_by_account).returns([ [ portfolio, Money.new(250, "USD") ] ])

    invoke("get_transactions_breakdown", @period)
    assert_response :success, response.body
    assert_equal [ { "account_id" => portfolio.id, "name" => "Managed", "amount" => { "amount" => "250.0", "currency" => "USD" } } ],
      response.parsed_body.fetch("valuations")
    assert_equal [], response.parsed_body.fetch("groups")
  end

  test "transactions breakdown shows the user's share of household expenses apart from personal totals" do
    member = users(:family_member)
    household = @user.family.accounts.create!(name: "Hipoteca", owner: @user, balance: 0, currency: "USD", accountable: Depository.new)
    household.share_with!(member, permission: "full_control")
    household.replace_household_members!([ { user_id: @user.id }, { user_id: member.id } ])

    invoke("get_transactions_breakdown", @period)
    assert_response :success, response.body
    personal = response.parsed_body
    assert_equal({ "total" => "0.0", "household_total" => "0.0", "accounts" => [ { "account_id" => household.id, "name" => "Hipoteca" } ], "categories" => [] },
      personal.fetch("household_expenses"))

    household.entries.create!(name: "Groceries", date: Date.current, amount: "90", currency: "USD", entryable: Transaction.new(category: categories(:food_and_drink)))
    household.entries.create!(name: "Fee", date: Date.current, amount: "30", currency: "USD", entryable: Transaction.new)

    invoke("get_transactions_breakdown", @period)
    assert_response :success, response.body
    body = response.parsed_body
    assert_equal personal.fetch("totals"), body.fetch("totals")
    assert_equal personal.fetch("groups"), body.fetch("groups")
    household_expenses = body.fetch("household_expenses")
    assert_equal "60.0", household_expenses.fetch("total")
    assert_equal "120.0", household_expenses.fetch("household_total")
    food, other = household_expenses.fetch("categories")
    assert_equal [ categories(:food_and_drink).id, categories(:food_and_drink).name, "45.0", "90.0", [ household.id ] ],
      food.values_at("category_id", "name", "total", "household_total", "account_ids")
    assert_equal [ "uncategorized", nil, "15.0" ], other.values_at("key", "category_id", "total")

    invoke("get_transactions_breakdown", @period.merge(account_ids: [ @account.id ]))
    assert_response :success, response.body
    assert_nil response.parsed_body["household_expenses"]
  end

  test "transactions breakdown has no household block outside households" do
    invoke("get_transactions_breakdown", @period)
    assert_response :success, response.body
    assert_nil response.parsed_body.fetch("household_expenses")
  end

  test "household categories expand to the caller's share of expenses and refunds" do
    member = users(:family_member)
    household = @user.family.accounts.create!(name: "Shared", owner: @user, balance: 0, currency: "USD", accountable: Depository.new)
    household.share_with!(member, permission: "full_control")
    household.replace_household_members!([ { user_id: @user.id }, { user_id: member.id } ])
    category = categories(:food_and_drink)
    subcategory = categories(:subcategory)
    create = ->(name, amount, category, **attributes) do
      household.entries.create!(name: name, amount: amount, currency: "USD", date: Date.current,
        entryable: Transaction.new(category: category, **attributes))
    end
    create.call("Groceries", 81.01, subcategory)
    create.call("Refund", -11, subcategory)
    create.call("Direct expense", 20.01, category)
    create.call("Other member", 30, subcategory, household_user_ids: [ member.id ])
    create.call("Excluded", 100, subcategory).update!(excluded: true)
    create.call("Fee", 5, nil)

    invoke("get_transactions_breakdown", @period)
    assert_response :success, response.body
    food, uncategorized = response.parsed_body.dig("household_expenses", "categories")
    assert_equal 3, food.fetch("count")
    sub = food.fetch("subcategories").sole
    assert_equal [ subcategory.id, 2 ], sub.values_at("category_id", "count")
    assert_equal [], uncategorized.fetch("subcategories")

    args = @period.merge(type: "household", group_key: food.fetch("key"))
    invoke("get_transactions_breakdown_entries", args)
    assert_response :success, response.body
    assert_equal food.fetch("total"), response.parsed_body.fetch("total")
    assert_equal [ "Direct expense", "Groceries", "Refund" ], response.parsed_body.fetch("entries").pluck("name").sort
    assert_equal food.fetch("total").to_d, response.parsed_body.fetch("entries").sum { |entry| entry.fetch("amount").to_d }

    invoke("get_transactions_breakdown_entries", args.merge(subcategory_id: subcategory.id, limit: 1))
    assert_response :success, response.body
    assert_equal [ sub.fetch("total"), 2, true ], response.parsed_body.values_at("total", "count", "truncated")

    invoke("get_transactions_breakdown_entries", args.merge(group_key: "uncategorized"))
    assert_response :success, response.body
    assert_equal uncategorized.fetch("total"), response.parsed_body.fetch("total")
    assert_equal [ "Fee" ], response.parsed_body.fetch("entries").pluck("name")

    invoke("get_transactions_breakdown_entries", args.merge(account_ids: [ household.id ]))
    assert_response :unprocessable_entity

    @key.update!(user: users(:empty))
    invoke("get_transactions_breakdown_entries", args)
    assert_response :success, response.body
    assert_empty response.parsed_body.fetch("entries")
  end

  test "transactions breakdown export returns the monthly category CSV" do
    @account.entries.create!(name: "=Groceries", date: Date.current, amount: "45", currency: "USD", entryable: Transaction.new(category: categories(:food_and_drink)))

    invoke("export_transactions_breakdown", @period)
    assert_response :success, response.body
    body = response.parsed_body
    assert_equal "text/csv", body.fetch("content_type")
    assert_match(/\Atransactions_breakdown_\d{8}_to_\d{8}\.csv\z/, body.fetch("filename"))
    rows = CSV.parse(body.fetch("csv"))
    assert_equal "Category", rows.first.first
    assert_equal "Total", rows.first.last
    assert_includes rows.map(&:first), "EXPENSES"
    assert_includes rows.map(&:first), categories(:food_and_drink).name
  end

  test "breakdown actions validate periods accounts and credentials" do
    invoke("get_transactions_breakdown", @period.merge(start_date: "2026-02-30"))
    assert_response :unprocessable_entity
    invoke("export_transactions_breakdown", @period.merge(start_date: "2027-01-01", end_date: "2026-01-01"))
    assert_response :unprocessable_entity
    invoke("get_transactions_breakdown", @period.merge(sort_by: "name"))
    assert_response :unprocessable_entity

    @account.update!(financial_treatment: "tracking")
    invoke("get_transactions_breakdown", @period.merge(account_ids: [ @account.id ]))
    assert_response :unprocessable_entity

    post "/api/v1/actions/get_transactions_breakdown", params: { arguments: @period }, as: :json
    assert_response :unauthorized
  end

  test "breakdown never reveals another member's private account" do
    member = users(:family_member)
    @key.update!(user: member)
    private_account = accounts(:depository)
    AccountShare.where(user: member, account: private_account).delete_all
    private_account.entries.create!(name: "Private spend", date: Date.current, amount: "77", currency: "USD", entryable: Transaction.new(category: categories(:subcategory)))

    invoke("get_transactions_breakdown", @period)
    assert_response :success, response.body
    names = response.parsed_body.fetch("groups").flat_map { |row| row.fetch("subcategories") }.flat_map { |row| row.fetch("entries") }.map { |row| row.fetch("name") }
    assert_not_includes names, "Private spend"
  end

  test "breakdown entries list every movement behind a row with its amounts" do
    @account.entries.create!(name: "Lunch", date: Date.current, amount: "40", currency: "USD", entryable: Transaction.new(category: categories(:subcategory)))
    @account.entries.create!(name: "Dinner", date: Date.current, amount: "60", currency: "USD", entryable: Transaction.new(category: categories(:subcategory), shared_expense: true))
    invoke("get_transactions_breakdown", @period)
    food = response.parsed_body.fetch("groups").find { |row| row["category_id"] == categories(:food_and_drink).id && row["type"] == "expense" }

    invoke("get_transactions_breakdown_entries", @period.merge(group_key: food.fetch("key"), type: "expense"))
    assert_response :success, response.body
    body = response.parsed_body
    assert_equal food.fetch("count"), body.fetch("count")
    assert_equal food.fetch("total").to_d, body.fetch("total").to_d
    assert_equal false, body.fetch("truncated")
    dinner = body.fetch("entries").find { |row| row["name"] == "Dinner" }
    assert_equal "60.0", dinner.fetch("amount")
    assert_equal true, dinner.fetch("shared_expense")
    assert_equal "Transaction", dinner.fetch("entryable_type")
    assert_equal Entry.find(dinner.fetch("entry_id")).entryable_id, dinner.fetch("transaction_id")
    assert_equal({ "id" => @account.id, "name" => @account.name }, dinner.fetch("account"))
    assert_equal categories(:subcategory).id, dinner.dig("category", "id")

    invoke("get_transactions_breakdown_entries", @period.merge(group_key: food.fetch("key"), type: "expense", subcategory_id: categories(:subcategory).id,
      adjust_shared_expenses: true, limit: 1))
    assert_response :success, response.body
    adjusted = response.parsed_body
    assert_equal 2, adjusted.fetch("count")
    assert_equal 1, adjusted.fetch("entries").size
    assert_equal true, adjusted.fetch("truncated")
    assert_operator adjusted.fetch("total").to_d, :<, 100

    invoke("get_transactions_breakdown_entries", @period.merge(group_key: "missing", type: "expense"))
    assert_response :success, response.body
    assert_equal [ 0, [] ], response.parsed_body.values_at("count", "entries")
  end

  test "breakdown entries validate input and credentials" do
    invoke("get_transactions_breakdown_entries", @period.merge(type: "expense"))
    assert_response :unprocessable_entity
    invoke("get_transactions_breakdown_entries", @period.merge(group_key: "uncategorized", type: "savings"))
    assert_response :unprocessable_entity
    invoke("get_transactions_breakdown_entries", @period.merge(group_key: "uncategorized", type: "expense", limit: 501))
    assert_response :unprocessable_entity
    invoke("get_transactions_breakdown_entries", @period.merge(group_key: "uncategorized", type: "expense", start_date: "2026-02-30"))
    assert_response :unprocessable_entity

    post "/api/v1/actions/get_transactions_breakdown_entries", params: { arguments: @period.merge(group_key: "uncategorized", type: "expense") }, as: :json
    assert_response :unauthorized
  end

  test "breakdown entries never reveal another member's private account" do
    member = users(:family_member)
    @key.update!(user: member)
    AccountShare.where(user: member, account: @account).delete_all
    @account.entries.create!(name: "Private spend", date: Date.current, amount: "77", currency: "USD", entryable: Transaction.new(category: categories(:subcategory)))

    invoke("get_transactions_breakdown_entries", @period.merge(group_key: categories(:food_and_drink).id, type: "expense"))
    assert_response :success, response.body
    assert_not_includes response.parsed_body.fetch("entries").map { |row| row.fetch("name") }, "Private spend"
  end

  test "investment report lists top holdings" do
    invoke("get_investment_report", @period)
    assert_response :success, response.body
    assert_kind_of Array, response.parsed_body.fetch("top_holdings")
  end

  private
    def invoke(name, args)
      post "/api/v1/actions/#{name}", params: { arguments: args }, headers: { "X-Api-Key" => @key.display_key }, as: :json
    end
end
