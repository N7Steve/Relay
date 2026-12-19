require "test_helper"
require Rails.root.join("db/migrate/20261005120000_remove_retired_product_persistence")
require Rails.root.join("db/migrate/20261005180000_remove_demo_valuation_and_push_persistence")
require Rails.root.join("db/migrate/20261007120000_add_independent_financial_attributes")
require Rails.root.join("db/migrate/20261010120000_add_shared_expense_to_transactions")
require Rails.root.join("db/migrate/20261021120000_bind_oauth_tokens_to_mcp_resource")
require Rails.root.join("db/migrate/20261021160000_create_mcp_change_sets")
require Rails.root.join("db/migrate/20261026190000_personalize_tags_and_imports")
require Rails.root.join("db/migrate/20261121120000_add_mcp_custom_instructions_to_users")
require Rails.root.join("db/migrate/20261121130000_add_shared_expense_to_scheduled_payments")
require Rails.root.join("db/migrate/20261121140000_add_enable_transfer_matcher_to_accounts")
require Rails.root.join("db/migrate/20261127100000_create_loan_rate_structure")
require Rails.root.join("db/migrate/20261128100000_add_loan_to_scheduled_payments")
require Rails.root.join("db/migrate/20261128120000_include_mortgages_in_finances")
require Rails.root.join("db/migrate/20261130100000_create_household_accounts")
require Rails.root.join("db/migrate/20261130110000_add_native_household_transaction_markers")
require Rails.root.join("db/migrate/20261201120000_add_monthly_contribution_to_household_members")
require Rails.root.join("db/migrate/20261211100000_create_bank_evidence")
require Rails.root.join("db/migrate/20261212190000_link_enable_banking_to_bank_evidence")
require Rails.root.join("db/migrate/20261218120000_add_pending_to_bank_evidence_records")
require Rails.root.join("db/migrate/20261219100000_create_curation_knowledge_and_consolidations")
require Rails.root.join("db/migrate/20261219150000_add_pending_corrections_to_review_points")

class RemoveRetiredProductPersistenceMigrationTest < ActiveSupport::TestCase
  self.use_transactional_tests = false
  test "upgrades the phase 9 schema through phase 12 while preserving financial history and retained settings" do
    connection = ActiveRecord::Base.connection
    original_path = connection.schema_search_path
    expected_columns = connection.tables.excluding("schema_migrations", "ar_internal_metadata").to_h do |table|
      [ table, connection.columns(table).map { |column| [ column.name, column.sql_type, column.default, column.null ] }.sort_by(&:first) ]
    end
    schema = "phase10_#{SecureRandom.hex(8)}"
    connection.execute("CREATE SCHEMA #{schema}")
    connection.schema_search_path = schema
    ActiveRecord::Migration.suppress_messages { load file_fixture("pruning_phase9_schema.rb.txt") }
    family_id = insert_row(connection, "families", name: "Upgrade family", currency: "EUR", stripe_customer_id: "retired-customer")
    account_id = insert_row(connection, "accounts", family_id: family_id, name: "Investment", accountable_type: "Investment", currency: "eur", balance: 123)
    provider_id = insert_row(connection, "account_providers", account_id: account_id, provider_type: "IbkrAccount", provider_id: SecureRandom.uuid)
    security_id = insert_row(connection, "securities", ticker: "LOCAL", price_provider: "retired")
    holding_id = insert_row(connection, "holdings", account_id: account_id, account_provider_id: provider_id, security_id: security_id, date: "2026-10-01", qty: 1, price: 123, amount: 123, currency: "EUR")
    balance_id = insert_row(connection, "balances", account_id: account_id, date: "2026-10-01", balance: 123, cash_balance: 0, currency: "EUR")
    insert_row(connection, "settings", var: "external_assistant_token", value: "retired-secret")
    insert_row(connection, "settings", var: "brand_fetch_client_id", value: "keep-logo-setting")
    insert_row(connection, "settings", var: "external_google_drive_enabled", value: "true")
    insert_row(connection, "settings", var: "rentcast_api_key", value: "retired-avm-key")
    insert_row(connection, "settings", var: "demo_family_refresh_enabled", value: "true")
    user_id = insert_row(connection, "users", family_id: family_id, email: "upgrade@example.com", password_digest: "x")
    before = connection.select_one("SELECT * FROM balances WHERE id = '#{balance_id}'")
    managed_id = insert_row(connection, "accounts", family_id: family_id, name: "Managed pension", accountable_type: "Investment", currency: "EUR", balance: 456)
    item_id = insert_row(connection, "indexa_capital_items", family_id: family_id)
    performance = { "2026-10-01" => { "value" => 456, "return" => 0.05 } }
    RemoveRetiredProductPersistence::PerformanceRecord.reset_column_information
    managed_provider_id = RemoveRetiredProductPersistence::PerformanceRecord.create!(
      indexa_capital_item_id: item_id, raw_payload: { "performance_history" => performance }
    ).id
    insert_row(connection, "account_providers", account_id: managed_id, provider_type: "IndexaCapitalAccount", provider_id: managed_provider_id)
    plain_managed_id = insert_row(connection, "accounts", family_id: family_id, name: "Plain managed portfolio", accountable_type: "Investment", currency: "EUR", balance: 456)
    plain_provider_id = insert_row(connection, "indexa_capital_accounts", indexa_capital_item_id: item_id, raw_payload: { "performance_history" => performance }.to_json)
    insert_row(connection, "account_providers", account_id: plain_managed_id, provider_type: "IndexaCapitalAccount", provider_id: plain_provider_id)

    started_at = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    ActiveRecord::Migration.suppress_messages { RemoveRetiredProductPersistence.new.migrate(:up) }
    elapsed = Process.clock_gettime(Process::CLOCK_MONOTONIC) - started_at
    assert_equal before, connection.select_one("SELECT * FROM balances WHERE id = '#{balance_id}'")
    assert_equal true, connection.select_value("SELECT reverse_balance_history FROM accounts WHERE id = '#{account_id}'")
    assert_equal true, connection.select_value("SELECT imported_snapshot FROM holdings WHERE id = '#{holding_id}'")
    assert_nil connection.select_value("SELECT account_provider_id FROM holdings WHERE id = '#{holding_id}'")
    assert_equal 0, connection.select_value("SELECT COUNT(*) FROM account_providers")
    assert_equal 0, connection.select_value("SELECT account_providers_count FROM accounts WHERE id = '#{account_id}'")
    history = JSON.parse(connection.select_value("SELECT imported_balance_history FROM accounts WHERE id = '#{account_id}'"))
    assert_equal 123.to_d, history.sole["total"].to_d
    assert_equal true, connection.select_value("SELECT managed_portfolio FROM accounts WHERE id = '#{managed_id}'")
    assert_equal performance, JSON.parse(connection.select_value("SELECT imported_performance FROM accounts WHERE id = '#{managed_id}'"))
    assert_equal performance, JSON.parse(connection.select_value("SELECT imported_performance FROM accounts WHERE id = '#{plain_managed_id}'"))
    assert_equal %w[brand_fetch_client_id demo_family_refresh_enabled external_google_drive_enabled rentcast_api_key], connection.select_values("SELECT var FROM settings ORDER BY var")
    RemoveRetiredProductPersistence::TABLES.each { |table| assert_not connection.table_exists?(table), table }
    %w[enable_banking_items exchange_rates security_prices scheduled_payments family_documents provider_request_counts oauth_access_tokens].each do |table|
      assert connection.table_exists?(table), table
    end
    RemoveRetiredProductPersistence::COLUMNS.each do |table, fields|
      assert_empty fields & connection.columns(table).map(&:name)
    end

    keys = RemoveDemoValuationAndPushPersistence::MigrationApiKey
    keys.reset_column_information
    demo_key = keys.create!(user_id: user_id, name: "Demo monitoring", display_key: RemoveDemoValuationAndPushPersistence::DEMO_MONITORING_KEY, scopes: [ "read" ], source: "monitoring")
    own_key = keys.create!(user_id: user_id, name: "Own key", display_key: "own-key-#{SecureRandom.hex(8)}", scopes: [ "read" ], source: "web")
    ActiveRecord::Migration.suppress_messages { RemoveDemoValuationAndPushPersistence.new.migrate(:up) }
    assert_equal %w[brand_fetch_client_id external_google_drive_enabled], connection.select_values("SELECT var FROM settings ORDER BY var")
    assert_not keys.exists?(demo_key.id)
    assert keys.exists?(own_key.id)
    %w[push_subscriptions provider_request_counts].each { |table| assert_not connection.table_exists?(table), table }
    assert_empty %w[avm_provider avm_last_synced_on] & connection.columns("properties").map(&:name)
    ActiveRecord::Migration.suppress_messages { AddIndependentFinancialAttributes.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { AddSharedExpenseToTransactions.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { BindOauthTokensToMcpResource.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { CreateMcpChangeSets.new.migrate(:up) }
    tag_id = insert_row(connection, "tags", family_id: family_id, name: "Preserved tag")
    ActiveRecord::Migration.suppress_messages { PersonalizeTagsAndImports.new.migrate(:up) }
    assert_equal user_id, connection.select_value("SELECT user_id FROM tags WHERE id = '#{tag_id}'")
    ActiveRecord::Migration.suppress_messages { AddMcpCustomInstructionsToUsers.new.migrate(:up) }
    assert_nil connection.select_value("SELECT mcp_custom_instructions FROM users WHERE id = '#{user_id}'")
    ActiveRecord::Migration.suppress_messages { AddSharedExpenseToScheduledPayments.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { AddEnableTransferMatcherToAccounts.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { CreateLoanRateStructure.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { AddLoanToScheduledPayments.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { IncludeMortgagesInFinances.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { CreateHouseholdAccounts.new.migrate(:up) }
    category_id = insert_row(connection, "categories", family_id: family_id, name: "Legacy contribution category")
    inflow_id = insert_row(connection, "transactions", category_id: category_id)
    outflow_id = insert_row(connection, "transactions", category_id: category_id)
    insert_row(connection, "transfers", inflow_transaction_id: inflow_id, outflow_transaction_id: outflow_id, amount: 10, status: "confirmed")
    insert_row(connection, "household_contributions", account_id: account_id, contributor_id: user_id, inflow_transaction_id: inflow_id)
    legacy_tag = insert_row(connection, "tags", family_id: family_id, user_id: user_id, name: "Aportación al hogar")
    insert_row(connection, "taggings", tag_id: legacy_tag, taggable_type: "Transaction", taggable_id: inflow_id)
    insert_row(connection, "taggings", tag_id: legacy_tag, taggable_type: "Transaction", taggable_id: outflow_id)
    insert_row(connection, "taggings", tag_id: tag_id, taggable_type: "Transaction", taggable_id: outflow_id)

    ActiveRecord::Migration.suppress_messages { AddNativeHouseholdTransactionMarkers.new.migrate(:up) }
    assert_equal [ nil, nil ], connection.select_values("SELECT category_id FROM transactions WHERE id IN ('#{inflow_id}', '#{outflow_id}')")
    assert_equal [ tag_id ], connection.select_values("SELECT tag_id FROM taggings WHERE taggable_id IN ('#{inflow_id}', '#{outflow_id}')")
    assert_equal false, connection.select_value("SELECT household_adjustment FROM transactions WHERE id = '#{inflow_id}'")
    ActiveRecord::Migration.suppress_messages { AddMonthlyContributionToHouseholdMembers.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { CreateBankEvidence.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { LinkEnableBankingToBankEvidence.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { AddPendingToBankEvidenceRecords.new.migrate(:up) }
    ActiveRecord::Migration.suppress_messages { CreateCurationKnowledgeAndConsolidations.new.migrate(:up) }
    assert_equal 0, connection.select_value("SELECT COUNT(*) FROM knowledge_entries"), "upgrades never seed personal knowledge"
    ActiveRecord::Migration.suppress_messages { AddPendingCorrectionsToReviewPoints.new.migrate(:up) }
    actual_columns = connection.tables.excluding("schema_migrations", "ar_internal_metadata").to_h do |table|
      [ table, connection.columns(table).map { |column| [ column.name, column.sql_type, column.default, column.null ] }.sort_by(&:first) ]
    end
    assert_equal expected_columns, actual_columns, "Fresh installation and upgraded schemas must agree"
    assert_raises(ActiveRecord::IrreversibleMigration) { RemoveRetiredProductPersistence.new.migrate(:down) }
    assert_raises(ActiveRecord::IrreversibleMigration) { RemoveDemoValuationAndPushPersistence.new.migrate(:down) }
    puts "Phase 10 isolated schema upgrade: #{elapsed.round(3)} seconds"
  ensure
    if connection && original_path
      connection.schema_search_path = original_path
      connection.execute("DROP SCHEMA IF EXISTS #{schema} CASCADE") if schema
      connection.schema_cache.clear!
    end
  end

  private
    def insert_row(connection, table, attrs)
      attrs = { id: SecureRandom.uuid, created_at: Time.current, updated_at: Time.current }.merge(attrs)
      attrs.delete(:id) if table == "settings"
      fields = attrs.keys.map { |field| connection.quote_column_name(field) }.join(", ")
      values = attrs.values.map { |value| connection.quote(value) }.join(", ")
      connection.select_value("INSERT INTO #{connection.quote_table_name(table)} (#{fields}) VALUES (#{values}) RETURNING id")
    end
end
