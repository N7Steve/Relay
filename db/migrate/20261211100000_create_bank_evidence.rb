# Bank evidence: original bank movements kept as factual history, independent
# of Relay's ledger. A source may be linked to an account; deleting or
# unlinking the account keeps the evidence. Nothing here references entries.
class CreateBankEvidence < ActiveRecord::Migration[8.1]
  def change
    create_table :bank_evidence_sources, id: :uuid do |t|
      t.references :family, type: :uuid, null: false, foreign_key: { on_delete: :cascade }
      t.references :account, type: :uuid, foreign_key: { on_delete: :nullify }, index: { unique: true }
      t.references :owner, type: :uuid, foreign_key: { to_table: :users, on_delete: :nullify }
      t.string :name, null: false
      t.string :institution_name
      t.string :account_identifier
      t.string :currency, null: false
      t.boolean :archived, null: false, default: false
      t.datetime :last_ingested_at
      t.timestamps
    end

    create_table :bank_evidence_batches, id: :uuid do |t|
      t.references :family, type: :uuid, null: false, foreign_key: { on_delete: :cascade }
      t.references :source, type: :uuid, null: false, foreign_key: { to_table: :bank_evidence_sources, on_delete: :cascade }
      t.references :submitted_by, type: :uuid, foreign_key: { to_table: :users, on_delete: :nullify }
      t.string :channel, null: false
      t.string :credential_label
      t.string :origin
      t.date :period_start
      t.date :period_end
      t.date :first_booked_on
      t.date :last_booked_on
      t.decimal :balance_amount, precision: 19, scale: 4
      t.date :balance_date
      t.integer :received_count, null: false, default: 0
      t.integer :inserted_count, null: false, default: 0
      t.integer :duplicate_count, null: false, default: 0
      t.integer :differing_count, null: false, default: 0
      t.string :payload_sha256, null: false
      t.timestamps
    end
    add_index :bank_evidence_batches, %i[source_id created_at]
    add_check_constraint :bank_evidence_batches, "channel IN ('web', 'api', 'mcp', 'system')", name: "bank_evidence_batches_channel"

    create_table :bank_evidence_records, id: :uuid do |t|
      t.references :family, type: :uuid, null: false, foreign_key: { on_delete: :cascade }, index: false
      t.references :source, type: :uuid, null: false, foreign_key: { to_table: :bank_evidence_sources, on_delete: :cascade }, index: false
      t.references :batch, type: :uuid, null: false, foreign_key: { to_table: :bank_evidence_batches, on_delete: :cascade }
      t.date :booked_on, null: false
      t.date :value_date
      t.decimal :amount, precision: 19, scale: 4, null: false
      t.string :direction, null: false
      t.string :currency, null: false
      t.text :description
      t.string :counterparty_name
      t.string :counterparty_account
      t.text :remittance_information
      t.string :bank_reference
      t.string :bank_transaction_code
      t.string :merchant_category_code
      t.decimal :balance_after, precision: 19, scale: 4
      t.decimal :original_amount, precision: 19, scale: 4
      t.string :original_currency
      t.decimal :exchange_rate, precision: 24, scale: 10
      # The payload exactly as received (canonical JSON text), so its digest stays verifiable.
      t.text :raw_payload
      t.string :identity_key, null: false
      t.string :content_digest, null: false
      t.timestamps
    end
    add_index :bank_evidence_records, %i[source_id identity_key], unique: true
    add_index :bank_evidence_records, %i[source_id booked_on]
    add_index :bank_evidence_records, %i[source_id amount]
    add_index :bank_evidence_records, %i[family_id booked_on]
    add_check_constraint :bank_evidence_records, "direction IN ('credit', 'debit')", name: "bank_evidence_records_direction"
    add_check_constraint :bank_evidence_records, "amount >= 0", name: "bank_evidence_records_amount_absolute"
  end
end
