package app.relay.android.data

import java.math.BigDecimal
import java.time.LocalDate

/*
 * Managed portfolios (roboadvisors, managed funds) through the same /api/v1/actions operation Relay web uses:
 * their value is declared on a date and Relay books the difference as their return.
 */

/**
 * `update_managed_portfolio_value`: records [amount] as the portfolio's total value on [date]. [idempotencyKey] is the
 * dialog's, so a retried submission never records the update twice.
 */
suspend fun RelayRepository.updatePortfolioValue(accountId: String, amount: BigDecimal, date: LocalDate, idempotencyKey: String) {
    action("update_managed_portfolio_value", "account_id" to value(accountId), "amount" to value(amount.toPlainString()),
        "date" to value(date.toString()), "idempotency_key" to value(idempotencyKey))
}
