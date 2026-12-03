class Loan
  # Shared per-period amortisation math. Kept in one place so a rounding or
  # edge-case fix only has to be made once: the contracted schedule sizes
  # payments from the original balance over the original term, and a
  # re-amortisation part-way through sizes them from the balance then
  # outstanding over the periods still remaining. Two callers, one formula.
  module AmortizationMath
    module_function

    # The level payment that amortises `balance` to zero over
    # `remaining_payments` periods at `monthly_rate` -- the standard annuity
    # formula, and the figure a lender quotes.
    #
    # A zero rate is not a degenerate case to guard against, it is an
    # interest-free loan: the balance divided by the periods left.
    #
    # `first_period_interest` is for a resize on a rate change: the period
    # that closes on the change accrued at the OLD rate, and the annuity
    # formula assumes every remaining period, this one included, accrues at
    # `monthly_rate`. Sized that way the payment over-covers the first period
    # and the final settlement becomes a discount of thousands. Given the
    # interest actually charged this period, the figure returned is the one
    # payment that covers it and then amortises what is left over the
    # remaining periods at `monthly_rate` -- level to maturity. With the
    # interest at `monthly_rate` the two formulas agree exactly, so the plain
    # one is kept for the common case and stays bit-identical.
    #
    # A balance already cleared (a prepayment of everything outstanding) owes
    # only the interest this period charged before it was cleared: that is the
    # payment, and the step it sizes settles the loan.
    def level_payment(balance:, monthly_rate:, remaining_payments:, currency_precision:, first_period_interest: nil)
      return BigDecimal("0") if remaining_payments <= 0
      if balance <= 0
        return first_period_interest ? first_period_interest.round(currency_precision) : BigDecimal("0")
      end

      if first_period_interest
        later = remaining_payments - 1
        annuity = if later.zero?
          BigDecimal("0")
        elsif monthly_rate.zero?
          BigDecimal(later)
        else
          later_growth = (1 + monthly_rate)**later
          (later_growth - 1) / (monthly_rate * later_growth)
        end
        return ((balance + first_period_interest) / (1 + annuity)).round(currency_precision)
      end

      return (balance / remaining_payments).round(currency_precision) if monthly_rate.zero?

      growth = (1 + monthly_rate)**remaining_payments
      ((balance * monthly_rate * growth) / (growth - 1)).round(currency_precision)
    end

    # How many payments of `payment` clear `balance`, the first of them also
    # covering `first_period_interest` already charged. The annuity formula
    # solved for the term, rounded up: the last payment is the smaller one.
    # Capped at Simulator::MAX_PERIODS for a payment that never clears it.
    def payments_to_clear(balance:, payment:, monthly_rate:, first_period_interest:)
      remaining = balance - (payment - first_period_interest)
      return 1 if remaining <= 0
      return (remaining / payment).ceil + 1 if monthly_rate.zero?

      ratio = 1 - (monthly_rate * remaining / payment)
      return Simulator::MAX_PERIODS if ratio <= 0

      (-Math.log(ratio.to_f) / Math.log(1 + monthly_rate.to_f)).ceil + 1
    end

    # One period's interest/principal split for a fixed payment against a given
    # balance.
    #
    # `final: true` settles the remaining principal exactly rather than leaving
    # rounding dust, and re-derives the payment from it -- so the last payment
    # of a schedule can differ from the level payment by a few cents, exactly as
    # a lender's own table does.
    def step(balance:, payment:, monthly_rate:, currency_precision:, final: false, interest: nil)
      interest ||= (balance * monthly_rate).round(currency_precision)
      principal = final ? balance : payment - interest

      ending_balance = (balance - principal).round(currency_precision)
      ending_balance = BigDecimal("0") if ending_balance.negative?

      {
        payment_amount: final ? (principal + interest).round(currency_precision) : payment.round(currency_precision),
        principal_payment: principal.round(currency_precision),
        interest_payment: interest.round(currency_precision),
        beginning_balance: balance.round(currency_precision),
        ending_balance: ending_balance
      }
    end
  end
end
