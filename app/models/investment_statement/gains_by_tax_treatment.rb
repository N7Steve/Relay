# Unrealized gains of the current holdings and realized gains of the period's
# sales, by the tax treatment of their account. Only treatments with some
# activity are included.
class InvestmentStatement::GainsByTaxTreatment
  TREATMENTS = %i[taxable tax_deferred tax_exempt tax_advantaged].freeze

  def initialize(statement, period:)
    @statement = statement
    @period = period
  end

  # @return [Hash{Symbol => Hash}] treatment => holdings, sell_trades,
  #   unrealized_gain, realized_gain, realized_gain_by_trade, total_gain
  def to_h
    TREATMENTS.each_with_object({}) do |treatment, hash|
      held = holdings_by_treatment.fetch(treatment, [])
      sold = trades_by_treatment.fetch(treatment, [])
      next if held.empty? && sold.empty?

      unrealized = held.sum { |holding| unrealized_gain(holding) }
      # Per-trade figures in family currency, so the lines under the card and
      # the card's own total are the same arithmetic.
      realized_by_trade = sold.each_with_object({}) do |trade, gains|
        gain = realized_gain(trade)
        gains[trade.id] = Money.new(gain, currency) if gain
      end
      realized = realized_by_trade.values.sum(Money.new(0, currency)).amount

      hash[treatment] = {
        holdings: held,
        sell_trades: sold,
        unrealized_gain: Money.new(unrealized, currency),
        realized_gain: Money.new(realized, currency),
        realized_gain_by_trade: realized_by_trade,
        total_gain: Money.new(unrealized + realized, currency)
      }
    end
  end

  private
    attr_reader :statement, :period

    def currency
      statement.family.currency
    end

    def holdings_by_treatment
      @holdings_by_treatment ||= current_holdings.group_by { |holding| holding.account.tax_treatment || :taxable }
    end

    def trades_by_treatment
      @trades_by_treatment ||= sell_trades.group_by { |trade| trade.entry.account.tax_treatment || :taxable }
    end

    # Account and accountable are read for the tax treatment.
    def current_holdings
      @current_holdings ||= statement.current_holdings.includes(account: :accountable).to_a
    end

    def sell_trades
      @sell_trades ||= begin
        trades = statement.family.trades
          .joins(entry: :account)
          .where(entries: { account_id: statement.investment_accounts.map(&:id), date: period.date_range })
          .merge(Account.data_visible)
          .merge(Account.included_in_reports)
          .where("trades.qty < 0")
          # A transfer out has the same negative quantity as a sale and would be
          # counted and listed as one. Nothing was sold, so it belongs in neither.
          .where(
            "trades.investment_activity_label IS NULL OR trades.investment_activity_label NOT IN (?)",
            Trade::INTERNAL_MOVEMENT_LABELS
          )
          .includes(:security, entry: { account: :accountable })
          .to_a

        # realized_gain_loss reads the position's holdings, and the proceeds
        # conversion its rates: one query each instead of one per sale.
        trades.each do |trade|
          trade.instance_variable_set(:@preloaded_holdings, holdings_by_account(trades)[trade.entry.account_id] || [])
        end
        Trade.preload_exchange_rates(trades)
        trades
      end
    end

    def holdings_by_account(trades)
      @holdings_by_account ||= Holding
        .where(account_id: trades.map { |trade| trade.entry.account_id }.uniq)
        .where("date <= ?", period.date_range.end)
        .order(date: :desc)
        .group_by(&:account_id)
    end

    # Holdings are marked to market, so they convert at today's rate.
    def unrealized_gain(holding)
      trend = holding.trend
      return 0 unless trend

      amount = numeric(trend.value)
      holding.currency == currency ? amount : amount * current_rates[holding.currency]
    end

    # A realized gain is locked at trade time, so it converts at its entry-date
    # rate, like InvestmentStatement::Totals on the same card. It arrives in the
    # currency the POSITION is held in, not the one the disposal was priced in:
    # Trade#realized_gain_loss converts the proceeds into the basis's currency.
    def realized_gain(trade)
      gain = trade.realized_gain_loss
      return if gain.nil?

      amount = numeric(gain.value)
      from = gain.value.currency.iso_code
      from == currency ? amount : amount * rates_by_trade_date.fetch(trade.entry.date)[from]
    end

    # Money keeps its source currency through `*`; unwrapped, sums and the final
    # Money are labelled in the family currency.
    def numeric(value)
      value.is_a?(Money) ? value.amount : value
    end

    def current_rates
      @current_rates ||= ExchangeRate.rates_for(foreign(current_holdings.map(&:currency)), to: currency, date: Date.current)
    end

    # The accounts' currencies, which a gain usually carries, the trades' own,
    # and the holdings', for a position carried in a third currency.
    def rates_by_trade_date
      @rates_by_trade_date ||= begin
        currencies = foreign(sell_trades.map(&:currency) + sell_trades.map { |trade| trade.entry.account.currency } +
          holdings_by_account(sell_trades).values.flatten.map(&:currency))
        sell_trades.map { |trade| trade.entry.date }.uniq.index_with do |date|
          ExchangeRate.rates_for(currencies, to: currency, date: date)
        end
      end
    end

    def foreign(currencies)
      currencies.compact.uniq - [ currency ]
    end
end
