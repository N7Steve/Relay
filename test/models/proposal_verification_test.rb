require "test_helper"

class ProposalVerificationTest < ActiveSupport::TestCase
  include ActiveJob::TestHelper

  setup do
    @user = users(:family_admin)
    @family = @user.family
    @checking = manual_account("Verification checking", 1000)
    @savings = manual_account("Verification savings", 200)
    @expense = movement(@checking, "Coffee", "4.50", 3.days.ago.to_date)
    @access = Api::Access.new(user: @user, scopes: %w[read_write])
  end

  test "reports exact balances of a multi-account proposal without persisting anything" do
    operations = [
      { "name" => "create_transaction", "arguments" => { "account_id" => @checking.id, "name" => "Groceries", "date" => Date.current.iso8601,
        "amount" => "25.10", "idempotency_key" => "groceries" } },
      { "name" => "create_transfer", "arguments" => { "source_account_id" => @checking.id, "destination_account_id" => @savings.id,
        "date" => Date.current.iso8601, "amount" => "100", "idempotency_key" => "save" } },
      { "name" => "delete_transaction", "arguments" => { "transaction_id" => @expense.entryable_id, "idempotency_key" => "refund" } }
    ]
    targets = [ { "account_id" => @checking.id, "balance" => "870.40" }, { "account_id" => @savings.id, "balance" => "300.01" } ]

    report = nil
    assert_no_difference [ -> { Entry.count }, -> { Api::Operation.count }, -> { Balance.count }, -> { Sync.count }, -> { Transfer.count } ] do
      assert_no_enqueued_jobs do
        report = ProposalVerification.new(access: @access, operations: operations, targets: targets).call
      end
    end

    assert report[:complete]
    assert_equal %w[simulated simulated simulated], report[:operations].map { |row| row[:status] }
    checking = report[:accounts].find { |row| row[:account_id] == @checking.id }
    savings = report[:accounts].find { |row| row[:account_id] == @savings.id }
    # 1000 - 4.50 = 995.50; then -25.10 -100 +4.50 = 874.90.
    assert_equal [ "995.5", "874.9", "-120.6", "870.4", "4.5", false ],
      checking.values_at(:balance_before, :balance_after, :net_change, :target_balance, :difference, :balanced)
    assert_equal [ "200.0", "300.0", "100.0", "-0.01", false ], savings.values_at(:balance_before, :balance_after, :net_change, :difference, :balanced)
    assert_equal false, report[:balanced]
    assert_equal Account::LedgerState.token(@checking), checking[:state_token]
    assert Entry.exists?(@expense.id), "the rehearsed deletion was rolled back"
  end

  test "balance check without operations tells whether an account is mathematically balanced" do
    report = ProposalVerification.new(access: @access, targets: [ { "account_id" => @checking.id, "balance" => "995.50" } ]).call

    row = report[:accounts].sole
    assert_equal [ "995.5", "995.5", "0.0", "0.0", true ], row.values_at(:balance_before, :balance_after, :net_change, :difference, :balanced)
    assert report[:balanced]
  end

  test "stops at the first failing operation as an approved proposal would" do
    operations = [
      { "name" => "update_transaction", "arguments" => { "transaction_id" => SecureRandom.uuid, "name" => "Missing", "idempotency_key" => "a" } },
      { "name" => "create_transaction", "arguments" => { "account_id" => @checking.id, "name" => "Never", "date" => Date.current.iso8601,
        "amount" => "1", "idempotency_key" => "b" } }
    ]

    report = ProposalVerification.new(access: @access, operations: operations).call

    assert_equal %w[failed not_run], report[:operations].map { |row| row[:status] }
    refute report[:complete]
    assert_nil report[:balanced]
  end

  test "resolves pending references of a staged proposal and warns about consolidated periods" do
    Account::Consolidation.declare!(account: @checking, as_of: 2.days.ago.to_date, balance: "995.50".to_d, created_by: @user, channel: "web")
    change_set = Mcp::ChangeSet.create!(user: @user, family: @family, authority: {}, credential_name: "Agent", operations: [
      { "id" => SecureRandom.uuid, "name" => "create_merchant", "status" => "pending",
        "arguments" => { "name" => "Verification café", "idempotency_key" => "merchant" } },
      { "id" => SecureRandom.uuid, "name" => "create_review_point", "status" => "pending",
        "arguments" => { "account_id" => @checking.id, "idempotency_key" => "review" } }
    ])
    merchant_change = change_set.operations.first["id"]
    extra = [ { "name" => "update_transaction", "arguments" => { "transaction_id" => @expense.entryable_id, "amount" => "5.00",
      "merchant_id" => "pending:#{merchant_change}:id", "idempotency_key" => "fix" } } ]

    report = ProposalVerification.new(access: @access, operations: extra, change_set: change_set).call

    assert_equal %w[simulated skipped simulated], report[:operations].map { |row| row[:status] }
    assert_equal "-0.5", report[:accounts].sole[:net_change]
    warning = report[:warnings].sole
    assert_equal [ "consolidated_period", @checking.id ], warning.values_at(:type, :account_id)
    assert_equal 0, @family.merchants.where(name: "Verification café").count
  end

  test "operations with effects outside the ledger are not rehearsed" do
    report = ProposalVerification.new(access: @access, operations: [ { "name" => "sync_family", "arguments" => { "idempotency_key" => "x" } } ]).call

    assert_equal "not_simulable", report[:operations].sole[:status]
    refute report[:complete]
  end

  test "requires write scope" do
    access = Api::Access.new(user: @user, scopes: %w[read])

    assert_raises(Api::Access::Forbidden) { ProposalVerification.new(access: access, targets: [ { "account_id" => @checking.id, "balance" => "1" } ]).call }
  end

  private
    def manual_account(name, balance)
      Account.create_and_sync({ name: name, balance: balance, currency: "USD", accountable_type: "Depository", owner: @user,
        family: @user.family }, opening_balance_date: 30.days.ago.to_date)
    end

    def movement(account, name, amount, date)
      account.entries.create!(name: name, date: date, amount: amount.to_d, currency: account.currency, entryable: Transaction.new)
    end
end
