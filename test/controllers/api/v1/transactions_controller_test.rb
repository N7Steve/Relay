# frozen_string_literal: true

require "test_helper"

class Api::V1::TransactionsControllerTest < ActionDispatch::IntegrationTest
  include EntriesTestHelper
  include StructuredLoanTestHelper

  setup do
    @user = users(:family_admin)
    @family = @user.family
    @account = @family.accounts.first
    @transaction = @family.transactions.first

    # Destroy existing active API keys to avoid validation errors
    @user.api_keys.active.destroy_all

    # Create fresh API keys instead of using fixtures to avoid parallel test conflicts (rate limiting in test)
    @api_key = ApiKey.create!(
      user: @user,
      name: "Test Read-Write Key",
      scopes: [ "read_write" ],
      display_key: "test_rw_#{SecureRandom.hex(8)}"
    )

    @read_only_api_key = ApiKey.create!(
      user: @user,
      name: "Test Read-Only Key",
      scopes: [ "read" ],
      display_key: "test_ro_#{SecureRandom.hex(8)}",
      source: "mobile"  # Use different source to allow multiple keys
    )

    # Clear any existing rate limit data
    Redis.new.del("api_rate_limit:#{@api_key.id}")
    Redis.new.del("api_rate_limit:#{@read_only_api_key.id}")
  end

  # INDEX action tests
  test "should get index with valid API key" do
    get api_v1_transactions_url, headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    assert response_data.key?("transactions")
    assert response_data.key?("pagination")

    # Agent-friendly numeric fields (validate type + sign invariants)
    first = response_data["transactions"].first
    assert_amount_cents_fields(first)
    assert response_data["pagination"].key?("page")
    assert response_data["pagination"].key?("per_page")
    assert response_data["pagination"].key?("total_count")
    assert response_data["pagination"].key?("total_pages")
  end

  test "movements covered by a consolidation say so without becoming read-only" do
    account = Account.create_and_sync({ name: "Consolidated checking", balance: 100, currency: "USD", accountable_type: "Depository",
      owner: @user, family: @family }, opening_balance_date: 10.days.ago.to_date)
    covered = account.entries.create!(name: "Covered", date: 5.days.ago.to_date, amount: 10, currency: "USD", entryable: Transaction.new)
    later = account.entries.create!(name: "Later", date: 1.day.ago.to_date, amount: 5, currency: "USD", entryable: Transaction.new)
    Account::Consolidation.create!(account: account, as_of: 3.days.ago.to_date, balance: 90, currency: "USD", created_by: @user, channel: "web")

    get api_v1_transactions_url, params: { account_id: account.id }, headers: api_headers(@api_key)
    assert_response :success
    by_id = response.parsed_body["transactions"].index_by { |row| row["id"] }
    assert_equal 3.days.ago.to_date.iso8601, by_id[covered.entryable_id]["consolidated_through"]
    assert_nil by_id[later.entryable_id]["consolidated_through"]
    assert_includes by_id[covered.entryable_id]["editable_fields"], "name"

    get api_v1_transaction_url(covered.entryable_id), headers: api_headers(@api_key)
    assert_equal 3.days.ago.to_date.iso8601, response.parsed_body["consolidated_through"]
  end

  test "index avoids per-transaction transfer queries" do
    from_account = @family.accounts.first
    to_account = @family.accounts.second || @family.accounts.create!(
      name: "Second Account",
      balance: 0,
      currency: @family.currency,
      accountable: Depository.new
    )

    create_transfer(from_account: from_account, to_account: to_account, amount: 10)
    baseline_queries = capture_sql_queries do
      get api_v1_transactions_url, params: { per_page: 200 }, headers: api_headers(@api_key)
      assert_response :success
    end

    5.times { create_transfer(from_account: from_account, to_account: to_account, amount: 10) }
    expanded_queries = capture_sql_queries do
      get api_v1_transactions_url, params: { per_page: 200 }, headers: api_headers(@api_key)
      assert_response :success
    end

    # Each direction is loaded in bulk. The total request count also includes account preloads.
    assert_equal 2, baseline_queries.count { |sql| sql.include?('FROM "transfers"') }
    assert_equal 2, expanded_queries.count { |sql| sql.include?('FROM "transfers"') }
  end

  test "should get index with read-only API key" do
    get api_v1_transactions_url, headers: api_headers(@read_only_api_key)
    assert_response :success
  end

  test "should filter transactions by account_id" do
    get api_v1_transactions_url, params: { account_id: @account.id }, headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    response_data["transactions"].each do |transaction|
      assert_equal @account.id, transaction["account"]["id"]
    end
  end

  test "should include disabled account transactions in index history" do
    disabled_transaction = create_disabled_account_transaction(name: "Closed Account Grocery")

    get api_v1_transactions_url, headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    transaction_ids = response_data["transactions"].map { |transaction| transaction["id"] }
    assert_includes transaction_ids, disabled_transaction.id
  end

  test "should exclude pending deletion account transactions from index history" do
    pending_deletion_transaction = create_account_transaction(
      status: "pending_deletion",
      name: "Pending Delete Account Grocery"
    )

    get api_v1_transactions_url, headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    transaction_ids = response_data["transactions"].map { |transaction| transaction["id"] }
    assert_not_includes transaction_ids, pending_deletion_transaction.id
  end

  test "should filter disabled account transactions by account_id" do
    disabled_transaction = create_disabled_account_transaction(name: "Closed Account Filter")
    disabled_account = disabled_transaction.entry.account

    get api_v1_transactions_url,
        params: { account_id: disabled_account.id },
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    assert_equal [ disabled_transaction.id ], response_data["transactions"].map { |transaction| transaction["id"] }
  end

  test "should filter transactions by date range" do
    start_date = 1.month.ago.to_date
    end_date = Date.current

    get api_v1_transactions_url,
        params: { start_date: start_date, end_date: end_date },
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    response_data["transactions"].each do |transaction|
      transaction_date = Date.parse(transaction["date"])
      assert transaction_date >= start_date
      assert transaction_date <= end_date
    end
  end

  test "should filter transactions by tag_ids without error" do
    tag_one = tags(:one)
    tag_two = tags(:two)
    tagged_entry = @account.entries.create!(
      name: "Tagged Transaction",
      amount: 12.34,
      currency: "USD",
      date: Date.current,
      entryable: Transaction.new(tags: [ tag_one, tag_two ])
    )

    untagged_entry = @account.entries.create!(
      name: "Untagged Transaction",
      amount: 12.34,
      currency: "USD",
      date: Date.current,
      entryable: Transaction.new
    )

    get api_v1_transactions_url,
        params: { tag_ids: [ tag_one.id, tag_two.id ], per_page: 200 },
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    transaction_ids = response_data["transactions"].map { |t| t["id"] }
    assert_equal 1, transaction_ids.count(tagged_entry.transaction.id)
    assert_includes transaction_ids, tagged_entry.transaction.id
    assert_not_includes transaction_ids, untagged_entry.transaction.id
  end

  test "should filter disabled account transactions by date range" do
    disabled_transaction = create_disabled_account_transaction(
      name: "Closed Account Date Range",
      date: Date.current - 3.days
    )

    get api_v1_transactions_url,
        params: { start_date: Date.current - 4.days, end_date: Date.current - 2.days },
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    transaction_ids = response_data["transactions"].map { |transaction| transaction["id"] }
    assert_includes transaction_ids, disabled_transaction.id
  end

  test "should filter transactions by types with transfers apart from income and expenses" do
    expense = @account.entries.create!(name: "Types Expense", amount: 40, currency: "USD", date: Date.current,
      entryable: Transaction.new(kind: "standard"))
    income = @account.entries.create!(name: "Types Income", amount: -60, currency: "USD", date: Date.current,
      entryable: Transaction.new(kind: "standard"))
    transfer = @account.entries.create!(name: "Types Transfer", amount: 25, currency: "USD", date: Date.current,
      entryable: Transaction.new(kind: "funds_movement"))

    get api_v1_transactions_url, params: { types: [ "transfer" ], per_page: 100 }, headers: api_headers(@api_key)
    assert_response :success
    ids = JSON.parse(response.body)["transactions"].map { |row| row["id"] }
    assert_includes ids, transfer.entryable_id
    assert_not_includes ids, expense.entryable_id
    assert_not_includes ids, income.entryable_id

    get api_v1_transactions_url, params: { types: [ "expense", "income" ], per_page: 100 }, headers: api_headers(@api_key)
    assert_response :success
    ids = JSON.parse(response.body)["transactions"].map { |row| row["id"] }
    assert_includes ids, expense.entryable_id
    assert_includes ids, income.entryable_id
    assert_not_includes ids, transfer.entryable_id

    get api_v1_transactions_url, params: { types: [ "refund" ] }, headers: api_headers(@api_key)
    assert_response :unprocessable_entity
  end

  test "should filter transactions by absolute amount range" do
    small = @account.entries.create!(name: "Small Movement", amount: -5, currency: "USD", date: Date.current, entryable: Transaction.new)
    inflow = @account.entries.create!(name: "Medium Inflow", amount: -150, currency: "USD", date: Date.current, entryable: Transaction.new)
    outflow = @account.entries.create!(name: "Medium Outflow", amount: 120, currency: "USD", date: Date.current, entryable: Transaction.new)
    large = @account.entries.create!(name: "Large Movement", amount: 900, currency: "USD", date: Date.current, entryable: Transaction.new)

    get api_v1_transactions_url,
        params: { min_absolute_amount: "100", max_absolute_amount: "200", per_page: 100 },
        headers: api_headers(@api_key)
    assert_response :success
    ids = JSON.parse(response.body)["transactions"].map { |row| row["id"] }
    assert_includes ids, inflow.entryable_id
    assert_includes ids, outflow.entryable_id
    assert_not_includes ids, small.entryable_id
    assert_not_includes ids, large.entryable_id
  end

  test "should filter transactions by categories including uncategorized" do
    category = categories(:food_and_drink)
    categorized = @account.entries.create!(name: "Categorized Meal", amount: 30, currency: "USD", date: Date.current,
      entryable: Transaction.new(category: category))
    other = @account.entries.create!(name: "Other Category", amount: 30, currency: "USD", date: Date.current,
      entryable: Transaction.new(category: categories(:income)))
    uncategorized = @account.entries.create!(name: "No Category", amount: 30, currency: "USD", date: Date.current,
      entryable: Transaction.new)
    transfer = @account.entries.create!(name: "Uncategorized Transfer", amount: 30, currency: "USD", date: Date.current,
      entryable: Transaction.new(kind: "funds_movement"))

    get api_v1_transactions_url,
        params: { category_ids: [ category.id, "uncategorized" ], per_page: 100 },
        headers: api_headers(@api_key)
    assert_response :success
    ids = JSON.parse(response.body)["transactions"].map { |row| row["id"] }
    assert_includes ids, categorized.entryable_id
    assert_includes ids, uncategorized.entryable_id
    assert_not_includes ids, other.entryable_id
    assert_not_includes ids, transfer.entryable_id

    get api_v1_transactions_url, params: { category_ids: [ "uncategorized" ], per_page: 100 }, headers: api_headers(@api_key)
    assert_response :success
    ids = JSON.parse(response.body)["transactions"].map { |row| row["id"] }
    assert_includes ids, uncategorized.entryable_id
    assert_not_includes ids, categorized.entryable_id

    get api_v1_transactions_url, params: { category_ids: [ "not-a-category" ] }, headers: api_headers(@api_key)
    assert_response :unprocessable_entity
  end

  test "should search transactions" do
    # Create a transaction with a specific name for testing
    entry = @account.entries.create!(
      name: "Test Coffee Purchase",
      amount: 5.50,
      currency: "USD",
      date: Date.current,
      entryable: Transaction.new
    )

    get api_v1_transactions_url,
        params: { search: "Coffee" },
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    found_transaction = response_data["transactions"].find { |t| t["id"] == entry.transaction.id }
    assert_not_nil found_transaction, "Should find the coffee transaction"
  end

  test "should search disabled account transactions" do
    disabled_transaction = create_disabled_account_transaction(name: "Closed Account Coffee")

    get api_v1_transactions_url,
        params: { search: "Closed Account Coffee" },
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    found_transaction = response_data["transactions"].find { |transaction| transaction["id"] == disabled_transaction.id }
    assert_not_nil found_transaction, "Should find disabled account transactions in global history search"
  end

  test "should paginate transactions" do
    get api_v1_transactions_url,
        params: { page: 1, per_page: 5 },
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    assert response_data["transactions"].size <= 5
    assert_equal 1, response_data["pagination"]["page"]
    assert_equal 5, response_data["pagination"]["per_page"]
  end

  test "should reject index request without API key" do
    get api_v1_transactions_url
    assert_response :unauthorized
  end

  test "should reject index request with invalid API key" do
    get api_v1_transactions_url, headers: { "X-Api-Key" => "invalid-key" }
    assert_response :unauthorized
  end

  # SHOW action tests
  test "should show transaction with valid API key" do
    get api_v1_transaction_url(@transaction), headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    assert_equal @transaction.id, response_data["id"]
    assert response_data.key?("name")
    assert response_data.key?("amount")
    assert_amount_cents_fields(response_data)
    assert response_data.key?("date")
    assert response_data.key?("account")
  end

  test "should show transaction with read-only API key" do
    get api_v1_transaction_url(@transaction), headers: api_headers(@read_only_api_key)
    assert_response :success
  end

  test "should show disabled account transaction" do
    disabled_transaction = create_disabled_account_transaction(name: "Closed Account Show")

    get api_v1_transaction_url(disabled_transaction), headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    assert_equal disabled_transaction.id, response_data["id"]
    assert_equal disabled_transaction.entry.account_id, response_data["account"]["id"]
  end

  test "should return 404 for valid missing transaction id" do
    get api_v1_transaction_url(SecureRandom.uuid), headers: api_headers(@api_key)
    assert_response :not_found

    response_data = JSON.parse(response.body)
    assert_equal "not_found", response_data["error"]
    assert_equal "Transaction not found", response_data["message"]
  end

  test "should return 404 for malformed id" do
    get api_v1_transaction_url(999999), headers: api_headers(@api_key)
    assert_response :not_found

    response_data = JSON.parse(response.body)
    assert_equal "not_found", response_data["error"]
    assert_equal "Transaction not found", response_data["message"]
  end

  test "should reject show request without API key" do
    get api_v1_transaction_url(@transaction)
    assert_response :unauthorized
  end

  # CREATE action tests
  test "should create transaction with valid parameters" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Test Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense"
      }
    }

    assert_difference("@account.entries.count", 1) do
      post api_v1_transactions_url,
           params: transaction_params,
           headers: api_headers(@api_key)
    end

    assert_response :created
    response_data = JSON.parse(response.body)
    assert_equal "Test Transaction", response_data["name"]
    assert_equal @account.id, response_data["account"]["id"]
  end

  test "should not create a transaction in a managed portfolio" do
    portfolio = @family.accounts.create!(name: "Robo REST", balance: 0, currency: "USD", owner: @user,
      accountable: Investment.new(subtype: "roboadvisor"))

    assert_no_difference("Entry.count") do
      post api_v1_transactions_url,
           params: { transaction: { account_id: portfolio.id, name: "Manual", amount: 10, date: Date.current, currency: "USD", nature: "expense" } },
           headers: api_headers(@api_key)
    end

    assert_response :unprocessable_entity
    assert_equal "validation_failed", JSON.parse(response.body)["error"]
  end

  test "should create transaction with external idempotency key" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Imported Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense",
        external_id: "import-txn-1",
        source: "external_import"
      }
    }

    assert_difference("@account.entries.count", 1) do
      post api_v1_transactions_url,
           params: transaction_params,
           headers: api_headers(@api_key)
    end

    assert_response :created
    response_data = JSON.parse(response.body)
    assert_equal "import-txn-1", response_data["external_id"]
    assert_equal "external_import", response_data["source"]

    entry = @account.entries.find_by!(external_id: "import-txn-1", source: "external_import")
    assert_equal response_data["id"], entry.transaction.id
  end

  test "should create transaction protected from provider sync when user_modified is true" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Imported Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense",
        user_modified: true
      }
    }

    assert_difference("@account.entries.count", 1) do
      post api_v1_transactions_url,
           params: transaction_params,
           headers: api_headers(@api_key)
    end

    assert_response :created
    response_data = JSON.parse(response.body)
    assert_equal true, response_data["user_modified"]

    entry = Transaction.find(response_data["id"]).entry
    assert entry.user_modified?
    assert entry.protected_from_sync?
  end

  test "should not mark transaction user_modified by default" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Imported Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense"
      }
    }

    post api_v1_transactions_url, params: transaction_params, headers: api_headers(@api_key)

    assert_response :created
    response_data = JSON.parse(response.body)
    assert_equal false, response_data["user_modified"]
  end

  test "should use default source when external_id provided without source" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Imported Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense",
        external_id: "default-source-test"
      }
    }

    assert_difference("@account.entries.count", 1) do
      post api_v1_transactions_url,
           params: transaction_params,
           headers: api_headers(@api_key)
    end

    assert_response :created
    response_data = JSON.parse(response.body)
    entry = @account.entries.find_by!(external_id: "default-source-test")
    assert_equal "api", entry.source
    assert_equal "api", response_data["source"]

    assert_no_difference("@account.entries.count") do
      post api_v1_transactions_url,
           params: transaction_params.deep_merge(transaction: { name: "Changed Name" }),
           headers: api_headers(@api_key)
    end

    assert_response :ok
  end

  test "should reject source without external idempotency key" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Imported Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense",
        source: "external_import"
      }
    }

    assert_no_difference("@account.entries.count") do
      post api_v1_transactions_url,
           params: transaction_params,
           headers: api_headers(@api_key)
    end

    assert_response :unprocessable_entity
    response_data = JSON.parse(response.body)
    assert_equal "validation_failed", response_data["error"]
    assert_equal "Source requires external_id", response_data["message"]
    assert_equal [ "Source requires external_id" ], response_data["errors"]
  end

  test "should return existing transaction for duplicate external idempotency key" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Imported Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense",
        external_id: "import-txn-2",
        source: "external_import"
      }
    }

    post api_v1_transactions_url,
         params: transaction_params,
         headers: api_headers(@api_key)
    assert_response :created
    created_data = JSON.parse(response.body)

    assert_no_difference("@account.entries.count") do
      post api_v1_transactions_url,
           params: transaction_params.deep_merge(transaction: { name: "Changed Name" }),
           headers: api_headers(@api_key)
    end

    assert_response :ok
    response_data = JSON.parse(response.body)
    assert_equal created_data["id"], response_data["id"]
    assert_equal "Imported Transaction", response_data["name"]
  end

  test "should scope external idempotency keys to account" do
    other_account = @family.accounts.create!(
      name: "Other API Account",
      accountable: Depository.new,
      balance: 0,
      currency: "USD"
    )
    transaction_params = {
      transaction: {
        name: "Imported Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense",
        external_id: "shared-import-txn",
        source: "external_import"
      }
    }

    assert_difference("Entry.count", 2) do
      post api_v1_transactions_url,
           params: transaction_params.deep_merge(transaction: { account_id: @account.id }),
           headers: api_headers(@api_key)
      assert_response :created

      post api_v1_transactions_url,
           params: transaction_params.deep_merge(transaction: { account_id: other_account.id }),
           headers: api_headers(@api_key)
      assert_response :created
    end
  end

  test "should scope external idempotency keys to source" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Imported Transaction",
        amount: 25.00,
        date: Date.current,
        currency: "USD",
        nature: "expense",
        external_id: "shared-source-txn",
        source: "external_import"
      }
    }

    assert_difference("Entry.count", 2) do
      post api_v1_transactions_url,
           params: transaction_params,
           headers: api_headers(@api_key)
      assert_response :created

      post api_v1_transactions_url,
           params: transaction_params.deep_merge(transaction: { source: "other_import" }),
           headers: api_headers(@api_key)
      assert_response :created
    end

    @account.entries.find_by!(external_id: "shared-source-txn", source: "external_import")
    @account.entries.find_by!(external_id: "shared-source-txn", source: "other_import")
  end

  test "should reject external idempotency key collision with non-transaction entry" do
    @account.entries.create!(
      name: "Existing valuation",
      amount: 100,
      currency: "USD",
      date: Date.current,
      external_id: "import-non-transaction",
      source: "external_import",
      entryable: Valuation.new
    )

    post api_v1_transactions_url,
         params: {
           transaction: {
             account_id: @account.id,
             name: "Imported Transaction",
             amount: 25.00,
             date: Date.current - 1.day,
             currency: "USD",
             nature: "expense",
             external_id: "import-non-transaction",
             source: "external_import"
           }
         },
         headers: api_headers(@api_key)

    assert_response :unprocessable_entity
    response_data = JSON.parse(response.body)
    assert_equal "validation_failed", response_data["error"]
  end

  test "should reject create with read-only API key" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Test Transaction",
        amount: 25.00,
        date: Date.current
      }
    }

    post api_v1_transactions_url,
         params: transaction_params,
         headers: api_headers(@read_only_api_key)
    assert_response :forbidden
  end

  test "should reject create with invalid parameters" do
    transaction_params = {
      transaction: {
        # Missing required fields
        name: "Test Transaction"
      }
    }

    post api_v1_transactions_url,
         params: transaction_params,
         headers: api_headers(@api_key)
    assert_response :unprocessable_entity
  end

  test "should reject invalid date on create" do
    transaction_params = {
      transaction: {
        account_id: @account.id,
        name: "Invalid Date Transaction",
        amount: 25.00,
        date: "not-a-date",
        currency: "USD",
        nature: "expense"
      }
    }

    assert_no_difference("@account.entries.count") do
      post api_v1_transactions_url,
           params: transaction_params,
           headers: api_headers(@api_key)
    end

    assert_response :unprocessable_entity
    response_data = JSON.parse(response.body)
    assert_equal "validation_failed", response_data["error"]
    assert_equal "Transaction could not be created", response_data["message"]
    assert response_data["errors"].any? { |error| error.match?(/Date/) }
  end

  test "should reject create without API key" do
    post api_v1_transactions_url, params: { transaction: { name: "Test" } }
    assert_response :unauthorized
  end

  # UPDATE action tests
  test "should update transaction with valid parameters" do
    update_params = {
      transaction: {
        name: "Updated Transaction Name",
        amount: 30.00
      }
    }

    put api_v1_transaction_url(@transaction),
        params: update_params,
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    assert_equal "Updated Transaction Name", response_data["name"]
  end

  test "update clears explicit null references and preserves omitted references" do
    merchant = @family.merchants.create!(name: "Mobile merchant")
    category = @family.categories.first
    @transaction.update!(category: category, merchant: merchant)

    patch api_v1_transaction_url(@transaction), params: { transaction: { category_id: nil } },
      headers: api_headers(@api_key), as: :json
    assert_response :success
    assert_nil @transaction.reload.category
    assert_equal merchant, @transaction.merchant

    patch api_v1_transaction_url(@transaction), params: { transaction: { merchant_id: nil } },
      headers: api_headers(@api_key), as: :json
    assert_response :success
    assert_nil @transaction.reload.merchant
  end

  test "show supplies the family custom merchant logo and basic editable fields" do
    merchant = @family.merchants.create!(name: "Mobile logo")
    @transaction.update!(merchant: merchant)
    customization = @family.merchant_customizations.create!(merchant: merchant)
    file_fixture("profile_image.png").open("rb") do |image|
      customization.custom_logo.attach(io: image, filename: "logo.png", content_type: "image/png")
    end

    get api_v1_transaction_url(@transaction), headers: api_headers(@api_key)
    assert_response :success
    assert_match %r{\A/rails/active_storage/representations/proxy/}, response.parsed_body.dig("merchant", "logo_url")
    assert_includes response.parsed_body["editable_fields"], "name"
    assert_includes response.parsed_body["editable_fields"], "tag_ids"

    get api_v1_transaction_url(@transaction), headers: api_headers(@read_only_api_key)
    assert_response :success
    assert_empty response.parsed_body["editable_fields"]
  end

  test "movement type decides editable fields and shared expenses are writable" do
    expense = create_transaction(account: accounts(:depository), amount: 40)

    get api_v1_transaction_url(expense.transaction), headers: api_headers(@api_key)
    assert_response :success
    body = response.parsed_body
    assert_equal "standard", body["kind"]
    assert_nil body["native_operation"]
    assert_equal false, body["shared_expense"]
    assert_equal false, body["excluded"]
    assert_equal %w[amount category_id date excluded forecast_behavior import_protected merchant_id name notes shared_expense tag_ids],
      body["editable_fields"].sort
    assert body["deletable"]
    assert_nil body["locked_by"]

    patch api_v1_transaction_url(expense.transaction), params: { transaction: { shared_expense: true, notes: "Cena" } },
      headers: api_headers(@api_key), as: :json
    assert_response :success
    assert_equal true, response.parsed_body["shared_expense"]
    assert expense.transaction.reload.shared_expense?
    assert_equal "Cena", expense.reload.notes

    post api_v1_transactions_url, params: { transaction: { account_id: accounts(:depository).id, name: "Compra", amount: "12.5",
      nature: "expense", date: Date.current.iso8601, shared_expense: true } }, headers: api_headers(@api_key), as: :json
    assert_response :created
    assert_equal true, response.parsed_body["shared_expense"]
    assert Transaction.find(response.parsed_body["id"]).shared_expense?

    transfer = create_transfer(from_account: accounts(:depository), to_account: accounts(:credit_card), amount: 10)
    get api_v1_transaction_url(transfer.outflow_transaction), headers: api_headers(@api_key)
    assert_not_includes response.parsed_body["editable_fields"], "merchant_id"
    assert_not_includes response.parsed_body["editable_fields"], "shared_expense"

    portfolio = @family.accounts.create!(name: "Managed", balance: 1000, currency: "USD",
      accountable: Investment.new(subtype: "roboadvisor"))
    valuation = create_transaction(account: portfolio, amount: -25, kind: "investment_value_adjustment")
    get api_v1_transaction_url(valuation.transaction), headers: api_headers(@api_key)
    assert_response :success
    assert_equal "investment_value_adjustment", response.parsed_body["kind"]
    assert_equal "valuation", response.parsed_body["native_operation"]
    assert_equal [ "notes" ], response.parsed_body["editable_fields"]
    assert_nil response.parsed_body["investment_value_target"]

    valuation.transaction.update!(extra: { "investment_value" => { "target" => "1025.5", "opening_value" => "1000" } })
    get api_v1_transaction_url(valuation.transaction), headers: api_headers(@api_key)
    assert_equal "1025.5", response.parsed_body["investment_value_target"]
  end

  test "updating a transfer category requires annotation access to both accounts" do
    source = accounts(:depository)
    destination = accounts(:credit_card)
    destination.update!(owner: users(:family_member))
    transfer = create_transfer(from_account: source, to_account: destination, amount: 10)
    transaction = transfer.outflow_transaction
    category = @family.categories.first
    transaction.update!(category: category)

    get api_v1_transaction_url(transaction), headers: api_headers(@api_key)
    assert_response :success
    assert_not_includes response.parsed_body["editable_fields"], "category_id"

    patch api_v1_transaction_url(transaction), params: { transaction: { category_id: nil } },
      headers: api_headers(@api_key), as: :json
    assert_response :forbidden
    assert_equal category, transaction.reload.category
    assert_equal category, transfer.inflow_transaction.reload.category
  end

  test "should protect transaction from provider sync when updated with user_modified true" do
    update_params = {
      transaction: {
        name: "Client-owned Name",
        user_modified: true
      }
    }

    put api_v1_transaction_url(@transaction),
        params: update_params,
        headers: api_headers(@api_key)
    assert_response :success

    response_data = JSON.parse(response.body)
    assert_equal "Client-owned Name", response_data["name"]
    assert_equal true, response_data["user_modified"]

    entry = @transaction.entry.reload
    assert entry.user_modified?
    assert entry.protected_from_sync?
  end

  test "should not change user_modified on update by default" do
    put api_v1_transaction_url(@transaction),
        params: { transaction: { name: "Updated Name Only" } },
        headers: api_headers(@api_key)
    assert_response :success

    assert_equal false, JSON.parse(response.body)["user_modified"]
    assert_not @transaction.entry.reload.user_modified?
  end

  test "should reject update with read-only API key" do
    update_params = {
      transaction: {
        name: "Updated Transaction Name"
      }
    }

    put api_v1_transaction_url(@transaction),
        params: update_params,
        headers: api_headers(@read_only_api_key)
    assert_response :forbidden
  end

  test "should reject update for non-existent transaction" do
    put api_v1_transaction_url(999999),
        params: { transaction: { name: "Test" } },
        headers: api_headers(@api_key)
    assert_response :not_found
  end

  test "should reject update without API key" do
    put api_v1_transaction_url(@transaction), params: { transaction: { name: "Test" } }
    assert_response :unauthorized
  end

  test "should preserve tags when tag_ids not provided in update" do
    # Set up transaction with existing tags
    original_tags = [ Tag.first, Tag.second ]
    @transaction.tags = original_tags
    @transaction.save!

    # Update only the name, without providing tag_ids
    update_params = {
      transaction: {
        name: "Updated Name Only"
      }
    }

    put api_v1_transaction_url(@transaction),
        params: update_params,
        headers: api_headers(@api_key)
    assert_response :success

    @transaction.reload
    assert_equal "Updated Name Only", @transaction.entry.name
    # Tags should be preserved since tag_ids was not in the request
    assert_equal original_tags.map(&:id).sort, @transaction.tag_ids.sort
  end

  test "should clear tags when empty tag_ids explicitly provided in update" do
    # Set up transaction with existing tags
    @transaction.tags = [ Tag.first, Tag.second ]
    @transaction.save!

    # Explicitly provide empty tag_ids to clear tags
    update_params = {
      transaction: {
        name: "Updated Name",
        tag_ids: []
      }
    }

    put api_v1_transaction_url(@transaction),
        params: update_params,
        headers: api_headers(@api_key)
    assert_response :success

    @transaction.reload
    # Tags should be cleared since tag_ids was explicitly provided as empty
    assert_empty @transaction.tags
  end

  test "should update tags when tag_ids explicitly provided in update" do
    # Set up transaction with one tag
    @transaction.tags = [ Tag.first ]
    @transaction.save!

    new_tags = [ Tag.second ]

    update_params = {
      transaction: {
        tag_ids: new_tags.map(&:id)
      }
    }

    put api_v1_transaction_url(@transaction),
        params: update_params,
        headers: api_headers(@api_key)
    assert_response :success

    @transaction.reload
    assert_equal new_tags.map(&:id), @transaction.tag_ids
  end

  # DESTROY action tests
  test "should destroy transaction" do
  entry_to_delete = @account.entries.create!(
    name: "Transaction to Delete",
    amount: 10.00,
    currency: "USD",
    date: Date.current,
    entryable: Transaction.new
  )
  transaction_to_delete = entry_to_delete.transaction

  assert_difference("@account.entries.count", -1) do
    delete api_v1_transaction_url(transaction_to_delete), headers: api_headers(@api_key)
  end

  assert_response :success
  response_data = JSON.parse(response.body)
  assert response_data.key?("message")
end

  test "should reject destroy with read-only API key" do
    delete api_v1_transaction_url(@transaction), headers: api_headers(@read_only_api_key)
    assert_response :forbidden
  end

  test "should reject destroy for non-existent transaction" do
    delete api_v1_transaction_url(999999), headers: api_headers(@api_key)
    assert_response :not_found
  end

  test "should reject destroy without API key" do
    delete api_v1_transaction_url(@transaction)
    assert_response :unauthorized
  end

  # JSON structure tests
  test "transaction JSON should have expected structure" do
    get api_v1_transaction_url(@transaction), headers: api_headers(@api_key)
    assert_response :success

    transaction_data = JSON.parse(response.body)

    # Basic fields
    assert transaction_data.key?("id")
    assert transaction_data.key?("date")
    assert transaction_data.key?("amount")
    assert transaction_data.key?("currency")
    assert transaction_data.key?("name")
    assert transaction_data.key?("classification")
    assert transaction_data.key?("created_at")
    assert transaction_data.key?("updated_at")

    # Account information
    assert transaction_data.key?("account")
    assert transaction_data["account"].key?("id")
    assert transaction_data["account"].key?("name")
    assert transaction_data["account"].key?("account_type")

    # Optional fields should be present (even if nil)
    assert transaction_data.key?("category")
    assert transaction_data.key?("merchant")
    assert transaction_data.key?("tags")
    assert transaction_data.key?("transfer")
    assert transaction_data.key?("notes")
  end

  test "transactions with transfers should include transfer information" do
    transfer = create_transfer_between_accounts

    get api_v1_transaction_url(transfer.inflow_transaction), headers: api_headers(@api_key)
    assert_response :success

    transaction_data = JSON.parse(response.body)
    assert_not_nil transaction_data["transfer"]
    assert transaction_data["transfer"].key?("id")
    assert transaction_data["transfer"].key?("amount")
    assert transaction_data["transfer"].key?("currency")
    assert transaction_data["transfer"].key?("other_account")
  end

  test "a transfer from another member's account names that member" do
    member = users(:family_member)
    partner_account = @family.accounts.create!(name: "Partner Account", balance: 1000, currency: "USD",
      accountable: Depository.new, owner: member)
    shared_account = @family.accounts.create!(name: "Shared Account", balance: 0, currency: "USD",
      accountable: Depository.new, owner: @user)
    transfer = Transfer::Creator.new(family: @family, source_account_id: partner_account.id,
      destination_account_id: shared_account.id, date: Date.current, amount: 50).create

    get api_v1_transaction_url(transfer.inflow_transaction), headers: api_headers(@api_key)
    assert_response :success

    owner = JSON.parse(response.body)["counterparty_owner"]
    assert_equal member.id, owner["id"]
    assert_equal member.display_name, owner["name"]
    assert_equal member.initials, owner["initials"]
    assert_nil owner["avatar_key"]

    member.profile_image.attach(io: file_fixture("profile_image.png").open, filename: "avatar.png", content_type: "image/png")
    get api_v1_transaction_url(transfer.inflow_transaction), headers: api_headers(@api_key)
    assert_equal member.profile_image.blob.checksum, JSON.parse(response.body).dig("counterparty_owner", "avatar_key")
  end

  test "the user's own transfers and ordinary movements have no counterparty owner" do
    transfer = create_transfer_between_accounts

    get api_v1_transaction_url(transfer.inflow_transaction), headers: api_headers(@api_key)
    assert_response :success
    body = JSON.parse(response.body)
    assert body.key?("counterparty_owner")
    assert_nil body["counterparty_owner"]
  end

  test "a household account names the member behind each contribution, the caller included" do
    member = users(:family_member)
    household = @family.accounts.create!(name: "Hipoteca", balance: 0, currency: "USD", accountable: Depository.new, owner: @user)
    household.share_with!(member, permission: "full_control")
    household.replace_household_members!([ { user_id: @user.id }, { user_id: member.id } ])
    mine = @family.accounts.create!(name: "Mine", balance: 1000, currency: "USD", accountable: Depository.new, owner: @user)
    own = Transfer::Creator.new(family: @family, source_account_id: mine.id, destination_account_id: household.id,
      date: Date.current, amount: 50).create
    member.profile_image.attach(io: file_fixture("profile_image.png").open, filename: "avatar.png", content_type: "image/png")
    record_deposit = lambda do
      deposit = household.entries.create!(name: "Ingreso", date: Date.current, amount: -80, currency: "USD", entryable: Transaction.new)
      household.household_contributions.create!(inflow_transaction: deposit.transaction, contributor: member, purpose: "common")
      deposit
    end
    deposit = record_deposit.call
    list = lambda do
      queries = capture_sql_queries do
        get api_v1_transactions_url, params: { account_id: household.id, per_page: 100 }, headers: api_headers(@api_key)
      end
      assert_response :success
      [ response.parsed_body["transactions"].index_by { |row| row["id"] }, queries.grep(/household_members|household_contributions|active_storage/).size ]
    end

    rows, queries = list.call
    mine_row = rows.fetch(own.inflow_transaction_id)
    assert_equal "Contribution · Bob", mine_row["name"]
    assert_equal [ @user.id, @user.initials ], mine_row["counterparty_owner"].values_at("id", "initials")
    assert_nil mine_row.dig("counterparty_owner", "avatar_key")
    member_row = rows.fetch(deposit.entryable_id)
    assert_equal "Contribution · Jakob", member_row["name"]
    assert_equal member.id, member_row.dig("counterparty_owner", "id")
    assert_equal member.profile_image.blob.checksum, member_row.dig("counterparty_owner", "avatar_key")

    3.times { record_deposit.call }
    _, more_queries = list.call
    assert_equal queries, more_queries, "the member behind each row is preloaded"

    # Outside the household account, the caller's own side stays without an owner.
    get api_v1_transaction_url(own.outflow_transaction), headers: api_headers(@api_key)
    assert_nil response.parsed_body["counterparty_owner"]
  end

  test "the sending side of a contribution shows the household, not the owner of its account" do
    member = users(:family_member)
    household = @family.accounts.create!(name: "Hipoteca", balance: 0, currency: "USD", accountable: Depository.new, owner: member)
    household.share_with!(@user, permission: "full_control")
    household.replace_household_members!([ { user_id: @user.id }, { user_id: member.id } ])
    mine = @family.accounts.create!(name: "Mine", balance: 1000, currency: "USD", accountable: Depository.new, owner: @user)
    contribution = Transfer::Creator.new(family: @family, source_account_id: mine.id, destination_account_id: household.id,
      date: Date.current, amount: 50).create

    get api_v1_transaction_url(contribution.outflow_transaction), headers: api_headers(@api_key)
    assert_response :success
    assert_nil response.parsed_body["counterparty_owner"]
    assert_equal true, response.parsed_body["counterparty_household"]

    # The household's own leg still names the contributor, the caller included.
    get api_v1_transaction_url(contribution.inflow_transaction), headers: api_headers(@api_key)
    assert_equal @user.id, response.parsed_body.dig("counterparty_owner", "id")
    assert_equal false, response.parsed_body["counterparty_household"]

    # Money the household pays out to a member's own account reads the same on the receiving side.
    payout = Transfer::Creator.new(family: @family, source_account_id: household.id, destination_account_id: mine.id,
      date: Date.current, amount: 20).create
    get api_v1_transaction_url(payout.inflow_transaction), headers: api_headers(@api_key)
    assert_nil response.parsed_body["counterparty_owner"]
    assert_equal true, response.parsed_body["counterparty_household"]
  end

  test "identifies both legs of a confirmed Agenda contribution while preserving the scheduled lock" do
    member = users(:family_member)
    household = @family.accounts.create!(name: "Household", balance: 0, currency: "USD", accountable: Depository.new, owner: @user)
    household.share_with!(member, permission: "full_control")
    household.replace_household_members!([ { user_id: @user.id }, { user_id: member.id } ])
    checking = @family.accounts.create!(name: "Checking", balance: 1000, currency: "USD", accountable: Depository.new, owner: @user)
    series = @family.scheduled_payments.create!(account: checking, target_account: household, title: "Common fund",
      payment_type: "household_contribution", amount: 50, currency: "USD", frequency: "monthly",
      start_date: Date.current, next_run_date: Date.current)
    occurrence = series.scheduled_payment_entries.create!(scheduled_date: Date.current)
    occurrence.confirm!

    [ occurrence.entry, occurrence.transfer_entry ].each do |entry|
      get api_v1_transactions_url, params: { account_id: entry.account_id }, headers: api_headers(@api_key)
      assert_response :success
      row = response.parsed_body.fetch("transactions").find { |transaction| transaction["id"] == entry.entryable_id }
      assert_equal [ "scheduled", true, false ], row.values_at("locked_by", "household_contribution", "deletable")
      assert_not_includes row.fetch("editable_fields"), "category_id"
    end
  end

  test "index renders transfer rows without per-transfer transaction lookups" do
    transfer = create_transfer_between_accounts

    queries = capture_sql_queries do
      get api_v1_transactions_url,
          params: { per_page: 100 },
          headers: api_headers(@api_key)
    end

    assert_response :success

    response_data = JSON.parse(response.body)
    transfer_transaction_ids = [ transfer.inflow_transaction_id, transfer.outflow_transaction_id ]
    transfer_rows = response_data["transactions"].select { |transaction| transfer_transaction_ids.include?(transaction["id"]) }

    assert_equal 2, transfer_rows.size
    assert transfer_rows.all? { |transaction| transaction["transfer"].present? }
    assert_empty queries.grep(/SELECT "transactions"\.\* FROM "transactions" WHERE "transactions"\."id" =/)
    assert_empty queries.grep(/SELECT "entries"\.\* FROM "entries" WHERE "entries"\."id" =/)
    assert_empty queries.grep(/SELECT "accounts"\.\* FROM "accounts" WHERE "accounts"\."id" =/)
  end

  test "the mortgage instalment and its interest are the loan's: notes and tags only, never deleted" do
    travel_to Date.new(2026, 12, 13) do
      ReferenceRate.delete_all
      loan = build_structured_mortgage(family: @family, interest_tracking: true)
      create_valuation(account: loan.account, date: MORTGAGE_START, amount: 157_500, currency: "EUR", kind: "opening_anchor")
      payer = @family.accounts.create!(name: "Bankinter Hipoteca", owner: @user, balance: 5_000, currency: "EUR", accountable: Depository.new)
      occurrence = loan.adopt_instalment_series!(source_account: payer).scheduled_payment_entries.create!(scheduled_date: Date.new(2026, 12, 12))
      occurrence.confirm!
      Loan::InterestLedger.new(loan.reload).refresh!
      paying = occurrence.reload.entry
      interest = loan.account.entries.find_by!(source: Loan::InterestLedger::SOURCE)

      get api_v1_transactions_url, params: { account_id: payer.id }, headers: api_headers(@api_key)
      assert_response :success
      row = response.parsed_body["transactions"].find { |item| item["id"] == paying.entryable_id }
      assert_equal "loan_contract", row["locked_by"]
      assert_equal %w[notes tag_ids], row["editable_fields"]
      assert_equal false, row["deletable"]

      get api_v1_transaction_url(interest.entryable_id), headers: api_headers(@api_key)
      assert_equal "loan_contract", response.parsed_body["locked_by"]
      assert_equal %w[notes tag_ids], response.parsed_body["editable_fields"]

      patch api_v1_transaction_url(paying.entryable_id), params: { transaction: { name: "Renombrada" } }, headers: api_headers(@api_key), as: :json
      assert_response :forbidden
      patch api_v1_transaction_url(interest.entryable_id), params: { transaction: { amount: "1" } }, headers: api_headers(@api_key), as: :json
      assert_response :forbidden
      delete api_v1_transaction_url(paying.entryable_id), headers: api_headers(@api_key)
      assert_response :forbidden
      assert Entry.exists?(paying.id)

      patch api_v1_transaction_url(paying.entryable_id), params: { transaction: { notes: "Recibo" } }, headers: api_headers(@api_key), as: :json
      assert_response :success
      assert_equal "Recibo", paying.reload.notes
    end
  end

  private

    def api_headers(api_key)
      { "X-Api-Key" => api_key.display_key }
    end

    def create_transfer_between_accounts
      from_account = @family.accounts.create!(
        name: "Transfer From Account",
        balance: 1000,
        currency: "USD",
        accountable: Depository.new
      )

      to_account = @family.accounts.create!(
        name: "Transfer To Account",
        balance: 0,
        currency: "USD",
        accountable: Depository.new
      )

      Transfer::Creator.new(
        family: @family,
        source_account_id: from_account.id,
        destination_account_id: to_account.id,
        date: Date.current,
        amount: 100
      ).create
    end

    def capture_sql_queries
      queries = []
      callback = lambda do |_name, _started, _finished, _unique_id, payload|
        next if payload[:cached]
        next if %w[SCHEMA TRANSACTION].include?(payload[:name])

        queries << payload[:sql].squish
      end

      ActiveSupport::Notifications.subscribed(callback, "sql.active_record") do
        yield
      end

      queries
    end

    # Validates agent-friendly numeric fields: type, sign invariants
    def assert_amount_cents_fields(txn_json)
      assert txn_json.key?("amount_cents"), "Expected amount_cents field"
      assert txn_json.key?("signed_amount_cents"), "Expected signed_amount_cents field"
      assert_kind_of Integer, txn_json["amount_cents"]
      assert_kind_of Integer, txn_json["signed_amount_cents"]
      assert_operator txn_json["amount_cents"], :>=, 0, "amount_cents must be non-negative"
      assert_equal txn_json["amount_cents"].abs, txn_json["signed_amount_cents"].abs,
                   "Absolute values of amount_cents and signed_amount_cents must match"
      if txn_json["classification"] == "income"
        assert_operator txn_json["signed_amount_cents"], :>=, 0,
                        "income transactions should have non-negative signed_amount_cents"
      else
        assert_operator txn_json["signed_amount_cents"], :<=, 0,
                        "non-income transactions should have non-positive signed_amount_cents"
      end
    end

    def create_disabled_account_transaction(name:, date: Date.current)
      create_account_transaction(status: "disabled", name: name, date: date)
    end

    def create_account_transaction(status:, name:, date: Date.current)
      account = @family.accounts.create!(
        name: "#{status.titleize} Checking #{SecureRandom.hex(4)}",
        balance: 0,
        currency: "USD",
        status: status,
        accountable: Depository.new
      )

      entry = account.entries.create!(
        name: name,
        amount: 12.34,
        currency: "USD",
        date: date,
        entryable: Transaction.new
      )

      entry.transaction
    end
end
