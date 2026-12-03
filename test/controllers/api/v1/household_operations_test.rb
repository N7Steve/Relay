# frozen_string_literal: true

require "test_helper"

class Api::V1::HouseholdOperationsTest < ActionDispatch::IntegrationTest
  setup do
    @admin = users(:family_admin)
    @member = users(:family_member)
    @account = @admin.family.accounts.create!(name: "Checking Account", owner: @admin, balance: 0, currency: "USD", accountable: Depository.new)
    @account.share_with!(@member, permission: "full_control")
    @key = ApiKey.create!(user: @admin, name: "Household", scopes: %w[read_write], source: "web", display_key: "household_#{SecureRandom.hex(12)}")
    @period = { start_date: Date.current.beginning_of_month.iso8601, end_date: Date.current.end_of_month.iso8601 }
  end

  test "an agent configures members, records contributions, splits expenses and reads the report" do
    invoke("get_household", account_id: @account.id)
    assert_response :success, response.body
    assert_equal false, response.parsed_body["household"]
    assert_equal [ @admin.id, @member.id ].sort, response.parsed_body["eligible_users"].map { |row| row["user_id"] }.sort

    invoke("set_household_members", account_id: @account.id, members: [ { user_id: @admin.id }, { user_id: @member.id } ], idempotency_key: "members")
    assert_response :success, response.body
    assert response.parsed_body["household"]
    assert_not response.parsed_body.key?("contribution_name"), "contributions are named after each contributor"
    @member.profile_image.attach(io: file_fixture("profile_image.png").open, filename: "avatar.png", content_type: "image/png")
    invoke("get_household", account_id: @account.id)
    members = response.parsed_body["members"].index_by { |row| row["user_id"] }
    assert_equal [ "JD", @member.profile_image.blob.checksum ], members[@member.id].values_at("initials", "avatar_key")
    assert_equal [ "BD", nil ], members[@admin.id].values_at("initials", "avatar_key")

    deposit = @account.entries.create!(name: "Ingreso", date: Date.current, amount: -150, currency: "USD", entryable: Transaction.new)
    expense = @account.entries.create!(name: "Car", date: Date.current, amount: 300, currency: "USD", entryable: Transaction.new)

    invoke("list_household_contribution_candidates", account_id: @account.id)
    assert_response :success, response.body
    candidate = response.parsed_body["data"].find { |row| row["transaction_id"] == deposit.entryable_id }
    assert_nil candidate["suggested_contributor_id"]

    invoke("record_household_contribution", transaction_id: deposit.entryable_id, contributor_id: @member.id, purpose: "specific",
      notes: "Car deposit", funded_transaction_id: expense.entryable_id, idempotency_key: "record")
    assert_response :success, response.body
    assert_equal "specific", response.parsed_body["purpose"]
    assert_equal "Contribution · Jakob", deposit.reload.name

    invoke("set_transaction_household_split", transaction_id: expense.entryable_id, user_ids: [ @member.id ], idempotency_key: "split")
    assert_response :success, response.body
    assert_equal [ @member.id ], response.parsed_body.dig("transaction", "household_user_ids")

    invoke("list_household_contributions", @period.merge(account_id: @account.id, contributor_id: @member.id))
    assert_response :success, response.body
    assert_equal [ "Car deposit" ], response.parsed_body["data"].map { |row| row["notes"] }

    invoke("get_household_report", @period.merge(account_id: @account.id))
    assert_response :success, response.body
    member = response.parsed_body["members"].find { |row| row["user_id"] == @member.id }
    assert_equal "300.0", member["share"]
    assert_equal "150.0", member["contributed_specific"]
    assert_equal "-150.0", member["balance"]
    assert_equal "-150.0", response.parsed_body.dig("totals", "net_activity")

    invoke("get_financial_overview", {})
    assert_response :success, response.body
    overview = response.parsed_body["households"].find { |row| row["account_id"] == @account.id }
    assert_equal "0.0", overview["my_share"]

    invoke("delete_household_contribution", transaction_id: deposit.entryable_id, idempotency_key: "delete")
    assert_response :success, response.body
    assert_not HouseholdContribution.exists?(inflow_transaction_id: deposit.entryable_id)
    assert deposit.reload.transaction.household_contribution_declined?
  end

  test "the report shows each member's fund status against the member who put in most" do
    invoke("set_household_members", account_id: @account.id, idempotency_key: "members",
      members: [ { user_id: @admin.id }, { user_id: @member.id } ])
    assert_response :success, response.body
    assert response.parsed_body["members"].none? { |row| row.key?("monthly_contribution") }

    deposit = @account.entries.create!(name: "Ingreso", date: Date.current, amount: -200, currency: "USD", entryable: Transaction.new)
    @account.household_contributions.create!(inflow_transaction: deposit.transaction, contributor: @member)
    invoke("get_transaction", transaction_id: deposit.entryable_id)
    assert_response :success, response.body
    assert_equal({ "account_id" => @account.id, "inflow_transaction_id" => deposit.entryable_id, "contribution" => true, "contributor_id" => @member.id,
      "purpose" => "common", "suggested_contributor_id" => nil, "declined" => false }, response.parsed_body["household"])
    invoke("get_household_report", @period.merge(account_id: @account.id))
    assert_response :success, response.body
    members = response.parsed_body["members"].index_by { |row| row["user_id"] }
    assert_equal({ "target" => "200.0", "pending" => "200.0", "ahead" => "0.0" }, members.fetch(@admin.id)["common_fund"])
    assert_equal({ "target" => "200.0", "pending" => "0.0", "ahead" => "200.0" }, members.fetch(@member.id)["common_fund"])
    assert_not members.fetch(@admin.id).key?("monthly_contribution")

    @account.entries.create!(name: "Groceries", date: Date.current, amount: 90, currency: "USD", entryable: Transaction.new)
    invoke("get_activity_report", @period.merge(include_household_share: true))
    assert_response :success, response.body
    assert_equal "45.0", response.parsed_body.dig("household_share", "amount")
    assert response.parsed_body["includes_household_share"]

    get "/api/v1/accounts", params: { per_page: 100 }, headers: { "X-Api-Key" => @key.display_key }
    assert_response :success
    assert_equal 0.5, response.parsed_body["accounts"].find { |row| row["id"] == @account.id }["finance_share"]
  end

  test "a household in another currency reports during its month and stays out of personal cash flow" do
    travel_to Date.new(2026, 6, 10) do
      home = @admin.family.accounts.create!(name: "Casa", owner: @admin, balance: 0, currency: "CAD", accountable: Depository.new)
      home.share_with!(@member, permission: "full_control")
      invoke("set_household_members", account_id: home.id, idempotency_key: "cad-members",
        members: [ { user_id: @admin.id }, { user_id: @member.id } ])
      assert_response :success, response.body
      # Only today's rate exists: the month's last day is still in the future.
      ExchangeRate.create!(from_currency: "CAD", to_currency: "USD", date: Date.current, rate: "0.5")

      cash_flow_spending = lambda do
        get "/api/v1/cash_flow", params: { month: "2026-06-01" }, headers: { "X-Api-Key" => @key.display_key }
        assert_response :success, response.body
        response.parsed_body["spending"].to_d
      end
      before = cash_flow_spending.call
      home.entries.create!(name: "Groceries", date: Date.current, amount: 80, currency: "CAD", entryable: Transaction.new)

      month = { start_date: "2026-06-01", end_date: "2026-06-30" }
      invoke("get_activity_report", month)
      assert_response :success, response.body
      assert_equal "20.0", response.parsed_body.dig("household_share", "amount")

      invoke("get_transactions_breakdown", month)
      assert_response :success, response.body

      assert_equal before, cash_flow_spending.call, "household spending is reported apart, with the member's share"
    end
  end

  test "membership and contributions respect account permissions and eligibility" do
    invoke("set_household_members", account_id: @account.id, members: [ { user_id: @admin.id }, { user_id: users(:empty).id } ], idempotency_key: "bad-members")
    assert_response :unprocessable_entity

    invoke("get_household_report", @period.merge(account_id: @account.id))
    assert_response :unprocessable_entity

    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    reader = ApiKey.create!(user: @member, name: "Reader", scopes: %w[read_write], source: "web", display_key: "household_reader_#{SecureRandom.hex(12)}")
    @account.account_shares.find_by!(user: @member).update!(permission: "read_only")
    deposit = @account.entries.create!(name: "Ingreso", date: Date.current, amount: -50, currency: "USD", entryable: Transaction.new)
    post "/api/v1/actions/record_household_contribution", headers: { "X-Api-Key" => reader.display_key }, as: :json,
      params: { arguments: { transaction_id: deposit.entryable_id, contributor_id: @member.id, idempotency_key: "denied" } }
    assert_response :forbidden

    invoke("record_household_contribution", transaction_id: deposit.entryable_id, contributor_id: users(:empty).id, idempotency_key: "outsider")
    assert_response :unprocessable_entity
  end

  test "the overview summarizes wealth, lifetime balances, adjustments and fundable expenses" do
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    deposit = @account.entries.create!(name: "Ingreso", date: Date.current, amount: -90, currency: "USD", entryable: Transaction.new)
    expense = @account.entries.create!(name: "Groceries", date: Date.current, amount: 40, currency: "USD", entryable: Transaction.new)
    adjustment = @account.entries.create!(name: "Fix", date: Date.current, amount: 5, currency: "USD",
      entryable: Transaction.new(household_adjustment: true))
    @account.household_contributions.create!(inflow_transaction: deposit.transaction, contributor: @member, purpose: "common")

    invoke("get_household_overview", @period.merge(account_id: @account.id))

    assert_response :success, response.body
    body = response.parsed_body
    assert_equal @account.id, body["account_id"]
    assert_equal @admin.family.currency, body["currency"]
    assert_includes body["accounts"].map { |row| row["account_id"] }, @account.id
    assert body["wealth_accounts"]
    assert body["portfolio"].key?("net")
    member = body.dig("lifetime", "members").find { |row| row["user_id"] == @member.id }
    assert_equal "90.0", member["contributed"]
    assert_equal "90.0", member["contributed_common"]
    assert_equal "90.0", member["ahead"]
    admin = body.dig("lifetime", "members").find { |row| row["user_id"] == @admin.id }
    assert_equal "90.0", admin["shortfall"]
    assert_equal "0.0", admin["contributed_common"]
    assert_equal [ { "month" => Date.current.beginning_of_month.iso8601, "members" => { @admin.id => "0.0", @member.id => "90.0" } } ],
      body["contribution_months"]
    assert_equal [ adjustment.entryable_id ], body["adjustments"].map { |row| row["transaction_id"] }
    assert_includes body["expenses"].map { |row| row["transaction_id"] }, expense.entryable_id

    invoke("list_household_contributions", account_id: @account.id)
    assert_equal false, response.parsed_body["data"].sole["excluded"]

    invoke("get_household_report", @period.merge(account_id: @account.id))
    assert_equal "0.0", response.parsed_body.dig("totals", "mortgage_paid")
  end

  test "the overview's wealth history starts where history_start_date asks, never before the first balance" do
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    @account.balances.create!(date: 3.years.ago.to_date, currency: "USD", balance: 100, start_cash_balance: 100)
    @account.balances.create!(date: Date.current, currency: "USD", balance: 400, start_cash_balance: 400)
    history_start = ->(extra = {}) do
      invoke("get_household_overview", @period.merge(account_id: @account.id).merge(extra))
      assert_response :success, response.body
      Date.iso8601(response.parsed_body.dig("history", "start_date"))
    end

    assert_equal 1.year.ago.to_date, history_start.call
    assert_equal 30.days.ago.to_date, history_start.call(history_start_date: 30.days.ago.to_date.iso8601)
    all_time = history_start.call(history_start_date: "1970-01-01")
    assert_operator all_time, :<=, 3.years.ago.to_date
    assert_operator all_time, :>, Date.new(1970, 1, 1)
    assert_equal Date.current.iso8601, response.parsed_body.dig("history", "end_date")

    invoke("get_household_overview", @period.merge(account_id: @account.id, history_start_date: "2026-02-30"))
    assert_response :unprocessable_entity
  end

  test "the overview needs a household account the caller belongs to" do
    invoke("get_household_overview", @period)
    assert_response :not_found

    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    invoke("get_household_overview", @period.merge(account_id: accounts(:depository).id))
    assert_response :not_found

    invoke("get_household_overview", start_date: "2026-13-01", end_date: @period[:end_date])
    assert_response :unprocessable_entity
  end

  test "suggested contributions are recorded from confirmed member transfers" do
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    personal = @admin.family.accounts.create!(name: "Personal", owner: @member, balance: 200, currency: "USD", accountable: Depository.new)
    transfer = Transfer::Creator.new(family: @admin.family, source_account_id: personal.id, destination_account_id: @account.id,
      date: Date.current, amount: 25).create
    HouseholdContribution.where(inflow_transaction_id: transfer.inflow_transaction_id).delete_all

    invoke("record_suggested_household_contributions", @period.merge(account_id: @account.id, idempotency_key: "suggested"))

    assert_response :success, response.body
    assert_equal 1, response.parsed_body["recorded"]
    assert_equal @member.id, response.parsed_body["contributions"].sole["contributor_id"]
    assert HouseholdContribution.exists?(inflow_transaction_id: transfer.inflow_transaction_id)

    @account.account_shares.find_by!(user: @member).update!(permission: "read_only")
    reader = ApiKey.create!(user: @member, name: "Reader", scopes: %w[read_write], source: "web", display_key: "household_ro_#{SecureRandom.hex(12)}")
    post "/api/v1/actions/record_suggested_household_contributions", headers: { "X-Api-Key" => reader.display_key }, as: :json,
      params: { arguments: @period.merge(account_id: @account.id, idempotency_key: "denied") }
    assert_response :forbidden
  end

  test "a transfer into a household account is a contribution unless the member opts out" do
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    personal = @admin.family.accounts.create!(name: "Own", owner: @admin, balance: 200, currency: "USD", accountable: Depository.new)
    args = { source_account_id: personal.id, destination_account_id: @account.id, date: Date.current.iso8601, amount: "25" }

    invoke("create_transfer", args.merge(idempotency_key: "contribution"))
    assert_response :success, response.body
    contribution = HouseholdContribution.find_by!(inflow_transaction_id: response.parsed_body.dig("inflow", "transaction_id"))
    assert_equal @admin, contribution.contributor
    assert_equal contribution.normalized_name, contribution.entry.reload.name

    invoke("create_transfer", args.merge(name: "Rent refund", household_contribution: false, idempotency_key: "plain"))
    assert_response :success, response.body
    inflow = Transaction.find(response.parsed_body.dig("inflow", "transaction_id"))
    assert_nil inflow.recorded_household_contribution
    assert inflow.household_contribution_declined?
    assert_equal "Rent refund", inflow.entry.name
    assert_not HouseholdContribution.candidates_for(@account).exists?(entryable_id: inflow.id)
  end

  test "household tools are part of the MCP catalog" do
    %w[get_household set_household_members get_household_report list_household_contributions list_household_contribution_candidates
      record_household_contribution delete_household_contribution set_transaction_household_split
      get_household_overview record_suggested_household_contributions].each do |name|
      assert Mcp::Catalog.all.key?(name), name
    end
    assert_equal "accounts", Mcp::ChangeSet.domain_for("record_household_contribution")
  end

  test "a contribution does not expose private source account references" do
    @account.replace_household_members!([ { user_id: @admin.id }, { user_id: @member.id } ])
    personal = @admin.family.accounts.create!(name: "Private source", owner: @member, balance: 20, currency: "USD", accountable: Depository.new)
    Transfer::Creator.new(family: @admin.family, source_account_id: personal.id, destination_account_id: @account.id,
      date: Date.current, amount: 10).create

    invoke("list_household_contributions", account_id: @account.id)
    assert_response :success
    contribution = response.parsed_body.fetch("data").sole
    assert_equal @member.id, contribution["contributor_id"]
    assert_nil contribution["transfer_id"]
    assert_nil contribution["source_account_id"]
    assert_nil contribution["source_transaction_id"]
  end

  private
    def invoke(name, args)
      post "/api/v1/actions/#{name}", params: { arguments: args }, headers: { "X-Api-Key" => @key.display_key }, as: :json
    end
end
