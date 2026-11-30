require "sidekiq/api"

# Backs the super-admin background jobs console (/settings/background_jobs).
#
# Combines domain truth (in-flight Sync / Import / ImportSession / FamilyExport
# records across all families) with Sidekiq runtime truth (worker processes,
# queue depths, jobs currently executing) so an operator can tell a running
# job from one whose worker died and mark the latter as lost.
#
# Unlike BackgroundJobHealth this fails CLOSED: when Redis is unreachable,
# liveness is unknown and destructive actions are refused rather than the
# console pretending everything is healthy.
class BackgroundJobConsole
  OPERATIONS_LIMIT = 100

  # A record younger than this may belong to a job that is merely queued
  # behind a backlog or between Sidekiq heartbeats — refuse to touch it.
  STUCK_AFTER = 30.minutes

  # Upper bound on queue/retry/schedule entries scanned for record
  # references. Past this the backlog is inspected only partially, so
  # liveness is unknowable and cancellation fails closed (like redis_error?).
  QUEUE_SCAN_LIMIT = 5_000

  Stats = Struct.new(:processes, :busy, :enqueued, :retry_size, :dead_size, :scheduled_size, :queues, keyword_init: true)

  attr_reader :stats

  def initialize
    @redis_error = false
    @queue_scan_truncated = false
    @running_global_ids = Set.new
    @queued_global_ids = Set.new
    @stats = nil
    load_runtime_state
  end

  def redis_error?
    @redis_error
  end

  def queue_scan_truncated?
    @queue_scan_truncated
  end

  # In-flight operations across ALL families, newest activity first. This is
  # deliberately instance-global — the console is super-admin only.
  def operations
    @operations ||= [
      Sync.incomplete.includes(:syncable).order(updated_at: :desc).limit(OPERATIONS_LIMIT).to_a,
      Import.where(status: [ :importing, :reverting ]).includes(:family).order(updated_at: :desc).limit(OPERATIONS_LIMIT).to_a,
      ImportSession.where(status: :importing).includes(:family).order(updated_at: :desc).limit(OPERATIONS_LIMIT).to_a,
      FamilyExport.where(status: [ :pending, :processing ]).includes(:family).order(updated_at: :desc).limit(OPERATIONS_LIMIT).to_a
    ].flatten.sort_by(&:updated_at).reverse
  end

  # A record's job is visibly executing right now (its GlobalID appears in a
  # worker's payload). False also means "unknown" when redis_error? is set —
  # callers must check that first for destructive decisions.
  def running?(record)
    @running_global_ids.include?(record.to_global_id.to_s)
  end

  # A job referencing this record is sitting in a queue, the retry set, or
  # the scheduled set. Such a job WILL run later — most of the affected job
  # classes don't abort just because an operator flipped the record's status,
  # so terminalizing now would invite duplicate/conflicting work when it
  # finally executes.
  def enqueued?(record)
    @queued_global_ids.include?(record.to_global_id.to_s)
  end

  # Safe to force-terminalize: liveness is knowable (Redis reachable, backlog
  # scan complete), no job referencing the record is executing or waiting to
  # execute, the record has been idle past the stuck window, and (for syncs)
  # no children are still in flight — a parent Sync legitimately has no live
  # job of its own while its children run.
  def cancellable?(record)
    return false if redis_error?
    return false if queue_scan_truncated?
    return false if running?(record)
    return false if enqueued?(record)
    return false if record.updated_at > STUCK_AFTER.ago
    return false if record.is_a?(Sync) && record.children.incomplete.exists?

    true
  end

  def self.family_for(record)
    if record.is_a?(Sync)
      syncable = record.syncable
      syncable.is_a?(Family) ? syncable : syncable&.family
    else
      record.family
    end
  end

  # Record types an operator may mark as lost.
  def self.cancellable_base_types
    [ Sync, Import, ImportSession, FamilyExport ]
  end

  # Resolves record_type without reflecting on request input: the id is looked
  # up in each cancellable base table and the claimed type must match the
  # found record's class (or its base class), so STI subclass names work too.
  def self.find_operation!(record_type, id)
    claimed_type = record_type.to_s

    cancellable_base_types.each do |base|
      record = base.find_by(id: id)
      return record if record && [ record.class.name, base.name ].include?(claimed_type)
    end

    raise ActiveRecord::RecordNotFound, "Unknown record type"
  end

  # Marks a lost operation as terminal. The state shown to the operator is not
  # trusted: with_lock re-reads the record, so a job finishing between render
  # and click cannot be clobbered, and the stuck window is checked again inside
  # the lock (cancellable? read Sidekiq liveness outside the transaction).
  # Returns false when the operation is not, or no longer, cancellable.
  def cancel!(record, actor:, error_message:, source: self.class.name)
    cancellable?(record) && record.with_lock do
      next false unless cancellable_status?(record) && record.updated_at <= STUCK_AFTER.ago

      prior_status = record.status
      apply_cancel!(record, error_message)
      DebugLogEntry.capture(
        category: "background_jobs",
        level: "warn",
        message: "#{record.class.name} #{record.id} marked as lost from the background jobs console (was #{prior_status})",
        source: source,
        family: self.class.family_for(record),
        metadata: {
          record_type: record.class.name,
          record_id: record.id,
          previous_status: prior_status,
          new_status: record.status,
          actor_user_id: actor.id
        }
      )
      true
    end
  end

  private
    def cancellable_status?(record)
      case record
      when Sync then record.in_progress?
      when Import then record.importing? || record.reverting?
      when ImportSession then record.importing?
      when FamilyExport then record.pending? || record.processing?
      end
    end

    # error_message is user-facing: it surfaces as the failed operation's error in the family UI.
    def apply_cancel!(record, error_message)
      case record
      when Sync
        record.mark_stale!
      when PdfImport
        # A stuck revert may have half-deleted entries — pending would present
        # the import as publishable again, so it takes the revert_failed retry
        # path; a stuck import releases its AI-processing claim instead.
        if record.reverting?
          record.update!(status: :revert_failed, error: error_message)
        else
          record.update!(status: :pending)
        end
      when Import
        record.update!(status: record.reverting? ? :revert_failed : :failed, error: error_message)
      when ImportSession
        record.update!(status: :failed, error_details: { "code" => "cancelled_by_admin", "message" => error_message })
      when FamilyExport
        record.update!(status: :failed)
      end
    end

    def load_runtime_state
      processes = Sidekiq::ProcessSet.new
      sidekiq_stats = Sidekiq::Stats.new

      @stats = Stats.new(
        processes: processes.size,
        busy: processes.sum { |process| process["busy"].to_i },
        enqueued: sidekiq_stats.enqueued,
        retry_size: sidekiq_stats.retry_size,
        dead_size: sidekiq_stats.dead_size,
        scheduled_size: sidekiq_stats.scheduled_size,
        queues: Sidekiq::Queue.all.map { |queue| { name: queue.name, size: queue.size, latency: queue.latency.round(1) } }
      )

      @running_global_ids = collect_running_global_ids
      @queued_global_ids = collect_queued_global_ids
    rescue => e
      Rails.logger.warn("BackgroundJobConsole: Sidekiq state unavailable: #{e.class}: #{e.message}")
      @redis_error = true
      @stats = nil
      @running_global_ids = Set.new
      @queued_global_ids = Set.new
    end

    # All jobs are ActiveJob-wrapped, so record references appear in worker
    # payloads as serialized GlobalIDs ({"_aj_globalid" => "gid://..."}).
    def collect_running_global_ids
      ids = Set.new

      Sidekiq::Workers.new.each do |_process_id, _thread_id, work|
        payload = work.respond_to?(:payload) ? work.payload : work["payload"]
        payload = JSON.parse(payload) if payload.is_a?(String)
        collect_global_ids(payload, ids)
      rescue JSON::ParserError
        next
      end

      ids
    end

    # Record references in jobs that are waiting to run: queue backlogs, the
    # retry set, and the scheduled set. Bounded by QUEUE_SCAN_LIMIT — on a
    # truncated scan, cancellation fails closed via queue_scan_truncated?.
    def collect_queued_global_ids
      ids = Set.new
      scanned = 0

      each_waiting_job do |item|
        scanned += 1
        if scanned > QUEUE_SCAN_LIMIT
          @queue_scan_truncated = true
          break
        end
        collect_global_ids(item, ids)
      end

      ids
    end

    def each_waiting_job(&block)
      Sidekiq::Queue.all.each do |queue|
        queue.each { |job| yield job.item }
      end
      Sidekiq::RetrySet.new.each { |job| yield job.item }
      Sidekiq::ScheduledSet.new.each { |job| yield job.item }
    end

    def collect_global_ids(node, ids)
      case node
      when Hash
        node.each do |key, value|
          if key == "_aj_globalid" && value.is_a?(String)
            ids << value
          else
            collect_global_ids(value, ids)
          end
        end
      when Array
        node.each { |value| collect_global_ids(value, ids) }
      end
    end
end
