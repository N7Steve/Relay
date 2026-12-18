# frozen_string_literal: true

require "test_helper"
require "ostruct"

class EnableBankingItem::ImporterEvidenceTest < ActiveSupport::TestCase
  setup do
    @family = families(:dylan_family)
    @user = users(:family_admin)
    @account = @family.accounts.create!(
      name: "Cuenta corriente",
      owner: @user,
      balance: 1000,
      currency: "EUR",
      accountable: Depository.new
    )
    @item = EnableBankingItem.create!(
      family: @family,
      name: "BBVA",
      aspsp_name: "BBVA",
      country_code: "ES",
      application_id: "test_app_id",
      client_certificate: "test_cert",
      session_id: "test_session",
      session_expires_at: 30.days.from_now,
      sync_start_date: Date.new(2026, 10, 1),
      status: :good
    )
    @eb_account = @item.enable_banking_accounts.create!(
      name: "Cuenta BBVA",
      uid: "hash-bbva-1",
      account_id: "11111111-1111-1111-1111-111111111111",
      iban: "ES1201820001000000000001",
      currency: "EUR",
      account_status: "active",
      provider: "enable_banking"
    )
    @source = @eb_account.attach_to_account!(@account, owner: @user)
    @mock_provider = OpenStruct.new
  end

  test "uses the renewed session's account IDs and reports a source omitted from the consent" do
    renewed_id = "33333333-3333-3333-3333-333333333333"
    @item.enable_banking_accounts.create!(name: "Duplicada", currency: "EUR", uid: "new-primary")
    omitted_account = @item.enable_banking_accounts.create!(
      name: "Otra cuenta", currency: "EUR", uid: "other-hash", account_id: "44444444-4444-4444-4444-444444444444"
    )
    omitted_source = @family.bank_evidence_sources.create!(
      name: "Otra cuenta", currency: "EUR", enable_banking_account: omitted_account
    )
    @mock_provider.expects(:get_session).with(session_id: "test_session").returns(
      status: "AUTHORIZED",
      accounts: [ renewed_id ],
      accounts_data: [ { uid: renewed_id, identification_hash: "new-primary", identification_hashes: [ @eb_account.uid ] } ]
    )
    @mock_provider.expects(:get_account_balances).with(has_entries(account_id: renewed_id)).returns(
      balances: [ { amount: "100", currency: "EUR" } ]
    )
    @mock_provider.expects(:get_account_transactions).with(has_entries(account_id: renewed_id)).returns(
      transactions: [ { transaction_id: "new", status: "BOOK", booking_date: "2026-11-05",
                        credit_debit_indicator: "DBIT", transaction_amount: { amount: "12.50", currency: "EUR" } } ]
    )

    result = EnableBankingItem::Importer.new(@item, enable_banking_provider: @mock_provider).import

    assert_not result[:success]
    assert @item.reload.good?
    assert_not result[:authorization_required]
    assert_equal renewed_id, @eb_account.reload.api_account_id
    assert_equal 1, @source.records.count
    assert_empty omitted_source.records
    results = result[:account_results].index_by { |account| account[:source_id] }
    assert_equal "completed", results.fetch(@source.id)[:outcome]
    assert_equal "failed", results.fetch(omitted_source.id)[:outcome]
  end

  test "a sync started before renewal cannot restore the old session's account ID" do
    renewed_id = "33333333-3333-3333-3333-333333333333"
    old_id = @eb_account.api_account_id
    @mock_provider.expects(:get_session).with do |arguments|
      EnableBankingItem.find(@item.id).update!(session_id: "renewed-session")
      EnableBankingAccount.find(@eb_account.id).update!(account_id: renewed_id)
      arguments == { session_id: "test_session" }
    end.returns(status: "AUTHORIZED", accounts: [ old_id ], accounts_data: [ { uid: old_id, identification_hash: @eb_account.uid } ])
    @mock_provider.expects(:get_account_balances).never
    @mock_provider.expects(:get_account_transactions).never

    result = EnableBankingItem::Importer.new(@item, enable_banking_provider: @mock_provider).import

    assert_not result[:success]
    assert_not result[:authorization_required]
    assert_equal renewed_id, @eb_account.reload.api_account_id
  end

  test "skips bank downloads to a source with a different IBAN" do
    @eb_account.update!(iban: "ES1201820001000000000002")
    @mock_provider.expects(:get_session).returns(status: "AUTHORIZED", accounts: [ @eb_account.api_account_id ])
    @mock_provider.expects(:get_account_balances).never
    @mock_provider.expects(:get_account_transactions).never

    result = EnableBankingItem::Importer.new(@item, enable_banking_provider: @mock_provider).import

    assert_not result[:success]
    assert_not result[:authorization_required]
    assert_equal I18n.t("enable_banking_items.errors.account_iban_mismatch"), result[:error]
    assert_empty @source.records
  end

  test "a transaction 401 leaves saved evidence intact and reports the partial sync even when reconnect was already set" do
    @item.update!(status: :requires_update)
    @eb_account.update!(identification_hashes: [ "shared-hash" ])
    @item.stubs(:enable_banking_provider).returns(@mock_provider)
    Setting.stubs(:external_bank_sync_enabled).returns(true)
    other_account = @item.enable_banking_accounts.create!(
      name: "Nómina", currency: "EUR", uid: "hash-bbva-2", identification_hashes: [ "shared-hash" ],
      account_id: "22222222-2222-2222-2222-222222222222"
    )
    other_source = @family.bank_evidence_sources.create!(name: "Nómina", currency: "EUR", enable_banking_account: other_account)
    current_account_id = "33333333-3333-3333-3333-333333333333"
    other_current_account_id = "44444444-4444-4444-4444-444444444444"
    @mock_provider.stubs(:get_session).returns(
      status: "AUTHORIZED", accounts: [ current_account_id, other_current_account_id ],
      accounts_data: [
        { uid: current_account_id, identification_hash: @eb_account.uid, identification_hashes: [ "shared-hash" ] },
        { uid: other_current_account_id, identification_hash: other_account.uid, identification_hashes: [ "shared-hash" ] }
      ]
    )
    @mock_provider.stubs(:get_account_balances).returns(balances: [ { amount: "100", currency: "EUR" } ])
    @mock_provider.expects(:get_account_transactions).with(has_entries(account_id: current_account_id)).returns(
      transactions: [ { transaction_id: "kept", status: "BOOK", booking_date: "2026-11-05",
                        credit_debit_indicator: "DBIT", transaction_amount: { amount: "12.50", currency: "EUR" } } ]
    )
    error = Provider::EnableBanking::EnableBankingError.new("Rejected", :unauthorized, http_status: 401,
      response_data: { error: "ASPSP_ACCOUNT_NOT_ACCESSIBLE", message: "private account details" })
    @mock_provider.expects(:get_account_transactions).with(has_entries(account_id: other_current_account_id)).raises(error)
    overlapping_sync = @item.syncs.create!
    overlapping_sync.start!
    sync = Sync.create!(syncable: @item)

    assert_no_difference "Entry.count" do
      sync.perform
    end

    assert sync.reload.failed?
    assert @item.reload.requires_update?
    assert_equal 1, sync.sync_stats["total_errors"]
    assert_equal "partial", sync.sync_stats["outcome"]
    assert_equal 1, sync.sync_stats["inserted_count"]
    assert_equal [ overlapping_sync.id ], sync.sync_stats["overlapping_sync_ids"]
    results = sync.sync_stats["account_results"].index_by { |result| result["source_id"] }
    assert_equal "completed", results.fetch(@source.id)["outcome"]
    assert_equal "failed", results.fetch(other_source.id)["outcome"]
    assert_equal 401, results.fetch(other_source.id)["http_status"]
    assert_equal 1, @source.records.count
    assert_equal 0, other_source.records.count

    log = DebugLogEntry.with_provider_key("enable_banking").recent.first
    assert_equal sync.id, log.metadata["sync_id"]
    assert_equal other_account.id, log.metadata["enable_banking_account_id"]
    assert_equal "transactions", log.metadata["operation"]
    assert_equal 401, log.metadata["http_status"]
    assert_equal({ "error" => "ASPSP_ACCOUNT_NOT_ACCESSIBLE" }, log.metadata["provider_error"])
  end

  test "ingests booked and pending transactions, replaces stale pending ones, deduplicates overlaps, and never touches the Relay ledger" do
    @item.update!(status: :requires_update)
    entries_before = Entry.count
    accounts_before = Account.count
    balances_before = Balance.count
    account_balance_before = @account.balance

    tx_book_1 = {
      transaction_id: "tx-1",
      status: "BOOK",
      booking_date: "2026-11-05",
      value_date: "2026-11-05",
      credit_debit_indicator: "DBIT",
      transaction_amount: { amount: "12.50", currency: "EUR" },
      creditor: { name: "CAFE CENTRAL" },
      remittance_information: [ "Cafe y tostada" ]
    }
    tx_book_2 = {
      transaction_id: "tx-2",
      status: "BOOK",
      booking_date: "2026-11-06",
      credit_debit_indicator: "CRDT",
      transaction_amount: { amount: "1500.00", currency: "EUR" },
      debtor: { name: "ACME SL" },
      remittance_information: [ "NOMINA" ]
    }
    tx_pdng = {
      transaction_id: "tx-pdng",
      status: "PDNG",
      booking_date: "2026-11-07",
      credit_debit_indicator: "DBIT",
      transaction_amount: { amount: "99.00", currency: "EUR" },
      creditor: { name: "PENDING AUTH" }
    }

    @mock_provider.stubs(:get_session).returns(
      status: "AUTHORIZED",
      session_id: "test_session",
      access: { valid_until: 60.days.from_now.iso8601 },
      accounts: [ @eb_account.api_account_id ]
    )
    @mock_provider.stubs(:get_account_balances).returns(
      balances: [
        {
          balance_type: "CLBD",
          balance_amount: { amount: "2487.50", currency: "EUR" },
          credit_debit_indicator: "CRDT",
          reference_date: "2026-11-06"
        }
      ]
    )
    @mock_provider.stubs(:get_account_transactions).returns(
      transactions: [ tx_book_1, tx_book_2, tx_pdng ],
      continuation_key: nil
    )

    importer = EnableBankingItem::Importer.new(@item, enable_banking_provider: @mock_provider)
    first = importer.import

    assert first[:success], first[:error]
    assert @item.reload.good?
    assert_equal 3, first[:received_count]
    assert_equal 3, first[:inserted_count]
    assert_equal 0, first[:duplicate_count]
    assert_equal 1, first[:batches_created]
    assert_equal 3, @source.records.count
    assert_equal [ "PENDING AUTH" ], @source.records.pending.pluck(:counterparty_name)
    assert @source.records.pending.first.intact?
    assert_equal "system", @source.batches.last.channel
    assert_equal BigDecimal("2487.50"), @source.batches.last.balance_amount
    assert_equal Date.new(2026, 11, 6), @source.batches.last.balance_date

    # Zero ledger side effects
    assert_equal entries_before, Entry.count
    assert_equal accounts_before, Account.count
    assert_equal balances_before, Balance.count
    assert_equal account_balance_before, @account.reload.balance
    assert_not @account.linked?

    # The same pending authorization in the next listing stays as it is.
    assert importer.import[:success]
    assert_equal 3, @source.records.count

    # Second overlapping sync: the pending authorization was booked (it arrives
    # as tx-3 with its own reference), so the provisional record is replaced.
    tx_book_3 = {
      transaction_id: "tx-3",
      status: "BOOK",
      booking_date: "2026-11-08",
      credit_debit_indicator: "DBIT",
      transaction_amount: { amount: "45.00", currency: "EUR" },
      creditor: { name: "MERCADONA" }
    }
    @mock_provider.stubs(:get_account_transactions).returns(
      transactions: [ tx_book_1, tx_book_2, tx_book_3 ],
      continuation_key: nil
    )

    second = importer.import
    assert second[:success], second[:error]
    assert_equal 3, second[:received_count]
    assert_equal 1, second[:inserted_count]
    assert_equal 2, second[:duplicate_count]
    assert_equal 3, @source.records.count
    assert_empty @source.records.pending

    # Still zero ledger side effects
    assert_equal entries_before, Entry.count
    assert_equal account_balance_before, @account.reload.balance
  end

  test "requests every status at once and falls back to booked only without discarding pending evidence" do
    @source.ingest!([ { booked_on: "2026-11-07", amount: "9.99", direction: "debit", description: "Hold", pending: true } ], submitted_by: nil, channel: "system")
    @mock_provider.stubs(:get_session).returns(status: "AUTHORIZED", accounts: [ @eb_account.api_account_id ])
    @mock_provider.stubs(:get_account_balances).returns(balances: [])
    refused = Provider::EnableBanking::EnableBankingError.new("Unsupported status", :validation_error)
    @mock_provider.expects(:get_account_transactions).with(has_entries(transaction_status: nil)).raises(refused)
    @mock_provider.expects(:get_account_transactions).with(has_entries(transaction_status: "BOOK")).returns(
      transactions: [ { transaction_id: "b1", status: "BOOK", booking_date: "2026-11-08", credit_debit_indicator: "DBIT",
        transaction_amount: { amount: "3.00", currency: "EUR" } } ]
    )

    result = EnableBankingItem::Importer.new(@item, enable_banking_provider: @mock_provider).import

    assert result[:success], result[:error]
    assert_equal [ "Hold" ], @source.records.pending.pluck(:description)
    assert_equal 2, @source.records.count
  end

  test "backfills older history when sync_start_date is moved earlier than stored coverage" do
    @source.ingest!(
      [ { booked_on: "2026-11-10", amount: "10.00", direction: "debit", description: "Existing" } ],
      submitted_by: @user, channel: "system", origin: "seed"
    )

    # Incremental sync starts 7 days before last_booked_on (2026-11-03) when sync_start_date is 2026-11-10
    @item.update!(sync_start_date: Date.new(2026, 11, 10))
    importer = EnableBankingItem::Importer.new(@item, enable_banking_provider: @mock_provider)
    assert_equal Date.new(2026, 11, 10), importer.send(:determine_sync_start_date, @source)

    # Moving sync_start_date earlier than first_booked_on triggers historical backfill
    @item.update!(sync_start_date: Date.new(2026, 1, 1))
    assert_equal Date.new(2026, 1, 1), importer.send(:determine_sync_start_date, @source)
  end

  test "requests older history only right after authorization so the bank keeps the session" do
    travel_to Time.zone.local(2026, 12, 18, 3, 0) do
      @source.ingest!(
        [ { booked_on: "2026-11-10", amount: "10.00", direction: "debit", description: "Existing" } ],
        submitted_by: @user, channel: "system", origin: "seed"
      )
      @item.update!(sync_start_date: Date.new(2026, 1, 1))

      assert_equal Date.new(2026, 1, 1), sync_start_date_requested(authorized: 5.minutes.ago)
      assert_equal Date.new(2026, 11, 3), sync_start_date_requested(authorized: 6.hours.ago)
    end
  end

  test "limits a first download to recent history once the authorization window has closed" do
    travel_to Time.zone.local(2026, 12, 18, 3, 0) do
      @item.update!(sync_start_date: Date.new(2026, 1, 1))

      assert_equal Date.new(2026, 9, 20), sync_start_date_requested(authorized: 6.hours.ago)
      assert_equal Date.new(2026, 1, 1), sync_start_date_requested(authorized: nil)
    end
  end

  test "disconnecting or detaching Enable Banking preserves all acquired bank evidence" do
    @source.ingest!(
      [ { booked_on: "2026-11-05", amount: "12.50", direction: "debit", description: "CAFE CENTRAL" } ],
      submitted_by: nil, channel: "system", origin: "enable_banking:#{@item.id}"
    )

    @item.unlink_all!(dry_run: false)
    @source.reload

    assert_nil @source.enable_banking_account_id
    assert_equal @account.id, @source.account_id
    assert_equal 1, @source.records.count
    assert_equal 1, @source.batches.count
  end

  private
    def sync_start_date_requested(authorized:)
      requested = nil
      provider = OpenStruct.new
      provider.stubs(:get_session).returns(
        { status: "AUTHORIZED", authorized: authorized&.iso8601, accounts: [ @eb_account.api_account_id ] }.compact
      )
      provider.stubs(:get_account_balances).returns(balances: [])
      provider.stubs(:get_account_transactions).with { |arguments| requested = arguments[:date_from] }.returns(transactions: [])

      EnableBankingItem::Importer.new(@item.reload, enable_banking_provider: provider).import
      requested
    end
end
