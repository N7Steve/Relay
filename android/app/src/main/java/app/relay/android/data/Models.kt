package app.relay.android.data

import java.math.BigDecimal
import java.text.NumberFormat
import java.time.LocalDate
import java.util.Currency
import java.util.Locale
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive

/** Cloudflare Access Service Token sent only to the configured HTTPS origin. */
@Serializable data class CloudflareAccess(val clientId: String, val clientSecret: String) {
    override fun toString() = "CloudflareAccess([redacted])"

    companion object {
        fun fromInput(clientId: String, clientSecret: String): CloudflareAccess? {
            val id = clientId.trim()
            val secret = clientSecret.trim()
            if (id.isEmpty() && secret.isEmpty()) return null
            require(id.isNotEmpty() && secret.isNotEmpty()) { "Completa el Client ID y el Client Secret de Cloudflare Access, o deja ambos vacíos." }
            require(listOf(id, secret).all { value -> value.length <= 512 && value.all { it in '!'..'~' } }) {
                "El Service Token de Cloudflare Access contiene caracteres no válidos."
            }
            return CloudflareAccess(id, secret)
        }
    }
}

@Serializable data class SavedCredentials(
    val server: String,
    val email: String,
    val password: String,
    val cloudflareAccess: CloudflareAccess? = null,
) {
    override fun toString() = "SavedCredentials(server=$server, email=$email, password=[redacted])"
}

@Serializable data class Tokens(val accessToken: String, val refreshToken: String, val expiresAt: Long)

@Serializable data class User(
    val id: String,
    val email: String,
    @SerialName("first_name") val firstName: String? = null,
    @SerialName("last_name") val lastName: String? = null,
) {
    val displayName get() = listOfNotNull(firstName, lastName).joinToString(" ").trim().ifEmpty { email }
}

/** Everything the app persists, encrypted as one document. */
@Serializable data class DiskState(
    val server: String = "",
    val deviceId: String = "",
    val cloudflareAccess: CloudflareAccess? = null,
    val savedCredentials: SavedCredentials? = null,
    val tokens: Tokens? = null,
    val user: User? = null,
    val summary: Summary? = null,
    val preferences: Preferences = Preferences(),
) {
    val signedIn get() = tokens != null && user != null
}

/** Per-device choices; cleared with the session. */
@Serializable data class Preferences(
    /** Account opened first in Movimientos; null shows every account. */
    val defaultAccountId: String? = null,
    val netWorthRange: NetWorthRange = NetWorthRange.Month,
)

enum class NetWorthRange(val label: String, val days: Long) {
    Month("1M", 30), Quarter("3M", 91), Half("6M", 182), Year("1A", 365), TwoYears("2A", 730),
}

@Serializable data class Summary(
    val accounts: List<Account>,
    val balanceSheet: BalanceSheet? = null,
    val balanceSheetError: String? = null,
    val fetchedAt: Long,
    val cashFlow: CashFlow? = null,
    val netWorthHistory: NetWorthHistory? = null,
    val netWorthRange: NetWorthRange = NetWorthRange.Month,
    /** Family setting: the day each reporting month starts (1–28). */
    val monthStartDay: Int = 1,
    /** User preference (Ajustes · Gastos compartidos): display only, the marks stay on every movement. */
    val sharedExpenses: Boolean = true,
    /** User preference (Ajustes · Funciones en pruebas): synced with Relay web. */
    val previewFeatures: Boolean = false,
    val familyName: String? = null,
    val familyCurrency: String? = null,
    val userRole: String? = null,
) {
    val isFamilyAdmin get() = userRole == "admin" || userRole == "super_admin"
}

/** `POST /actions/get_preferences`: only the fields the app follows. */
@Serializable data class UserPreferences(
    @SerialName("shared_expenses_enabled") val sharedExpensesEnabled: Boolean = true,
    @SerialName("preview_features_enabled") val previewFeaturesEnabled: Boolean = false,
)

/** `POST /actions/get_profile` and `POST /actions/update_profile`. */
@Serializable data class UserProfile(
    val id: String? = null,
    @SerialName("first_name") val firstName: String? = null,
    @SerialName("last_name") val lastName: String? = null,
    val role: String? = null,
)

@Serializable data class CashFlow(
    /** Only in summaries cached before custom month periods; [period] replaces it. */
    val month: String? = null,
    @SerialName("as_of") val asOf: String,
    val currency: String,
    val income: String,
    val spending: String,
    @SerialName("net_savings") val netSavings: String,
    val sankey: CashFlowBreakdown,
    val period: ReportPeriod? = null,
)

@Serializable data class ReportPeriod(@SerialName("start_date") val startDate: String, @SerialName("end_date") val endDate: String)

/** `GET /cash_flow?view=sankey` for an explicit period. */
@Serializable data class CashFlowGraph(
    @SerialName("as_of") val asOf: String,
    val currency: String,
    val period: ReportPeriod,
    val sankey: SankeyTotals,
) {
    fun cashFlow() = CashFlow(
        asOf = asOf, currency = currency, income = sankey.income, spending = sankey.spending,
        netSavings = sankey.netSavings, sankey = CashFlowBreakdown(sankey.nodes, sankey.links), period = period,
    )
}

@Serializable data class SankeyTotals(
    val income: String,
    val spending: String,
    @SerialName("net_savings") val netSavings: String,
    val nodes: List<CashFlowNode>,
    val links: List<CashFlowLink>,
)

@Serializable data class FamilySettings(
    val name: String? = null,
    val currency: String? = null,
    @SerialName("month_start_day") val monthStartDay: Int = 1,
)

/** First day of the reporting month containing [today], as Relay's Family#custom_month_start_for. */
fun reportingMonthStart(today: LocalDate, startDay: Int): LocalDate {
    val day = startDay.coerceIn(1, 28)
    return if (today.dayOfMonth >= day) today.withDayOfMonth(day) else today.minusMonths(1).withDayOfMonth(day)
}

/** A late start (after the 15th) names the following month, as the web dashboard does. */
fun reportingMonthName(start: LocalDate, startDay: Int): LocalDate =
    if (startDay > 15) start.plusMonths(1).withDayOfMonth(1) else start.withDayOfMonth(1)

@Serializable data class CashFlowBreakdown(val nodes: List<CashFlowNode>, val links: List<CashFlowLink>) {
    fun expenseCategories(): List<CashFlowNode> {
        val center = nodes.indexOfFirst { it.kind == "cash_flow" }
        if (center < 0) return emptyList()
        return links.filter { it.source == center }
            .mapNotNull { nodes.getOrNull(it.target)?.takeIf { node -> node.kind == "expense" && !node.boundaryTransfer } }
            .sortedByDescending { it.value.toBigDecimalOrNull() ?: BigDecimal.ZERO }
    }

    /**
     * [kind] is "expense" or "income"; expense flows leave the centre node, income flows enter it.
     * Money crossing the boundary of the family's finances is left out, as in the web report's tables.
     */
    fun categories(kind: String): List<FlowCategory> = sides(kind).filterNot { it.node.boundaryTransfer }

    /** Transfers to or from accounts outside the family's finances: outflows first, as the web's transfer table. */
    fun boundaryTransfers(): List<FlowCategory> = (sides("expense") + sides("income")).filter { it.node.boundaryTransfer }

    private fun sides(kind: String): List<FlowCategory> {
        val center = nodes.indexOfFirst { it.kind == "cash_flow" }
        if (center < 0) return emptyList()
        val outward = kind == "expense"
        fun next(index: Int) = if (outward) links.filter { it.source == index }.map { it.target } else links.filter { it.target == index }.map { it.source }
        return next(center).mapNotNull { root ->
            val node = nodes.getOrNull(root)?.takeIf { it.kind == kind } ?: return@mapNotNull null
            val children = next(root).mapNotNull { nodes.getOrNull(it) }.filter { it.kind == kind }.sortedByDescending { it.value.toBigDecimalOrNull() ?: BigDecimal.ZERO }
            FlowCategory(node, children)
        }.sortedByDescending { it.node.value.toBigDecimalOrNull() ?: BigDecimal.ZERO }
    }
}

/** `POST /actions/get_activity_report`: the web report's headline figures for a period. */
@Serializable data class ActivityReport(
    val currency: String,
    val period: ReportPeriod,
    val current: ActivityTotals,
    val previous: ActivityTotals,
    @SerialName("net_savings") val netSavings: Money,
    @SerialName("income_change_percent") val incomeChangePercent: String? = null,
    @SerialName("expense_change_percent") val expenseChangePercent: String? = null,
)

@Serializable data class ActivityTotals(
    val income: Money,
    val expenses: Money,
    @SerialName("investment_return") val investmentReturn: Money? = null,
)

/** `POST /actions/get_spending_trend`: cumulative spending against the previous month. */
@Serializable data class SpendingTrend(
    val currency: String,
    val period: ReportPeriod,
    @SerialName("previous_period") val previousPeriod: ReportPeriod,
    @SerialName("current_total") val currentTotal: String,
    @SerialName("comparison_total") val comparisonTotal: String,
    val delta: String,
    val current: List<SpendingPoint>,
    val previous: List<SpendingPoint>,
)

@Serializable data class SpendingPoint(val date: String, val amount: String) {
    val decimal: BigDecimal get() = amount.toBigDecimalOrNull() ?: BigDecimal.ZERO
}

@Serializable data class CashFlowNode(
    val name: String,
    val kind: String,
    val value: String,
    val color: String? = null,
    @SerialName("category_id") val categoryId: String? = null,
    /** Relay's node key, e.g. "expense_<category id>" or "expense_transfer_to_excluded". */
    val id: String? = null,
) {
    /** Relay's synthetic category for transfers to or from accounts outside the family's finances. */
    val boundaryTransfer: Boolean get() = id != null && BOUNDARY_KEYS.any(id::endsWith)

    private companion object {
        val BOUNDARY_KEYS = listOf("_transfer_to_excluded", "_transfer_from_excluded")
    }
}

/** A top-level category of one side of the cash flow, with its subcategories. */
data class FlowCategory(val node: CashFlowNode, val children: List<CashFlowNode>)
@Serializable data class CashFlowLink(val source: Int, val target: Int)
@Serializable data class NetWorthHistory(val currency: String, val points: List<NetWorthPoint>)
@Serializable data class NetWorthPoint(val date: String, val value: Money)

@Serializable data class TokenResponse(
    @SerialName("access_token") val accessToken: String,
    @SerialName("refresh_token") val refreshToken: String,
    @SerialName("expires_in") val expiresIn: Long = 0,
    @SerialName("created_at") val createdAt: Long = 0,
    val user: User? = null,
) {
    fun tokens(now: Long = System.currentTimeMillis()): Tokens {
        val issued = if (createdAt > 0) createdAt * 1000 else now
        val lifetime = if (expiresIn > 0) expiresIn * 1000 else 30L * 24 * 3600 * 1000
        return Tokens(accessToken, refreshToken, issued + lifetime)
    }
}

@Serializable data class Money(val amount: JsonPrimitive, val currency: String, val formatted: String? = null) {
    val decimal: BigDecimal get() = amount.content.toBigDecimalOrNull() ?: BigDecimal.ZERO
}

@Serializable data class BalanceSheet(
    val currency: String,
    @SerialName("net_worth") val netWorth: Money,
    val assets: Money,
    val liabilities: Money,
)

@Serializable data class Pagination(
    val page: Int = 1,
    @SerialName("per_page") val perPage: Int = 0,
    @SerialName("total_count") val totalCount: Int = 0,
    @SerialName("total_pages") val totalPages: Int = 0,
)

@Serializable data class Account(
    val id: String,
    val name: String,
    @SerialName("balance_cents") val balanceCents: Long = 0,
    val currency: String,
    val classification: String? = null,
    @SerialName("account_type") val accountType: String? = null,
    val subtype: String? = null,
    val status: String? = null,
    /** Kept for its history: it still counts, but is left out of lists and pickers, as in Relay web. */
    val archived: Boolean = false,
    @SerialName("institution_name") val institutionName: String? = null,
    @SerialName("logo_url") val logoUrl: String? = null,
    val capabilities: AccountCapabilities? = null,
    @SerialName("subtype_label") val subtypeLabel: String? = null,
    /** Shared household account (members split its expenses). */
    val household: Boolean = false,
    val shared: Boolean = false,
    /** Roboadvisor or managed fund: its value is declared («Actualizar valor»), never built from hand-made movements. */
    @SerialName("managed_portfolio") val managedPortfolio: Boolean = false,
    /** Part of the balance in the user's net worth: their weight in a household account, 1 otherwise. */
    @SerialName("finance_share") val financeShare: Double = 1.0,
    /** Debts kept in the finances but out of net worth, such as a mortgage. */
    @SerialName("excluded_from_net_worth") val excludedFromNetWorth: Boolean = false,
    /** Who owns it: a transfer from a household member's own account into the household is their contribution. */
    val owner: AccountOwner? = null,
) {
    val isLiability get() = classification == "liability"

    /** What counts in the user's net worth: their share of a household account, nothing for a debt left out. */
    val netWorthCents: Long get() = if (excludedFromNetWorth) 0 else Math.round(balanceCents * financeShare)

    /** The user's share of the balance (the whole balance outside household accounts). */
    val shareCents: Long get() = Math.round(balanceCents * financeShare)
    /** Servers that predate capabilities are treated as writable; the API still enforces access. */
    val writable get() = capabilities?.write != false && status != "disabled"
    /** Shown in account lists and pickers. */
    val listed get() = status != "disabled" && !archived
}

@Serializable data class AccountOwner(val id: String, val name: String)

@Serializable data class AccountCapabilities(val read: Boolean = true, val annotate: Boolean = false, val write: Boolean = false)

@Serializable data class AccountsPage(val accounts: List<Account>, val pagination: Pagination = Pagination())

@Serializable data class AccountRef(val id: String, val name: String, @SerialName("account_type") val accountType: String? = null)
@Serializable data class CategoryRef(val id: String, val name: String, val color: String? = null, val icon: String? = null)
@Serializable data class CategoriesPage(val categories: List<CategoryOption>, val pagination: Pagination = Pagination())
@Serializable data class CategoryOption(
    val id: String,
    val name: String,
    val color: String? = null,
    val icon: String? = null,
    val parent: NamedRef? = null,
)
@Serializable data class NamedRef(
    val id: String,
    val name: String,
    @SerialName("logo_url") val logoUrl: String? = null,
    val parent: NamedRef? = null,
) {
    val label get() = parent?.let { "${it.name} / $name" } ?: name
}
@Serializable data class TransferRef(val id: String, @SerialName("other_account") val otherAccount: AccountRef? = null)
@Serializable data class TagRef(val id: String, val name: String, val color: String? = null)

/** Another family member, e.g. who owns the other side of a transfer into a shared account. */
@Serializable data class MemberRef(
    val id: String,
    val name: String,
    val initials: String? = null,
    /** Changes with the profile picture; null when the member has none. */
    @SerialName("avatar_key") val avatarKey: String? = null,
)

@Serializable data class Transaction(
    val id: String,
    val date: String,
    val name: String = "",
    @SerialName("amount_cents") val amountCents: Long = 0,
    @SerialName("signed_amount_cents") val signedAmountCents: Long = 0,
    val currency: String,
    val classification: String? = null,
    val notes: String? = null,
    val account: AccountRef? = null,
    val category: CategoryRef? = null,
    val merchant: NamedRef? = null,
    val transfer: TransferRef? = null,
    val tags: List<TagRef> = emptyList(),
    @SerialName("editable_fields") val editableFields: List<String> = emptyList(),
    /** Whether the user may delete it; a loan's or Agenda's movement is undone where it was made. */
    val deletable: Boolean = false,
    /**
     * Who keeps the rest closed (the server's Transaction::EditPolicy): "loan_contract" (the loan's instalment,
     * interest and prepayments), "scheduled" (confirmed from Agenda) or "household_contribution" (named by Relay).
     */
    @SerialName("locked_by") val lockedBy: String? = null,
    @SerialName("household_contribution") val householdContribution: Boolean? = null,
    val kind: String? = null,
    @SerialName("native_operation") val nativeOperation: String? = null,
    @SerialName("shared_expense") val sharedExpense: Boolean = false,
    val excluded: Boolean = false,
    val source: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
    /** Set when the other side of the transfer belongs to another member. */
    @SerialName("counterparty_owner") val counterpartyOwner: MemberRef? = null,
    /** The other side is a household account: the sending side shows the house, not that account's owner. */
    @SerialName("counterparty_household") val counterpartyHousehold: Boolean = false,
) {
    val isIncome get() = signedAmountCents > 0

    /** Real income or spending: no transfers, portfolio operations, valuations or posted loan interest (web home). */
    val isRealMovement: Boolean get() = transfer == null && nativeOperation == null &&
        kind !in setOf("investment_value_adjustment", "loan_interest")

    /** What the movement is, which decides its icon, detail and editable fields. */
    val type: MovementType get() = when {
        nativeOperation == "valuation" || kind == "investment_value_adjustment" -> MovementType.Valuation
        kind == "loan_interest" -> MovementType.Interest
        nativeOperation == "contribution" || kind == "investment_contribution" -> MovementType.Contribution
        nativeOperation == "withdrawal" -> MovementType.Withdrawal
        nativeOperation == "transfer" || transfer != null || kind in TRANSFER_KINDS -> MovementType.Transfer
        isIncome -> MovementType.Income
        else -> MovementType.Expense
    }

    /**
     * Whether Relay adds this movement to its category's income or spending, as the report totals do: loan payments
     * count, while transfers, contributions, valuations, managed portfolio operations and excluded movements do not.
     */
    val countsInCategoryTotals: Boolean get() = !excluded && nativeOperation == null && kind !in UNCOUNTED_KINDS

    /** A contribution to a household account (either leg), which Relay names and leaves without a category. */
    val isHouseholdContribution: Boolean get() = householdContribution ?: (lockedBy == "household_contribution")

    /**
     * The fields the editor offers. As in Relay web, a transfer or a portfolio operation is described by its route,
     * never by a category, merchant or sharing, whatever else the server would accept.
     */
    val editorFields: List<String> get() =
        if (type.ordinary) editableFields else editableFields - setOf("category_id", "merchant_id", "shared_expense")

    companion object {
        val TRANSFER_KINDS = setOf("funds_movement", "cc_payment", "loan_payment", "investment_contribution", "transfer_to_excluded", "transfer_from_excluded")
        private val UNCOUNTED_KINDS = setOf("funds_movement", "one_time", "cc_payment", "investment_contribution", "investment_value_adjustment",
            "transfer_to_excluded", "transfer_from_excluded", "loan_interest")
    }
}

enum class MovementType(val label: String) {
    Expense("Gasto"), Income("Ingreso"), Transfer("Transferencia"),
    Contribution("Aportación"), Withdrawal("Retirada"), Valuation("Valoración"),
    /** Interest a loan posts to its own account: the loan's, read-only, never a category's expense. */
    Interest("Intereses");

    /** Ordinary income and spending carry a category, merchant and tags. */
    val ordinary get() = this == Expense || this == Income
}

@Serializable data class TransactionsPage(val transactions: List<Transaction>, val pagination: Pagination = Pagination())

/** Minor units → localized currency text, e.g. 123456 EUR → "1.234,56 €". */
fun formatMoney(minor: Long, currency: String, locale: Locale = Locale.getDefault(), signed: Boolean = false): String {
    return formatMoney(minorToDecimal(minor, currency), currency, locale, signed)
}

fun minorToDecimal(minor: Long, currency: String): BigDecimal = BigDecimal.valueOf(minor, currencyDigits(currency))

fun currencyDigits(currency: String): Int {
    val unit = runCatching { Currency.getInstance(currency) }.getOrNull()
    return (unit?.defaultFractionDigits ?: 2).coerceAtLeast(0)
}

fun formatMoney(amount: BigDecimal, currency: String, locale: Locale = Locale.getDefault(), signed: Boolean = false): String {
    val unit = runCatching { Currency.getInstance(currency) }.getOrNull()
    val digits = (unit?.defaultFractionDigits ?: 2).coerceAtLeast(0)
    val format = NumberFormat.getCurrencyInstance(locale).apply {
        unit?.let { this.currency = it }
        minimumFractionDigits = digits
        maximumFractionDigits = digits
    }
    val text = format.format(amount.abs())
    return when {
        amount.signum() < 0 -> "−$text"
        signed && amount.signum() > 0 -> "+$text"
        else -> text
    }
}
