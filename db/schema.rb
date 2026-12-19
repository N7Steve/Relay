# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_12_19_150000) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"
  enable_extension "pg_trgm"
  enable_extension "pgcrypto"

  # Custom types defined in this database.
  # Note that some types may not work with other database engines. Be careful if changing database.
  create_enum "account_status", ["ok", "syncing", "error"]
  create_enum "goal_pledge_kind", ["transfer", "manual_save"]
  create_enum "goal_pledge_status", ["open", "matched", "cancelled", "expired"]

  create_table "account_consolidations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.date "as_of", null: false
    t.decimal "balance", precision: 19, scale: 4, null: false
    t.string "currency", null: false
    t.string "balance_source", default: "manual", null: false
    t.text "notes"
    t.date "window_start"
    t.jsonb "snapshot", default: [], null: false
    t.integer "entries_count", default: 0, null: false
    t.uuid "created_by_id"
    t.string "channel", default: "web", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["account_id", "as_of", "created_at"], name: "idx_on_account_id_as_of_created_at_fe5e44a771"
    t.index ["created_by_id"], name: "index_account_consolidations_on_created_by_id"
    t.check_constraint "balance_source::text = ANY (ARRAY['manual'::character varying, 'statement'::character varying, 'bank_api'::character varying, 'screenshot'::character varying, 'bank_evidence'::character varying, 'other'::character varying]::text[])", name: "account_consolidations_balance_source"
    t.check_constraint "channel::text = ANY (ARRAY['web'::character varying, 'api'::character varying, 'mcp'::character varying, 'system'::character varying]::text[])", name: "account_consolidations_channel"
  end

  create_table "account_providers", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.datetime "created_at", null: false
    t.uuid "provider_id", null: false
    t.string "provider_type", null: false
    t.datetime "updated_at", null: false
    t.index ["account_id", "provider_type"], name: "index_account_providers_on_account_and_provider_type", unique: true
    t.index ["provider_type", "provider_id"], name: "index_account_providers_on_provider_type_and_provider_id", unique: true
  end

  create_table "account_review_points", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.date "window_start", null: false
    t.date "window_end", null: false
    t.jsonb "snapshot", default: [], null: false
    t.integer "entries_count", default: 0, null: false
    t.text "notes"
    t.uuid "created_by_id"
    t.string "channel", default: "web", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.jsonb "corrections_snapshot"
    t.integer "corrections_count"
    t.datetime "superseded_at"
    t.datetime "reviewed_at"
    t.index ["account_id", "created_at"], name: "index_account_review_points_on_account_id_and_created_at"
    t.index ["created_by_id"], name: "index_account_review_points_on_created_by_id"
    t.check_constraint "channel::text = ANY (ARRAY['web'::character varying, 'api'::character varying, 'mcp'::character varying, 'system'::character varying]::text[])", name: "account_review_points_channel"
  end

  create_table "account_shares", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.datetime "created_at", null: false
    t.boolean "include_in_finances", default: true, null: false
    t.string "permission", default: "read_only", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["account_id", "user_id"], name: "index_account_shares_on_account_id_and_user_id", unique: true
    t.index ["account_id"], name: "index_account_shares_on_account_id"
    t.index ["user_id", "include_in_finances"], name: "index_account_shares_on_user_id_and_include_in_finances"
    t.index ["user_id"], name: "index_account_shares_on_user_id"
    t.check_constraint "permission::text = ANY (ARRAY['full_control'::character varying::text, 'read_write'::character varying::text, 'read_only'::character varying::text])", name: "chk_account_shares_permission"
  end

  create_table "account_statements", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id"
    t.string "account_last4_hint", limit: 4
    t.string "account_name_hint", limit: 200
    t.bigint "byte_size", null: false
    t.string "checksum", limit: 64, null: false
    t.decimal "closing_balance", precision: 19, scale: 4
    t.string "content_sha256"
    t.string "content_type", limit: 100, null: false
    t.datetime "created_at", null: false
    t.string "currency", limit: 3
    t.uuid "family_id", null: false
    t.string "filename", limit: 255, null: false
    t.string "institution_name_hint", limit: 200
    t.decimal "match_confidence", precision: 5, scale: 4
    t.decimal "opening_balance", precision: 19, scale: 4
    t.decimal "parser_confidence", precision: 5, scale: 4
    t.date "period_end_on"
    t.date "period_start_on"
    t.string "review_status", default: "unmatched", null: false
    t.jsonb "sanitized_parser_output", default: {}, null: false
    t.string "source", default: "manual_upload", null: false
    t.uuid "suggested_account_id"
    t.datetime "updated_at", null: false
    t.string "upload_status", default: "stored", null: false
    t.index ["account_id", "period_start_on", "period_end_on"], name: "index_account_statements_on_account_period"
    t.index ["account_id"], name: "index_account_statements_on_account_id"
    t.index ["family_id", "checksum"], name: "index_account_statements_on_family_checksum"
    t.index ["family_id", "content_sha256"], name: "index_account_statements_on_family_content_sha256", unique: true, where: "(content_sha256 IS NOT NULL)"
    t.index ["family_id", "review_status"], name: "index_account_statements_on_family_review_status"
    t.index ["family_id"], name: "index_account_statements_on_family_id"
    t.index ["suggested_account_id", "review_status"], name: "index_account_statements_on_suggested_account_review"
    t.index ["suggested_account_id"], name: "index_account_statements_on_suggested_account_id"
    t.check_constraint "account_last4_hint IS NULL OR char_length(account_last4_hint::text) <= 4", name: "chk_account_statements_account_last4_hint_length"
    t.check_constraint "account_name_hint IS NULL OR char_length(account_name_hint::text) <= 200", name: "chk_account_statements_account_name_hint_length"
    t.check_constraint "byte_size <= 26214400", name: "chk_account_statements_byte_size_max"
    t.check_constraint "byte_size > 0", name: "chk_account_statements_byte_size_positive"
    t.check_constraint "char_length(checksum::text) <= 64", name: "chk_account_statements_checksum_length"
    t.check_constraint "char_length(content_type::text) <= 100", name: "chk_account_statements_content_type_length"
    t.check_constraint "char_length(filename::text) <= 255", name: "chk_account_statements_filename_length"
    t.check_constraint "content_sha256 IS NULL OR content_sha256::text ~ '^[0-9a-f]{64}$'::text", name: "chk_account_statements_content_sha256"
    t.check_constraint "currency IS NULL OR char_length(currency::text) <= 3", name: "chk_account_statements_currency_length"
    t.check_constraint "institution_name_hint IS NULL OR char_length(institution_name_hint::text) <= 200", name: "chk_account_statements_institution_hint_length"
    t.check_constraint "match_confidence IS NULL OR match_confidence >= 0::numeric AND match_confidence <= 1::numeric", name: "chk_account_statements_match_confidence"
    t.check_constraint "parser_confidence IS NULL OR parser_confidence >= 0::numeric AND parser_confidence <= 1::numeric", name: "chk_account_statements_parser_confidence"
    t.check_constraint "period_start_on IS NULL OR period_end_on IS NULL OR period_start_on <= period_end_on", name: "chk_account_statements_period_order"
    t.check_constraint "review_status::text = ANY (ARRAY['unmatched'::character varying::text, 'linked'::character varying::text, 'rejected'::character varying::text])", name: "chk_account_statements_review_status"
    t.check_constraint "source::text = 'manual_upload'::text", name: "chk_account_statements_source"
    t.check_constraint "upload_status::text = ANY (ARRAY['stored'::character varying::text, 'failed'::character varying::text])", name: "chk_account_statements_upload_status"
  end

  create_table "accounts", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.integer "account_providers_count", default: 0, null: false
    t.uuid "accountable_id"
    t.string "accountable_type"
    t.boolean "archived", default: false, null: false
    t.decimal "balance", precision: 19, scale: 4
    t.decimal "cash_balance", precision: 19, scale: 4, default: "0.0"
    t.boolean "cashflow_boundary", default: false, null: false
    t.virtual "classification", type: :string, as: "\nCASE\n    WHEN ((accountable_type)::text = ANY (ARRAY[('Loan'::character varying)::text, ('CreditCard'::character varying)::text, ('OtherLiability'::character varying)::text])) THEN 'liability'::text\n    ELSE 'asset'::text\nEND", stored: true
    t.datetime "created_at", null: false
    t.string "currency"
    t.datetime "disabled_at"
    t.boolean "enable_category_matcher", default: true, null: false
    t.boolean "enable_transfer_matcher", default: true, null: false
    t.boolean "exclude_from_reports", default: false, null: false
    t.uuid "family_id", null: false
    t.string "financial_treatment"
    t.datetime "holdings_snapshot_at"
    t.jsonb "holdings_snapshot_data"
    t.uuid "import_id"
    t.jsonb "imported_balance_history", default: [], null: false
    t.jsonb "imported_performance", default: {}, null: false
    t.string "institution_domain"
    t.string "institution_name"
    t.jsonb "locked_attributes", default: {}
    t.boolean "managed_portfolio", default: false, null: false
    t.string "name"
    t.text "notes"
    t.uuid "owner_id"
    t.boolean "reverse_balance_history", default: false, null: false
    t.string "status", default: "active"
    t.string "subtype"
    t.datetime "updated_at", null: false
    t.index ["accountable_id", "accountable_type"], name: "index_accounts_on_accountable_id_and_accountable_type"
    t.index ["accountable_type"], name: "index_accounts_on_accountable_type"
    t.index ["currency"], name: "index_accounts_on_currency"
    t.index ["family_id", "accountable_type"], name: "index_accounts_on_family_id_and_accountable_type"
    t.index ["family_id", "exclude_from_reports"], name: "index_accounts_on_family_id_and_exclude_from_reports"
    t.index ["family_id", "id"], name: "index_accounts_on_family_id_and_id"
    t.index ["family_id", "status", "accountable_type"], name: "index_accounts_on_family_id_status_accountable_type"
    t.index ["family_id", "status"], name: "index_accounts_on_family_id_and_status"
    t.index ["family_id"], name: "index_accounts_on_family_id"
    t.index ["import_id"], name: "index_accounts_on_import_id"
    t.index ["owner_id"], name: "index_accounts_on_owner_id"
    t.index ["status"], name: "index_accounts_on_status"
    t.check_constraint "cashflow_boundary = false OR exclude_from_reports = true", name: "chk_accounts_cashflow_boundary_requires_report_exclusion"
  end

  create_table "active_storage_attachments", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "blob_id", null: false
    t.datetime "created_at", null: false
    t.string "name", null: false
    t.uuid "record_id", null: false
    t.string "record_type", null: false
    t.index ["blob_id"], name: "index_active_storage_attachments_on_blob_id"
    t.index ["record_type", "record_id", "name", "blob_id"], name: "index_active_storage_attachments_uniqueness", unique: true
  end

  create_table "active_storage_blobs", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.bigint "byte_size", null: false
    t.string "checksum"
    t.string "content_type"
    t.datetime "created_at", null: false
    t.string "filename", null: false
    t.string "key", null: false
    t.text "metadata"
    t.string "service_name", null: false
    t.index ["key"], name: "index_active_storage_blobs_on_key", unique: true
  end

  create_table "active_storage_variant_records", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "blob_id", null: false
    t.string "variation_digest", null: false
    t.index ["blob_id", "variation_digest"], name: "index_active_storage_variant_records_uniqueness", unique: true
  end

  create_table "addresses", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "addressable_id"
    t.string "addressable_type"
    t.string "country"
    t.string "county"
    t.datetime "created_at", null: false
    t.string "line1"
    t.string "line2"
    t.string "locality"
    t.string "postal_code"
    t.string "region"
    t.datetime "updated_at", null: false
    t.index ["addressable_type", "addressable_id"], name: "index_addresses_on_addressable"
  end

  create_table "api_keys", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "display_key", null: false
    t.datetime "expires_at"
    t.datetime "last_used_at"
    t.string "name"
    t.datetime "revoked_at"
    t.json "scopes"
    t.string "source", default: "web"
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["display_key"], name: "index_api_keys_on_display_key", unique: true
    t.index ["revoked_at"], name: "index_api_keys_on_revoked_at"
    t.index ["user_id", "source"], name: "index_api_keys_on_user_id_and_source"
    t.index ["user_id"], name: "index_api_keys_on_user_id"
  end

  create_table "api_operations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "key", null: false
    t.string "request_digest", null: false
    t.jsonb "result", default: {}, null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["user_id", "key"], name: "index_api_operations_on_user_id_and_key", unique: true
    t.index ["user_id"], name: "index_api_operations_on_user_id"
  end

  create_table "archived_exports", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "download_token_digest", null: false
    t.string "email", null: false
    t.datetime "expires_at", null: false
    t.string "family_name"
    t.datetime "updated_at", null: false
    t.index ["download_token_digest"], name: "index_archived_exports_on_download_token_digest", unique: true
    t.index ["expires_at"], name: "index_archived_exports_on_expires_at"
  end

  create_table "balances", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.decimal "balance", precision: 19, scale: 4, null: false
    t.decimal "cash_adjustments", precision: 19, scale: 4, default: "0.0", null: false
    t.decimal "cash_balance", precision: 19, scale: 4, default: "0.0"
    t.decimal "cash_inflows", precision: 19, scale: 4, default: "0.0", null: false
    t.decimal "cash_outflows", precision: 19, scale: 4, default: "0.0", null: false
    t.datetime "created_at", null: false
    t.string "currency", default: "USD", null: false
    t.date "date", null: false
    t.virtual "end_balance", type: :decimal, precision: 19, scale: 4, as: "(((start_cash_balance + ((cash_inflows - cash_outflows) * (flows_factor)::numeric)) + cash_adjustments) + (((start_non_cash_balance + ((non_cash_inflows - non_cash_outflows) * (flows_factor)::numeric)) + net_market_flows) + non_cash_adjustments))", stored: true
    t.virtual "end_cash_balance", type: :decimal, precision: 19, scale: 4, as: "((start_cash_balance + ((cash_inflows - cash_outflows) * (flows_factor)::numeric)) + cash_adjustments)", stored: true
    t.virtual "end_non_cash_balance", type: :decimal, precision: 19, scale: 4, as: "(((start_non_cash_balance + ((non_cash_inflows - non_cash_outflows) * (flows_factor)::numeric)) + net_market_flows) + non_cash_adjustments)", stored: true
    t.integer "flows_factor", default: 1, null: false
    t.decimal "net_market_flows", precision: 19, scale: 4, default: "0.0", null: false
    t.decimal "non_cash_adjustments", precision: 19, scale: 4, default: "0.0", null: false
    t.decimal "non_cash_inflows", precision: 19, scale: 4, default: "0.0", null: false
    t.decimal "non_cash_outflows", precision: 19, scale: 4, default: "0.0", null: false
    t.virtual "start_balance", type: :decimal, precision: 19, scale: 4, as: "(start_cash_balance + start_non_cash_balance)", stored: true
    t.decimal "start_cash_balance", precision: 19, scale: 4, default: "0.0", null: false
    t.decimal "start_non_cash_balance", precision: 19, scale: 4, default: "0.0", null: false
    t.datetime "updated_at", null: false
    t.index ["account_id", "date", "currency"], name: "index_account_balances_on_account_id_date_currency_unique", unique: true
    t.index ["account_id", "date"], name: "index_balances_on_account_id_and_date", order: { date: :desc }
    t.index ["account_id"], name: "index_balances_on_account_id"
  end

  create_table "bank_evidence_batches", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.decimal "balance_amount", precision: 19, scale: 4
    t.date "balance_date"
    t.string "channel", null: false
    t.datetime "created_at", null: false
    t.string "credential_label"
    t.integer "differing_count", default: 0, null: false
    t.integer "duplicate_count", default: 0, null: false
    t.uuid "family_id", null: false
    t.date "first_booked_on"
    t.integer "inserted_count", default: 0, null: false
    t.date "last_booked_on"
    t.string "origin"
    t.string "payload_sha256", null: false
    t.date "period_end"
    t.date "period_start"
    t.integer "received_count", default: 0, null: false
    t.uuid "source_id", null: false
    t.uuid "submitted_by_id"
    t.datetime "updated_at", null: false
    t.index ["family_id"], name: "index_bank_evidence_batches_on_family_id"
    t.index ["source_id", "created_at"], name: "index_bank_evidence_batches_on_source_id_and_created_at"
    t.index ["source_id"], name: "index_bank_evidence_batches_on_source_id"
    t.index ["submitted_by_id"], name: "index_bank_evidence_batches_on_submitted_by_id"
    t.check_constraint "channel::text = ANY (ARRAY['web'::character varying::text, 'api'::character varying::text, 'mcp'::character varying::text, 'system'::character varying::text])", name: "bank_evidence_batches_channel"
  end

  create_table "bank_evidence_records", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.decimal "amount", precision: 19, scale: 4, null: false
    t.decimal "balance_after", precision: 19, scale: 4
    t.string "bank_reference"
    t.string "bank_transaction_code"
    t.uuid "batch_id", null: false
    t.date "booked_on", null: false
    t.string "content_digest", null: false
    t.string "counterparty_account"
    t.string "counterparty_name"
    t.datetime "created_at", null: false
    t.string "currency", null: false
    t.text "description"
    t.string "direction", null: false
    t.decimal "exchange_rate", precision: 24, scale: 10
    t.uuid "family_id", null: false
    t.string "identity_key", null: false
    t.string "merchant_category_code"
    t.decimal "original_amount", precision: 19, scale: 4
    t.string "original_currency"
    t.boolean "pending", default: false, null: false
    t.text "raw_payload"
    t.text "remittance_information"
    t.uuid "source_id", null: false
    t.datetime "updated_at", null: false
    t.date "value_date"
    t.index "(((((COALESCE((description || ' '::text), ''::text) || COALESCE(((counterparty_name)::text || ' '::text), ''::text)) || COALESCE((remittance_information || ' '::text), ''::text)) || COALESCE(((bank_reference)::text || ' '::text), ''::text)) || (COALESCE(counterparty_account, ''::character varying))::text)) gin_trgm_ops", name: "index_bank_evidence_records_on_search_text", using: :gin
    t.index ["batch_id"], name: "index_bank_evidence_records_on_batch_id"
    t.index ["family_id", "booked_on", "created_at", "id"], name: "index_bank_evidence_records_on_family_id_chronology"
    t.index ["source_id", "amount"], name: "index_bank_evidence_records_on_source_id_and_amount"
    t.index ["source_id", "booked_on", "created_at", "id"], name: "index_bank_evidence_records_on_source_id_chronology"
    t.index ["source_id", "content_digest"], name: "index_bank_evidence_records_on_source_id_and_content_digest"
    t.index ["source_id", "identity_key"], name: "index_bank_evidence_records_on_source_id_and_identity_key", unique: true
    t.index ["source_id"], name: "index_bank_evidence_records_pending_by_source", where: "pending"
    t.check_constraint "amount >= 0::numeric", name: "bank_evidence_records_amount_absolute"
    t.check_constraint "direction::text = ANY (ARRAY['credit'::character varying::text, 'debit'::character varying::text])", name: "bank_evidence_records_direction"
  end

  create_table "bank_evidence_sources", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id"
    t.string "account_identifier"
    t.boolean "archived", default: false, null: false
    t.datetime "created_at", null: false
    t.string "currency", null: false
    t.uuid "enable_banking_account_id"
    t.uuid "family_id", null: false
    t.string "institution_name"
    t.datetime "last_ingested_at"
    t.string "name", null: false
    t.uuid "owner_id"
    t.datetime "updated_at", null: false
    t.index ["account_id"], name: "index_bank_evidence_sources_on_account_id", unique: true
    t.index ["enable_banking_account_id"], name: "index_bank_evidence_sources_on_enable_banking_account_id", unique: true
    t.index ["family_id"], name: "index_bank_evidence_sources_on_family_id"
    t.index ["owner_id"], name: "index_bank_evidence_sources_on_owner_id"
  end

  create_table "budget_categories", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "budget_id", null: false
    t.decimal "budgeted_spending", precision: 19, scale: 4, null: false
    t.uuid "category_id", null: false
    t.datetime "created_at", null: false
    t.string "currency", null: false
    t.decimal "rolled_over_amount", precision: 19, scale: 4, default: "0.0", null: false
    t.boolean "rollover_enabled", default: false, null: false
    t.datetime "updated_at", null: false
    t.index ["budget_id", "category_id"], name: "index_budget_categories_on_budget_id_and_category_id", unique: true
    t.index ["budget_id"], name: "index_budget_categories_on_budget_id"
    t.index ["category_id"], name: "index_budget_categories_on_category_id"
    t.check_constraint "rolled_over_amount >= 0::numeric", name: "chk_budget_categories_rolled_over_amount_non_negative"
  end

  create_table "budget_shares", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "owner_id", null: false
    t.string "permission", default: "read_only", null: false
    t.datetime "updated_at", null: false
    t.uuid "viewer_id", null: false
    t.index ["owner_id", "viewer_id"], name: "index_budget_shares_on_owner_id_and_viewer_id", unique: true
    t.index ["owner_id"], name: "index_budget_shares_on_owner_id"
    t.index ["viewer_id"], name: "index_budget_shares_on_viewer_id"
  end

  create_table "budgets", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.decimal "budgeted_spending", precision: 19, scale: 4
    t.datetime "created_at", null: false
    t.string "currency", null: false
    t.date "end_date", null: false
    t.decimal "expected_income", precision: 19, scale: 4
    t.uuid "family_id", null: false
    t.date "start_date", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id"
    t.index ["family_id", "start_date", "end_date", "user_id"], name: "index_budgets_personal_unique", unique: true, where: "(user_id IS NOT NULL)"
    t.index ["family_id", "start_date", "end_date"], name: "index_budgets_shared_unique", unique: true, where: "(user_id IS NULL)"
    t.index ["family_id"], name: "index_budgets_on_family_id"
    t.index ["user_id"], name: "index_budgets_on_user_id"
  end

  create_table "categories", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "classification_unused", default: "expense", null: false
    t.string "color", default: "#6172F3", null: false
    t.datetime "created_at", null: false
    t.uuid "family_id", null: false
    t.datetime "last_used_at"
    t.string "lucide_icon", default: "shapes", null: false
    t.string "name", null: false
    t.uuid "parent_id"
    t.datetime "updated_at", null: false
    t.index ["family_id", "last_used_at"], name: "index_categories_on_family_id_and_last_used_at"
    t.index ["family_id", "name"], name: "index_categories_on_family_id_and_name", unique: true
    t.index ["family_id"], name: "index_categories_on_family_id"
  end

  create_table "credit_cards", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.decimal "annual_fee", precision: 10, scale: 2
    t.decimal "apr", precision: 10, scale: 2
    t.decimal "available_credit", precision: 10, scale: 2
    t.datetime "created_at", null: false
    t.date "expiration_date"
    t.jsonb "locked_attributes", default: {}
    t.decimal "minimum_payment", precision: 10, scale: 2
    t.string "subtype"
    t.datetime "updated_at", null: false
  end

  create_table "cryptos", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "locked_attributes", default: {}
    t.string "subtype"
    t.string "tax_treatment", default: "taxable", null: false
    t.datetime "updated_at", null: false
  end

  create_table "data_enrichments", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "attribute_name"
    t.datetime "created_at", null: false
    t.uuid "enrichable_id", null: false
    t.string "enrichable_type", null: false
    t.jsonb "metadata"
    t.string "source"
    t.datetime "updated_at", null: false
    t.jsonb "value"
    t.index ["enrichable_id", "enrichable_type", "source", "attribute_name"], name: "idx_on_enrichable_id_enrichable_type_source_attribu_5be5f63e08", unique: true
    t.index ["enrichable_type", "enrichable_id"], name: "index_data_enrichments_on_enrichable"
  end

  create_table "debug_log_entries", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id"
    t.uuid "account_provider_id"
    t.string "category", null: false
    t.datetime "created_at", null: false
    t.uuid "family_id"
    t.string "level", null: false
    t.text "message", null: false
    t.jsonb "metadata", default: {}, null: false
    t.string "provider_key"
    t.string "source", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id"
    t.index ["account_id"], name: "index_debug_log_entries_on_account_id"
    t.index ["account_provider_id"], name: "index_debug_log_entries_on_account_provider_id"
    t.index ["category", "created_at"], name: "index_debug_log_entries_on_category_and_created_at"
    t.index ["category"], name: "index_debug_log_entries_on_category"
    t.index ["created_at"], name: "index_debug_log_entries_on_created_at"
    t.index ["family_id"], name: "index_debug_log_entries_on_family_id"
    t.index ["level"], name: "index_debug_log_entries_on_level"
    t.index ["provider_key", "created_at"], name: "index_debug_log_entries_on_provider_key_and_created_at"
    t.index ["provider_key"], name: "index_debug_log_entries_on_provider_key"
    t.index ["source"], name: "index_debug_log_entries_on_source"
    t.index ["user_id"], name: "index_debug_log_entries_on_user_id"
    t.check_constraint "level::text = ANY (ARRAY['debug'::character varying::text, 'info'::character varying::text, 'warn'::character varying::text, 'error'::character varying::text])", name: "chk_debug_log_entries_level"
  end

  create_table "depositories", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "locked_attributes", default: {}
    t.string "subtype"
    t.datetime "updated_at", null: false
  end

  create_table "enable_banking_accounts", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "account_id"
    t.string "account_status"
    t.string "account_type"
    t.datetime "created_at", null: false
    t.decimal "credit_limit", precision: 19, scale: 4
    t.string "currency"
    t.decimal "current_balance", precision: 19, scale: 4
    t.uuid "enable_banking_item_id", null: false
    t.string "iban"
    t.jsonb "identification_hashes", default: []
    t.jsonb "institution_metadata"
    t.string "name"
    t.string "product"
    t.string "provider"
    t.jsonb "raw_payload"
    t.jsonb "raw_transactions_payload"
    t.boolean "treat_balance_as_available_credit", default: false, null: false
    t.string "uid"
    t.datetime "updated_at", null: false
    t.index ["account_id"], name: "index_enable_banking_accounts_on_account_id"
    t.index ["enable_banking_item_id"], name: "index_enable_banking_accounts_on_enable_banking_item_id"
    t.index ["identification_hashes"], name: "index_enable_banking_accounts_on_identification_hashes", using: :gin
  end

  create_table "enable_banking_items", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "application_id"
    t.string "aspsp_auth_approach"
    t.string "aspsp_id"
    t.integer "aspsp_maximum_consent_validity"
    t.string "aspsp_name"
    t.jsonb "aspsp_psu_types", default: []
    t.jsonb "aspsp_required_psu_headers", default: []
    t.string "authorization_id"
    t.text "client_certificate"
    t.string "country_code"
    t.datetime "created_at", null: false
    t.uuid "family_id", null: false
    t.string "institution_color"
    t.string "institution_domain"
    t.string "institution_id"
    t.string "institution_name"
    t.string "institution_url"
    t.string "last_psu_ip"
    t.string "name"
    t.boolean "pending_account_setup", default: false
    t.string "psu_type"
    t.jsonb "raw_institution_payload"
    t.jsonb "raw_payload"
    t.datetime "requested_consent_valid_until"
    t.boolean "scheduled_for_deletion", default: false
    t.datetime "session_expires_at"
    t.string "session_id"
    t.string "status", default: "good"
    t.date "sync_start_date"
    t.datetime "updated_at", null: false
    t.index ["family_id"], name: "index_enable_banking_items_on_family_id"
    t.index ["requested_consent_valid_until"], name: "index_enable_banking_items_on_requested_consent_for_stale_ip", where: "((last_psu_ip IS NOT NULL) AND (session_expires_at IS NULL))"
    t.index ["session_expires_at"], name: "index_enable_banking_items_on_session_expires_at_for_stale_ip", where: "(last_psu_ip IS NOT NULL)"
    t.index ["status"], name: "index_enable_banking_items_on_status"
    t.index ["updated_at"], name: "index_enable_banking_items_on_updated_at_for_stale_ip", where: "((last_psu_ip IS NOT NULL) AND (session_expires_at IS NULL))"
  end

  create_table "entries", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.decimal "amount", precision: 19, scale: 4, null: false
    t.datetime "created_at", null: false
    t.string "currency"
    t.date "date"
    t.uuid "entryable_id"
    t.string "entryable_type"
    t.boolean "excluded", default: false
    t.string "external_id"
    t.string "idempotency_key"
    t.uuid "import_id"
    t.boolean "import_locked", default: false, null: false
    t.boolean "import_protected"
    t.jsonb "locked_attributes", default: {}
    t.string "name", null: false
    t.text "notes"
    t.uuid "parent_entry_id"
    t.datetime "reconciled_at"
    t.uuid "reconciled_by_statement_id"
    t.string "source"
    t.datetime "updated_at", null: false
    t.boolean "user_modified", default: false, null: false
    t.index "lower((name)::text)", name: "index_entries_on_lower_name"
    t.index ["account_id", "date", "entryable_id"], name: "index_entries_on_investment_totals_lookup", where: "(((entryable_type)::text = 'Trade'::text) AND (excluded = false))"
    t.index ["account_id", "date"], name: "index_entries_on_account_id_and_date"
    t.index ["account_id", "idempotency_key"], name: "index_entries_on_account_and_idempotency_key", unique: true, where: "(idempotency_key IS NOT NULL)"
    t.index ["account_id", "reconciled_at"], name: "index_entries_on_account_and_reconciled_at", where: "(reconciled_at IS NOT NULL)"
    t.index ["account_id", "source", "external_id"], name: "index_entries_on_account_source_and_external_id", unique: true, where: "((external_id IS NOT NULL) AND (source IS NOT NULL))"
    t.index ["account_id"], name: "index_entries_on_account_id"
    t.index ["currency", "amount", "date", "account_id"], name: "index_entries_on_transfer_match_lookup", where: "(((entryable_type)::text = 'Transaction'::text) AND (excluded = false))"
    t.index ["date"], name: "index_entries_on_date"
    t.index ["entryable_type", "entryable_id"], name: "index_entries_on_entryable"
    t.index ["import_id"], name: "index_entries_on_import_id"
    t.index ["import_locked"], name: "index_entries_on_import_locked_true", where: "(import_locked = true)"
    t.index ["parent_entry_id"], name: "index_entries_on_parent_entry_id"
    t.index ["reconciled_by_statement_id"], name: "index_entries_on_reconciled_by_statement", where: "(reconciled_by_statement_id IS NOT NULL)"
    t.index ["user_modified"], name: "index_entries_on_user_modified_true", where: "(user_modified = true)"
    t.check_constraint "reconciled_by_statement_id IS NULL OR reconciled_at IS NOT NULL", name: "chk_entries_reconciled_at_present_when_statement_set"
  end

  create_table "exchange_rates", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.date "date", null: false
    t.string "from_currency", null: false
    t.decimal "rate", null: false
    t.string "to_currency", null: false
    t.datetime "updated_at", null: false
    t.index ["from_currency", "to_currency", "date"], name: "index_exchange_rates_on_base_converted_date_unique", unique: true
    t.index ["from_currency"], name: "index_exchange_rates_on_from_currency"
    t.index ["to_currency"], name: "index_exchange_rates_on_to_currency"
  end

  create_table "families", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "auto_sync_on_login", default: true, null: false
    t.string "country", default: "US"
    t.datetime "created_at", null: false
    t.string "currency", default: "USD"
    t.string "date_format", default: "%m-%d-%Y"
    t.string "default_account_sharing", default: "shared", null: false
    t.boolean "early_access", default: false
    t.string "enabled_currencies", array: true
    t.boolean "household_budget_enabled", default: true, null: false
    t.datetime "last_sync_all_attempted_at"
    t.datetime "latest_sync_activity_at", default: -> { "CURRENT_TIMESTAMP" }
    t.datetime "latest_sync_completed_at", default: -> { "CURRENT_TIMESTAMP" }
    t.string "locale", default: "en"
    t.string "moniker", default: "Family", null: false
    t.integer "month_start_day", default: 1, null: false
    t.string "name"
    t.boolean "personal_budgets", default: false, null: false
    t.string "timezone"
    t.datetime "updated_at", null: false
    t.check_constraint "default_account_sharing::text = ANY (ARRAY['shared'::character varying::text, 'private'::character varying::text])", name: "chk_families_default_account_sharing"
    t.check_constraint "month_start_day >= 1 AND month_start_day <= 28", name: "month_start_day_range"
  end

  create_table "family_documents", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "content_type"
    t.datetime "created_at", null: false
    t.uuid "family_id", null: false
    t.integer "file_size"
    t.string "filename", null: false
    t.jsonb "metadata", default: {}
    t.string "status", default: "pending", null: false
    t.datetime "updated_at", null: false
    t.index ["family_id"], name: "index_family_documents_on_family_id"
    t.index ["status"], name: "index_family_documents_on_status"
  end

  create_table "family_exports", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.date "end_date"
    t.string "export_type", default: "full_backup", null: false
    t.uuid "family_id", null: false
    t.jsonb "filters", default: {}, null: false
    t.integer "record_count"
    t.uuid "requested_by_id"
    t.date "start_date"
    t.string "status", default: "pending", null: false
    t.datetime "updated_at", null: false
    t.index ["family_id", "export_type"], name: "index_family_exports_on_family_id_and_export_type"
    t.index ["family_id"], name: "index_family_exports_on_family_id"
    t.index ["requested_by_id"], name: "index_family_exports_on_requested_by_id"
  end

  create_table "family_merchant_associations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "family_id", null: false
    t.uuid "merchant_id", null: false
    t.datetime "unlinked_at"
    t.datetime "updated_at", null: false
    t.index ["family_id", "merchant_id"], name: "idx_on_family_id_merchant_id_23e883e08f", unique: true
    t.index ["family_id"], name: "index_family_merchant_associations_on_family_id"
    t.index ["merchant_id"], name: "index_family_merchant_associations_on_merchant_id"
  end

  create_table "goal_accounts", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.decimal "allocated_amount", precision: 19, scale: 4
    t.datetime "created_at", null: false
    t.uuid "goal_id", null: false
    t.datetime "updated_at", null: false
    t.index ["account_id"], name: "index_goal_accounts_on_account_id"
    t.index ["goal_id", "account_id"], name: "index_savings_goal_accounts_on_goal_and_account", unique: true
    t.index ["goal_id"], name: "index_goal_accounts_on_goal_id"
    t.check_constraint "allocated_amount IS NULL OR allocated_amount >= 0::numeric", name: "chk_goal_accounts_allocation_non_negative"
  end

  create_table "goal_pledges", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.decimal "amount", precision: 19, scale: 4, null: false
    t.datetime "created_at", null: false
    t.string "currency", null: false
    t.datetime "expires_at", null: false
    t.uuid "goal_id", null: false
    t.enum "kind", null: false, enum_type: "goal_pledge_kind"
    t.uuid "matched_transaction_id"
    t.enum "status", default: "open", null: false, enum_type: "goal_pledge_status"
    t.datetime "updated_at", null: false
    t.index ["account_id"], name: "index_goal_pledges_on_account_id"
    t.index ["goal_id", "status"], name: "index_goal_pledges_on_goal_id_and_status"
    t.index ["goal_id"], name: "index_goal_pledges_on_goal_id"
    t.index ["matched_transaction_id"], name: "index_goal_pledges_on_matched_transaction_id", unique: true, where: "(matched_transaction_id IS NOT NULL)"
    t.index ["status", "expires_at"], name: "index_goal_pledges_open_by_expiry", where: "(status = 'open'::goal_pledge_status)"
    t.check_constraint "amount > 0::numeric", name: "chk_goal_pledges_amount_positive"
  end

  create_table "goals", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "color"
    t.decimal "completed_amount", precision: 19, scale: 4
    t.datetime "completed_at"
    t.decimal "consumed_amount", precision: 19, scale: 4, default: "0.0", null: false
    t.datetime "created_at", null: false
    t.string "currency", null: false
    t.uuid "family_id", null: false
    t.string "icon"
    t.string "kind", default: "one_off", null: false
    t.string "name", null: false
    t.text "notes"
    t.string "progress_basis", default: "balance", null: false
    t.string "state", default: "active", null: false
    t.decimal "target_amount", precision: 19, scale: 4, null: false
    t.date "target_date"
    t.string "target_mode", default: "fixed", null: false
    t.integer "target_months"
    t.datetime "updated_at", null: false
    t.index ["family_id", "state"], name: "index_goals_on_family_id_and_state"
    t.index ["family_id"], name: "index_goals_on_family_id"
    t.check_constraint "char_length(name::text) <= 255", name: "chk_savings_goals_name_length"
    t.check_constraint "consumed_amount >= 0::numeric", name: "chk_goals_consumed_amount_non_negative"
    t.check_constraint "kind::text = ANY (ARRAY['one_off'::character varying::text, 'maintained'::character varying::text])", name: "chk_goals_kind_enum"
    t.check_constraint "progress_basis::text = ANY (ARRAY['balance'::character varying::text, 'contributions'::character varying::text])", name: "chk_goals_progress_basis_enum"
    t.check_constraint "state::text = ANY (ARRAY['active'::character varying::text, 'paused'::character varying::text, 'completed'::character varying::text, 'archived'::character varying::text])", name: "chk_savings_goals_state_enum"
    t.check_constraint "target_amount > 0::numeric", name: "chk_savings_goals_target_amount_positive"
    t.check_constraint "target_mode::text = ANY (ARRAY['fixed'::character varying::text, 'months_of_expenses'::character varying::text])", name: "chk_goals_target_mode_enum"
  end

  create_table "google_drive_connections", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.text "access_token"
    t.datetime "connected_at", null: false
    t.datetime "created_at", null: false
    t.text "email", null: false
    t.uuid "family_id", null: false
    t.text "google_subject", null: false
    t.text "refresh_token", null: false
    t.string "scopes", default: "", null: false
    t.string "status", default: "connected", null: false
    t.datetime "token_expires_at"
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["family_id", "google_subject"], name: "index_google_drive_connections_on_family_id_and_google_subject"
    t.index ["family_id"], name: "index_google_drive_connections_on_family_id"
    t.index ["user_id"], name: "index_google_drive_connections_on_user_id", unique: true
  end

  create_table "google_drive_export_runs", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "error_code"
    t.text "error_message"
    t.datetime "finished_at"
    t.uuid "google_drive_export_schedule_id", null: false
    t.uuid "google_drive_export_target_id"
    t.integer "record_count"
    t.string "result"
    t.datetime "started_at"
    t.string "status", default: "pending", null: false
    t.string "triggered_by", default: "scheduled", null: false
    t.datetime "updated_at", null: false
    t.index ["google_drive_export_schedule_id"], name: "idx_drive_export_runs_schedule"
    t.index ["google_drive_export_target_id"], name: "idx_drive_export_runs_target"
  end

  create_table "google_drive_export_schedules", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "date_range", default: "all_history", null: false
    t.integer "day_of_month"
    t.uuid "family_id", null: false
    t.string "filename", default: "sure-transactions.csv", null: false
    t.jsonb "filters", default: {}, null: false
    t.date "fixed_start_date"
    t.string "frequency", default: "daily", null: false
    t.uuid "google_drive_connection_id", null: false
    t.string "last_error_code"
    t.datetime "last_run_at"
    t.datetime "last_success_at"
    t.string "name", default: "Sure transactions", null: false
    t.datetime "next_run_at", null: false
    t.integer "rolling_days"
    t.time "run_at", default: "2000-01-01 06:00:00", null: false
    t.string "status", default: "active", null: false
    t.string "timezone", default: "UTC", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.integer "weekday"
    t.index ["family_id"], name: "index_google_drive_export_schedules_on_family_id"
    t.index ["google_drive_connection_id"], name: "idx_drive_export_schedules_connection"
    t.index ["status", "next_run_at"], name: "idx_drive_export_schedules_due"
    t.index ["user_id"], name: "index_google_drive_export_schedules_on_user_id"
  end

  create_table "google_drive_export_targets", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "content_digest"
    t.datetime "created_at", null: false
    t.uuid "google_drive_export_schedule_id", null: false
    t.datetime "last_uploaded_at"
    t.string "logical_key", default: "transactions", null: false
    t.string "provider_file_id"
    t.datetime "updated_at", null: false
    t.string "web_view_link"
    t.index ["google_drive_export_schedule_id", "logical_key"], name: "idx_drive_export_targets_logical_key", unique: true
    t.index ["google_drive_export_schedule_id"], name: "idx_drive_export_targets_schedule"
  end

  create_table "google_drive_oauth_configurations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.text "client_id", null: false
    t.text "client_secret", null: false
    t.datetime "created_at", null: false
    t.uuid "family_id", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["family_id"], name: "index_google_drive_oauth_configurations_on_family_id"
    t.index ["user_id"], name: "index_google_drive_oauth_configurations_on_user_id", unique: true
  end

  create_table "holdings", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.uuid "account_provider_id"
    t.decimal "amount", precision: 19, scale: 4, null: false
    t.decimal "cost_basis", precision: 19, scale: 4
    t.boolean "cost_basis_locked", default: false, null: false
    t.string "cost_basis_source"
    t.datetime "created_at", null: false
    t.string "currency", null: false
    t.date "date", null: false
    t.string "external_id"
    t.boolean "imported_snapshot", default: false, null: false
    t.decimal "price", precision: 19, scale: 4, null: false
    t.uuid "provider_security_id"
    t.decimal "qty", precision: 34, scale: 18, null: false
    t.uuid "security_id", null: false
    t.boolean "security_locked", default: false, null: false
    t.datetime "updated_at", null: false
    t.index ["account_id", "external_id"], name: "idx_holdings_on_account_id_external_id_unique", unique: true, where: "(external_id IS NOT NULL)"
    t.index ["account_id", "security_id", "date", "currency"], name: "idx_on_account_id_security_id_date_currency_5323e39f8b", unique: true
    t.index ["account_id"], name: "index_holdings_on_account_id"
    t.index ["account_provider_id"], name: "index_holdings_on_account_provider_id"
    t.index ["provider_security_id"], name: "index_holdings_on_provider_security_id"
    t.index ["security_id"], name: "index_holdings_on_security_id"
  end

  create_table "household_contributions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.uuid "contributor_id", null: false
    t.datetime "created_at", null: false
    t.uuid "funded_transaction_id"
    t.uuid "inflow_transaction_id", null: false
    t.text "notes"
    t.string "purpose", default: "common", null: false
    t.datetime "updated_at", null: false
    t.index ["account_id"], name: "index_household_contributions_on_account_id"
    t.index ["contributor_id"], name: "index_household_contributions_on_contributor_id"
    t.index ["funded_transaction_id"], name: "index_household_contributions_on_funded_transaction_id"
    t.index ["inflow_transaction_id"], name: "index_household_contributions_on_inflow_transaction_id", unique: true
    t.check_constraint "purpose::text = ANY (ARRAY['common'::character varying::text, 'specific'::character varying::text])", name: "household_contributions_purpose"
  end

  create_table "household_members", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.datetime "created_at", null: false
    t.decimal "monthly_contribution", precision: 19, scale: 4
    t.integer "share_weight", default: 1, null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["account_id", "user_id"], name: "index_household_members_on_account_id_and_user_id", unique: true
    t.index ["account_id"], name: "index_household_members_on_account_id"
    t.index ["user_id"], name: "index_household_members_on_user_id"
    t.check_constraint "monthly_contribution IS NULL OR monthly_contribution >= 0::numeric", name: "household_members_monthly_contribution_not_negative"
    t.check_constraint "share_weight > 0", name: "household_members_share_weight_positive"
  end

  create_table "impersonation_session_logs", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "action"
    t.string "controller"
    t.datetime "created_at", null: false
    t.uuid "impersonation_session_id", null: false
    t.string "ip_address"
    t.string "method"
    t.text "path"
    t.datetime "updated_at", null: false
    t.text "user_agent"
    t.index ["impersonation_session_id"], name: "index_impersonation_session_logs_on_impersonation_session_id"
  end

  create_table "impersonation_sessions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "impersonated_id", null: false
    t.uuid "impersonator_id", null: false
    t.string "status", default: "pending", null: false
    t.datetime "updated_at", null: false
    t.index ["impersonated_id"], name: "index_impersonation_sessions_on_impersonated_id"
    t.index ["impersonator_id"], name: "index_impersonation_sessions_on_impersonator_id"
  end

  create_table "import_mappings", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "create_when_empty", default: true
    t.datetime "created_at", null: false
    t.uuid "import_id", null: false
    t.string "key"
    t.uuid "mappable_id"
    t.string "mappable_type"
    t.string "type", null: false
    t.datetime "updated_at", null: false
    t.string "value"
    t.index ["import_id"], name: "index_import_mappings_on_import_id"
    t.index ["mappable_type", "mappable_id"], name: "index_import_mappings_on_mappable"
  end

  create_table "import_rows", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "account"
    t.text "actions"
    t.boolean "active"
    t.string "amount"
    t.string "category"
    t.string "category_classification"
    t.string "category_color"
    t.string "category_icon"
    t.string "category_parent"
    t.text "conditions"
    t.datetime "created_at", null: false
    t.string "currency"
    t.string "date"
    t.string "effective_date"
    t.string "entity_type"
    t.string "exchange_operating_mic"
    t.uuid "import_id", null: false
    t.string "merchant_color"
    t.string "merchant_website"
    t.string "name"
    t.text "notes"
    t.string "price"
    t.string "qty"
    t.string "resource_type"
    t.integer "source_row_number", null: false
    t.string "tags"
    t.string "ticker"
    t.datetime "updated_at", null: false
    t.index ["import_id", "source_row_number"], name: "index_import_rows_on_import_id_and_source_row_number", unique: true
    t.index ["import_id"], name: "index_import_rows_on_import_id"
    t.check_constraint "source_row_number > 0", name: "chk_import_rows_source_row_number_positive"
  end

  create_table "import_sessions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "client_session_id", limit: 255
    t.datetime "created_at", null: false
    t.jsonb "error_details", default: {}, null: false
    t.integer "expected_chunks"
    t.uuid "family_id", null: false
    t.string "import_type", default: "RelayImport", null: false
    t.string "status", default: "pending", null: false
    t.jsonb "summary", default: {}, null: false
    t.datetime "updated_at", null: false
    t.index ["family_id", "client_session_id"], name: "idx_import_sessions_on_family_client_session", unique: true, where: "(client_session_id IS NOT NULL)"
    t.index ["family_id", "status"], name: "index_import_sessions_on_family_id_and_status"
    t.index ["family_id"], name: "index_import_sessions_on_family_id"
    t.index ["id", "family_id"], name: "idx_import_sessions_on_id_family", unique: true
    t.check_constraint "client_session_id IS NULL OR btrim(client_session_id::text) <> ''::text", name: "chk_import_sessions_client_session_id_present"
    t.check_constraint "expected_chunks IS NULL OR expected_chunks > 0", name: "chk_import_sessions_expected_chunks_positive"
    t.check_constraint "import_type::text = ANY (ARRAY['SureImport'::character varying::text, 'RelayImport'::character varying::text])", name: "chk_import_sessions_import_type"
    t.check_constraint "jsonb_typeof(error_details) = 'object'::text", name: "chk_import_sessions_error_details_object"
    t.check_constraint "jsonb_typeof(summary) = 'object'::text", name: "chk_import_sessions_summary_object"
    t.check_constraint "status::text = ANY (ARRAY['pending'::character varying::text, 'importing'::character varying::text, 'complete'::character varying::text, 'failed'::character varying::text])", name: "chk_import_sessions_status"
  end

  create_table "import_source_mappings", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "family_id", null: false
    t.uuid "import_session_id", null: false
    t.string "source_id", limit: 255, null: false
    t.string "source_type", limit: 64, null: false
    t.uuid "target_id", null: false
    t.string "target_type", null: false
    t.datetime "updated_at", null: false
    t.index ["family_id", "source_type", "source_id"], name: "idx_import_source_mappings_on_family_source"
    t.index ["family_id"], name: "index_import_source_mappings_on_family_id"
    t.index ["import_session_id", "source_type", "source_id"], name: "index_import_source_mappings_on_session_type_and_source", unique: true
    t.index ["import_session_id"], name: "index_import_source_mappings_on_import_session_id"
    t.index ["target_type", "target_id"], name: "idx_import_source_mappings_on_target"
    t.check_constraint "btrim(source_id::text) <> ''::text", name: "chk_import_source_mappings_source_id_present"
    t.check_constraint "btrim(source_type::text) <> ''::text", name: "chk_import_source_mappings_source_type_present"
    t.check_constraint "btrim(target_type::text) <> ''::text", name: "chk_import_source_mappings_target_type_present"
    t.check_constraint "source_type::text = ANY (ARRAY['Account'::character varying::text, 'Category'::character varying::text, 'Tag'::character varying::text, 'Merchant'::character varying::text, 'RecurringTransaction'::character varying::text, 'RecurringOccurrence'::character varying::text, 'Transaction'::character varying::text, 'Budget'::character varying::text, 'Security'::character varying::text, 'Rule'::character varying::text])", name: "chk_import_source_mappings_source_type"
    t.check_constraint "target_type::text = ANY (ARRAY['Account'::character varying::text, 'Category'::character varying::text, 'Tag'::character varying::text, 'Merchant'::character varying::text, 'RecurringTransaction'::character varying::text, 'RecurringOccurrence'::character varying::text, 'Transaction'::character varying::text, 'Budget'::character varying::text, 'Security'::character varying::text, 'Rule'::character varying::text])", name: "chk_import_source_mappings_target_type"
  end

  create_table "imports", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "actor_bound", default: false, null: false
    t.string "account_col_label"
    t.uuid "account_id"
    t.uuid "account_statement_id"
    t.text "ai_summary"
    t.string "amount_col_label"
    t.string "amount_type_identifier_value"
    t.string "amount_type_inflow_value"
    t.string "amount_type_strategy", default: "signed_amount"
    t.string "category_col_label"
    t.string "checksum", limit: 64
    t.string "client_chunk_id", limit: 255
    t.string "col_sep", default: ","
    t.jsonb "column_mappings"
    t.datetime "created_at", null: false
    t.string "currency_col_label"
    t.string "date_col_label"
    t.string "date_format", default: "%m/%d/%Y"
    t.string "document_type"
    t.string "entity_type_col_label"
    t.string "error"
    t.jsonb "error_details", default: {}, null: false
    t.string "exchange_operating_mic_col_label"
    t.jsonb "expected_record_counts", default: {}, null: false
    t.jsonb "extracted_data"
    t.uuid "family_id", null: false
    t.uuid "import_session_id"
    t.string "name_col_label"
    t.string "normalized_csv_str"
    t.string "notes_col_label"
    t.string "number_format"
    t.string "price_col_label"
    t.string "qty_col_label"
    t.string "raw_file_str"
    t.jsonb "readback_verification", default: {}, null: false
    t.integer "rows_count", default: 0, null: false
    t.integer "rows_to_skip", default: 0, null: false
    t.integer "sequence"
    t.string "signage_convention", default: "inflows_positive"
    t.string "status"
    t.jsonb "summary", default: {}, null: false
    t.string "tags_col_label"
    t.string "ticker_col_label"
    t.string "type", null: false
    t.uuid "user_id"
    t.datetime "updated_at", null: false
    t.index ["account_statement_id"], name: "index_imports_on_account_statement_id"
    t.index ["family_id"], name: "index_imports_on_family_id"
    t.index ["import_session_id", "client_chunk_id"], name: "idx_imports_on_session_client_chunk", unique: true, where: "((import_session_id IS NOT NULL) AND (client_chunk_id IS NOT NULL))"
    t.index ["import_session_id", "sequence"], name: "idx_imports_on_session_sequence", unique: true, where: "((import_session_id IS NOT NULL) AND (sequence IS NOT NULL))"
    t.index ["import_session_id"], name: "index_imports_on_import_session_id"
    t.check_constraint "checksum IS NULL OR length(checksum::text) = 64", name: "chk_imports_checksum_sha256_length"
    t.check_constraint "client_chunk_id IS NULL OR btrim(client_chunk_id::text) <> ''::text", name: "chk_imports_client_chunk_id_present"
    t.check_constraint "import_session_id IS NULL OR checksum IS NOT NULL", name: "chk_imports_session_checksum_present"
    t.check_constraint "import_session_id IS NULL OR sequence IS NOT NULL", name: "chk_imports_session_sequence_present"
    t.check_constraint "jsonb_typeof(error_details) = 'object'::text", name: "chk_imports_error_details_object"
    t.check_constraint "jsonb_typeof(summary) = 'object'::text", name: "chk_imports_summary_object"
    t.check_constraint "sequence IS NULL OR sequence > 0", name: "chk_imports_session_sequence_positive"
    t.index ["user_id"], name: "index_imports_on_user_id"
  end

  create_table "insights", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.text "body", null: false
    t.datetime "created_at", null: false
    t.string "currency", default: "USD", null: false
    t.string "dedup_key", null: false
    t.datetime "dismissed_at"
    t.jsonb "facts", default: {}, null: false
    t.uuid "family_id", null: false
    t.datetime "generated_at", default: -> { "CURRENT_TIMESTAMP" }, null: false
    t.string "insight_type", null: false
    t.jsonb "metadata", default: {}, null: false
    t.date "period_end"
    t.date "period_start"
    t.string "priority", default: "medium", null: false
    t.datetime "read_at"
    t.string "status", default: "active", null: false
    t.string "title", null: false
    t.datetime "updated_at", null: false
    t.index ["family_id", "dedup_key"], name: "index_insights_on_family_id_and_dedup_key", unique: true
    t.index ["family_id", "generated_at"], name: "index_insights_on_family_id_and_generated_at"
    t.index ["family_id", "status"], name: "index_insights_on_family_id_and_status"
    t.check_constraint "priority::text = ANY (ARRAY['high'::character varying::text, 'medium'::character varying::text, 'low'::character varying::text])", name: "chk_insights_priority"
    t.check_constraint "status::text = ANY (ARRAY['active'::character varying::text, 'read'::character varying::text, 'dismissed'::character varying::text, 'expired'::character varying::text])", name: "chk_insights_status"
  end

  create_table "investments", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "locked_attributes", default: {}
    t.string "subtype"
    t.string "tax_treatment"
    t.string "tracking_mode"
    t.datetime "updated_at", null: false
  end

  create_table "invitations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "accepted_at"
    t.datetime "created_at", null: false
    t.string "email"
    t.datetime "expires_at"
    t.uuid "family_id", null: false
    t.uuid "inviter_id", null: false
    t.string "role"
    t.string "token"
    t.string "token_digest"
    t.datetime "updated_at", null: false
    t.index ["email", "family_id"], name: "index_invitations_on_email_and_family_id_pending", unique: true, where: "(accepted_at IS NULL)"
    t.index ["email"], name: "index_invitations_on_email"
    t.index ["family_id"], name: "index_invitations_on_family_id"
    t.index ["inviter_id"], name: "index_invitations_on_inviter_id"
    t.index ["token"], name: "index_invitations_on_token", unique: true
    t.index ["token_digest"], name: "index_invitations_on_token_digest", unique: true, where: "(token_digest IS NOT NULL)"
  end

  create_table "invite_codes", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "token", null: false
    t.string "token_digest"
    t.datetime "updated_at", null: false
    t.index ["token"], name: "index_invite_codes_on_token", unique: true
    t.index ["token_digest"], name: "index_invite_codes_on_token_digest", unique: true, where: "(token_digest IS NOT NULL)"
  end

  create_table "knowledge_entries", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "family_id", null: false
    t.uuid "user_id", null: false
    t.uuid "account_id"
    t.string "title", null: false
    t.text "body", null: false
    t.text "examples"
    t.string "concepts", default: [], null: false, array: true
    t.string "topic", default: "other", null: false
    t.string "status", default: "hypothesis", null: false
    t.datetime "validated_at"
    t.string "last_channel", default: "web", null: false
    t.integer "lock_version", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["account_id"], name: "index_knowledge_entries_on_account_id"
    t.index ["concepts"], name: "index_knowledge_entries_on_concepts", using: :gin
    t.index ["family_id"], name: "index_knowledge_entries_on_family_id"
    t.index ["user_id", "account_id"], name: "index_knowledge_entries_on_user_id_and_account_id"
    t.check_constraint "last_channel::text = ANY (ARRAY['web'::character varying, 'api'::character varying, 'mcp'::character varying, 'system'::character varying]::text[])", name: "knowledge_entries_channel"
    t.check_constraint "status::text = ANY (ARRAY['validated'::character varying, 'hypothesis'::character varying]::text[])", name: "knowledge_entries_status"
    t.check_constraint "topic::text = ANY (ARRAY['identification'::character varying, 'classification'::character varying, 'grouping'::character varying, 'refunds'::character varying, 'transfers'::character varying, 'balances'::character varying, 'other'::character varying]::text[])", name: "knowledge_entries_topic"
  end

  create_table "loan_prepayments", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.decimal "amount", precision: 19, scale: 4, null: false
    t.datetime "created_at", null: false
    t.uuid "entry_id"
    t.decimal "fee", precision: 19, scale: 4, default: "0.0", null: false
    t.uuid "loan_id", null: false
    t.string "mode", null: false
    t.text "notes"
    t.date "paid_on", null: false
    t.datetime "updated_at", null: false
    t.index ["entry_id"], name: "index_loan_prepayments_on_entry_id"
    t.index ["loan_id"], name: "index_loan_prepayments_on_loan_id"
    t.check_constraint "amount > 0::numeric", name: "chk_loan_prepayments_amount"
    t.check_constraint "fee >= 0::numeric", name: "chk_loan_prepayments_fee"
    t.check_constraint "mode::text = ANY (ARRAY['reduce_payment'::character varying::text, 'reduce_term'::character varying::text])", name: "chk_loan_prepayments_mode"
  end

  create_table "loan_rate_bonuses", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "active", default: true, null: false
    t.decimal "annual_cost", precision: 19, scale: 4
    t.datetime "created_at", null: false
    t.string "kind", default: "other", null: false
    t.uuid "loan_id", null: false
    t.string "name", null: false
    t.decimal "points", precision: 6, scale: 4, null: false
    t.datetime "updated_at", null: false
    t.index ["loan_id"], name: "index_loan_rate_bonuses_on_loan_id"
    t.check_constraint "annual_cost IS NULL OR annual_cost >= 0::numeric", name: "chk_loan_rate_bonuses_cost"
    t.check_constraint "points >= 0::numeric", name: "chk_loan_rate_bonuses_points"
  end

  create_table "loan_rate_periods", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "applies_bonuses", default: true, null: false
    t.decimal "base_rate", precision: 10, scale: 4
    t.datetime "created_at", null: false
    t.decimal "floor_rate", precision: 10, scale: 4, default: "0.0", null: false
    t.string "lender_name"
    t.uuid "loan_id", null: false
    t.string "rate_kind", null: false
    t.string "reference_index"
    t.integer "review_interval_months", default: 12, null: false
    t.decimal "spread", precision: 10, scale: 4
    t.date "starts_on", null: false
    t.datetime "updated_at", null: false
    t.index ["loan_id", "starts_on"], name: "index_loan_rate_periods_on_loan_id_and_starts_on", unique: true
    t.index ["loan_id"], name: "index_loan_rate_periods_on_loan_id"
    t.check_constraint "(rate_kind::text = 'fixed'::text AND base_rate IS NOT NULL) OR (rate_kind::text = 'variable'::text AND reference_index IS NOT NULL AND spread IS NOT NULL)", name: "chk_loan_rate_periods_terms"
    t.check_constraint "rate_kind::text = ANY (ARRAY['fixed'::character varying::text, 'variable'::character varying::text])", name: "chk_loan_rate_periods_kind"
    t.check_constraint "review_interval_months >= 1 AND review_interval_months <= 120", name: "chk_loan_rate_periods_interval"
  end

  create_table "loan_rate_revisions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.decimal "base_rate", precision: 10, scale: 4
    t.decimal "bonus_points", precision: 6, scale: 4, default: "0.0", null: false
    t.datetime "created_at", null: false
    t.date "effective_on", null: false
    t.date "index_month"
    t.decimal "index_value", precision: 10, scale: 5
    t.uuid "loan_id", null: false
    t.decimal "rate", precision: 10, scale: 4, null: false
    t.string "rate_kind", null: false
    t.string "reference_index"
    t.decimal "spread", precision: 10, scale: 4
    t.string "status", default: "calculated", null: false
    t.datetime "updated_at", null: false
    t.index ["loan_id", "effective_on"], name: "index_loan_rate_revisions_on_loan_id_and_effective_on", unique: true
    t.index ["loan_id"], name: "index_loan_rate_revisions_on_loan_id"
    t.check_constraint "rate >= 0::numeric", name: "chk_loan_rate_revisions_rate"
    t.check_constraint "status::text = ANY (ARRAY['calculated'::character varying::text, 'confirmed'::character varying::text])", name: "chk_loan_rate_revisions_status"
  end

  create_table "loans", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.decimal "down_payment", precision: 19, scale: 4
    t.decimal "initial_balance", precision: 19, scale: 4
    t.decimal "insurance_rate", precision: 8, scale: 4
    t.string "insurance_rate_type"
    t.string "interest_accrual", default: "monthly", null: false
    t.decimal "interest_rate", precision: 10, scale: 3
    t.boolean "interest_tracking", default: false, null: false
    t.jsonb "locked_attributes", default: {}
    t.string "rate_type"
    t.date "start_date"
    t.string "subtype"
    t.integer "term_months"
    t.datetime "updated_at", null: false
    t.jsonb "variable_rate_schedule", default: {}, null: false
    t.check_constraint "down_payment IS NULL OR down_payment >= 0::numeric", name: "chk_loans_down_payment_non_negative"
    t.check_constraint "insurance_rate IS NULL OR insurance_rate >= 0::numeric", name: "chk_loans_insurance_rate_non_negative"
    t.check_constraint "insurance_rate_type IS NULL OR (insurance_rate_type::text = ANY (ARRAY['level_term'::character varying::text, 'decreasing_life'::character varying::text]))", name: "chk_loans_insurance_rate_type"
    t.check_constraint "interest_accrual::text = ANY (ARRAY['monthly'::character varying::text, 'daily'::character varying::text])", name: "chk_loans_interest_accrual"
  end

  create_table "mcp_change_sets", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "approved_at"
    t.jsonb "authority", default: {}, null: false
    t.datetime "created_at", null: false
    t.string "credential_name", null: false
    t.jsonb "curation_baseline"
    t.uuid "family_id", null: false
    t.datetime "finished_at"
    t.jsonb "operations", default: [], null: false
    t.string "status", default: "pending", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.jsonb "verification"
    t.index ["family_id"], name: "index_mcp_change_sets_on_family_id"
    t.index ["user_id", "status", "created_at"], name: "index_mcp_change_sets_on_user_id_and_status_and_created_at"
    t.index ["user_id"], name: "index_mcp_change_sets_on_user_id"
  end

  create_table "merchant_customizations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "family_id", null: false
    t.uuid "merchant_id", null: false
    t.datetime "updated_at", null: false
    t.index ["family_id", "merchant_id"], name: "index_merchant_customizations_on_family_and_merchant", unique: true
    t.index ["family_id"], name: "index_merchant_customizations_on_family_id"
    t.index ["merchant_id"], name: "index_merchant_customizations_on_merchant_id"
  end

  create_table "merchants", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "color"
    t.datetime "created_at", null: false
    t.uuid "family_id"
    t.string "logo_url"
    t.string "name", null: false
    t.string "provider_merchant_id"
    t.string "source"
    t.string "type", null: false
    t.datetime "updated_at", null: false
    t.string "website_url"
    t.index ["family_id", "name"], name: "index_merchants_on_family_id_and_name", unique: true, where: "((type)::text = 'FamilyMerchant'::text)"
    t.index ["family_id"], name: "index_merchants_on_family_id"
    t.index ["provider_merchant_id", "source"], name: "index_merchants_on_provider_merchant_id_and_source", unique: true, where: "((provider_merchant_id IS NOT NULL) AND ((type)::text = 'ProviderMerchant'::text))"
    t.index ["source", "name"], name: "index_merchants_on_source_and_name", unique: true, where: "((type)::text = 'ProviderMerchant'::text)"
    t.index ["type"], name: "index_merchants_on_type"
  end

  create_table "mobile_devices", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "app_version"
    t.datetime "created_at", null: false
    t.string "device_id"
    t.string "device_name"
    t.string "device_type"
    t.datetime "last_seen_at"
    t.string "os_version"
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["user_id", "device_id"], name: "index_mobile_devices_on_user_id_and_device_id", unique: true
    t.index ["user_id"], name: "index_mobile_devices_on_user_id"
  end

  create_table "notification_deliveries", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "rule_id", null: false
    t.uuid "transaction_id", null: false
    t.datetime "updated_at", null: false
    t.index ["rule_id", "transaction_id"], name: "index_notification_deliveries_on_rule_and_transaction", unique: true
    t.index ["rule_id"], name: "index_notification_deliveries_on_rule_id"
    t.index ["transaction_id"], name: "index_notification_deliveries_on_transaction_id"
  end

  create_table "oauth_access_grants", force: :cascade do |t|
    t.bigint "application_id", null: false
    t.string "code_challenge"
    t.string "code_challenge_method"
    t.datetime "created_at", null: false
    t.integer "expires_in", null: false
    t.string "mcp_resource"
    t.text "redirect_uri", null: false
    t.string "resource_owner_id", null: false
    t.datetime "revoked_at"
    t.string "scopes", default: "", null: false
    t.string "token", null: false
    t.index ["application_id"], name: "index_oauth_access_grants_on_application_id"
    t.index ["resource_owner_id"], name: "index_oauth_access_grants_on_resource_owner_id"
    t.index ["token"], name: "index_oauth_access_grants_on_token", unique: true
  end

  create_table "oauth_access_tokens", force: :cascade do |t|
    t.bigint "application_id", null: false
    t.datetime "created_at", null: false
    t.integer "expires_in"
    t.string "mcp_resource"
    t.uuid "mobile_device_id"
    t.string "previous_refresh_token", default: "", null: false
    t.string "refresh_token"
    t.string "resource_owner_id"
    t.datetime "revoked_at"
    t.string "scopes"
    t.string "token", null: false
    t.index ["application_id"], name: "index_oauth_access_tokens_on_application_id"
    t.index ["mobile_device_id"], name: "index_oauth_access_tokens_on_mobile_device_id"
    t.index ["refresh_token"], name: "index_oauth_access_tokens_on_refresh_token", unique: true
    t.index ["resource_owner_id"], name: "index_oauth_access_tokens_on_resource_owner_id"
    t.index ["token"], name: "index_oauth_access_tokens_on_token", unique: true
  end

  create_table "oauth_applications", force: :cascade do |t|
    t.boolean "confidential", default: true, null: false
    t.datetime "created_at", null: false
    t.string "name", null: false
    t.uuid "owner_id"
    t.string "owner_type"
    t.text "redirect_uri", null: false
    t.string "scopes", default: "", null: false
    t.string "secret", null: false
    t.string "uid", null: false
    t.datetime "updated_at", null: false
    t.index ["owner_id", "owner_type"], name: "index_oauth_applications_on_owner_id_and_owner_type"
    t.index ["uid"], name: "index_oauth_applications_on_uid", unique: true
  end

  create_table "oidc_identities", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "info", default: {}
    t.string "issuer"
    t.datetime "last_authenticated_at"
    t.string "provider", null: false
    t.string "uid", null: false
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["issuer"], name: "index_oidc_identities_on_issuer"
    t.index ["provider", "uid"], name: "index_oidc_identities_on_provider_and_uid", unique: true
    t.index ["user_id"], name: "index_oidc_identities_on_user_id"
  end

  create_table "other_assets", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "locked_attributes", default: {}
    t.string "subtype"
    t.datetime "updated_at", null: false
  end

  create_table "other_liabilities", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "locked_attributes", default: {}
    t.string "subtype"
    t.datetime "updated_at", null: false
  end

  create_table "properties", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "area_unit"
    t.integer "area_value"
    t.datetime "created_at", null: false
    t.jsonb "locked_attributes", default: {}
    t.string "subtype"
    t.datetime "updated_at", null: false
    t.integer "year_built"
  end

  create_table "reference_rates", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "index_key", null: false
    t.date "month", null: false
    t.string "source", null: false
    t.datetime "updated_at", null: false
    t.decimal "value", precision: 10, scale: 5, null: false
    t.index ["index_key", "month"], name: "index_reference_rates_on_index_key_and_month", unique: true
  end

  create_table "rejected_transfers", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "inflow_transaction_id", null: false
    t.uuid "outflow_transaction_id", null: false
    t.datetime "updated_at", null: false
    t.index ["inflow_transaction_id", "outflow_transaction_id"], name: "idx_on_inflow_transaction_id_outflow_transaction_id_412f8e7e26", unique: true
    t.index ["inflow_transaction_id"], name: "index_rejected_transfers_on_inflow_transaction_id"
    t.index ["outflow_transaction_id"], name: "index_rejected_transfers_on_outflow_transaction_id"
  end

  create_table "rule_actions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "action_type", null: false
    t.datetime "created_at", null: false
    t.uuid "rule_id", null: false
    t.datetime "updated_at", null: false
    t.string "value"
    t.index ["rule_id"], name: "index_rule_actions_on_rule_id"
  end

  create_table "rule_conditions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "condition_type", null: false
    t.datetime "created_at", null: false
    t.string "operator", null: false
    t.uuid "parent_id"
    t.uuid "rule_id"
    t.datetime "updated_at", null: false
    t.string "value"
    t.index ["parent_id"], name: "index_rule_conditions_on_parent_id"
    t.index ["rule_id"], name: "index_rule_conditions_on_rule_id"
  end

  create_table "rule_runs", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.text "error_message"
    t.datetime "executed_at", null: false
    t.string "execution_type", null: false
    t.integer "pending_jobs_count", default: 0, null: false
    t.uuid "rule_id", null: false
    t.string "rule_name"
    t.string "status", null: false
    t.integer "transactions_modified", default: 0, null: false
    t.integer "transactions_processed", default: 0, null: false
    t.integer "transactions_queued", default: 0, null: false
    t.datetime "updated_at", null: false
    t.index ["executed_at"], name: "index_rule_runs_on_executed_at"
    t.index ["rule_id", "executed_at"], name: "index_rule_runs_on_rule_id_and_executed_at"
    t.index ["rule_id"], name: "index_rule_runs_on_rule_id"
  end

  create_table "rules", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "active", default: false, null: false
    t.datetime "created_at", null: false
    t.date "effective_date"
    t.uuid "family_id", null: false
    t.string "name"
    t.string "resource_type", null: false
    t.datetime "updated_at", null: false
    t.index ["family_id"], name: "index_rules_on_family_id"
  end

  create_table "scheduled_payment_entries", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "entry_id"
    t.text "rejection_reason"
    t.date "scheduled_date", null: false
    t.uuid "scheduled_payment_id", null: false
    t.string "status", default: "pending", null: false
    t.uuid "transfer_entry_id"
    t.datetime "updated_at", null: false
    t.index ["entry_id"], name: "index_scheduled_payment_entries_on_entry_id"
    t.index ["scheduled_payment_id", "scheduled_date"], name: "index_sp_entries_on_sp_and_date", unique: true
    t.index ["scheduled_payment_id"], name: "index_scheduled_payment_entries_on_scheduled_payment_id"
    t.index ["status", "scheduled_date"], name: "index_scheduled_payment_entries_on_status_and_scheduled_date"
    t.index ["transfer_entry_id"], name: "index_scheduled_payment_entries_on_transfer_entry_id"
  end

  create_table "scheduled_payments", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "account_id", null: false
    t.decimal "amount", precision: 19, scale: 4, null: false
    t.boolean "amount_estimated", default: false, null: false
    t.boolean "auto_confirm", default: false
    t.uuid "category_id"
    t.datetime "created_at", null: false
    t.string "currency", null: false
    t.date "end_date"
    t.uuid "family_id", null: false
    t.string "frequency", null: false
    t.integer "frequency_day", null: false
    t.uuid "loan_id"
    t.uuid "merchant_id"
    t.date "next_run_date", null: false
    t.integer "occurrences_count", default: 0
    t.string "payment_type", default: "expense", null: false
    t.boolean "shared_expense", default: false, null: false
    t.date "start_date", null: false
    t.string "status", default: "active", null: false
    t.uuid "target_account_id"
    t.string "title", null: false
    t.datetime "updated_at", null: false
    t.index ["account_id"], name: "index_scheduled_payments_on_account_id"
    t.index ["category_id"], name: "index_scheduled_payments_on_category_id"
    t.index ["family_id", "next_run_date"], name: "index_scheduled_payments_on_family_id_and_next_run_date", where: "((status)::text = 'active'::text)"
    t.index ["family_id", "status"], name: "index_scheduled_payments_on_family_id_and_status"
    t.index ["family_id"], name: "index_scheduled_payments_on_family_id"
    t.index ["loan_id"], name: "index_scheduled_payments_on_loan_id", unique: true
    t.index ["merchant_id"], name: "index_scheduled_payments_on_merchant_id"
    t.index ["next_run_date"], name: "index_scheduled_payments_on_next_run_date"
    t.index ["target_account_id"], name: "index_scheduled_payments_on_target_account_id"
  end

  create_table "securities", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "asset_class"
    t.string "asset_sub_class"
    t.boolean "classification_locked", default: false, null: false
    t.string "classification_source"
    t.string "country_code"
    t.datetime "created_at", null: false
    t.string "exchange_acronym"
    t.string "exchange_mic"
    t.string "exchange_operating_mic"
    t.string "industry"
    t.string "kind", default: "standard", null: false
    t.datetime "last_health_check_at"
    t.string "logo_url"
    t.string "name"
    t.boolean "offline", default: false, null: false
    t.string "region"
    t.string "sector"
    t.string "ticker", null: false
    t.datetime "updated_at", null: false
    t.string "website_url"
    t.index "upper((ticker)::text), COALESCE(upper((exchange_operating_mic)::text), ''::text)", name: "index_securities_on_ticker_and_exchange_operating_mic_unique", unique: true
    t.index ["country_code"], name: "index_securities_on_country_code"
    t.index ["exchange_operating_mic"], name: "index_securities_on_exchange_operating_mic"
    t.index ["kind"], name: "index_securities_on_kind"
    t.check_constraint "asset_class::text = ANY (ARRAY['alternative_investment'::character varying::text, 'commodity'::character varying::text, 'equity'::character varying::text, 'fixed_income'::character varying::text, 'liquidity'::character varying::text, 'real_estate'::character varying::text])", name: "chk_securities_asset_class"
    t.check_constraint "asset_sub_class::text = ANY (ARRAY['bond'::character varying::text, 'cash'::character varying::text, 'collectible'::character varying::text, 'commodity'::character varying::text, 'cryptocurrency'::character varying::text, 'etf'::character varying::text, 'loan'::character varying::text, 'mutual_fund'::character varying::text, 'precious_metal'::character varying::text, 'private_equity'::character varying::text, 'real_estate'::character varying::text, 'stock'::character varying::text])", name: "chk_securities_asset_sub_class"
    t.check_constraint "classification_source::text = ANY (ARRAY['provider'::character varying::text, 'manual'::character varying::text, 'ai'::character varying::text, 'default'::character varying::text])", name: "chk_securities_classification_source"
    t.check_constraint "kind::text = ANY (ARRAY['standard'::character varying::text, 'cash'::character varying::text])", name: "chk_securities_kind"
  end

  create_table "security_prices", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "currency", default: "USD", null: false
    t.date "date", null: false
    t.decimal "price", precision: 19, scale: 4, null: false
    t.boolean "provisional", default: false, null: false
    t.uuid "security_id"
    t.datetime "updated_at", null: false
    t.index ["security_id", "date", "currency"], name: "index_security_prices_on_security_id_and_date_and_currency", unique: true
    t.index ["security_id"], name: "index_security_prices_on_security_id"
  end

  create_table "sessions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "active_impersonator_session_id"
    t.datetime "created_at", null: false
    t.jsonb "data", default: {}
    t.string "ip_address"
    t.string "ip_address_digest"
    t.jsonb "prev_transaction_page_params", default: {}
    t.datetime "subscribed_at"
    t.datetime "updated_at", null: false
    t.string "user_agent"
    t.uuid "user_id", null: false
    t.index ["active_impersonator_session_id"], name: "index_sessions_on_active_impersonator_session_id"
    t.index ["ip_address_digest"], name: "index_sessions_on_ip_address_digest"
    t.index ["user_id"], name: "index_sessions_on_user_id"
  end

  create_table "settings", force: :cascade do |t|
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.text "value"
    t.string "var", null: false
    t.index ["var"], name: "index_settings_on_var", unique: true
  end

  create_table "sso_audit_logs", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "event_type", null: false
    t.string "ip_address"
    t.jsonb "metadata", default: {}, null: false
    t.string "provider"
    t.datetime "updated_at", null: false
    t.string "user_agent"
    t.uuid "user_id"
    t.index ["created_at"], name: "index_sso_audit_logs_on_created_at"
    t.index ["event_type"], name: "index_sso_audit_logs_on_event_type"
    t.index ["user_id", "created_at"], name: "index_sso_audit_logs_on_user_id_and_created_at"
    t.index ["user_id"], name: "index_sso_audit_logs_on_user_id"
  end

  create_table "sso_identity_blocks", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.text "identity_label", null: false
    t.string "provider", null: false
    t.string "uid_digest", null: false
    t.datetime "updated_at", null: false
    t.index ["provider", "uid_digest"], name: "index_sso_identity_blocks_on_provider_and_uid_digest", unique: true
  end

  create_table "sso_providers", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "client_id"
    t.string "client_secret"
    t.datetime "created_at", null: false
    t.boolean "enabled", default: true, null: false
    t.string "icon"
    t.string "issuer"
    t.string "label", null: false
    t.string "name", null: false
    t.string "redirect_uri"
    t.jsonb "settings", default: {}, null: false
    t.string "strategy", null: false
    t.datetime "updated_at", null: false
    t.index ["enabled"], name: "index_sso_providers_on_enabled"
    t.index ["name"], name: "index_sso_providers_on_name", unique: true
  end

  create_table "syncs", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "cancel_requested_at"
    t.datetime "completed_at"
    t.datetime "created_at", null: false
    t.jsonb "data"
    t.string "error"
    t.datetime "failed_at"
    t.uuid "parent_id"
    t.datetime "pending_at"
    t.string "status", default: "pending"
    t.text "sync_stats"
    t.uuid "syncable_id", null: false
    t.string "syncable_type", null: false
    t.datetime "syncing_at"
    t.datetime "updated_at", null: false
    t.date "window_end_date"
    t.date "window_start_date"
    t.index ["parent_id"], name: "index_syncs_on_parent_id"
    t.index ["status"], name: "index_syncs_on_status"
    t.index ["syncable_type", "syncable_id", "created_at", "id"], name: "index_syncs_on_syncable_and_created_at_and_id", order: { created_at: :desc, id: :desc }
    t.index ["syncable_type", "syncable_id"], name: "index_syncs_on_syncable"
  end

  create_table "taggings", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.uuid "tag_id", null: false
    t.uuid "taggable_id"
    t.string "taggable_type"
    t.datetime "updated_at", null: false
    t.index ["tag_id"], name: "index_taggings_on_tag_id"
    t.index ["taggable_type", "taggable_id"], name: "index_taggings_on_taggable"
  end

  create_table "tags", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "color", default: "#e99537", null: false
    t.datetime "created_at", null: false
    t.uuid "family_id", null: false
    t.string "name"
    t.uuid "user_id"
    t.datetime "updated_at", null: false
    t.index ["family_id", "user_id", "name"], name: "index_tags_on_family_id_and_user_id_and_name", unique: true
    t.index ["family_id"], name: "index_tags_on_family_id"
    t.index ["user_id"], name: "index_tags_on_user_id"
  end

  create_table "trades", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "currency"
    t.jsonb "extra", default: {}, null: false
    t.decimal "fee", precision: 19, scale: 4, default: "0.0", null: false
    t.string "investment_activity_label"
    t.jsonb "locked_attributes", default: {}
    t.decimal "price", precision: 19, scale: 10
    t.decimal "qty", precision: 34, scale: 18
    t.uuid "security_id", null: false
    t.datetime "updated_at", null: false
    t.index ["extra"], name: "index_trades_on_extra", using: :gin
    t.index ["investment_activity_label"], name: "index_trades_on_investment_activity_label"
    t.index ["security_id"], name: "index_trades_on_security_id"
  end

  create_table "transactions", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "category_id"
    t.datetime "created_at", null: false
    t.string "external_id"
    t.jsonb "extra", default: {}, null: false
    t.string "forecast_behavior", default: "normal", null: false
    t.boolean "household_adjustment", default: false, null: false
    t.uuid "household_user_ids", array: true
    t.string "investment_activity_label"
    t.string "kind", default: "standard", null: false
    t.jsonb "locked_attributes", default: {}
    t.uuid "merchant_id"
    t.string "posting_status"
    t.boolean "shared_expense", default: false, null: false
    t.uuid "transfer_id"
    t.datetime "updated_at", null: false
    t.index "(((extra -> 'goal'::text) ->> 'pledge_id'::text))", name: "ix_transactions_extra_goal_pledge_id", unique: true, where: "(((extra -> 'goal'::text) ->> 'pledge_id'::text) IS NOT NULL)"
    t.index ["category_id"], name: "index_transactions_on_category_id"
    t.index ["external_id"], name: "index_transactions_on_external_id"
    t.index ["extra"], name: "index_transactions_on_extra", using: :gin
    t.index ["forecast_behavior"], name: "index_transactions_on_forecast_behavior"
    t.index ["investment_activity_label"], name: "index_transactions_on_investment_activity_label"
    t.index ["kind"], name: "index_transactions_on_kind"
    t.index ["merchant_id"], name: "index_transactions_on_merchant_id"
    t.index ["transfer_id"], name: "index_transactions_on_transfer_id"
    t.check_constraint "forecast_behavior::text = ANY (ARRAY['normal'::character varying::text, 'exceptional_once'::character varying::text, 'irregular_recurring'::character varying::text])", name: "transactions_forecast_behavior"
  end

  create_table "transfers", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.decimal "amount", precision: 19, scale: 4, default: "0.0", null: false
    t.datetime "created_at", null: false
    t.uuid "inflow_transaction_id", null: false
    t.text "notes"
    t.uuid "outflow_transaction_id", null: false
    t.string "status", default: "pending", null: false
    t.datetime "updated_at", null: false
    t.index ["inflow_transaction_id", "outflow_transaction_id"], name: "idx_on_inflow_transaction_id_outflow_transaction_id_8cd07a28bd", unique: true
    t.index ["inflow_transaction_id"], name: "index_transfers_on_inflow_transaction_id"
    t.index ["outflow_transaction_id"], name: "index_transfers_on_outflow_transaction_id"
    t.index ["status"], name: "index_transfers_on_status"
    t.check_constraint "amount >= 0::numeric", name: "check_transfer_amount_non_negative"
  end

  create_table "users", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.uuid "default_account_id"
    t.string "default_account_order", default: "name_asc"
    t.string "default_period", default: "last_30_days", null: false
    t.string "email"
    t.uuid "family_id", null: false
    t.string "first_name"
    t.text "goals", default: [], array: true
    t.datetime "last_login_at"
    t.string "last_name"
    t.string "locale"
    t.text "mcp_custom_instructions"
    t.datetime "onboarded_at"
    t.string "otp_backup_codes", default: [], array: true
    t.datetime "otp_last_used_at"
    t.boolean "otp_required", default: false, null: false
    t.string "otp_secret"
    t.string "password_digest"
    t.jsonb "preferences", default: {}, null: false
    t.string "role", default: "member", null: false
    t.datetime "rule_prompt_dismissed_at"
    t.boolean "rule_prompts_disabled", default: false
    t.integer "sessions_count", default: 0, null: false
    t.datetime "set_onboarding_goals_at"
    t.datetime "set_onboarding_preferences_at"
    t.boolean "show_sidebar", default: true
    t.string "theme", default: "system"
    t.string "ui_layout"
    t.string "unconfirmed_email"
    t.datetime "updated_at", null: false
    t.string "webauthn_id"
    t.index ["default_account_id"], name: "index_users_on_default_account_id"
    t.index ["email"], name: "index_users_on_email", unique: true
    t.index ["family_id"], name: "index_users_on_family_id"
    t.index ["locale"], name: "index_users_on_locale"
    t.index ["otp_secret"], name: "index_users_on_otp_secret", unique: true, where: "(otp_secret IS NOT NULL)"
    t.index ["preferences"], name: "index_users_on_preferences", using: :gin
    t.index ["webauthn_id"], name: "index_users_on_webauthn_id", unique: true, where: "(webauthn_id IS NOT NULL)"
  end

  create_table "valuations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "kind", default: "reconciliation", null: false
    t.jsonb "locked_attributes", default: {}
    t.datetime "updated_at", null: false
  end

  create_table "vehicles", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.jsonb "locked_attributes", default: {}
    t.string "make"
    t.string "mileage_unit"
    t.integer "mileage_value"
    t.string "model"
    t.string "subtype"
    t.datetime "updated_at", null: false
    t.integer "year"
  end

  create_table "webauthn_credentials", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.datetime "created_at", null: false
    t.string "credential_id", null: false
    t.datetime "last_used_at"
    t.string "nickname", null: false
    t.text "public_key", null: false
    t.bigint "sign_count", default: 0, null: false
    t.string "transports", default: [], null: false, array: true
    t.datetime "updated_at", null: false
    t.uuid "user_id", null: false
    t.index ["credential_id"], name: "index_webauthn_credentials_on_credential_id", unique: true
    t.index ["user_id"], name: "index_webauthn_credentials_on_user_id"
    t.check_constraint "sign_count >= 0", name: "chk_webauthn_credentials_sign_count_non_negative"
  end

  add_foreign_key "account_consolidations", "accounts", on_delete: :cascade
  add_foreign_key "account_consolidations", "users", column: "created_by_id", on_delete: :nullify
  add_foreign_key "account_providers", "accounts", on_delete: :cascade
  add_foreign_key "account_review_points", "accounts", on_delete: :cascade
  add_foreign_key "account_review_points", "users", column: "created_by_id", on_delete: :nullify
  add_foreign_key "account_shares", "accounts"
  add_foreign_key "account_shares", "users"
  add_foreign_key "account_statements", "accounts", column: "suggested_account_id", on_delete: :nullify
  add_foreign_key "account_statements", "accounts", on_delete: :nullify
  add_foreign_key "account_statements", "families", on_delete: :cascade
  add_foreign_key "accounts", "families"
  add_foreign_key "accounts", "imports"
  add_foreign_key "accounts", "users", column: "owner_id", on_delete: :nullify
  add_foreign_key "active_storage_attachments", "active_storage_blobs", column: "blob_id"
  add_foreign_key "active_storage_variant_records", "active_storage_blobs", column: "blob_id"
  add_foreign_key "api_keys", "users"
  add_foreign_key "api_operations", "users"
  add_foreign_key "balances", "accounts", on_delete: :cascade
  add_foreign_key "bank_evidence_batches", "bank_evidence_sources", column: "source_id", on_delete: :cascade
  add_foreign_key "bank_evidence_batches", "families", on_delete: :cascade
  add_foreign_key "bank_evidence_batches", "users", column: "submitted_by_id", on_delete: :nullify
  add_foreign_key "bank_evidence_records", "bank_evidence_batches", column: "batch_id", on_delete: :cascade
  add_foreign_key "bank_evidence_records", "bank_evidence_sources", column: "source_id", on_delete: :cascade
  add_foreign_key "bank_evidence_records", "families", on_delete: :cascade
  add_foreign_key "bank_evidence_sources", "accounts", on_delete: :nullify
  add_foreign_key "bank_evidence_sources", "enable_banking_accounts", on_delete: :nullify
  add_foreign_key "bank_evidence_sources", "families", on_delete: :cascade
  add_foreign_key "bank_evidence_sources", "users", column: "owner_id", on_delete: :nullify
  add_foreign_key "budget_categories", "budgets", on_delete: :cascade
  add_foreign_key "budget_categories", "categories"
  add_foreign_key "budget_shares", "users", column: "owner_id"
  add_foreign_key "budget_shares", "users", column: "viewer_id"
  add_foreign_key "budgets", "families"
  add_foreign_key "budgets", "users", on_delete: :cascade
  add_foreign_key "categories", "families"
  add_foreign_key "debug_log_entries", "account_providers", on_delete: :nullify
  add_foreign_key "debug_log_entries", "accounts", on_delete: :nullify
  add_foreign_key "debug_log_entries", "families", on_delete: :nullify
  add_foreign_key "debug_log_entries", "users", on_delete: :nullify
  add_foreign_key "enable_banking_accounts", "enable_banking_items"
  add_foreign_key "enable_banking_items", "families"
  add_foreign_key "entries", "account_statements", column: "reconciled_by_statement_id", on_delete: :nullify
  add_foreign_key "entries", "accounts", on_delete: :cascade
  add_foreign_key "entries", "entries", column: "parent_entry_id", on_delete: :cascade
  add_foreign_key "entries", "imports"
  add_foreign_key "family_documents", "families"
  add_foreign_key "family_exports", "families"
  add_foreign_key "family_exports", "users", column: "requested_by_id", on_delete: :nullify
  add_foreign_key "family_merchant_associations", "families"
  add_foreign_key "family_merchant_associations", "merchants"
  add_foreign_key "goal_accounts", "accounts", on_delete: :restrict
  add_foreign_key "goal_accounts", "goals", on_delete: :cascade
  add_foreign_key "goal_pledges", "accounts", on_delete: :restrict
  add_foreign_key "goal_pledges", "goals", on_delete: :cascade
  add_foreign_key "goal_pledges", "transactions", column: "matched_transaction_id", on_delete: :nullify
  add_foreign_key "goals", "families", on_delete: :cascade
  add_foreign_key "google_drive_connections", "families", on_delete: :cascade
  add_foreign_key "google_drive_connections", "users", on_delete: :cascade
  add_foreign_key "google_drive_export_runs", "google_drive_export_schedules", on_delete: :cascade
  add_foreign_key "google_drive_export_runs", "google_drive_export_targets", on_delete: :nullify
  add_foreign_key "google_drive_export_schedules", "families", on_delete: :cascade
  add_foreign_key "google_drive_export_schedules", "google_drive_connections", on_delete: :cascade
  add_foreign_key "google_drive_export_schedules", "users", on_delete: :cascade
  add_foreign_key "google_drive_export_targets", "google_drive_export_schedules", on_delete: :cascade
  add_foreign_key "google_drive_oauth_configurations", "families", on_delete: :cascade
  add_foreign_key "google_drive_oauth_configurations", "users", on_delete: :cascade
  add_foreign_key "holdings", "account_providers"
  add_foreign_key "holdings", "accounts", on_delete: :cascade
  add_foreign_key "holdings", "securities"
  add_foreign_key "holdings", "securities", column: "provider_security_id"
  add_foreign_key "household_contributions", "accounts", on_delete: :cascade
  add_foreign_key "household_contributions", "transactions", column: "funded_transaction_id", on_delete: :nullify
  add_foreign_key "household_contributions", "transactions", column: "inflow_transaction_id", on_delete: :cascade
  add_foreign_key "household_contributions", "users", column: "contributor_id", on_delete: :cascade
  add_foreign_key "household_members", "accounts", on_delete: :cascade
  add_foreign_key "household_members", "users", on_delete: :cascade
  add_foreign_key "impersonation_session_logs", "impersonation_sessions"
  add_foreign_key "impersonation_sessions", "users", column: "impersonated_id"
  add_foreign_key "impersonation_sessions", "users", column: "impersonator_id"
  add_foreign_key "import_rows", "imports"
  add_foreign_key "import_sessions", "families"
  add_foreign_key "import_source_mappings", "families"
  add_foreign_key "import_source_mappings", "import_sessions", column: ["import_session_id", "family_id"], primary_key: ["id", "family_id"], name: "fk_import_source_mappings_session_family", on_delete: :cascade
  add_foreign_key "imports", "account_statements", on_delete: :nullify
  add_foreign_key "imports", "families"
  add_foreign_key "imports", "import_sessions", column: ["import_session_id", "family_id"], primary_key: ["id", "family_id"], name: "fk_imports_session_family", on_delete: :cascade
  add_foreign_key "insights", "families"
  add_foreign_key "invitations", "families"
  add_foreign_key "invitations", "users", column: "inviter_id"
  add_foreign_key "knowledge_entries", "accounts", on_delete: :cascade
  add_foreign_key "knowledge_entries", "families", on_delete: :cascade
  add_foreign_key "knowledge_entries", "users", on_delete: :cascade
  add_foreign_key "loan_prepayments", "entries", on_delete: :nullify
  add_foreign_key "loan_prepayments", "loans", on_delete: :cascade
  add_foreign_key "loan_rate_bonuses", "loans", on_delete: :cascade
  add_foreign_key "loan_rate_periods", "loans", on_delete: :cascade
  add_foreign_key "loan_rate_revisions", "loans", on_delete: :cascade
  add_foreign_key "mcp_change_sets", "families"
  add_foreign_key "mcp_change_sets", "users"
  add_foreign_key "merchant_customizations", "families"
  add_foreign_key "merchant_customizations", "merchants"
  add_foreign_key "merchants", "families"
  add_foreign_key "mobile_devices", "users"
  add_foreign_key "notification_deliveries", "rules", on_delete: :cascade
  add_foreign_key "notification_deliveries", "transactions", on_delete: :cascade
  add_foreign_key "oauth_access_grants", "oauth_applications", column: "application_id"
  add_foreign_key "oauth_access_tokens", "oauth_applications", column: "application_id"
  add_foreign_key "oidc_identities", "users"
  add_foreign_key "rejected_transfers", "transactions", column: "inflow_transaction_id", on_delete: :cascade
  add_foreign_key "rejected_transfers", "transactions", column: "outflow_transaction_id", on_delete: :cascade
  add_foreign_key "rule_actions", "rules"
  add_foreign_key "rule_conditions", "rule_conditions", column: "parent_id"
  add_foreign_key "rule_conditions", "rules"
  add_foreign_key "rule_runs", "rules"
  add_foreign_key "rules", "families"
  add_foreign_key "scheduled_payment_entries", "entries"
  add_foreign_key "scheduled_payment_entries", "entries", column: "transfer_entry_id"
  add_foreign_key "scheduled_payment_entries", "scheduled_payments"
  add_foreign_key "scheduled_payments", "accounts"
  add_foreign_key "scheduled_payments", "accounts", column: "target_account_id"
  add_foreign_key "scheduled_payments", "categories"
  add_foreign_key "scheduled_payments", "families"
  add_foreign_key "scheduled_payments", "loans", on_delete: :nullify
  add_foreign_key "scheduled_payments", "merchants"
  add_foreign_key "security_prices", "securities"
  add_foreign_key "sessions", "impersonation_sessions", column: "active_impersonator_session_id", on_delete: :nullify
  add_foreign_key "sessions", "users"
  add_foreign_key "sso_audit_logs", "users"
  add_foreign_key "syncs", "syncs", column: "parent_id"
  add_foreign_key "taggings", "tags"
  add_foreign_key "tags", "users"
  add_foreign_key "imports", "users"
  add_foreign_key "tags", "families"
  add_foreign_key "trades", "securities"
  add_foreign_key "transactions", "categories", on_delete: :nullify
  add_foreign_key "transactions", "merchants"
  add_foreign_key "transactions", "transfers"
  add_foreign_key "transfers", "transactions", column: "inflow_transaction_id", on_delete: :cascade
  add_foreign_key "transfers", "transactions", column: "outflow_transaction_id", on_delete: :cascade
  add_foreign_key "users", "accounts", column: "default_account_id", on_delete: :nullify
  add_foreign_key "users", "families"
  add_foreign_key "webauthn_credentials", "users"
end
