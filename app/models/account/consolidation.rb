# A consolidation point: the user declares that an account is fully correct up
# to a date. Relay's balance at the end of that day (every movement dated on
# or before it, including those recorded for pending card holds, which Relay
# treats as money already committed) equals the declared balance, and the
# user has verified how those movements are named, classified and grouped.
#
# A consolidation never blocks editing. It keeps a snapshot of the movements
# it covers (since the previous consolidation) and reports when a later
# change touches them or moves the balance on its date. "Mathematically
# balanced" only means the balances match; "consolidated" is the user's word.
class Account::Consolidation < ApplicationRecord
  self.table_name = "account_consolidations"

  SOURCES = %w[manual statement bank_api screenshot bank_evidence other].freeze
  CHANNELS = %w[web api mcp system].freeze

  belongs_to :account
  belongs_to :created_by, class_name: "User", optional: true

  validates :as_of, :balance, :currency, presence: true
  validates :balance_source, inclusion: { in: SOURCES }
  validates :channel, inclusion: { in: CHANNELS }
  validates :notes, length: { maximum: 2000 }
  validate :as_of_not_in_future

  scope :chronological, -> { order(:as_of, :created_at, :id) }
  scope :newest_first, -> { order(as_of: :desc, created_at: :desc, id: :desc) }

  class BalanceMismatch < StandardError; end

  # Creates the point only when Relay's freshly recalculated balance on the
  # date equals the declared one, to the cent. The movements of the window
  # are captured in the same transaction.
  def self.declare!(account:, as_of:, balance:, created_by:, channel:, balance_source: "manual", notes: nil)
    account.with_lock do
      reading = Account::BalanceProbe.read([ account.id ], dates: { account.id => as_of }).fetch(account.id)
      raise BalanceMismatch, reading.error if reading.error
      difference = reading.balance - balance.to_d
      unless difference.zero?
        raise BalanceMismatch, "Relay's balance on #{as_of.iso8601} is #{reading.balance.to_s('F')} #{account.currency}, " \
          "#{difference.abs.to_s('F')} #{difference.positive? ? 'above' : 'below'} the declared balance. Consolidate once both match."
      end

      previous = account.consolidations.where("as_of < ?", as_of).newest_first.first
      window_start = previous && previous.as_of + 1
      rows = Account::CurationSnapshot.rows(account, from: window_start, to: as_of)
      account.consolidations.create!(as_of: as_of, balance: balance, currency: account.currency, balance_source: balance_source, notes: notes,
        window_start: window_start, snapshot: rows, entries_count: rows.size, created_by: created_by, channel: channel)
    end
  end

  # Status of every consolidation of an account, oldest first. A change in an
  # earlier window also affects every later point, which covers it.
  def self.statuses(account, viewer:, limit: 20)
    points = account.consolidations.chronological.to_a
    return [] if points.empty?

    balances = persisted_balances(account, points.map(&:as_of))
    earlier_changed = nil
    points.map do |point|
      changes = point.changes(viewer: viewer, limit: limit)
      current = balances[point.as_of]
      difference = current && (current - point.balance)
      own_changed = changes.values_at(:modified_count, :deleted_count, :added_count).sum.positive?
      status = if own_changed || difference&.nonzero? then "affected"
      elsif earlier_changed then "affected_by_earlier"
      else "intact"
      end
      earlier_changed ||= point if own_changed || difference&.nonzero?
      { consolidation: point, status: status, current_balance: current, balance_difference: difference, changes: changes,
        affected_by: status == "affected_by_earlier" ? earlier_changed : nil }
    end
  end

  # Balances as Relay last materialized them. While the account recalculates
  # they can lag behind a change; callers report the recalculation.
  def self.persisted_balances(account, dates)
    rows = Balance.where(account_id: account.id, currency: account.currency).where("date <= ?", dates.max).order(:date).pluck(:date, :end_balance)
    dates.index_with do |date|
      found = rows.reverse_each.find { |row_date, _| row_date <= date }
      found ? found.last.to_d : (rows.empty? ? nil : 0.to_d)
    end
  end

  def changes(viewer:, limit: nil)
    Account::CurationSnapshot.new(account: account, rows: snapshot, from: window_start, to: as_of, viewer: viewer).changes(limit: limit)
  end

  private
    def as_of_not_in_future
      errors.add(:as_of, :invalid) if as_of && as_of > Date.current
    end
end
