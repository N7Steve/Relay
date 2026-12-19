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

  # Without a start date the window begins after the latest consolidation, or
  # DEFAULT_WINDOW ago, whichever is later.
  def self.capture!(account:, created_by:, channel:, start_date: nil, notes: nil)
    window_end = Date.current
    start_date ||= [ account.consolidations.maximum(:as_of)&.next_day, window_end - DEFAULT_WINDOW ].compact.max
    rows = Account::CurationSnapshot.rows(account, from: start_date, to: window_end)
    account.review_points.create!(window_start: start_date, window_end: window_end, snapshot: rows, entries_count: rows.size,
      notes: notes, created_by: created_by, channel: channel)
  end

  # Movements dated after the window end (created later) count as added.
  def changes(viewer:, limit: nil)
    Account::CurationSnapshot.new(account: account, rows: snapshot, from: window_start, to: [ window_end, Date.current ].max, viewer: viewer)
      .changes(limit: limit)
  end

  private
    def window_is_bounded
      return unless window_start && window_end

      errors.add(:window_start, :invalid) if window_start > window_end || (window_end - window_start).to_i > MAX_WINDOW_DAYS
    end
end
