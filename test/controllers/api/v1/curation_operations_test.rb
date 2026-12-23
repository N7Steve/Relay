# frozen_string_literal: true

require "test_helper"

class Api::V1::CurationOperationsTest < ActionDispatch::IntegrationTest
  setup do
    @admin = users(:family_admin)
    @member = users(:family_member)
    @account = Account.create_and_sync({ name: "Curated checking", balance: 800, currency: "USD", accountable_type: "Depository",
      owner: @admin, family: @admin.family }, opening_balance_date: 30.days.ago.to_date)
    @entry = @account.entries.create!(name: "LIQ. PROPIA CTA.", date: 3.days.ago.to_date, amount: -2, currency: "USD", entryable: Transaction.new)
    # The member reaches the account only through an explicit share.
    AccountShare.where(account: @account, user: @member).delete_all
    @key = api_key(@admin, %w[read_write])
  end

  test "knowledge is created, recognized, refined with optimistic versions and deleted" do
    invoke("create_knowledge_entry", title: "Remuneración nómina", body: "LIQ. PROPIA CTA. es la remuneración de la cuenta nómina.",
      concepts: [ "LIQ. PROPIA CTA." ], topic: "identification", idempotency_key: "k1")
    assert_response :success, response.body
    created = response.parsed_body
    assert_equal [ "hypothesis", "global", "api", 0 ], created.values_at("status", "scope", "last_channel", "version")

    invoke("create_knowledge_entry", title: "Cuenta nómina", body: "Duplicado", concepts: [ "liq. propia cta." ], account_id: @account.id,
      status: "validated", idempotency_key: "k2")
    assert_response :success, response.body
    assert_equal [ [ created["id"], nil ] ], response.parsed_body["overlapping"].map { |row| row.values_at("id", "account_id") },
      "an account entry that shares a concept with a global one is reported, with its scope"

    invoke("search_knowledge", recognize: [ "LIQ. PROPIA CTA. 11/2026" ], account_id: @account.id)
    assert_response :success, response.body
    assert_equal 2, response.parsed_body.dig("pagination", "total_count")
    invoke("search_knowledge", account_id: @account.id, include_global: false, status: "validated")
    assert_equal [ "Cuenta nómina" ], response.parsed_body["data"].map { |row| row["title"] }

    invoke("update_knowledge_entry", entry_id: created["id"], status: "validated", expected_version: 0, idempotency_key: "k3")
    assert_response :success, response.body
    assert_equal [ "validated", 1 ], response.parsed_body.values_at("status", "version")
    assert response.parsed_body["validated_at"]

    invoke("update_knowledge_entry", entry_id: created["id"], body: "Stale edit", expected_version: 0, idempotency_key: "k4")
    assert_response :unprocessable_entity
    assert_includes response.parsed_body["message"], "changed since it was read"

    invoke("delete_knowledge_entry", entry_id: created["id"], idempotency_key: "k5")
    assert_response :success, response.body
    assert_not KnowledgeEntry.exists?(created["id"])
  end

  test "knowledge is personal: global means global for its owner, never for other users or administrators" do
    member_key = api_key(@member, %w[read_write])
    invoke("create_knowledge_entry", title: "Member global", body: "Rule", concepts: [ "BIZUM" ], idempotency_key: "m1", key: member_key)
    assert_response :success, response.body
    member_entry = response.parsed_body
    assert_equal [ "global", true ], [ member_entry["scope"], member_entry.dig("capabilities", "manage") ]

    invoke("create_knowledge_entry", title: "Private", body: "Rule", account_id: @account.id, idempotency_key: "m2", key: member_key)
    assert_response :not_found, "account knowledge needs access to the account"

    @admin.knowledge_entries.create!(family: @admin.family, title: "Admin global", body: "Rule", concepts: [ "BIZUM" ], last_channel: "web")
    @admin.knowledge_entries.create!(family: @admin.family, title: "Admin checking", body: "Rule", account: @account, last_channel: "web")
    invoke("search_knowledge", key: member_key)
    assert_equal [ "Member global" ], response.parsed_body["data"].map { |row| row["title"] }
    invoke("get_knowledge_entry", entry_id: member_entry["id"], key: member_key)
    assert_empty response.parsed_body["overlapping"], "another user's entry with the same concept is not an overlap"

    invoke("search_knowledge", recognize: [ "BIZUM DE ANA" ])
    assert_equal [ "Admin global" ], response.parsed_body["data"].map { |row| row["title"] }, "an administrator does not see a member's knowledge"
    invoke("update_knowledge_entry", entry_id: member_entry["id"], body: "Taken over", idempotency_key: "a1")
    assert_response :not_found
    invoke("get_context")
    assert_equal 2, response.parsed_body.dig("knowledge", "hypotheses") + response.parsed_body.dig("knowledge", "validated")
  end

  test "review points expose the user's corrections" do
    invoke("create_review_point", account_id: @account.id, start_date: 10.days.ago.to_date.iso8601, notes: "After sync", idempotency_key: "r1")
    assert_response :success, response.body
    assert_equal [ 10.days.ago.to_date.iso8601, "api" ], response.parsed_body.values_at("window_start", "channel")

    @entry.update!(name: "Remuneración cuenta nómina")
    invoke("get_curation_changes", account_id: @account.id)
    assert_response :success, response.body
    change = response.parsed_body.dig("changes", "modified").sole
    assert_equal({ "field" => "name", "before" => "LIQ. PROPIA CTA.", "after" => "Remuneración cuenta nómina" }, change["changes"].sole)

    invoke("list_review_points", account_id: @account.id)
    assert_equal 1, response.parsed_body["data"].sole.dig("changes", "modified_count")
    assert_equal "open", response.parsed_body["data"].sole["corrections_status"]
  end

  test "a new review point keeps unanalyzed corrections until an agent reports them reviewed" do
    invoke("create_review_point", account_id: @account.id, idempotency_key: "p1")
    first = response.parsed_body["id"]
    @entry.update!(name: "Remuneración cuenta nómina")

    invoke("create_review_point", account_id: @account.id, idempotency_key: "p2")
    assert_response :success, response.body
    assert_equal [ first ], response.parsed_body["pending_review"].map { |row| row["id"] }

    invoke("get_context")
    assert_equal [ { "account_id" => @account.id, "review_points" => 1 } ], response.parsed_body.dig("curation", "pending_corrections")
    invoke("get_curation_changes", account_id: @account.id)
    assert_empty response.parsed_body.dig("changes", "modified"), "the open point starts after the corrections"
    pending = response.parsed_body["pending_review"].sole
    assert_equal [ first, "pending_review", 1 ], [ pending["id"], pending["corrections_status"], pending.dig("changes", "modified_count") ]
    invoke("get_curation_changes", account_id: @account.id, review_point_id: first)
    assert_equal "Remuneración cuenta nómina", response.parsed_body.dig("changes", "modified").sole["changes"].sole["after"]

    invoke("create_review_point", account_id: @account.id, corrections_reviewed: true, idempotency_key: "p3")
    assert_response :success, response.body
    assert_empty response.parsed_body["pending_review"]
    invoke("get_context")
    assert_empty response.parsed_body.dig("curation", "pending_corrections")
  end

  test "consolidations are declared at Relay's balance and report later edits" do
    invoke("create_consolidation", account_id: @account.id, as_of: 2.days.ago.to_date.iso8601, balance: "802.50", idempotency_key: "c1")
    assert_response :unprocessable_entity
    assert_includes response.parsed_body["message"], "802"

    invoke("create_consolidation", account_id: @account.id, as_of: 2.days.ago.to_date.iso8601, balance: "802", balance_source: "statement",
      notes: "Extracto", idempotency_key: "c2")
    assert_response :success, response.body
    assert_equal [ "current", "full", "statement", "802.0" ], response.parsed_body.values_at("status", "coverage", "balance_source", "balance")

    @entry.update!(name: "Remuneración")
    invoke("list_consolidations", account_id: @account.id)
    assert_response :success, response.body
    body = response.parsed_body
    assert_nil body["consolidated_through"]
    assert_equal "affected", body["latest_status"]
    assert_equal 1, body["data"].sole.dig("changes", "modified_count")

    member_key = api_key(@member, %w[read_write])
    invoke("delete_consolidation", consolidation_id: body["data"].sole["id"], idempotency_key: "c3", key: member_key)
    assert_response :not_found
  end

  test "a new consolidation takes over from an affected one, which stays in the history" do
    invoke("create_consolidation", account_id: @account.id, as_of: 2.days.ago.to_date.iso8601, balance: "802", idempotency_key: "n1")
    first = response.parsed_body["id"]
    @entry.update!(name: "Remuneración")
    invoke("create_consolidation", account_id: @account.id, as_of: Date.current.iso8601, balance: "802", idempotency_key: "n2")
    assert_response :success, response.body
    second = response.parsed_body["id"]
    Account::Recalculator.new(@account).recalculate

    invoke("list_consolidations", account_id: @account.id)
    body = response.parsed_body
    assert_equal [ Date.current.iso8601, "current", true ], body.values_at("consolidated_through", "latest_status", "balanced")
    assert_equal [ [ second, "current" ], [ first, "superseded" ] ], body["data"].map { |row| row.values_at("id", "status") }
    assert_nil body["data"].last["changes"], "a superseded one is not compared with the ledger"

    invoke("create_consolidation", account_id: @account.id, as_of: 1.day.ago.to_date.iso8601, balance: "802", idempotency_key: "n3")
    assert_response :unprocessable_entity
    assert_includes response.parsed_body["message"], "already consolidated through"
  end

  test "verifies explicit operations and targets through the shared adapter" do
    invoke("verify_proposal", targets: [ { account_id: @account.id, balance: "792" } ],
      operations: [ { name: "create_transaction", arguments: { account_id: @account.id, name: "Groceries", date: Date.current.iso8601,
        amount: "10", idempotency_key: "v1" } } ])
    assert_response :success, response.body
    row = response.parsed_body["accounts"].sole
    assert_equal [ "802.0", "792.0", "-10.0", "0.0", true ], row.values_at("balance_before", "balance_after", "net_change", "difference", "balanced")
    assert_equal false, response.parsed_body["recorded"]
    assert_equal 0, @account.entries.where(name: "Groceries").count

    read_key = api_key(@admin, %w[read])
    invoke("verify_proposal", targets: [ { account_id: @account.id, balance: "1" } ], key: read_key)
    assert_response :forbidden
  end

  private
    def api_key(user, scopes)
      ApiKey.create!(user: user, name: "Curation #{SecureRandom.hex(3)}", scopes: scopes, source: "web", display_key: "curation_#{SecureRandom.hex(12)}")
    end

    def invoke(name, args = {}, key: @key, **arguments)
      post "/api/v1/actions/#{name}", params: { arguments: args.merge(arguments) }, headers: { "X-Api-Key" => key.display_key }, as: :json
    end
end
