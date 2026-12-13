class EnableBankingItem::Syncer
  include SyncStats::Collector

  attr_reader :enable_banking_item

  def initialize(enable_banking_item)
    @enable_banking_item = enable_banking_item
  end

  def perform_sync(sync)
    overlapping_sync_ids = enable_banking_item.syncs.syncing.visible.where.not(id: sync.id).pluck(:id)

    result = enable_banking_item.import_latest_enable_banking_data(window_start_date: sync.window_start_date, sync: sync)
    total_accounts = enable_banking_item.total_accounts_count
    linked_accounts = enable_banking_item.linked_accounts_count
    unlinked_accounts = total_accounts - linked_accounts
    outcome = if !result[:success] && result[:account_results].none? { |account| account[:outcome] != "failed" }
      "failed"
    elsif !result[:success] || result[:balances_failed].positive?
      "partial"
    else
      "completed"
    end

    sync.update!(
      sync_stats: (sync.sync_stats || {}).merge(
        result.except(:success, :error).deep_stringify_keys,
        "outcome" => outcome,
        "overlapping_sync_ids" => overlapping_sync_ids,
        "total_accounts" => total_accounts,
        "linked_accounts" => linked_accounts,
        "unlinked_accounts" => unlinked_accounts
      )
    )

    raise Sync::Error, result[:error].presence || "Enable Banking import failed" unless result[:success]

    enable_banking_item.update!(pending_account_setup: total_accounts.positive? && linked_accounts.zero?)
    warnings = if result[:balances_failed].positive?
      [ { message: "#{result[:balances_failed]} bank balance observations unavailable", category: "balance_unavailable" } ]
    end
    collect_health_stats(sync, errors: warnings)
  rescue => e
    collect_health_stats(sync, errors: [ { message: e.message, category: "sync_error" } ])
    raise
  end

  def perform_post_sync
    # no-op: Enable Banking only feeds bank evidence and never triggers ledger recalculations
  end
end
