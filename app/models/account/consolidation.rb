# A consolidation: the user certifies that an account is fully correct up to a
# date. Relay's balance at the end of that day (every movement dated on or
# before it, including those recorded for pending card holds, which Relay
# treats as money already committed) equals the declared balance, and the user
# has verified how those movements are named, classified and grouped.
#
# Each consolidation certifies the whole history up to its date as it stands
# when declared, whatever happened to earlier ones. The latest declared is the
# account's reference: current until a relevant change touches a movement of
# its period (Account::CertifiedSnapshot), affected afterwards. Earlier ones
# are superseded: kept for audit, never evaluated again nor passed on.
#
# It never blocks editing. "Mathematically balanced" only means the balances
# match, and is reported apart; "consolidated" is the user's word.
class Account::Consolidation < ApplicationRecord
  self.table_name = "account_consolidations"

  SOURCES = %w[manual statement bank_api screenshot bank_evidence other].freeze
  CHANNELS = %w[web api mcp system].freeze
  # partial only describes a reference declared before 23 December 2026, when
  # each consolidation covered just the period since the previous one.
  STATUSES = %w[current affected superseded partial].freeze

  belongs_to :account
  belongs_to :created_by, class_name: "User", optional: true

  validates :as_of, :balance, :currency, presence: true
  validates :balance_source, inclusion: { in: SOURCES }
  validates :channel, inclusion: { in: CHANNELS }
  validates :notes, length: { maximum: 2000 }
  validate :as_of_not_in_future

  scope :latest_declared_first, -> { order(created_at: :desc, id: :desc) }
  scope :without_snapshot, -> { select(column_names - %w[snapshot]) }

  class Refused < StandardError; end
  class BalanceMismatch < Refused; end
  class AlreadyCovered < Refused; end

  # Certifies the account's whole history up to as_of, only when Relay's
  # freshly recalculated balance on that date equals the declared one, to the
  # cent. The movements are captured in the same transaction.
  def self.declare!(account:, as_of:, balance:, created_by:, channel:, balance_source: "manual", notes: nil)
    account.with_lock do
      reading = Account::BalanceProbe.read([ account.id ], dates: { account.id => as_of }).fetch(account.id)
      raise BalanceMismatch, reading.error if reading.error
      difference = reading.balance - balance.to_d
      unless difference.zero?
        raise BalanceMismatch, "Relay's balance on #{as_of.iso8601} is #{reading.balance.to_s('F')} #{account.currency}, " \
          "#{difference.abs.to_s('F')} #{difference.positive? ? 'above' : 'below'} the declared balance. Consolidate once both match."
      end

      # A shorter certification must not take the place of a valid longer one.
      reference = account.consolidations.latest_declared_first.first
      if reference && reference.as_of > as_of && reference.status(viewer: created_by) == "current"
        raise AlreadyCovered, "The account is already consolidated through #{reference.as_of.iso8601}, which covers #{as_of.iso8601}."
      end

      rows = Account::CertifiedSnapshot.rows(account, from: nil, to: as_of)
      account.consolidations.create!(as_of: as_of, balance: balance, currency: account.currency, balance_source: balance_source, notes: notes,
        snapshot: rows, entries_count: rows.size, created_by: created_by, channel: channel)
    end
  end

  # Every consolidation of an account, latest declared first, with its status.
  # Only the first one, the reference, is compared with the live ledger.
  #
  # A balance difference alone does not make it affected: no movement of its
  # period changed. It happens when the balance is recalculating, or anchored
  # today, so that later movements shift past balances.
  def self.assess(account, viewer:, limit: 20)
    reference = account.consolidations.latest_declared_first.first
    return [] unless reference

    points = [ reference ] + account.consolidations.latest_declared_first.without_snapshot.includes(:created_by).where.not(id: reference.id)
    balances = persisted_balances(account, points.map(&:as_of))
    points.map do |point|
      changes = point.changes(viewer: viewer, limit: limit) if point == reference
      current = balances[point.as_of]
      difference = current && (current - point.balance)
      { consolidation: point, status: changes ? point.status(viewer: viewer, changes: changes) : "superseded", current_balance: current,
        balance_difference: difference, balanced: difference&.zero?, changes: changes }
    end
  end

  # The date each account's reference consolidation certifies its history
  # through, whether or not it has been affected since: { account_id => date }.
  def self.certified_dates(account_ids)
    where(account_id: account_ids).select("DISTINCT ON (account_id) account_id, as_of, window_start").order(:account_id, created_at: :desc, id: :desc)
      .reject(&:partial?).to_h { |point| [ point.account_id, point.as_of ] }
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

  # Declared before consolidations covered the whole history: its snapshot
  # only holds the movements since window_start, so it certifies no more.
  def partial?
    window_start.present?
  end

  # The status of this consolidation as the account's reference.
  def status(viewer:, changes: self.changes(viewer: viewer, limit: 0))
    return "partial" if partial?

    changes.values_at(:modified_count, :deleted_count, :added_count).sum.zero? ? "current" : "affected"
  end

  def changes(viewer:, limit: nil)
    Account::CertifiedSnapshot.new(account: account, rows: snapshot, from: window_start, to: as_of, viewer: viewer).changes(limit: limit)
  end

  private
    def as_of_not_in_future
      errors.add(:as_of, :invalid) if as_of && as_of > Date.current
    end
end
