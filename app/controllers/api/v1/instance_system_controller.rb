# frozen_string_literal: true

# Instance diagnostics for super administrators in the Relay web app, like
# classic Admin::SystemHealthController, Settings::BackgroundJobsController and
# Settings::DebugsController: Sidekiq health, in-flight operations across
# every family (with "mark as lost") and the debug log with its filters.
# Browser session only.
class Api::V1::InstanceSystemController < Api::V1::BaseController
  DEBUG_FILTER_IDS = %i[family_id account_id user_id account_provider_id].freeze
  UUID = /\A[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/i

  before_action -> { authorize_scope!(:read) }, except: :cancel_operation
  before_action -> { authorize_scope!(:write) }, only: :cancel_operation
  before_action :require_web_session!
  before_action :require_super_admin!

  # Always fresh, like the classic page: an operator often checks right after
  # restarting the worker.
  def health
    SidekiqHealth.expire_cache!
    health = SidekiqHealth.new
    render_json({
      healthy: health.healthy?, reason: health.reason, processes_count: health.processes_count,
      last_heartbeat_at: health.last_heartbeat_at, max_queue_latency: health.max_queue_latency.round(1),
      enqueued_count: health.enqueued_count, failed_count: health.failed_count, processed_count: health.processed_count,
      retry_count: health.retry_count, heartbeat_timeout: SidekiqHealth::PROCESS_HEARTBEAT_TIMEOUT.to_i,
      latency_threshold: SidekiqHealth::LATENCY_THRESHOLD.to_i,
      queues: health.queue_breakdown.map { |name, size, latency| { name: name, size: size, latency: latency.round(1) } }
    })
  end

  def background_jobs
    console = BackgroundJobConsole.new
    stats = console.stats
    render_json({
      redis_error: console.redis_error? || stats.nil?, scan_complete: !console.queue_scan_truncated?,
      stats: stats && stats.to_h.except(:queues), queues: stats&.queues || [],
      operations: console.operations.map { |record| operation_json(record, console) }
    })
  end

  def cancel_operation
    record = BackgroundJobConsole.find_operation!(params[:record_type], params[:id])
    cancelled = BackgroundJobConsole.new.cancel!(record, actor: current_resource_owner,
      error_message: I18n.t("settings.background_jobs.cancel.cancelled_error"), source: self.class.name)
    return render_validation_error(I18n.t("settings.background_jobs.cancel.not_cancellable")) unless cancelled

    render_json({ id: record.id, status: record.reload.status })
  end

  def debug_logs
    filters = params.permit(:category, :level, :source, :provider_key, :start_date, :end_date, *DEBUG_FILTER_IDS)
    scope = DebugLogEntry.recent.with_category(filters[:category]).with_level(filters[:level])
      .with_source(filters[:source]).with_provider_key(filters[:provider_key])
    DEBUG_FILTER_IDS.each do |key|
      value = filters[key].to_s.strip
      scope = scope.where(key => value) if value.match?(UUID)
    end
    start_date, end_date = date(filters[:start_date]), date(filters[:end_date])
    scope = scope.where("created_at >= ?", start_date.beginning_of_day) if start_date
    scope = scope.where("created_at < ?", end_date.next_day.beginning_of_day) if end_date

    page, per_page = safe_page_param, safe_per_page_param
    total = scope.count
    render_json({
      data: scope.offset((page - 1) * per_page).limit(per_page).map do |entry|
        entry.attributes.slice("id", "created_at", "level", "category", "source", "message", "provider_key", "family_id", "account_id", "user_id", "account_provider_id", "metadata")
      end,
      pagination: { page: page, per_page: per_page, total_count: total, total_pages: (total.to_f / per_page).ceil },
      filters: {
        categories: DebugLogEntry.distinct.order(:category).pluck(:category), levels: DebugLogEntry::LEVELS,
        sources: DebugLogEntry.distinct.order(:source).pluck(:source),
        provider_keys: DebugLogEntry.where.not(provider_key: [ nil, "" ]).distinct.order(:provider_key).pluck(:provider_key)
      }
    })
  end

  private
    def require_super_admin!
      raise Api::Access::Forbidden, "Instance super administrator required" unless current_resource_owner.super_admin?
    end

    def date(value)
      Date.iso8601(value)
    rescue ArgumentError, TypeError
      nil
    end

    # liveness: running, unknown, queued, recent or stuck (same order as the classic console).
    def operation_json(record, console)
      liveness = if console.running?(record) then "running"
      elsif console.redis_error? then "unknown"
      elsif console.enqueued?(record) then "queued"
      elsif record.updated_at > BackgroundJobConsole::STUCK_AFTER.ago then "recent"
      else "stuck"
      end
      action = case record
      when Sync then "mark_stale"
      when PdfImport then "release_claim"
      else "mark_failed"
      end
      { id: record.id, record_type: record.class.base_class.name, type: record.class.name,
        syncable_type: record.is_a?(Sync) ? record.syncable_type : nil, family_name: BackgroundJobConsole.family_for(record)&.name,
        status: record.status, updated_at: record.updated_at, liveness: liveness, cancellable: console.cancellable?(record), action: action }
    end
end
