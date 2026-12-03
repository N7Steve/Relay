# Every `transaction.entry`, `includes(:entry)` and report join looks an entry
# up by its entryable; with only the type indexed, Postgres scanned every
# entry of that type. The composite index also serves type-only lookups.
class AddEntryableIndexToEntries < ActiveRecord::Migration[8.1]
  disable_ddl_transaction!

  def change
    add_index :entries, [ :entryable_type, :entryable_id ], name: "index_entries_on_entryable",
      algorithm: :concurrently, if_not_exists: true
    remove_index :entries, :entryable_type, name: "index_entries_on_entryable_type",
      algorithm: :concurrently, if_exists: true
  end
end
