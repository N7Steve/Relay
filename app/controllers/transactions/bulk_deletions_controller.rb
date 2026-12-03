class Transactions::BulkDeletionsController < ApplicationController
  def create
    # Exclude split children from bulk delete - they must be deleted via unsplit on parent
    # Only allow deletion from accounts where user has owner or full_control permission
    writable_account_ids = writable_accounts.pluck(:id)
    requested_entry_ids = Array(bulk_delete_params[:entry_ids])
    protected_entry_ids = protected_entry_ids_among(with_transfer_legs(requested_entry_ids))

    entries_scope = Current.family.entries
                      .where(account_id: writable_account_ids)
                      .where(parent_entry_id: nil)
                      .where.not(id: protected_entry_ids)

    selected_entries = entries_scope.where(id: requested_entry_ids).includes(:entryable)
    transfers = selected_entries.filter_map { |entry| entry.transaction&.transfer }.uniq.select do |transfer|
      transfer_entries = [ transfer.outflow_transaction.entry, transfer.inflow_transaction.entry ]
      transfer_entries.all? { |entry| writable_account_ids.include?(entry.account_id) } &&
        transfer_entries.none? { |entry| protected_entry_ids.include?(entry.id) }
    end

    affected_accounts = transfers.flat_map { |transfer| [ transfer.from_account, transfer.to_account ] }
    destroyed_entries = []
    Transfer.transaction do
      destroyed_entries = entries_scope
        .excluding_transfer_transactions
        .destroy_by(id: requested_entry_ids)
      transfers.each do |transfer|
        transfer_entries = [ transfer.outflow_transaction.entry, transfer.inflow_transaction.entry ]
        transfer.destroy!
        transfer_entries.each(&:destroy!)
      end
    end

    (affected_accounts + destroyed_entries.map(&:account)).compact.uniq.each(&:sync_later)
    destroyed_count = destroyed_entries.count + transfers.count
    redirect_back_or_to transactions_url, notice: "#{destroyed_count} transaction#{destroyed_count == 1 ? "" : "s"} deleted"
  end

  private
    def bulk_delete_params
      params.require(:bulk_delete).permit(entry_ids: [])
    end

    # The requested entries plus both legs of any transfer they belong to: a
    # transfer is deleted whole, so its other leg's protection counts too.
    def with_transfer_legs(entry_ids)
      transaction_ids = Current.family.entries.where(id: entry_ids, entryable_type: "Transaction").select(:entryable_id)
      leg_transaction_ids = Transfer.where(inflow_transaction_id: transaction_ids)
        .or(Transfer.where(outflow_transaction_id: transaction_ids))
        .pluck(:inflow_transaction_id, :outflow_transaction_id).flatten
      entry_ids + Entry.where(entryable_type: "Transaction", entryable_id: leg_transaction_ids).pluck(:id)
    end

    # Entries among `entry_ids` that bulk deletion leaves alone: those linked
    # to scheduled payments (deleted from Agenda) and the movements a
    # contract-managed loan wrote itself, its interest and its prepayments
    # (Entry::LoanContractGuard).
    def protected_entry_ids_among(entry_ids)
      ids = ScheduledPaymentEntry.where(entry_id: entry_ids).or(ScheduledPaymentEntry.where(transfer_entry_id: entry_ids))
        .pluck(:entry_id, :transfer_entry_id).flatten.compact
      ids += Current.family.entries.where(id: entry_ids, source: Loan::InterestLedger::SOURCE).pluck(:id)
      ids += Loan::Prepayment.where(entry_id: entry_ids).pluck(:entry_id)
      ids.to_set
    end

    def writable_accounts
      Current.family.accounts.writable_by(Current.user)
    end
end
