require "test_helper"
require "ostruct"

class EnableBankingItem::ImporterErrorHandlingTest < ActiveSupport::TestCase
  setup do
    @family = families(:dylan_family)
    @enable_banking_item = EnableBankingItem.create!(
      family: @family,
      name: "Test Enable Banking",
      country_code: "AT",
      application_id: "test_app_id",
      client_certificate: "test_cert",
      session_id: "test_session",
      session_expires_at: 1.day.from_now,
      status: :good
    )

    @mock_provider = OpenStruct.new
    @importer = EnableBankingItem::Importer.new(@enable_banking_item, enable_banking_provider: @mock_provider)
  end

  test "session lookup with a documented consent error marks the connection for reauthorization" do
    error = Provider::EnableBanking::EnableBankingError.new(
      "Resource not found", :not_found, response_data: { error: "SESSION_DOES_NOT_EXIST" }, http_status: 404
    )
    @mock_provider.expects(:get_session).raises(error)

    result = @importer.import

    assert_not result[:success]
    assert_equal I18n.t("enable_banking_items.errors.session_invalid"), result[:error]
    assert @enable_banking_item.reload.requires_update?
    assert @enable_banking_item.session_valid?
    log = DebugLogEntry.with_provider_key("enable_banking").recent.first
    assert_equal "session", log.metadata["operation"]
    assert_equal 404, log.metadata["http_status"]
    assert_equal "SESSION_DOES_NOT_EXIST", log.metadata.dig("provider_error", "error")
  end

  test "session lookup with an application authentication error does not invalidate consent" do
    error = Provider::EnableBanking::EnableBankingError.new(
      "Unauthorized", :unauthorized, response_data: { error: "UNAUTHORIZED_ACCESS" }, http_status: 401
    )
    @mock_provider.expects(:get_session).raises(error)

    result = @importer.import

    assert_not result[:success]
    assert_equal I18n.t("enable_banking_items.errors.api_error"), result[:error]
    assert @enable_banking_item.reload.good?
  end

  test "a terminal provider session state requires reauthorization even before the local expiry" do
    @mock_provider.expects(:get_session).returns(status: "REVOKED")
    @mock_provider.expects(:get_account_transactions).never

    result = @importer.import

    assert_not result[:success]
    assert result[:authorization_required]
    assert @enable_banking_item.reload.requires_update?
    assert @enable_banking_item.session_valid?
  end

  test "a provider rejection for an old session leaves new consent intact" do
    error = Provider::EnableBanking::EnableBankingError.new(
      "Unauthorized", :unauthorized, response_data: { error: "EXPIRED_SESSION" }, http_status: 401
    )
    @mock_provider.expects(:get_session).with(session_id: "test_session").raises(error)
    EnableBankingItem.find(@enable_banking_item.id).update!(session_id: "new-session")

    result = @importer.import

    assert_not result[:success]
    assert_equal "Enable Banking session changed during sync", result[:error]
    assert @enable_banking_item.reload.good?
    assert_equal "new-session", @enable_banking_item.session_id
  end

  test "import reconciles session_expires_at from API access.valid_until" do
    new_expiry = 45.days.from_now.change(usec: 0)
    @mock_provider.stubs(:get_session).returns({ access: { valid_until: new_expiry.iso8601 } })

    @importer.import

    assert_equal new_expiry.to_i, @enable_banking_item.reload.session_expires_at.to_i
  end

  test "an expiry returned for a replaced session is not applied to new consent" do
    new_expiry = 60.days.from_now.change(usec: 0)
    @mock_provider.expects(:get_session).with(session_id: "test_session").returns(access: { valid_until: 1.day.ago.iso8601 })
    EnableBankingItem.find(@enable_banking_item.id).update!(session_id: "new-session", session_expires_at: new_expiry)

    result = @importer.import

    assert_not result[:success]
    assert_equal new_expiry, @enable_banking_item.reload.session_expires_at
  end

  test "fetch_and_ingest_evidence does not flip whole connection on per-account unauthorized error" do
    enable_banking_account = EnableBankingAccount.new(uid: "test_uid")
    source = BankEvidence::Source.new(family: @family, name: "Test", currency: "EUR")
    @importer.stubs(:determine_sync_start_date).returns(Date.today)
    @importer.expects(:fetch_paginated_transactions).raises(Provider::EnableBanking::EnableBankingError.new("Unauthorized", :unauthorized))

    result = @importer.send(:fetch_and_ingest_evidence, enable_banking_account, source)

    assert_not result[:success]
    assert_not @enable_banking_item.reload.requires_update?
  end


  # Trade Republic can reject its own continuation key. Keep pages already
  # fetched while reporting that the result is incomplete.
  test "fetch_paginated_transactions keeps partial results when a validation error interrupts a later page" do
    enable_banking_account = EnableBankingAccount.new(uid: "test_uid")
    page1_tx = { transaction_id: "tx1" }
    page1_response = { transactions: [ page1_tx ], continuation_key: "next-page-key" }
    error = Provider::EnableBanking::EnableBankingError.new(
      "Validation error from Enable Banking API: transactionStatus in request is not the same as in continuationKey",
      :validation_error
    )

    @mock_provider.expects(:get_account_transactions).twice.returns(page1_response).then.raises(error)

    assert_difference "DebugLogEntry.count", 1 do
      result = @importer.send(
        :fetch_paginated_transactions,
        enable_banking_account,
        start_date: Date.today,
        transaction_status: "BOOK"
      )

      assert_equal [ [ page1_tx ], false ], result
    end

    debug_log = DebugLogEntry.last
    assert_equal "provider_sync_error", debug_log.category
    assert_equal "error", debug_log.level
    assert_equal "enable_banking", debug_log.provider_key
    assert_equal 1, debug_log.metadata["pages_kept"]
    assert_equal 1, debug_log.metadata["transactions_kept"]
  end

  test "fetch_paginated_transactions keeps partial results when a bad_request interrupts a later PDNG page" do
    enable_banking_account = EnableBankingAccount.new(uid: "test_uid")
    page1_tx = { transaction_id: "tx1" }
    page1_response = { transactions: [ page1_tx ], continuation_key: "next-page-key" }
    error = Provider::EnableBanking::EnableBankingError.new(
      "Bad request to Enable Banking API: {\"error\":\"WRONG_REQUEST_PARAMETERS\"}",
      :bad_request,
      response_data: { error: "WRONG_REQUEST_PARAMETERS" }
    )

    @mock_provider.expects(:get_account_transactions).twice.returns(page1_response).then.raises(error)

    result = @importer.send(
      :fetch_paginated_transactions,
      enable_banking_account,
      start_date: Date.today,
      transaction_status: "PDNG"
    )

    assert_equal [ [ page1_tx ], false ], result
  end

  # A validation error on the very first page has no prior page to fall back on, so it
  # is a real failure (not ASPSP pagination quirk) and must still propagate.
  test "fetch_paginated_transactions propagates a validation error on the very first page" do
    enable_banking_account = EnableBankingAccount.new(uid: "test_uid")
    error = Provider::EnableBanking::EnableBankingError.new("Bad request parameters", :validation_error)

    @mock_provider.expects(:get_account_transactions).once.raises(error)

    assert_raises(Provider::EnableBanking::EnableBankingError) do
      @importer.send(
        :fetch_paginated_transactions,
        enable_banking_account,
        start_date: Date.today,
        transaction_status: "BOOK"
      )
    end
  end

  # WRONG_TRANSACTIONS_PERIOD means the date range itself is invalid, not that
  # pagination is exhausted (unlike the continuation-key mismatch above). It must
  # still propagate mid-pagination instead of being swallowed as a truncated-but-
  # successful result, otherwise the remaining pages are silently dropped.
  test "fetch_paginated_transactions propagates a WRONG_TRANSACTIONS_PERIOD validation error mid-pagination" do
    enable_banking_account = EnableBankingAccount.new(uid: "test_uid")
    page1_tx = { transaction_id: "tx1" }
    page1_response = { transactions: [ page1_tx ], continuation_key: "next-page-key" }
    error = Provider::EnableBanking::EnableBankingError.new(
      "Validation error from Enable Banking API: invalid transaction period",
      :validation_error,
      response_data: { error: "WRONG_TRANSACTIONS_PERIOD" }
    )

    @mock_provider.expects(:get_account_transactions).twice.returns(page1_response).then.raises(error)

    assert_raises(Provider::EnableBanking::EnableBankingError) do
      @importer.send(
        :fetch_paginated_transactions,
        enable_banking_account,
        start_date: Date.today,
        transaction_status: "BOOK"
      )
    end
  end

  # Non-validation errors (e.g. rate limiting, network failures) mid-pagination are
  # real failures regardless of how many pages already succeeded, and must propagate
  # so the sync is retried rather than silently importing a truncated result.
  test "fetch_paginated_transactions propagates a non-validation error mid-pagination" do
    enable_banking_account = EnableBankingAccount.new(uid: "test_uid")
    page1_tx = { transaction_id: "tx1" }
    page1_response = { transactions: [ page1_tx ], continuation_key: "next-page-key" }
    error = Provider::EnableBanking::EnableBankingError.new("Rate limit exceeded. Please try again later.", :rate_limited)

    @mock_provider.expects(:get_account_transactions).twice.returns(page1_response).then.raises(error)

    assert_raises(Provider::EnableBanking::EnableBankingError) do
      @importer.send(
        :fetch_paginated_transactions,
        enable_banking_account,
        start_date: Date.today,
        transaction_status: "BOOK"
      )
    end
  end

  test "fetch_balance_observation does not flip whole connection on per-account unauthorized error" do
    enable_banking_account = EnableBankingAccount.new(uid: "test_uid")
    def @mock_provider.get_account_balances(**args)
      raise Provider::EnableBanking::EnableBankingError.new("Unauthorized", :unauthorized)
    end

    result = @importer.send(:fetch_balance_observation, enable_banking_account)

    assert_nil result
    assert_not @enable_banking_item.reload.requires_update?
  end
end
