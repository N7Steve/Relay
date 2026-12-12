class EnableBankingItem::Syncer
  include SyncStats::Collector

  attr_reader :enable_banking_item

  def initialize(enable_banking_item)
    @enable_banking_item = enable_banking_item
  end

  def perform_sync(sync)
    # An expired/missing session is an expected state that needs user action, not a
    # hard failure. Mark the connection requires_update and finish the sync
    # gracefully so the UI surfaces the "Reconnect" CTA instead of a red sync error.
    unless enable_banking_item.session_valid?
      sync.update!(status_text: "Session expired - re-authorization required") if sync.respond_to?(:status_text)
      enable_banking_item.update!(status: :requires_update)
      collect_health_stats(sync, errors: nil)
      return
    end

    # Phase 1: Fetch data from Enable Banking API and ingest into BankEvidence
    sync.update!(status_text: "Syncing bank evidence from Enable Banking...") if sync.respond_to?(:status_text)
    import_result = enable_banking_item.import_latest_enable_banking_data(window_start_date: sync.window_start_date)

    unless import_result[:success]
      # A session-level auth failure detected mid-import flips the item to
      # requires_update — surface that as a graceful reconnect state, not a red
      # error. Transient/per-account failures leave status good and fall through
      # to a normal sync error that retries next time.
      if enable_banking_item.requires_update?
        sync.update!(status_text: "Re-authorization required") if sync.respond_to?(:status_text)
        collect_health_stats(sync, errors: nil)
        return
      end

      error_msg = import_result[:error]
      if error_msg.blank? && (import_result[:accounts_failed].to_i > 0 || import_result[:transactions_failed].to_i > 0)
        parts = []
        parts << "#{import_result[:accounts_failed]} #{'account'.pluralize(import_result[:accounts_failed])} failed" if import_result[:accounts_failed].to_i > 0
        parts << "#{import_result[:transactions_failed]} #{'transaction'.pluralize(import_result[:transactions_failed])} failed" if import_result[:transactions_failed].to_i > 0
        error_msg = parts.join(", ")
      end
      raise StandardError.new(error_msg.presence || "Import failed")
    end

    # Phase 2: Record evidence connection & ingestion stats (never touches Relay ledger accounts)
    total_accounts = enable_banking_item.total_accounts_count
    linked_accounts = enable_banking_item.linked_accounts_count
    unlinked_accounts = total_accounts - linked_accounts

    enable_banking_item.update!(pending_account_setup: total_accounts.positive? && linked_accounts.zero?)

    sync.sync_stats = (sync.sync_stats || {}).merge(
      "total_accounts" => total_accounts,
      "linked_accounts" => linked_accounts,
      "unlinked_accounts" => unlinked_accounts,
      "received_count" => import_result[:received_count].to_i,
      "inserted_count" => import_result[:inserted_count].to_i,
      "duplicate_count" => import_result[:duplicate_count].to_i,
      "differing_count" => import_result[:differing_count].to_i,
      "batches_created" => import_result[:batches_created].to_i
    )
    sync.save!

    collect_health_stats(sync, errors: nil)
  rescue => e
    collect_health_stats(sync, errors: [ { message: e.message, category: "sync_error" } ])
    raise
  end

  def perform_post_sync
    # no-op: Enable Banking only feeds bank evidence and never triggers ledger recalculations
  end
end
