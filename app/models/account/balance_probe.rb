# Relay's own end-of-day balance of an account on a date, recalculated with
# the native engine (Account::Recalculator: anchors, reconciliations, reverse
# or forward history, holdings, loan interest) inside a savepoint that is
# always rolled back. Nothing persists and no job is enqueued: application
# jobs enqueue after commit. The arithmetic is BigDecimal throughout.
class Account::BalanceProbe
  Reading = Data.define(:account_id, :date, :balance, :currency, :strategy, :error)

  # Call inside an open transaction when the measurement must see uncommitted
  # changes (a simulation); otherwise it opens and rolls back its own.
  def self.read(account_ids, dates:, default_date: Date.current)
    readings = {}
    ActiveRecord::Base.transaction(requires_new: true) do
      Account.where(id: account_ids).find_each do |account|
        readings[account.id] = measure(account, dates.fetch(account.id, default_date))
      end
      raise ActiveRecord::Rollback
    end
    readings
  end

  def self.measure(account, date)
    strategy = account.reverse_balance_history? ? "reverse" : "forward"
    ActiveRecord::Base.transaction(requires_new: true) do
      Account::Recalculator.new(account).recalculate
    end
    balance = Balance.where(account_id: account.id, currency: account.currency).where("date <= ?", date)
      .order(date: :desc).pick(:end_balance)
    Reading.new(account_id: account.id, date: date, balance: (balance || 0).to_d, currency: account.currency, strategy: strategy, error: nil)
  rescue Money::ConversionError, Security::MissingPriceError => error
    Reading.new(account_id: account.id, date: date, balance: nil, currency: account.currency, strategy: strategy, error: error.message)
  end
end
