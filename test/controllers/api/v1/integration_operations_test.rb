# frozen_string_literal: true

require "test_helper"

class Api::V1::IntegrationOperationsTest < ActionDispatch::IntegrationTest
  setup do
    @user = users(:family_admin)
    @key = ApiKey.create!(user: @user, name: "Integrations", scopes: %w[read_write], source: "web", display_key: "integration_#{SecureRandom.hex(12)}")
  end

  test "local recalculation enqueues one sync replays and pending cancellation uses native states" do
    account = accounts(:depository)
    account.syncs.destroy_all
    args = { account_id: account.id, idempotency_key: "recalculate" }
    assert_enqueued_with(job: ApiIntegrationJob) do
      invoke("recalculate_account", args)
      assert_response :success, response.body
    end
    id = response.parsed_body.fetch("id")
    assert_no_difference "Sync.count" do
      invoke("recalculate_account", args)
      assert_response :success
    end
    invoke("get_sync", sync_id: id)
    assert_response :success
    invoke("cancel_sync", sync_id: id, idempotency_key: "cancel")
    assert_response :success, response.body
    assert Sync.find(id).stale?
  end

  test "bank status excludes credentials and binding creates bank evidence without touching ledger" do
    item = enable_banking_items(:one)
    source = item.enable_banking_accounts.create!(uid: SecureRandom.uuid, name: "Selected savings", currency: "EUR", iban: "ES1200010002000300040005", current_balance: "42")
    target_account = accounts(:depository)
    entries_before = target_account.entries.count
    balance_before = target_account.balance

    invoke("get_bank_connection", bank_item_id: item.id)
    assert_response :success
    refute_match(/test-certificate|test-session|test-app/, response.body)

    assert_no_difference [ "Account.count", "AccountProvider.count" ] do
      invoke("link_bank_account", bank_item_id: item.id, bank_account_id: source.id, account_id: target_account.id, idempotency_key: "link-evidence")
      assert_response :success, response.body
    end

    evidence_source = BankEvidence::Source.find(response.parsed_body.fetch("id"))
    assert_equal target_account.id, evidence_source.account_id
    assert_equal source.id, evidence_source.enable_banking_account_id
    assert_equal entries_before, target_account.reload.entries.count
    assert_equal balance_before, target_account.balance

    invoke("list_bank_accounts", bank_item_id: item.id)
    assert_response :success
    listed = response.parsed_body["data"].find { |row| row["id"] == source.id }
    assert listed["linked"]
    assert_equal evidence_source.id, listed["source_id"]
    assert_equal target_account.id, listed["account_id"]

    # Detaching preserves the evidence source and its records
    invoke("unlink_bank_account", bank_item_id: item.id, bank_account_id: source.id, idempotency_key: "unlink-evidence")
    assert_response :success, response.body
    assert response.parsed_body.fetch("evidence_preserved")
    assert_nil evidence_source.reload.enable_banking_account_id

    invoke("get_human_flow", flow: "bank_authorization", bank_item_id: item.id)
    assert_response :success
    assert response.parsed_body.fetch("human_required")
    assert_not response.body.include?("test-certificate")
  end

  test "bank syncing respects suspension and cannot leak a private member account" do
    previous = ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"]
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = "false"
    invoke("sync_bank", bank_item_id: enable_banking_items(:one).id, idempotency_key: "disabled-bank")
    assert_response :unprocessable_entity
    accounts(:investment).update!(owner: users(:family_member))
    accounts(:investment).account_shares.where(user: @user).destroy_all
    invoke("list_bank_connections", {})
    assert_response :forbidden
  ensure
    ENV["RELAY_EXTERNAL_BANK_SYNC_ENABLED"] = previous
  end

  test "a second consent advertises the same readable evidence without owning the link" do
    original = enable_banking_items(:one)
    iban = "ES1200010002000300040005"
    original_account = original.enable_banking_accounts.create!(uid: "original-joint", name: "Original holder", currency: "EUR", iban: iban)
    source = original_account.attach_to_account!(accounts(:depository), owner: @user)
    source.update!(name: "Shared mortgage")
    second = @user.family.enable_banking_items.create!(name: "Partner consent", country_code: "ES",
      application_id: "application", client_certificate: "test-cert")
    duplicate = second.enable_banking_accounts.create!(uid: "other-joint", name: "Other holder", currency: "EUR",
      iban: "ES12 0001 0002 0003 0004 0005")
    second.enable_banking_accounts.create!(uid: "other-currency", name: "Other currency", currency: "USD", iban: iban)

    @key.update!(scopes: %w[read])
    invoke("list_bank_accounts", bank_item_id: second.id)
    assert_response :success
    listed = response.parsed_body.fetch("data").index_by { |row| row.fetch("id") }.fetch(duplicate.id)
    assert_not listed.fetch("linked")
    assert_nil listed.fetch("source_id")
    assert_equal [ source.id, "Shared mortgage", original.id ],
      listed.fetch("shared_source").values_at("id", "name", "bank_item_id")
    assert_nil response.parsed_body.fetch("data").find { |row| row["currency"] == "USD" }.fetch("shared_source")

    invoke("get_bank_connection", bank_item_id: second.id)
    assert_response :success
    assert_equal [ 0, 1, 2 ], response.parsed_body.values_at("linked_account_count", "shared_account_count", "total_accounts_count")

    source.update!(account: nil, owner: users(:family_member))
    invoke("list_bank_accounts", bank_item_id: second.id)
    assert_response :success
    assert response.parsed_body.fetch("data").all? { |row| row.fetch("shared_source").nil? }
  end

  test "Drive schedules use only the actor connection and authorized accounts" do
    connection = @user.create_google_drive_connection!(family: @user.family, google_subject: "subject", email: "drive@example.com", refresh_token: "PRIVATE_REFRESH", access_token: "PRIVATE_ACCESS", connected_at: Time.current)
    invoke("get_drive_connection", {})
    assert_response :success
    refute_match(/PRIVATE_/, response.body)
    invoke("create_drive_schedule", name: "Monthly CSV", filename: "monthly.csv", frequency: "monthly", day_of_month: 2, run_at: "06:00", timezone: "Europe/Madrid", filters: { account_ids: [ accounts(:depository).id ] }, idempotency_key: "drive-schedule")
    assert_response :success, response.body
    id = response.parsed_body.fetch("id")
    assert_equal connection, GoogleDriveExportSchedule.find(id).google_drive_connection
    invoke("update_drive_schedule", schedule_id: id, status: "paused", idempotency_key: "pause-drive")
    assert_response :success, response.body
    invoke("list_drive_runs", schedule_id: id)
    assert_response :success
    @key.update!(user: users(:family_member))
    invoke("get_drive_schedule", schedule_id: id)
    assert_response :not_found
    @key.update!(user: @user)
    invoke("delete_drive_schedule", schedule_id: id, idempotency_key: "delete-drive")
    assert_response :success
  end

  private
    def invoke(name, args)
      post "/api/v1/actions/#{name}", params: { arguments: args }, headers: { "X-Api-Key" => @key.display_key }, as: :json
    end
end
