# frozen_string_literal: true

require "test_helper"

class Api::V1::BankEvidenceOperationsTest < ActionDispatch::IntegrationTest
  setup do
    @admin = users(:family_admin)
    @member = users(:family_member)
    @account = @admin.family.accounts.create!(name: "Evidence checking", owner: @admin, balance: 500, currency: "EUR", accountable: Depository.new)
    @key = api_key(@admin, %w[read_write])
  end

  test "a source is linked, fed and searched without touching the ledger" do
    entries = @account.entries.count

    invoke("create_bank_evidence_source", name: "BBVA checking", institution_name: "BBVA", account_identifier: "ES12 •••• 0001",
      account_id: @account.id, idempotency_key: "source")
    assert_response :success, response.body
    source = response.parsed_body
    assert_equal [ "EUR", @account.id, true ], [ source["currency"], source["account_id"], source.dig("capabilities", "manage") ]

    items = [
      { booked_on: "2026-11-02", amount: "2.40", direction: "debit", description: "CAFE CENTRAL", bank_reference: "R-1" },
      { booked_on: "2026-11-03", amount: "1200.00", direction: "credit", counterparty_name: "ACME SL", remittance_information: "NOMINA NOVIEMBRE",
        raw: { id: "1", amount: { value: "1200.00" } } },
      { booked_on: "2026-11-20", amount: "45.10", direction: "debit", counterparty_name: "Mercadona" }
    ]
    invoke("ingest_bank_evidence", source_id: source["id"], items: items, origin: "november.csv",
      period_start: "2026-11-01", period_end: "2026-11-30", balance_amount: "1152.50", balance_date: "2026-11-30", idempotency_key: "ingest-1")
    assert_response :success, response.body
    batch = response.parsed_body
    assert_equal [ "api", "Bank evidence", "november.csv", 3, 3, 0 ],
      batch.values_at("channel", "credential_label", "origin", "received_count", "inserted_count", "duplicate_count")

    invoke("ingest_bank_evidence", source_id: source["id"], items: items.first(2), idempotency_key: "ingest-2")
    assert_response :success, response.body
    assert_equal [ 0, 2 ], response.parsed_body.values_at("inserted_count", "duplicate_count")

    invoke("search_bank_evidence", account_id: @account.id, start_date: "2026-11-01", end_date: "2026-11-30", direction: "debit", min_amount: "2", max_amount: "50")
    assert_response :success, response.body
    rows = response.parsed_body["data"]
    assert_equal [ "Mercadona", nil ], rows.map { |row| row["counterparty_name"] }
    assert_equal [ "45.1", "2.4" ], rows.map { |row| row["ledger_amount"] }
    assert_equal 2, response.parsed_body.dig("pagination", "total_count")

    invoke("search_bank_evidence", source_id: source["id"], search: "nómina", order: "asc")
    assert_empty response.parsed_body["data"], "search is literal, not accent-insensitive"
    invoke("search_bank_evidence", source_id: source["id"], search: "nomina", per_page: 1)
    credit = response.parsed_body["data"].sole
    assert_equal [ "credit", "1200.0", "-1200.0" ], credit.values_at("direction", "amount", "ledger_amount")
    assert_equal false, credit["pending"]

    invoke("get_bank_evidence_record", record_id: credit["id"])
    assert_response :success, response.body
    detail = response.parsed_body
    assert_equal({ "amount" => { "value" => "1200.00" }, "id" => "1" }, detail["raw"])
    assert detail.dig("integrity", "content_digest_verified")
    assert_equal "november.csv", detail.dig("batch", "origin")

    invoke("list_bank_evidence_batches", source_id: source["id"])
    assert_equal [ 0, 3 ], response.parsed_body["data"].map { |row| row["inserted_count"] }
    assert_equal "1152.5", response.parsed_body["data"].last["balance_amount"]

    invoke("get_bank_evidence_source", source_id: source["id"])
    assert_response :success
    assert_equal({ "amount" => "1152.5", "currency" => "EUR", "date" => "2026-11-30", "origin" => "batch" },
      response.parsed_body["latest_balance"])

    invoke("list_bank_evidence_sources", include_archived: false)
    listed = response.parsed_body["data"].sole
    assert_equal [ 3, "2026-11-02", "2026-11-20", "Evidence checking" ], listed.values_at("records_count", "first_booked_on", "last_booked_on", "account_name")

    assert_equal entries, @account.entries.count
    assert_equal BigDecimal("500"), @account.reload.balance
  end

  test "linked sources follow the account permissions and unlinked sources their owner" do
    source = @admin.family.bank_evidence_sources.create!(name: "Private", currency: "EUR", account: @account, owner: @admin)
    member_key = api_key(@member, %w[read_write])

    invoke("get_bank_evidence_source", { source_id: source.id }, key: member_key)
    assert_response :not_found

    @account.share_with!(@member, permission: "read_only")
    invoke("get_bank_evidence_source", { source_id: source.id }, key: member_key)
    assert_response :success, response.body
    assert_equal false, response.parsed_body.dig("capabilities", "manage")
    invoke("ingest_bank_evidence", { source_id: source.id, items: [ { booked_on: "2026-11-02", amount: "1", direction: "debit" } ], idempotency_key: "denied" }, key: member_key)
    assert_response :forbidden

    invoke("update_bank_evidence_source", source_id: source.id, account_id: nil, idempotency_key: "unlink")
    assert_response :success, response.body
    assert_nil source.reload.account_id
    invoke("search_bank_evidence", { source_id: source.id }, key: member_key)
    assert_response :not_found, "an unlinked source belongs to its owner"

    invoke("create_bank_evidence_source", { name: "Someone else's", account_id: @account.id, idempotency_key: "foreign" }, key: member_key)
    assert_response :forbidden
  end

  test "validation, scope and authentication errors" do
    source = @admin.family.bank_evidence_sources.create!(name: "Checking", currency: "EUR", account: @account, owner: @admin)

    invoke("ingest_bank_evidence", source_id: source.id, items: [ { booked_on: "2026-11-02", amount: "1", direction: "debit" },
      { booked_on: "2026-11-31", amount: "1", direction: "debit" } ], idempotency_key: "invalid-date")
    assert_response :unprocessable_entity
    assert_match "items[1].booked_on must be a YYYY-MM-DD date", response.parsed_body["message"]
    assert_equal 0, source.records.count

    invoke("ingest_bank_evidence", source_id: source.id, items: [ { booked_on: "2026-11-02", amount: "-1", direction: "debit" } ], idempotency_key: "negative")
    assert_response :unprocessable_entity

    invoke("search_bank_evidence", start_date: "2026-02-30")
    assert_response :unprocessable_entity

    invoke("create_bank_evidence_source", name: "Second", account_id: @account.id, idempotency_key: "second")
    assert_response :unprocessable_entity

    invoke("get_bank_evidence_record", record_id: SecureRandom.uuid)
    assert_response :not_found

    invoke("create_bank_evidence_source", { name: "Read only", idempotency_key: "read-only" }, key: api_key(@admin, %w[read], name: "Read-only evidence"))
    assert_response :forbidden

    post "/api/v1/actions/search_bank_evidence", params: { arguments: {} }, as: :json
    assert_response :unauthorized

    invoke("delete_bank_evidence_source", source_id: source.id, idempotency_key: "delete")
    assert_response :success, response.body
    assert_equal false, response.parsed_body["ledger_changed"]
    assert_not BankEvidence::Source.exists?(source.id)
  end

  test "MCP ingestion is staged and recorded only after web approval" do
    saved = ENV.to_h.slice("RELAY_MCP_ENABLED", "RELAY_MCP_URL", "RELAY_MCP_API_KEYS_ENABLED")
    ENV.update("RELAY_MCP_ENABLED" => "true", "RELAY_MCP_URL" => "https://relay.example/mcp", "RELAY_MCP_API_KEYS_ENABLED" => "true")
    source = @admin.family.bank_evidence_sources.create!(name: "Checking", currency: "EUR", account: @account, owner: @admin)

    post "/mcp", params: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ingest_bank_evidence",
      arguments: { source_id: source.id, items: [ { booked_on: "2026-11-02", amount: "2.40", direction: "debit" } ], idempotency_key: "mcp-ingest" } } },
      headers: { "X-Api-Key" => @key.display_key, "Accept" => "application/json, text/event-stream", "MCP-Protocol-Version" => "2025-11-25" }, as: :json
    receipt = response.parsed_body.dig("result", "structuredContent")
    assert_equal "pending_approval", receipt["status"], response.body
    assert_equal 0, source.records.count

    set = Mcp::ChangeSet.find(receipt["change_set_id"])
    set.approve!(actor: @admin, token: set.review_token)
    Mcp::ApplyChangeSetJob.perform_now(set)

    assert_equal "applied", set.reload.status
    batch = source.batches.sole
    assert_equal [ "mcp", "Bank evidence", 1 ], [ batch.channel, batch.credential_label, batch.inserted_count ]
  ensure
    %w[RELAY_MCP_ENABLED RELAY_MCP_URL RELAY_MCP_API_KEYS_ENABLED].each { |name| ENV[name] = saved[name] } if saved
  end

  test "bank_connection metadata and sync_bank_evidence_source respect permissions, consent and external access" do
    previous = ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"]
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = "true"

    item = enable_banking_items(:one)
    item.update!(aspsp_name: "BBVA", session_id: "sess-1", session_expires_at: 30.days.from_now, status: :good)
    eb_account = item.enable_banking_accounts.create!(uid: SecureRandom.uuid, name: "Cuenta BBVA", iban: "ES1201820001000000000001", currency: "EUR")
    source = eb_account.attach_to_account!(@account, owner: @admin)

    invoke("get_bank_evidence_source", source_id: source.id)
    assert_response :success, response.body
    conn = response.parsed_body.fetch("bank_connection")
    assert_equal item.id, conn["bank_item_id"]
    assert_equal "BBVA", conn["aspsp_name"]
    assert_equal true, conn["session_valid"]
    refute_match(/test-certificate|sess-1/, response.body)

    assert_enqueued_with(job: ApiIntegrationJob) do
      invoke("sync_bank_evidence_source", source_id: source.id, idempotency_key: "sync-source-1")
      assert_response :success, response.body
    end

    # Expired consent is rejected cleanly without queuing
    item.update!(session_expires_at: 1.day.ago)
    invoke("sync_bank_evidence_source", source_id: source.id, idempotency_key: "sync-source-expired")
    assert_response :unprocessable_entity

    # External access suspension blocks sync
    item.update!(session_expires_at: 30.days.from_now)
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = "false"
    invoke("sync_bank_evidence_source", source_id: source.id, idempotency_key: "sync-source-disabled")
    assert_response :unprocessable_entity
  ensure
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = previous
  end

  test "source dashboard exposes the observed balance and only this source's sync metrics" do
    item = enable_banking_items(:one)
    provider_account = item.enable_banking_accounts.create!(uid: SecureRandom.uuid, name: "Bank account", currency: "EUR", current_balance: 0)
    source = provider_account.attach_to_account!(@account, owner: @admin)
    @account.share_with!(@member, permission: "read_only")
    sync = item.syncs.create!(sync_stats: {
      "outcome" => "partial", "authorization_required" => false, "overlapping_sync_ids" => [ SecureRandom.uuid ],
      "account_results" => [
        { "source_id" => source.id, "outcome" => "failed", "http_status" => 401, "received_count" => 0 },
        { "source_id" => SecureRandom.uuid, "outcome" => "completed", "received_count" => 206 }
      ]
    })
    sync.start!
    sync.fail!
    sync.update!(error: "Private connection diagnostics")

    invoke("get_bank_evidence_source", { source_id: source.id }, key: api_key(@member, %w[read]))
    assert_response :success
    assert_equal({ "amount" => "0.0", "currency" => "EUR", "date" => nil, "origin" => "provider" }, response.parsed_body["latest_balance"])
    latest = response.parsed_body.dig("bank_connection", "latest_sync")
    assert_equal sync.failed_at.iso8601, latest["failed_at"]
    assert_nil latest["error"]
    assert_equal({ "outcome" => "partial", "authorization_required" => false, "overlapping" => true,
      "account_result" => { "outcome" => "failed", "http_status" => 401, "received_count" => 0 } }, latest["stats"])
  end

  test "search marks pending authorizations from the bank sync" do
    source = @admin.family.bank_evidence_sources.create!(name: "Synced", currency: "EUR", account: @account, owner: @admin)
    source.ingest!([ { "booked_on" => "2026-12-17", "amount" => "29.99", "direction" => "debit", "description" => "YouTube", "pending" => true } ],
      submitted_by: nil, channel: "system")

    invoke("search_bank_evidence", source_id: source.id)
    assert_response :success, response.body
    assert_equal [ true ], response.parsed_body["data"].map { |row| row["pending"] }
  end

  private
    def api_key(user, scopes, name: "Bank evidence")
      ApiKey.create!(user: user, name: name, scopes: scopes, source: "web", display_key: "evidence_#{SecureRandom.hex(12)}")
    end

    def invoke(name, args = {}, key: @key, **arguments)
      post "/api/v1/actions/#{name}", params: { arguments: args.merge(arguments) }, headers: { "X-Api-Key" => key.display_key }, as: :json
    end
end
