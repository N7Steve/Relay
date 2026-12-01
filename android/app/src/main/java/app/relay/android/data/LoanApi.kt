package app.relay.android.data

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * The loan endpoints the web loan page uses. Writes go through Loan::ContractWrites on the server; the loan account's
 * movements are never edited by hand. Blank text fields are sent blank (they clear the value), as the web forms do.
 */

// The list (`loans()`) and one loan (`loan(id)`) are read by RelayRepository itself.

suspend fun RelayRepository.loanInterestEntries(accountId: String): LoanInterestEntries =
    json.decodeFromString(authorized("/loans/$accountId/interest_entries"))

/** A what-if, never saved; blank fields take the server's defaults. */
suspend fun RelayRepository.loanScenario(accountId: String, input: ScenarioForm): LoanScenario =
    json.decodeFromString(authorized("/loans/$accountId/scenario", input.query()))

/** PATCH /loans/{id}: the terms (and name); returns the whole loan again. */
suspend fun RelayRepository.updateLoanTerms(accountId: String, terms: JsonObject): LoanDetail =
    json.decodeFromString(authorized("/loans/$accountId", method = "PATCH", body = JsonObject(mapOf("loan" to terms))))

suspend fun RelayRepository.saveLoanPeriod(accountId: String, form: PeriodForm, periodId: String?) {
    val body = JsonObject(mapOf("rate_period" to form.payload()))
    if (periodId == null) authorized("/loans/$accountId/rate_periods", method = "POST", body = body)
    else authorized("/loans/$accountId/rate_periods/$periodId", method = "PATCH", body = body)
}

suspend fun RelayRepository.deleteLoanPeriod(accountId: String, periodId: String) {
    authorized("/loans/$accountId/rate_periods/$periodId", method = "DELETE")
}

suspend fun RelayRepository.saveLoanBonus(accountId: String, form: BonusForm, bonusId: String?) {
    val body = JsonObject(mapOf("rate_bonus" to form.payload()))
    if (bonusId == null) authorized("/loans/$accountId/rate_bonuses", method = "POST", body = body)
    else authorized("/loans/$accountId/rate_bonuses/$bonusId", method = "PATCH", body = body)
}

suspend fun RelayRepository.deleteLoanBonus(accountId: String, bonusId: String) {
    authorized("/loans/$accountId/rate_bonuses/$bonusId", method = "DELETE")
}

/** Brings a recorded revision in line with the lender's notice; it becomes confirmed. */
suspend fun RelayRepository.confirmLoanRevision(accountId: String, revisionId: String, rate: String, indexValue: String?) {
    val body = buildJsonObject {
        put("rate_revision", buildJsonObject {
            put("rate", decimalInput(rate))
            indexValue?.let { put("index_value", decimalInput(it)) }
        })
    }
    authorized("/loans/$accountId/rate_revisions/$revisionId", method = "PATCH", body = body)
}

/** Deleting a revision records it again from today's periods, bonuses and index values. */
suspend fun RelayRepository.deleteLoanRevision(accountId: String, revisionId: String) {
    authorized("/loans/$accountId/rate_revisions/$revisionId", method = "DELETE")
}

/** Records the revisions due now; [recalculate] records every unconfirmed one again. */
suspend fun RelayRepository.reviewLoan(accountId: String, recalculate: Boolean) {
    authorized("/loans/$accountId/rate_review", method = "POST", body = buildJsonObject { put("recalculate", recalculate) })
}

/** An index value for the whole installation (super administrators). [month] is "YYYY-MM". */
suspend fun RelayRepository.addLoanIndexValue(accountId: String, indexKey: String, month: String, value: String) {
    val body = buildJsonObject {
        put("reference_rate", buildJsonObject {
            put("index_key", indexKey)
            put("month", month)
            put("value", decimalInput(value))
        })
    }
    authorized("/loans/$accountId/reference_rates", method = "POST", body = body)
}

suspend fun RelayRepository.addLoanPrepayment(accountId: String, form: PrepaymentForm) {
    authorized("/loans/$accountId/prepayments", method = "POST", body = JsonObject(mapOf("prepayment" to form.payload())))
}

suspend fun RelayRepository.deleteLoanPrepayment(accountId: String, prepaymentId: String) {
    authorized("/loans/$accountId/prepayments/$prepaymentId", method = "DELETE")
}

/** Hands an existing Agenda series to the loan ([seriesId]) or creates one paid from [sourceAccountId]. */
suspend fun RelayRepository.linkLoanSeries(accountId: String, seriesId: String? = null, sourceAccountId: String? = null, title: String? = null) {
    val body = buildJsonObject {
        put("instalment_series", buildJsonObject {
            seriesId?.let { put("scheduled_payment_id", it) }
            sourceAccountId?.let { put("source_account_id", it) }
            title?.let { put("title", it.trim()) }
        })
    }
    authorized("/loans/$accountId/instalment_series", method = "POST", body = body)
}

/** Removes a movement the contract does not account for from the loan account. */
suspend fun RelayRepository.removeLoanForeignEntry(accountId: String, entryId: String) {
    authorized("/loans/$accountId/foreign_entries/$entryId", method = "DELETE")
}

// ── Forms, as the web loan dialogs send them ────────────────────────────────

/** A rate period (tramo): fixed, or an index plus a spread, from a date. */
data class PeriodForm(
    val startsOn: String = "",
    val kind: String = "variable",
    val baseRate: String = "",
    val referenceIndex: String = "euribor_12m",
    val spread: String = "",
    val review: String = "12",
    val floorRate: String = "",
    val lender: String = "",
    val appliesBonuses: Boolean = true,
) {
    val fixed get() = kind == "fixed"
    val valid get() = startsOn.isNotBlank() && review.trim().toIntOrNull()?.let { it in 1..120 } == true &&
        (if (fixed) validDecimal(baseRate) else validDecimal(spread)) && validDecimal(floorRate, optional = true)

    fun payload(): JsonObject = buildJsonObject {
        put("starts_on", startsOn)
        put("rate_kind", kind)
        put("base_rate", if (fixed) decimalInput(baseRate) else "")
        put("reference_index", if (fixed) "" else referenceIndex)
        put("spread", if (fixed) "" else decimalInput(spread))
        put("review_interval_months", review.trim())
        put("floor_rate", decimalInput(floorRate).ifEmpty { "0" })
        put("applies_bonuses", appliesBonuses)
        put("lender_name", lender.trim())
    }

    companion object {
        fun from(period: LoanRatePeriod) = PeriodForm(
            startsOn = period.startsOn, kind = period.rateKind, baseRate = decimalField(period.baseRate),
            referenceIndex = period.referenceIndex ?: "euribor_12m", spread = decimalField(period.spread),
            review = period.reviewIntervalMonths.toString(),
            floorRate = if (period.floorRate.decimalOrZero().signum() != 0) decimalField(period.floorRate) else "",
            lender = period.lenderName.orEmpty(), appliesBonuses = period.appliesBonuses,
        )
    }
}

/** A bonus: points off the rate while a product is held. */
data class BonusForm(
    val name: String = "",
    val kind: String = "other",
    val points: String = "",
    val annualCost: String = "",
    val active: Boolean = true,
) {
    val valid get() = name.isNotBlank() && validDecimal(points) && validDecimal(annualCost, optional = true, amount = true)

    fun payload(): JsonObject = buildJsonObject {
        put("name", name.trim())
        put("kind", kind)
        put("points", decimalInput(points))
        put("annual_cost", amountInput(annualCost))
        put("active", active)
    }

    companion object {
        fun from(bonus: LoanBonus) = BonusForm(
            name = bonus.name, kind = bonus.kind ?: "other", points = decimalField(bonus.points),
            annualCost = bonus.annualCost?.let { decimalField(it.amount.content) }.orEmpty(), active = bonus.active,
        )
    }
}

/** An extra repayment recorded from the loan; with a paying account Relay creates the transfer. */
data class PrepaymentForm(
    val paidOn: String = "",
    val amount: String = "",
    val mode: String = "reduce_term",
    val fee: String = "",
    val sourceAccountId: String = "",
    val notes: String = "",
) {
    fun valid(contractManaged: Boolean) = paidOn.isNotBlank() && amountInput(amount).toBigDecimalOrNull()?.signum() == 1 &&
        validDecimal(fee, optional = true, amount = true) && (!contractManaged || sourceAccountId.isNotBlank())

    fun payload(): JsonObject = buildJsonObject {
        put("paid_on", paidOn)
        put("amount", amountInput(amount))
        put("mode", mode)
        put("fee", amountInput(fee).ifEmpty { "0" })
        put("notes", notes.trim())
        if (sourceAccountId.isNotBlank()) put("source_account_id", sourceAccountId)
    }
}

/** The loan's terms as the web's "Editar condiciones" sends them; blanks clear a field. */
data class TermsForm(
    val name: String = "",
    val subtype: String = "",
    val initialBalance: String = "",
    val downPayment: String = "",
    val startDate: String = "",
    val termMonths: String = "",
    val interestRate: String = "",
    val rateType: String = "fixed",
    val accrual: String = "monthly",
    val tracking: Boolean = false,
    val insuranceRate: String = "",
    val insuranceType: String = "",
    val changes: List<LoanRateChange> = emptyList(),
) {
    val valid get() = name.isNotBlank() && validDecimal(initialBalance, optional = true, amount = true) &&
        validDecimal(downPayment, optional = true, amount = true) && validDecimal(interestRate, optional = true) &&
        validDecimal(insuranceRate, optional = true) &&
        (termMonths.isBlank() || termMonths.trim().toIntOrNull()?.let { it in 1..1200 } == true)

    /** [structured]: a loan with rate periods keeps its stored rate changes untouched. */
    fun payload(structured: Boolean): JsonObject = buildJsonObject {
        put("name", name.trim())
        put("subtype", subtype)
        put("initial_balance", amountInput(initialBalance))
        put("interest_rate", decimalInput(interestRate))
        put("rate_type", rateType)
        put("term_months", termMonths.trim())
        put("start_date", startDate)
        put("down_payment", amountInput(downPayment))
        put("interest_accrual", accrual)
        put("interest_tracking", tracking)
        put("insurance_rate", decimalInput(insuranceRate))
        put("insurance_rate_type", insuranceType)
        // Rate changes only mean something on a variable loan; a fixed one keeps its stored rows.
        if (!structured && rateType.isNotEmpty() && rateType != "fixed") {
            put("rate_changes", JsonArray(changes.filter { it.effectiveDate.isNotBlank() || it.rate.isNotBlank() }.map {
                buildJsonObject { put("effective_date", it.effectiveDate); put("rate", decimalInput(it.rate)) }
            }))
        }
    }

    companion object {
        fun from(detail: LoanDetail): TermsForm {
            val terms = detail.terms
            return TermsForm(
                name = detail.account.name, subtype = terms.subtype.orEmpty(), initialBalance = decimalField(terms.initialBalance),
                downPayment = terms.downPayment?.let { decimalField(it.amount.content) }.orEmpty(), startDate = terms.startDate.orEmpty(),
                termMonths = terms.termMonths?.toString().orEmpty(), interestRate = decimalField(terms.interestRate),
                rateType = terms.rateType ?: "fixed", accrual = terms.interestAccrual, tracking = terms.interestTracking,
                insuranceRate = decimalField(terms.insuranceRate), insuranceType = terms.insuranceRateType.orEmpty(),
                changes = terms.rateChanges.map { LoanRateChange(it.effectiveDate, decimalField(it.rate)) },
            )
        }
    }
}

/** The simulator's form: an extra repayment, an index shift and a change of terms. */
data class ScenarioForm(
    val prepaymentAmount: String = "",
    val prepaymentOn: String = "",
    val prepaymentMode: String = "reduce_term",
    val prepaymentFee: String = "",
    val indexShift: String = "0",
    val changeKind: String = "",
    val changeOn: String = "",
    val changeRate: String = "",
    val changeSpread: String = "",
    val changeCost: String = "",
    val keepBonuses: Boolean = false,
) {
    /** Blank fields are left out so the server applies its defaults; decimals the API way. */
    fun query(): List<Pair<String, String>> = buildList {
        fun decimal(key: String, value: String) { amountInput(value).takeIf { it.isNotEmpty() }?.let { add(key to it) } }
        decimal("prepayment_amount", prepaymentAmount)
        prepaymentOn.takeIf { it.isNotBlank() }?.let { add("prepayment_on" to it) }
        add("prepayment_mode" to prepaymentMode)
        decimal("prepayment_fee", prepaymentFee)
        decimal("index_shift", indexShift)
        if (changeKind.isNotEmpty()) {
            add("change_kind" to changeKind)
            changeOn.takeIf { it.isNotBlank() }?.let { add("change_on" to it) }
            if (changeKind == "variable") decimal("change_spread", changeSpread) else decimal("change_rate", changeRate)
            decimal("change_cost", changeCost)
            add("keep_bonuses" to keepBonuses.toString())
        }
    }
}
