# A review point: the state of an account's movements right after a sync or an
# audit, kept so an agent can later see exactly what the user corrected
# (names, categories, tags, amounts, groupings, deletions and additions) and
# learn reusable conventions from it. It records no decisions and is not a
# consolidation: it says nothing about whether the account is correct.
class Account::ReviewPoint < ApplicationRecord
  self.table_name = "account_review_points"

  CHANNELS = %w[web api mcp system].freeze
  DEFAULT_WINDOW = 90.days
  MAX_WINDOW_DAYS = 731

  belongs_to :account
  belongs_to :created_by, class_name: "User", optional: true

  validates :window_start, :window_end, presence: true
  validates :channel, inclusion: { in: CHANNELS }
  validates :notes, length: { maximum: 2000 }
  validate :window_is_bounded

  scope :newest_first, -> { order(created_at: :desc, id: :desc) }
  scope :active, -> { where(superseded_at: nil) }
  # Superseded with corrections nobody has learned from yet.
  scope :pending_review, -> { where.not(superseded_at: nil).where(reviewed_at: nil) }

  # Without a start date the window begins after the latest consolidation, or
  # DEFAULT_WINDOW ago, whichever is later.
  #
  # The new point supersedes the open one, whose corrections are kept (see
  # #supersede!) until an agent reports them reviewed (corrections_reviewed).
  # baseline is the curation state an applying MCP proposal recorded before
  # its first operation, so its own changes are never taken for the user's.
  def self.capture!(account:, created_by:, channel:, start_date: nil, notes: nil, corrections_reviewed: false, baseline: nil)
    account.with_lock do
      now = Time.current
      account.review_points.active.each { |point| point.supersede!(rows: point.rows_before(baseline), viewer: created_by, at: now) }
      account.review_points.pending_review.update_all(reviewed_at: now, updated_at: now) if corrections_reviewed

      window_end = Date.current
      start_date ||= [ account.consolidations.maximum(:as_of)&.next_day, window_end - DEFAULT_WINDOW ].compact.max
      rows = Account::CurationSnapshot.rows(account, from: start_date, to: window_end)
      account.review_points.create!(window_start: start_date, window_end: window_end, snapshot: rows, entries_count: rows.size,
        notes: notes, created_by: created_by, channel: channel)
    end
  end

  # Movements dated after the window end (created later) count as added. A
  # superseded point compares with the ledger as it stood when superseded.
  def changes(viewer:, limit: nil)
    return Account::CurationSnapshot.no_changes if superseded? && corrections_count&.zero?

    current = corrections_snapshot if superseded?
    Account::CurationSnapshot.new(account: account, rows: snapshot, from: window_start, to: comparison_end, viewer: viewer, current_rows: current)
      .changes(limit: limit)
  end

  def superseded?
    superseded_at.present?
  end

  def corrections_status
    if !superseded? then "open"
    elsif reviewed_at then "reviewed"
    else "pending_review"
    end
  end

  # The ledger of this point's window as it stood before an applying
  # proposal's first operation, or now when no proposal is applying. A point
  # captured during that application only differs by the proposal's own work.
  def rows_before(baseline)
    return live_rows unless baseline

    since = Time.zone.parse(baseline.fetch("since"))
    return snapshot if created_at >= since

    baseline.fetch("rows", {}).fetch(account_id) { snapshot }
  end

  def live_rows
    Account::CurationSnapshot.rows(account, from: window_start, to: comparison_end)
  end

  # Whether the account's movements still match the point exactly.
  def unchanged?
    Account::CurationSnapshot.digest(live_rows) == Account::CurationSnapshot.digest(snapshot)
  end

  # Keeps the corrections made since this point: the ledger as it stands at
  # `at`, unless nothing changed, in which case there is nothing to learn.
  def supersede!(rows:, viewer:, at:)
    count = Account::CurationSnapshot.new(account: account, rows: snapshot, from: window_start, to: comparison_end, viewer: viewer, current_rows: rows)
      .changes(limit: 0).values_at(:modified_count, :deleted_count, :added_count).sum
    update!(superseded_at: at, corrections_count: count, corrections_snapshot: count.zero? ? nil : rows, reviewed_at: count.zero? ? at : nil)
  end

  private
    def comparison_end
      [ window_end, (superseded_at || Time.current).to_date ].max
    end

    def window_is_bounded
      return unless window_start && window_end

      errors.add(:window_start, :invalid) if window_start > window_end || (window_end - window_start).to_i > MAX_WINDOW_DAYS
    end
end
