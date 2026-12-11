class IndexBankEvidenceHistory < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  TABLE = :bank_evidence_records
  SEARCH_TEXT = <<~SQL.squish.freeze
    COALESCE(description || ' ', '') || COALESCE(counterparty_name || ' ', '') ||
    COALESCE(remittance_information || ' ', '') || COALESCE(bank_reference || ' ', '') ||
    COALESCE(counterparty_account, '')
  SQL

  def up
    enable_extension "pg_trgm"
    add_history_index "(#{SEARCH_TEXT}) gin_trgm_ops", name: "index_bank_evidence_records_on_search_text", using: :gin
    add_history_index %i[source_id content_digest], name: "index_bank_evidence_records_on_source_id_and_content_digest"
    %i[source_id family_id].each do |column|
      add_history_index [ column, :booked_on, :created_at, :id ], name: "index_bank_evidence_records_on_#{column}_chronology"
      remove_index TABLE, [ column, :booked_on ], algorithm: :concurrently, if_exists: true
    end
  end

  def down
    %i[source_id family_id].each do |column|
      add_history_index [ column, :booked_on ], name: "index_bank_evidence_records_on_#{column}_and_booked_on"
      remove_index TABLE, name: "index_bank_evidence_records_on_#{column}_chronology",
        algorithm: :concurrently, if_exists: true
    end
    remove_index TABLE, %i[source_id content_digest], algorithm: :concurrently, if_exists: true
    remove_index TABLE, name: "index_bank_evidence_records_on_search_text", algorithm: :concurrently, if_exists: true
  end

  private
    def add_history_index(columns, name:, **options)
      # An interrupted concurrent build may leave an unusable index with this name.
      if index_exists?(TABLE, name: name, valid: false)
        remove_index TABLE, name: name, algorithm: :concurrently
      end
      add_index TABLE, columns, name: name, algorithm: :concurrently, if_not_exists: true, **options
    end
end
