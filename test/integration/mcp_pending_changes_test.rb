# frozen_string_literal: true

require "test_helper"

class McpPendingChangesTest < ActionDispatch::IntegrationTest
  setup do
    @saved = ENV.to_h.slice("RELAY_MCP_ENABLED", "RELAY_MCP_URL", "RELAY_MCP_API_KEYS_ENABLED")
    ENV["RELAY_MCP_ENABLED"] = "true"
    ENV["RELAY_MCP_URL"] = "https://relay.example/mcp"
    ENV["RELAY_MCP_API_KEYS_ENABLED"] = "true"
    @user = users(:family_admin)
    @key = ApiKey.create!(user: @user, name: "Pending MCP", scopes: %w[read_write], source: "web", display_key: SecureRandom.hex(32))
    @account = accounts(:depository)
  end

  teardown do
    %w[RELAY_MCP_ENABLED RELAY_MCP_URL RELAY_MCP_API_KEYS_ENABLED].each { |key| ENV[key] = @saved[key] }
  end

  test "writes stage without domain changes or jobs and web approval applies dependent operations once" do
    assert_no_difference [ "Transaction.count", "Entry.count", "Api::Operation.count" ] do
      assert_no_enqueued_jobs do
        @created = propose("create_transaction", account_id: @account.id, name: "Await approval", amount: "10", date: Date.current.iso8601, idempotency_key: "pending-create")
        assert_equal "pending_approval", @created.fetch("status")
        propose("update_transaction", transaction_id: "pending:#{@created.fetch('change_id')}:transaction_id", name: "Approved name", idempotency_key: "pending-edit")
      end
    end
    set = Mcp::ChangeSet.find(@created.fetch("change_set_id"))
    sign_in @user
    get settings_pending_change_path(set)
    assert_response :success
    assert_select "form[action=?] input[name=review_token]", approve_settings_pending_change_path(set)
    assert_no_difference "Transaction.count" do
      assert_enqueued_with(job: Mcp::ApplyChangeSetJob) do
        post approve_settings_pending_change_path(set), params: { review_token: set.review_token }
      end
    end
    assert_redirected_to settings_pending_change_path(set)
    assert_difference "Transaction.count", 1 do
      Mcp::ApplyChangeSetJob.perform_now(set)
    end
    assert_equal "applied", set.reload.status
    assert_equal 2, set.overview[:applied]
    assert @account.entries.exists?(name: "Approved name")
    assert_no_difference [ "Transaction.count", "Api::Operation.count" ] do
      Mcp::ApplyChangeSetJob.perform_now(set)
    end
  end

  test "a deadlocked transfer is retried without duplicating preceding expenses" do
    destination = @user.family.accounts.create!(name: "Mortgage test", balance: 0, currency: @account.currency,
      accountable: Depository.new, owner: @user)
    first = propose("create_transaction", account_id: @account.id, name: "Source test expense", amount: "1", date: Date.current.iso8601, idempotency_key: "deadlock-expense-source")
    propose("create_transaction", account_id: destination.id, name: "Destination test expense", amount: "1", date: Date.current.iso8601, idempotency_key: "deadlock-expense-destination")
    propose("create_transfer", source_account_id: @account.id, destination_account_id: destination.id,
      amount: "1", date: Date.current.iso8601, name: "Retried transfer", idempotency_key: "deadlock-transfer")
    set = Mcp::ChangeSet.find(first.fetch("change_set_id"))
    set.approve!(actor: @user, token: set.review_token)
    clear_enqueued_jobs
    Api::DailyOperations.any_instance.expects(:create_transfer).raises(ActiveRecord::Deadlocked).once

    assert_difference "Transaction.count", 2 do
      assert_enqueued_with(job: Mcp::ApplyChangeSetJob) do
        Mcp::ApplyChangeSetJob.perform_now(set)
      end
    end
    assert_equal "applying", set.reload.status
    assert_equal %w[applied applied pending], set.operations.pluck("status")
    Api::DailyOperations.any_instance.unstub(:create_transfer)

    assert_difference "Transfer.count", 1 do
      assert_difference "Transaction.count", 2 do
        perform_enqueued_jobs(only: Mcp::ApplyChangeSetJob)
      end
    end
    assert_equal "applied", set.reload.status
    assert_equal 3, set.overview[:applied]
    assert_equal 1, @account.entries.where(name: "Source test expense").count
    assert_equal 1, destination.entries.where(name: "Destination test expense").count
    assert_no_difference [ "Transfer.count", "Transaction.count" ] do
      Mcp::ApplyChangeSetJob.perform_now(set)
    end
  end

  test "a household adjustment can be proposed on one leg of a transfer" do
    member = users(:family_member)
    household = @user.family.accounts.create!(name: "Household adjustments", balance: 0,
      currency: @account.currency, accountable: Depository.new, owner: @user)
    household.share_with!(member, permission: "full_control")
    household.replace_household_members!([ { user_id: @user.id }, { user_id: member.id } ])
    destination = @user.family.accounts.create!(name: "Personal adjustment destination", balance: 0,
      currency: @account.currency, accountable: Depository.new, owner: @user)
    transfer = Transfer::Creator.new(family: @user.family, source_account_id: household.id,
      destination_account_id: destination.id, amount: 25, date: Date.current).create
    movement = transfer.outflow_transaction
    result = propose("update_transaction", transaction_id: movement.id, household_adjustment: true, idempotency_key: "pending-household-adjustment")
    assert_not movement.reload.household_adjustment?

    set = Mcp::ChangeSet.find(result.fetch("change_set_id"))
    set.approve!(actor: @user, token: set.review_token)
    Mcp::ApplyChangeSetJob.perform_now(set)

    assert_equal "applied", set.reload.status
    assert movement.reload.household_adjustment?
    assert_equal 25, movement.entry.amount
    assert_not transfer.inflow_transaction.reload.household_adjustment?
    rpc("search_transactions", { account_ids: [ household.id ], household_adjustment: true })
    assert_equal [ movement.id ], response.parsed_body.dig("result", "structuredContent", "data").pluck("transaction_id")
  end

  test "persistent deadlocks stop the proposal after the final job attempt" do
    receipt = propose("create_tag", name: "Not applied", idempotency_key: "persistent-deadlock")
    set = Mcp::ChangeSet.find(receipt.fetch("change_set_id"))
    set.approve!(actor: @user, token: set.review_token)
    clear_enqueued_jobs
    Api::DailyOperations.any_instance.expects(:create_tag).raises(ActiveRecord::Deadlocked).times(5)

    assert_no_difference "Tag.count" do
      assert_performed_jobs 5, only: Mcp::ApplyChangeSetJob do
        perform_enqueued_jobs(only: Mcp::ApplyChangeSetJob) { Mcp::ApplyChangeSetJob.perform_later(set) }
      end
    end
    assert_equal "failed", set.reload.status
    assert_equal "ActiveRecord::Deadlocked", set.overview.dig(:failure, "error")
    assert_equal 0, set.overview[:applied]
  end

  test "deletion remains canonical until approval and discarding has no effects" do
    entry = @account.entries.create!(name: "Keep until approval", date: Date.current, amount: 5, currency: "USD", entryable: Transaction.new)
    receipt = propose("delete_transaction", transaction_id: entry.entryable_id, idempotency_key: "pending-delete")
    assert Entry.exists?(entry.id)
    set = Mcp::ChangeSet.find(receipt.fetch("change_set_id"))
    sign_in @user
    post reject_settings_pending_change_path(set), params: { review_token: set.review_token }
    assert_equal "rejected", set.reload.status
    Mcp::ApplyChangeSetJob.perform_now(set)
    assert Entry.exists?(entry.id)
    retry_result = propose("delete_transaction", transaction_id: entry.entryable_id, idempotency_key: "pending-delete")
    assert_equal set.id, retry_result.fetch("change_set_id")
    assert_equal "rejected", retry_result.fetch("status")
    assert_equal 1, Mcp::ChangeSet.for_actor(@user).count
  end

  test "MCP cannot approve and API key does not authenticate browser approval" do
    result = propose("create_tag", name: "Unapproved", idempotency_key: "approval-boundary")
    set = Mcp::ChangeSet.find(result.fetch("change_set_id"))
    rpc("approve_pending_changes", { change_set_id: set.id })
    assert_equal(-32602, response.parsed_body.dig("error", "code"))
    post approve_settings_pending_change_path(set), params: { review_token: set.review_token }, headers: { "X-Api-Key" => @key.display_key }
    assert_response :redirect
    assert_equal "pending", set.reload.status
    assert_not @user.family.tags.exists?(name: "Unapproved")
  end

  test "review token binds the exact proposal and another user cannot inspect or approve" do
    first = propose("create_tag", name: "First", idempotency_key: "review-first")
    set = Mcp::ChangeSet.find(first.fetch("change_set_id"))
    old_token = set.review_token
    propose("create_tag", name: "Second", idempotency_key: "review-second")
    sign_in @user
    assert_no_enqueued_jobs do
      post approve_settings_pending_change_path(set), params: { review_token: old_token }
    end
    assert_equal "pending", set.reload.status
    sign_in users(:family_member)
    get settings_pending_change_path(set)
    assert_response :not_found
    post approve_settings_pending_change_path(set), params: { review_token: set.review_token }
    assert_response :not_found
    assert_equal "pending", set.reload.status
  end

  test "read scope cannot propose and retries cannot alter a stored proposal" do
    first = propose("create_tag", name: "Once", idempotency_key: "same-proposal")
    replay = propose("create_tag", name: "Once", idempotency_key: "same-proposal")
    assert_equal first, replay
    rpc("create_tag", name: "Different", idempotency_key: "same-proposal")
    assert response.parsed_body.dig("result", "isError")
    @key.update!(scopes: %w[read])
    rpc("create_tag", name: "Denied", idempotency_key: "read-only")
    assert_equal "forbidden", response.parsed_body.dig("result", "structuredContent", "error")
    assert_equal 1, Mcp::ChangeSet.find(first.fetch("change_set_id")).operations.size
  end

  test "credential revocation after approval allows the approved operation and its queued job" do
    receipt = propose("recalculate_account", account_id: @account.id, idempotency_key: "revocation")
    set = Mcp::ChangeSet.find(receipt.fetch("change_set_id"))
    set.approve!(actor: @user, token: set.review_token)
    @key.revoke!
    perform_enqueued_jobs(only: ApiIntegrationJob) do
      assert_performed_jobs 1, only: ApiIntegrationJob do
        Mcp::ApplyChangeSetJob.perform_now(set)
      end
    end
    assert_equal "applied", set.reload.status
    sync = @account.syncs.find(set.operations.first.dig("result", "id"))
    assert sync.completed?
  end

  test "changed account permissions stop application and failure never rolls back already completed work" do
    first = propose("update_profile", first_name: "Applied first", idempotency_key: "partial-first")
    propose("create_transaction", account_id: @account.id, name: "Not permitted", date: Date.current.iso8601, amount: "2", idempotency_key: "partial-second")
    propose("create_tag", name: "Never reached", idempotency_key: "partial-third")
    set = Mcp::ChangeSet.find(first.fetch("change_set_id"))
    set.approve!(actor: @user, token: set.review_token)
    @account.update!(owner: users(:family_member))
    @account.account_shares.where(user: @user).delete_all
    Mcp::ApplyChangeSetJob.perform_now(set)
    assert_equal "failed", set.reload.status
    assert_equal "Applied first", @user.reload.first_name
    assert_not @account.entries.exists?(name: "Not permitted")
    assert_not @user.family.tags.exists?(name: "Never reached")
    assert_equal %w[applied failed pending], set.operations.map { |row| row.fetch("status") }
    assert_no_difference "Tag.count" do
      Mcp::ApplyChangeSetJob.perform_now(set)
    end
  end

  test "references cannot point outside the proposal and schema limits still apply" do
    rpc("update_transaction", transaction_id: "pending:#{SecureRandom.uuid}:transaction_id", name: "No source", idempotency_key: "bad-ref")
    assert response.parsed_body.dig("result", "isError")
    rpc("create_tag", name: "Wrong", unexpected: true, idempotency_key: "bad-schema")
    assert response.parsed_body.dig("result", "isError")
    assert_empty Mcp::ChangeSet.for_actor(@user)
  end

  test "all write tool contracts advertise proposals and there is no approval tool" do
    tools = Mcp::ProposalCatalog.definitions
    Mcp::Catalog.all.each_value do |domain|
      next if domain.dig(:annotations, :readOnlyHint)
      tool = tools.find { |item| item[:name] == domain[:name] }
      assert_includes tool[:description], "Propose only"
      assert_equal %w[status change_set_id change_id], tool[:outputSchema][:required]
    end
    assert tools.any? { |tool| tool[:name] == "get_pending_changes" }
    assert_not tools.any? { |tool| tool[:name].match?(/approve.*change|reject.*change/) }
  end

  test "a dependent create edit delete sequence applies only after approval" do
    created = propose("create_transaction", account_id: @account.id, name: "Temporary proposal", amount: "7", date: Date.current.iso8601, idempotency_key: "chain-create")
    reference = "pending:#{created.fetch('change_id')}:transaction_id"
    propose("update_transaction", transaction_id: reference, name: "Edited proposal", idempotency_key: "chain-edit")
    propose("delete_transaction", transaction_id: reference, idempotency_key: "chain-delete")
    set = Mcp::ChangeSet.find(created.fetch("change_set_id"))
    assert_no_difference "Transaction.count" do
      set.approve!(actor: @user, token: set.review_token)
      set.apply!
    end
    assert_equal "applied", set.reload.status
    assert_equal 3, set.overview[:applied]
    assert_not @account.entries.exists?(name: [ "Temporary proposal", "Edited proposal" ])
  end

  test "references in arrays resolve and canonical reads exclude pending creations" do
    created = propose("create_tag", name: "Pending label", idempotency_key: "tag-create")
    propose("create_transaction", account_id: @account.id, name: "Tagged proposal", amount: "5", date: Date.current.iso8601,
      tag_ids: [ "pending:#{created.fetch('change_id')}:id" ], idempotency_key: "tagged-transaction")
    rpc("search_transactions", search: "Tagged proposal")
    assert_empty response.parsed_body.dig("result", "structuredContent", "data")
    set = Mcp::ChangeSet.find(created.fetch("change_set_id"))
    set.approve!(actor: @user, token: set.review_token)
    set.apply!
    assert_equal "applied", set.reload.status
    assert_equal [ "Pending label" ], @account.entries.find_by!(name: "Tagged proposal").transaction.tags.pluck(:name)
  end

  test "revocation before approval shows a warning and the owner can still approve" do
    receipt = propose("update_profile", first_name: "Hidden proposal text", idempotency_key: "pre-approval-revoke")
    rpc("get_pending_changes", {})
    assert_equal 1, response.parsed_body.dig("result", "structuredContent", "data").size
    assert_not_includes response.body, "Hidden proposal text"
    set = Mcp::ChangeSet.find(receipt.fetch("change_set_id"))
    @key.revoke!
    sign_in @user
    get settings_pending_change_path(set)
    assert_response :success
    assert_includes response.body, I18n.t("settings.pending_changes.show.connection_unavailable")
    assert_enqueued_with(job: Mcp::ApplyChangeSetJob) do
      post approve_settings_pending_change_path(set), params: { review_token: set.review_token }
    end
    assert_equal "approved", set.reload.status
    Mcp::ApplyChangeSetJob.perform_now(set)
    assert_equal "applied", set.reload.status
    assert_equal "Hidden proposal text", @user.reload.first_name
  end

  test "a deferred destructive preview is evaluated after approval and can feed its signed token to a later write" do
    entry = @account.entries.create!(name: "Deferred bulk delete", date: Date.current, amount: 5, currency: "USD", entryable: Transaction.new)
    preview = propose("preview_bulk_delete_transactions", transaction_ids: [ entry.entryable_id ], defer_until_approval: true, idempotency_key: "deferred-preview")
    propose("bulk_delete_transactions", transaction_ids: [ entry.entryable_id ],
      preview_token: "pending:#{preview.fetch('change_id')}:preview_token", idempotency_key: "deferred-delete")
    assert Entry.exists?(entry.id)
    set = Mcp::ChangeSet.find(preview.fetch("change_set_id"))
    travel 2.days do
      set.approve!(actor: @user, token: set.review_token)
      set.apply!
    end
    assert_equal "applied", set.reload.status
    assert_not Entry.exists?(entry.id)
    assert_equal %w[applied applied], set.operations.map { |row| row.fetch("status") }
  end

  test "reads using earlier pending results are deferred without touching canonical records" do
    created = propose("create_transaction", account_id: @account.id, name: "Pending read", amount: "5", date: Date.current.iso8601, idempotency_key: "read-chain-create")
    read = propose("get_transaction", transaction_id: "pending:#{created.fetch('change_id')}:transaction_id")
    assert_equal created.fetch("change_set_id"), read.fetch("change_set_id")
    set = Mcp::ChangeSet.find(created.fetch("change_set_id"))
    set.approve!(actor: @user, token: set.review_token)
    set.apply!
    assert_equal "applied", set.reload.status
    assert_equal "Pending read", set.operations.last.dig("result", "name")
  end

  test "one batch stages all writes in one proposal and invalid items roll back the batch" do
    first = propose("propose_changes", operations: [
      { name: "create_merchant", arguments: { name: "Bulk shop", idempotency_key: "batch-shop" } },
      { name: "create_transaction", arguments: { account_id: @account.id, name: "Bulk expense", amount: "12", date: Date.current.iso8601, idempotency_key: "batch-expense" } }
    ])
    set = Mcp::ChangeSet.find(first.fetch("change_set_id"))
    assert_equal 2, set.operations.size
    assert_equal 1, first.fetch("changes").pluck("change_set_id").uniq.size
    assert_not @account.entries.exists?(name: "Bulk expense")
    rpc("propose_changes", operations: [
      { name: "create_tag", arguments: { name: "Rolled back", idempotency_key: "batch-rollback" } },
      { name: "create_transaction", arguments: { name: "Missing required fields", idempotency_key: "batch-invalid" } }
    ])
    assert response.parsed_body.dig("result", "isError")
    assert_equal 2, set.reload.operations.size
    assert_equal 1, Mcp::ChangeSet.for_actor(@user).count
    set.approve!(actor: @user, token: set.review_token)
    set.apply!
    assert_equal "applied", set.reload.status
    assert @account.entries.exists?(name: "Bulk expense")
  end

  test "family administrator with a private account outside their scope can approve a batch of merchant logos" do
    private_account = accounts(:investment)
    private_account.update!(owner: users(:family_member))
    private_account.account_shares.where(user: @user).destroy_all
    refute Api::Access.new(user: @user, scopes: %w[read_write]).complete_account_visibility?

    file = StringIO.new(Base64.decode64("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ3sAAAAASUVORK5CYII="))
    file.define_singleton_method(:original_filename) { "logo.png" }
    file.define_singleton_method(:content_type) { "image/png" }
    upload = Api::FileTransfer.store!(user: @user, file: file, key: "bulk-logo", sha256: Digest::SHA256.hexdigest(file.string))
    merchants = [ merchants(:netflix), merchants(:amazon) ]
    operations = merchants.map do |merchant|
      { name: "set_local_image", arguments: { kind: "merchant", merchant_id: merchant.id,
        upload_token: upload.fetch(:upload_token), idempotency_key: "logo-#{merchant.id}" } }
    end

    batch = propose("propose_changes", operations: operations)
    set = Mcp::ChangeSet.find(batch.fetch("change_set_id"))
    assert_equal "pending_approval", batch.fetch("status")
    assert_equal 2, set.operations.size
    refute @user.family.merchant_customizations.where(merchant: merchants).exists?

    sign_in @user
    get settings_pending_change_path(set)
    assert_response :success
    merchants.each { |merchant| assert_includes response.body, merchant.name }
    assert_not_includes response.body, upload.fetch(:upload_token)
    post approve_settings_pending_change_path(set), params: { review_token: set.review_token }
    assert_redirected_to settings_pending_change_path(set)
    Mcp::ApplyChangeSetJob.perform_now(set)

    assert_equal "applied", set.reload.status
    merchants.each do |merchant|
      assert @user.family.merchant_customizations.find_by!(merchant: merchant).custom_logo.attached?
    end
  end

  test "review renders transaction comparisons and proposed merchant labels without tokens" do
    entry = @account.entries.create!(name: "Original expense", date: Date.current, amount: 7, currency: "USD", entryable: Transaction.new)
    merchant = propose("create_merchant", name: "New shop", idempotency_key: "review-shop")
    propose("update_transaction", transaction_id: entry.entryable_id, name: "Renamed expense", amount: "12",
      merchant_id: "pending:#{merchant.fetch('change_id')}:id", idempotency_key: "review-expense")
    sign_in @user
    get settings_pending_change_path(merchant.fetch("change_set_id"))
    assert_response :success
    assert_select "td", text: /Original expense/
    assert_select "td", text: /Renamed expense/
    assert_select "td", text: /New shop/
    assert_not_includes response.body, "review-expense"
    assert_not_includes response.body, "pending:#{merchant.fetch('change_id')}"
  end

  test "agenda changes are proposed through MCP, reviewed by schedule and applied only after approval" do
    payment = @user.family.scheduled_payments.create!(account: @account, title: "Gym membership", amount: 25, currency: @account.currency,
      frequency: "monthly", start_date: Date.current, next_run_date: Date.current, status: "active", payment_type: "expense")
    skipped_date = Date.current.next_month
    batch = nil
    assert_no_difference [ "ScheduledPaymentEntry.count", "Api::Operation.count" ] do
      rpc("propose_changes", operations: [
        { name: "skip_scheduled_date", arguments: { scheduled_payment_id: payment.id, scheduled_date: skipped_date.iso8601, idempotency_key: "agenda-skip" } },
        { name: "update_scheduled_payment", arguments: { scheduled_payment_id: payment.id, amount: "30", frequency: "yearly", idempotency_key: "agenda-edit" } }
      ])
      batch = response.parsed_body.dig("result", "structuredContent")
    end
    assert_equal "pending_approval", batch.fetch("status")
    assert_equal BigDecimal("25"), payment.reload.amount

    sign_in @user
    get settings_pending_change_path(batch.fetch("change_set_id"))
    assert_response :success
    assert_select "td", text: /Gym membership/
    assert_select "td", text: /#{I18n.t("settings.pending_changes.operations.update_scheduled_payment")}/
    assert_select "td", text: /#{I18n.t("settings.pending_changes.operations.skip_scheduled_date")}/
    assert_select "td", text: /#{I18n.t("scheduled_payments.form.frequencies.yearly")}/
    assert_select "td", text: /#{skipped_date.iso8601}/

    set = Mcp::ChangeSet.find(batch.fetch("change_set_id"))
    set.approve!(actor: @user, token: set.review_token)
    set.apply!
    assert_equal "applied", set.reload.status
    assert_equal BigDecimal("30"), payment.reload.amount
    assert payment.yearly?
    assert payment.scheduled_payment_entries.exists?(scheduled_date: skipped_date, status: "skipped")
  end

  test "revoked proposals can always be discarded with a fresh web review" do
    receipt = propose("create_tag", name: "Discard revoked", idempotency_key: "discard-revoked")
    set = Mcp::ChangeSet.find(receipt.fetch("change_set_id"))
    @key.revoke!
    sign_in @user
    post reject_settings_pending_change_path(set), params: { review_token: set.review_token }
    assert_equal "rejected", set.reload.status
  end

  private
    def propose(name, arguments)
      rpc(name, arguments)
      result = response.parsed_body.fetch("result")
      assert_not result["isError"], response.body
      result.fetch("structuredContent")
    end

    def rpc(name, arguments)
      post "/mcp", params: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: name, arguments: arguments } },
        headers: { "X-Api-Key" => @key.display_key, "Accept" => "application/json, text/event-stream", "MCP-Protocol-Version" => "2025-11-25" }, as: :json
    end
end
