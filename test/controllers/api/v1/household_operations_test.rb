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
    assert_equal "Contribution · Checking Account", deposit.reload.name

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

  test "household tools are part of the MCP catalog" do
    %w[get_household set_household_members get_household_report list_household_contributions list_household_contribution_candidates
      record_household_contribution delete_household_contribution set_transaction_household_split].each do |name|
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
