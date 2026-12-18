# Enable Banking authorizations the bank still reports as pending (PDNG) are
# kept as provisional evidence. Each complete sync replaces them: a pending
# record the bank no longer lists as pending (booked or cancelled) is deleted.
class AddPendingToBankEvidenceRecords < ActiveRecord::Migration[8.1]
  def change
    add_column :bank_evidence_records, :pending, :boolean, null: false, default: false
    add_index :bank_evidence_records, :source_id, where: "pending", name: "index_bank_evidence_records_pending_by_source"
  end
end
