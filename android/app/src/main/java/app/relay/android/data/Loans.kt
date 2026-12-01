package app.relay.android.data

import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive

/**
 * Loan figures from `GET /loans` and `GET /loans/{id}`, as the web loan page reads them. Every figure is computed by
 * Relay's loan engine (schedule, rate revisions, posted interest); the app only presents them. The contract is
 * changed through the loan endpoints (LoanApi.kt), never by editing the loan account's movements.
 */
@Serializable data class LoansPage(@SerialName("as_of") val asOf: String? = null, val loans: List<LoanListItem> = emptyList())

@Serializable data class LoanListItem(val account: Account, val summary: LoanSummary)

@Serializable data class LoanSummary(
    val currency: String,
    @SerialName("current_debt") val currentDebt: Money,
    @SerialName("original_principal") val originalPrincipal: Money,
    /** Share of the original principal repaid (0–1), measured against the account balance. */
    @SerialName("repaid_ratio") val repaidRatio: Double? = null,
    /** Only loans that post their interest know how the instalments split. */
    @SerialName("principal_repaid") val principalRepaid: Money? = null,
    @SerialName("interest_paid") val interestPaid: Money? = null,
    /** Annual percentage as a decimal string, e.g. "1.5". */
    @SerialName("current_rate") val currentRate: String? = null,
    @SerialName("rate_type") val rateType: String? = null,
    @SerialName("structured_rate") val structuredRate: Boolean = false,
    @SerialName("interest_tracking") val interestTracking: Boolean = false,
    /** The next scheduled instalment. */
    val payment: Money? = null,
    @SerialName("next_payment_date") val nextPaymentDate: String? = null,
    @SerialName("next_payment_number") val nextPaymentNumber: Int? = null,
    @SerialName("term_months") val termMonths: Int? = null,
    @SerialName("remaining_months") val remainingMonths: Int? = null,
    @SerialName("start_date") val startDate: String? = null,
    @SerialName("payoff_date") val payoffDate: String? = null,
    @SerialName("total_cost") val totalCost: Money? = null,
    /** The account the instalment comes from (its Agenda series or the latest transfer), e.g. a shared household account. */
    @SerialName("paying_account_id") val payingAccountId: String? = null,
)

@Serializable data class LoanDetail(
    @SerialName("as_of") val asOf: String? = null,
    /** Owner or full control: may change the terms, periods, bonuses, revisions and prepayments. */
    @SerialName("can_edit") val canEdit: Boolean = false,
    /** Index values are instance-wide: super administrators only. */
    @SerialName("can_edit_index") val canEditIndex: Boolean = false,
    val account: Account,
    val summary: LoanSummary,
    @SerialName("current_instalment") val currentInstalment: LoanInstalment? = null,
    val terms: LoanTerms = LoanTerms(),
    val rate: LoanRate = LoanRate(),
    val schedule: LoanSchedule? = null,
    val prepayments: List<LoanPrepayment> = emptyList(),
    val contract: LoanContract = LoanContract(),
    @SerialName("write_options") val writeOptions: LoanWriteOptions? = null,
) {
    /** The reference date of every figure in the response. */
    val today: LocalDate get() = asOf?.let { runCatching { LocalDate.parse(it) }.getOrNull() } ?: LocalDate.now()
}

@Serializable data class LoanInstalment(
    val number: Int,
    val date: String,
    val total: Money,
    val principal: Money,
    val interest: Money,
    val insurance: Money? = null,
    val ratios: LoanRatios = LoanRatios(),
)

@Serializable data class LoanRatios(val principal: Double = 0.0, val interest: Double = 0.0, val insurance: Double = 0.0)

/** The Overview's terms card and the edit form's stored values. */
@Serializable data class LoanTerms(
    val subtype: String? = null,
    val mortgage: Boolean = false,
    @SerialName("rate_type") val rateType: String? = null,
    @SerialName("interest_accrual") val interestAccrual: String = "monthly",
    @SerialName("interest_tracking") val interestTracking: Boolean = false,
    @SerialName("contract_managed") val contractManaged: Boolean = false,
    @SerialName("origination_date") val originationDate: String? = null,
    @SerialName("maturity_date") val maturityDate: String? = null,
    @SerialName("term_months") val termMonths: Int? = null,
    @SerialName("months_elapsed") val monthsElapsed: Int = 0,
    @SerialName("remaining_months") val remainingMonths: Int? = null,
    @SerialName("original_payoff_date") val originalPayoffDate: String? = null,
    @SerialName("total_cost") val totalCost: Money? = null,
    val insurance: Boolean = false,
    @SerialName("total_insurance") val totalInsurance: Money? = null,
    @SerialName("insurance_rate") val insuranceRate: String? = null,
    @SerialName("insurance_rate_type") val insuranceRateType: String? = null,
    @SerialName("down_payment") val downPayment: Money? = null,
    /** Borrowed per unit of down payment; a number or a decimal string. */
    @SerialName("leverage_ratio") val leverageRatio: JsonPrimitive? = null,
    @SerialName("leverage_band") val leverageBand: String? = null,
    @SerialName("initial_balance") val initialBalance: String? = null,
    @SerialName("interest_rate") val interestRate: String? = null,
    @SerialName("start_date") val startDate: String? = null,
    /** Recorded rate changes of a loan without rate periods, oldest first. */
    @SerialName("rate_changes") val rateChanges: List<LoanRateChange> = emptyList(),
) {
    val daily get() = interestAccrual == "daily"
}

@Serializable data class LoanRateChange(@SerialName("effective_date") val effectiveDate: String, val rate: String)

@Serializable data class LoanRate(
    val structured: Boolean = false,
    @SerialName("current_rate") val currentRate: String? = null,
    /** Posted interest with daily accrual reproduces the lender's figures to the cent. */
    @SerialName("exact_interest") val exactInterest: Boolean = true,
    val current: LoanRevision? = null,
    @SerialName("next_revision") val nextRevision: LoanRevision? = null,
    val revisions: List<LoanRevision> = emptyList(),
    /** Every revision still ahead, projected with the latest index value held flat. */
    val forecast: List<LoanRevision> = emptyList(),
    /** The first revision date with no index value to compute it. */
    @SerialName("index_gap") val indexGap: String? = null,
    val periods: List<LoanRatePeriod> = emptyList(),
    /** The debt a bonus's yearly saving is measured on. */
    @SerialName("bonus_balance") val bonusBalance: Money? = null,
    val bonuses: List<LoanBonus> = emptyList(),
    val index: LoanIndex? = null,
)

@Serializable data class LoanRevision(
    /** Recorded revisions only (to confirm or recalculate them). */
    val id: String? = null,
    @SerialName("effective_on") val effectiveOn: String,
    val rate: String,
    @SerialName("rate_kind") val rateKind: String = "fixed",
    /** projected (ahead), pending (due, not recorded yet), calculated or confirmed. */
    val status: String = "calculated",
    @SerialName("base_rate") val baseRate: String? = null,
    @SerialName("reference_index") val referenceIndex: String? = null,
    @SerialName("reference_index_name") val referenceIndexName: String? = null,
    @SerialName("index_month") val indexMonth: String? = null,
    @SerialName("index_value") val indexValue: String? = null,
    val spread: String? = null,
    @SerialName("bonus_points") val bonusPoints: String = "0",
    /** Server-side wording in the server's locale; the app writes its own in Spanish. */
    val composition: String? = null,
    /** Next revision only: the first instalment sized at the new rate. */
    @SerialName("new_payment") val newPayment: Money? = null,
    @SerialName("new_payment_date") val newPaymentDate: String? = null,
) {
    val variable get() = rateKind == "variable"

    /** "Euríbor 12 meses 3,239 % (oct 2026) + diferencial 1,80 % − bonificaciones 1,20 %", as the web Rates tab. */
    fun compositionText(): String = buildList {
        if (variable) {
            val month = indexMonth?.let(::monthText)
            add(listOfNotNull(indexName(referenceIndex, referenceIndexName), formatRate(indexValue), month?.let { "($it)" }).joinToString(" "))
            add("+ diferencial ${formatRate(spread)}")
        } else {
            add("Fijo ${formatRate(baseRate)}")
        }
        if (bonusPoints.decimalOrZero().signum() > 0) add("− bonificaciones ${formatRate(bonusPoints)}")
    }.joinToString(" ")

    val statusLabel get() = when (status) {
        "projected" -> "Prevista"
        "pending" -> "Pendiente"
        "confirmed" -> "Confirmada"
        else -> "Calculada"
    }
}

@Serializable data class LoanRatePeriod(
    val id: String? = null,
    @SerialName("starts_on") val startsOn: String,
    @SerialName("rate_kind") val rateKind: String,
    @SerialName("base_rate") val baseRate: String? = null,
    @SerialName("reference_index") val referenceIndex: String? = null,
    @SerialName("reference_index_name") val referenceIndexName: String? = null,
    val spread: String? = null,
    @SerialName("floor_rate") val floorRate: String? = null,
    @SerialName("review_interval_months") val reviewIntervalMonths: Int = 12,
    @SerialName("applies_bonuses") val appliesBonuses: Boolean = true,
    @SerialName("lender_name") val lenderName: String? = null,
) {
    val variable get() = rateKind == "variable"

    /** "2,70 % fijo · revisión cada 12 meses", as the web's list of periods. */
    fun termsText(): String = buildList {
        add(if (variable) "${indexName(referenceIndex, referenceIndexName)} + ${formatRate(spread)}" else "${formatRate(baseRate)} fijo")
        add("revisión cada $reviewIntervalMonths meses")
        if (floorRate.decimalOrZero().signum() != 0) add("suelo ${formatRate(floorRate)}")
        if (!appliesBonuses) add("sin bonificaciones")
        lenderName?.takeIf { it.isNotBlank() }?.let(::add)
    }.joinToString(" · ")
}

@Serializable data class LoanBonus(
    val id: String? = null,
    val name: String,
    val kind: String? = null,
    val points: String,
    val active: Boolean = true,
    @SerialName("annual_cost") val annualCost: Money? = null,
    /** A year of the bonus on today's debt. */
    @SerialName("annual_saving") val annualSaving: Money? = null,
    /** Saving minus the product's cost; null without a cost. */
    @SerialName("annual_net") val annualNet: Money? = null,
)

@Serializable data class LoanIndexValue(val month: String, val value: String, val source: String? = null)

@Serializable data class LoanIndex(
    val key: String,
    val name: String? = null,
    /** Values download from the ECB automatically. */
    @SerialName("auto_import") val autoImport: Boolean = false,
    val latest: LoanIndexValue? = null,
    /** Monthly values, oldest first. */
    val history: List<LoanIndexValue> = emptyList(),
) {
    /** The value a year before the latest one, with the move since. */
    fun yearAgo(): Pair<String, BigDecimal>? {
        val last = latest ?: return null
        val month = runCatching { LocalDate.parse(last.month).minusYears(1).toString() }.getOrNull() ?: return null
        val before = history.find { it.month == month } ?: return null
        return before.value to (last.value.decimalOrZero() - before.value.decimalOrZero())
    }
}

@Serializable data class LoanSchedule(
    val currency: String,
    @SerialName("re_amortising") val reAmortising: Boolean = false,
    @SerialName("opening_payment") val openingPayment: Money? = null,
    @SerialName("total_interest") val totalInterest: Money? = null,
    @SerialName("total_paid") val totalPaid: Money? = null,
    @SerialName("remaining_interest") val remainingInterest: Money? = null,
    @SerialName("payoff_date") val payoffDate: String? = null,
    @SerialName("projected_payoff_date") val projectedPayoffDate: String? = null,
    val projection: LoanProjection = LoanProjection(),
    val payments: List<LoanPayment> = emptyList(),
) {
    /** Instalments still ahead, the next one first. */
    val upcoming get() = payments.filterNot { it.past }
    /** Instalments already due, the latest first. */
    val paid get() = payments.filter { it.past }.asReversed()
}

@Serializable data class LoanProjection(
    val applicable: Boolean = false,
    val converged: Boolean? = null,
    @SerialName("months_saved") val monthsSaved: Int? = null,
    @SerialName("interest_saved") val interestSaved: Money? = null,
    val balloon: Money? = null,
)

/** One instalment of the schedule; amounts are decimal strings in the schedule currency. */
@Serializable data class LoanPayment(
    val number: Int,
    val date: String,
    val payment: String,
    val principal: String,
    val interest: String,
    val prepayment: String = "0",
    @SerialName("ending_balance") val endingBalance: String,
    /** Annual rate the period accrued at. */
    val rate: String? = null,
    val past: Boolean = false,
)

/** One instalment year of the schedule, as the web's "Anual" view. */
data class LoanScheduleYear(
    val year: Int,
    val count: Int,
    val payment: BigDecimal,
    val principal: BigDecimal,
    val interest: BigDecimal,
    val prepayment: BigDecimal,
    val endingBalance: BigDecimal,
    val past: Boolean,
)

fun scheduleYears(payments: List<LoanPayment>): List<LoanScheduleYear> =
    payments.groupBy { it.date.take(4).toIntOrNull() ?: 0 }.map { (year, rows) ->
        LoanScheduleYear(
            year = year, count = rows.size,
            payment = rows.sumOf { it.payment.decimalOrZero() },
            principal = rows.sumOf { it.principal.decimalOrZero() },
            interest = rows.sumOf { it.interest.decimalOrZero() },
            prepayment = rows.sumOf { it.prepayment.decimalOrZero() },
            endingBalance = rows.last().endingBalance.decimalOrZero(),
            past = rows.all { it.past },
        )
    }

@Serializable data class LoanPrepayment(
    val id: String,
    @SerialName("paid_on") val paidOn: String,
    val amount: Money,
    val fee: Money? = null,
    /** reduce_term or reduce_payment. */
    val mode: String = "reduce_term",
    val notes: String? = null,
    /** Whether its money reached the loan account. */
    val linked: Boolean = false,
)

@Serializable data class LoanContract(
    val managed: Boolean = false,
    val series: LoanSeries? = null,
    /** Movements the contract does not account for, listed for removal. */
    @SerialName("foreign_entries") val foreignEntries: List<LoanForeignEntry> = emptyList(),
)

@Serializable data class LoanSeries(
    val title: String,
    @SerialName("source_account_name") val sourceAccountName: String? = null,
    @SerialName("next_run_date") val nextRunDate: String? = null,
    @SerialName("next_amount") val nextAmount: Money? = null,
)

@Serializable data class LoanForeignEntry(
    val id: String,
    val date: String,
    val name: String,
    val amount: Money,
    @SerialName("entryable_type") val entryableType: String? = null,
)

/** What the forms offer to a user who may change the loan. */
@Serializable data class LoanWriteOptions(
    @SerialName("source_accounts") val sourceAccounts: List<LoanAccountOption> = emptyList(),
    @SerialName("series_candidates") val seriesCandidates: List<LoanSeriesCandidate> = emptyList(),
    @SerialName("default_series_title") val defaultSeriesTitle: String? = null,
    @SerialName("next_payment_date") val nextPaymentDate: String? = null,
)

@Serializable data class LoanAccountOption(val id: String, val name: String)

@Serializable data class LoanSeriesCandidate(
    val id: String,
    val title: String,
    @SerialName("account_name") val accountName: String? = null,
    val amount: Money? = null,
    @SerialName("next_run_date") val nextRunDate: String? = null,
)

/** `GET /loans/{id}/interest_entries`: the interest the loan posted, newest first, with how it was worked out. */
@Serializable data class LoanInterestEntries(
    val currency: String,
    @SerialName("interest_entries") val entries: List<LoanInterestEntry> = emptyList(),
)

@Serializable data class LoanInterestEntry(
    val id: String,
    val date: String,
    val name: String,
    val amount: Money,
    val from: String? = null,
    val to: String? = null,
    val days: Int? = null,
    @SerialName("average_balance") val averageBalance: String? = null,
    val rates: List<LoanInterestRate> = emptyList(),
    val accrual: String? = null,
) {
    /** "1,50 % → 3,84 %". */
    val ratesText get() = if (rates.isEmpty()) "—" else rates.joinToString(" → ") { formatRate(it.rate) }
}

@Serializable data class LoanInterestRate(val from: String, val rate: String)

/** `GET /loans/{id}/scenario`: the loan as it stands against a what-if; nothing is saved. */
@Serializable data class LoanScenario(
    @SerialName("as_of") val asOf: String? = null,
    val currency: String,
    val structured: Boolean = false,
    val inputs: ScenarioInputs = ScenarioInputs(),
    @SerialName("latest_index") val latestIndex: ScenarioIndex? = null,
    val baseline: ScenarioOutcome,
    val proposal: ScenarioOutcome? = null,
    @SerialName("net_saving") val netSaving: Money? = null,
    @SerialName("months_saved") val monthsSaved: Int? = null,
    val sensitivity: List<ScenarioSensitivity> = emptyList(),
    @SerialName("prepayment_modes") val prepaymentModes: List<ScenarioMode> = emptyList(),
) {
    /** The mode that saves more, when an extra repayment is compared both ways. */
    val bestMode: String? get() = prepaymentModes.takeIf { it.size > 1 }?.maxByOrNull { it.netSaving?.decimal ?: BigDecimal.ZERO }?.mode
}

/** What was simulated, server defaults included (the next revision, the next instalment). */
@Serializable data class ScenarioInputs(
    @SerialName("change_on") val changeOn: String? = null,
    @SerialName("prepayment_on") val prepaymentOn: String? = null,
)

@Serializable data class ScenarioIndex(
    @SerialName("index_key") val indexKey: String,
    val name: String? = null,
    val month: String,
    val value: String,
)

@Serializable data class ScenarioOutcome(
    @SerialName("next_payment") val nextPayment: Money? = null,
    @SerialName("payment_after_change") val paymentAfterChange: Money? = null,
    @SerialName("remaining_interest") val remainingInterest: Money? = null,
    @SerialName("remaining_paid") val remainingPaid: Money? = null,
    val costs: Money? = null,
    @SerialName("total_cost") val totalCost: Money? = null,
    @SerialName("payoff_date") val payoffDate: String? = null,
)

@Serializable data class ScenarioSensitivity(
    val shift: String,
    @SerialName("index_value") val indexValue: String? = null,
    val baseline: ScenarioOutcome,
    val proposal: ScenarioOutcome? = null,
)

@Serializable data class ScenarioMode(
    val mode: String,
    val outcome: ScenarioOutcome,
    @SerialName("net_saving") val netSaving: Money? = null,
    @SerialName("months_saved") val monthsSaved: Int? = null,
)

fun String?.decimalOrZero(): BigDecimal = this?.toBigDecimalOrNull() ?: BigDecimal.ZERO

private val spain = Locale.forLanguageTag("es-ES")
private val loanMonthYear = DateTimeFormatter.ofPattern("MMM yyyy", spain)

/** "oct 2026" for an index month. */
fun monthText(iso: String?): String? = iso?.let { runCatching { LocalDate.parse(it).format(loanMonthYear) }.getOrNull() }

/** A rate as Spanish lenders quote it: "1,50 %", "3,839 %". */
fun formatRate(value: String?, locale: Locale = spain): String {
    val rate = value?.toBigDecimalOrNull() ?: return "—"
    val format = NumberFormat.getNumberInstance(locale).apply { minimumFractionDigits = 2; maximumFractionDigits = 3 }
    return "${format.format(rate)} %"
}

/** Signed difference in percentage points: "+2,339 p.p.". */
fun pointsDelta(delta: BigDecimal, locale: Locale = spain): String {
    val format = NumberFormat.getNumberInstance(locale).apply { minimumFractionDigits = 0; maximumFractionDigits = 3 }
    val sign = when (delta.signum()) { 1 -> "+"; -1 -> "−"; else -> "" }
    return "$sign${format.format(delta.abs())} p.p."
}

/** Spanish name of a reference index; the server's name (in its locale) or the key otherwise. */
fun indexName(key: String?, serverName: String? = null): String = when (key) {
    "euribor_12m" -> "Euríbor 12 meses"
    else -> serverName ?: key ?: "Índice"
}

/** Loan subtypes as Relay names them in Spanish. */
fun loanSubtypeName(subtype: String?): String = when (subtype) {
    "mortgage" -> "Hipoteca"
    "student" -> "Préstamo de estudios"
    "auto" -> "Préstamo de coche"
    "home_equity" -> "Préstamo con garantía hipotecaria"
    "line_of_credit" -> "Línea de crédito"
    "business" -> "Préstamo empresarial"
    "other" -> "Otro préstamo"
    else -> "Préstamo"
}

val LOAN_SUBTYPES = listOf("mortgage", "auto", "student", "home_equity", "line_of_credit", "business", "other")

fun rateTypeName(type: String?): String = when (type) {
    null -> "—"
    "fixed" -> "Fijo"
    "variable" -> "Variable"
    "adjustable" -> "Revisable"
    "mixed" -> "Mixto"
    else -> type
}

fun prepaymentModeName(mode: String?): String = when (mode) {
    "reduce_payment" -> "Reducir cuota"
    else -> "Reducir plazo"
}

val BONUS_KINDS = listOf(
    "payroll" to "Nómina domiciliada",
    "life_insurance" to "Seguro de vida",
    "home_insurance" to "Seguro de hogar",
    "pension" to "Plan de pensiones",
    "other" to "Otro producto",
)

fun indexSourceName(source: String?): String = when (source) {
    "ecb" -> "BCE"
    "manual" -> "Manual"
    "boe" -> "BOE"
    else -> source ?: "—"
}

/** "30 años", "18 meses", "2 años y 3 meses". */
fun formatTerm(months: Int?): String? {
    if (months == null || months < 0) return null
    val years = months / 12
    val rest = months % 12
    fun plural(count: Int, one: String, many: String) = "$count ${if (count == 1) one else many}"
    return when {
        years == 0 -> plural(rest, "mes", "meses")
        rest == 0 -> plural(years, "año", "años")
        else -> "${plural(years, "año", "años")} y ${plural(rest, "mes", "meses")}"
    }
}

// ── Form input, typed the Spanish way ──────────────────────────────────────

/**
 * A decimal typed the Spanish way ("3,239", "-0,5", "1.234,56") as the API takes it ("3.239"); blank stays blank.
 * Keeps the sign (a spread can be negative). Same rules as the web's decimalInput.
 */
fun decimalInput(value: String?): String {
    var text = value.orEmpty().trim().replace(Regex("""\s|%|€"""), "")
    if (text.isEmpty()) return ""
    val negative = text.startsWith("-") || text.startsWith("−")
    text = text.replace(Regex("^[-−+]"), "")
    text = when {
        "," in text && "." in text ->
            if (text.lastIndexOf(',') > text.lastIndexOf('.')) text.replace(".", "").replace(',', '.') else text.replace(",", "")
        "," in text -> text.replaceFirst(',', '.')
        else -> text
    }
    return if (negative) "-$text" else text
}

/** A money amount: like [decimalInput], but dots grouping thousands ("10.000", "157.500") are thousands. */
fun amountInput(value: String?): String {
    val text = value.orEmpty().trim().replace(Regex("""\s|€"""), "")
    if (text.matches(Regex("""^[-−]?\d{1,3}(\.\d{3})+$"""))) return decimalInput(text.replace(".", ""))
    return decimalInput(text)
}

/** A stored decimal ("3.239") as a Spanish form field shows it ("3,239"). */
fun decimalField(value: String?): String = value?.replace('.', ',') ?: ""

/** Whether a typed decimal is a number at all (blank counts as valid when optional). */
fun validDecimal(value: String, optional: Boolean = false, amount: Boolean = false): Boolean {
    val normalized = if (amount) amountInput(value) else decimalInput(value)
    if (normalized.isEmpty()) return optional
    return normalized.toBigDecimalOrNull() != null
}
