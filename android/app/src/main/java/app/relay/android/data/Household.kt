package app.relay.android.data

import java.math.BigDecimal
import java.time.LocalDate
import java.util.UUID
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/*
 * Household accounts (docs/llm-guides/households.md), read and written through the same /api/v1/actions operations
 * Relay web uses: get_household_overview, get_household_report, get_household, list_household_contributions,
 * list_household_contribution_candidates, record/delete_household_contribution, set_transaction_household_split and
 * update_transaction. Every figure comes from the server; the app only presents it.
 */

/** `get_household_overview`: joint wealth, each member's global place in the common fund and the selected account. */
@Serializable data class HouseholdOverview(
    val currency: String,
    @SerialName("start_date") val startDate: String,
    @SerialName("end_date") val endDate: String,
    @SerialName("account_id") val accountId: String? = null,
    val accounts: List<HouseholdAccountRef> = emptyList(),
    @SerialName("wealth_accounts") val wealthAccounts: Boolean = false,
    val portfolio: HouseholdPortfolio? = null,
    val history: HouseholdHistory? = null,
    val lifetime: HouseholdLifetime? = null,
    /** null when an exchange rate is missing. */
    @SerialName("contribution_months") val contributionMonths: List<ContributionMonth>? = null,
    val adjustments: List<HouseholdEntry> = emptyList(),
) {
    val selected: HouseholdAccountRef? get() = accounts.find { it.accountId == accountId }
}

@Serializable data class HouseholdAccountRef(
    @SerialName("account_id") val accountId: String,
    val name: String,
    val currency: String,
    val capabilities: AccountCapabilities? = null,
) {
    val writable get() = capabilities?.write == true
}

@Serializable data class HouseholdPortfolio(val assets: String, val liabilities: String, val net: String)

@Serializable data class HouseholdHistory(
    @SerialName("start_date") val startDate: String,
    @SerialName("end_date") val endDate: String,
    val points: List<HouseholdPoint> = emptyList(),
    val trend: HouseholdTrend? = null,
)

@Serializable data class HouseholdPoint(val date: String, val value: String)

@Serializable data class HouseholdTrend(
    val value: String,
    val percent: Double? = null,
    @SerialName("favorable_direction") val favorableDirection: String = "up",
)

@Serializable data class HouseholdLifetime(
    @SerialName("start_date") val startDate: String,
    val currency: String,
    val members: List<LifetimeMember> = emptyList(),
)

/** A member's global position in the common fund, since the account's first movement. */
@Serializable data class LifetimeMember(
    @SerialName("user_id") val userId: String,
    val name: String,
    val contributed: String = "0",
    @SerialName("contributed_common") val contributedCommon: String? = null,
    val withdrawn: String = "0",
    /** Common contributions still missing to match the member who put in most (by weight). */
    val shortfall: String = "0",
    /** How far the member who put in most leads the next one. */
    val ahead: String = "0",
) {
    val common get() = contributedCommon ?: contributed
}

@Serializable data class ContributionMonth(val month: String, val members: Map<String, String> = emptyMap())

/** A movement as the actions catalog returns it (entry_json); amounts follow the ledger: positive is an outflow. */
@Serializable data class HouseholdEntry(
    val id: String,
    @SerialName("transaction_id") val transactionId: String,
    val name: String = "",
    val date: String,
    val amount: String,
    val currency: String,
)

/** `get_household_report` for one month. */
@Serializable data class HouseholdReport(
    @SerialName("account_id") val accountId: String,
    @SerialName("account_name") val accountName: String,
    val currency: String,
    val totals: HouseholdTotals,
    val members: List<HouseholdMemberMonth> = emptyList(),
    val categories: List<HouseholdCategory> = emptyList(),
)

@Serializable data class HouseholdTotals(
    val expenses: String = "0",
    @SerialName("contributions_common") val contributionsCommon: String = "0",
    @SerialName("contributions_specific") val contributionsSpecific: String = "0",
    val withdrawals: String = "0",
    val compensations: String = "0",
    @SerialName("pending_amount") val pendingAmount: String = "0",
    @SerialName("pending_count") val pendingCount: Int = 0,
    @SerialName("other_outflows") val otherOutflows: String = "0",
    @SerialName("net_activity") val netActivity: String = "0",
    @SerialName("mortgage_paid") val mortgagePaid: String = "0",
)

@Serializable data class HouseholdMemberMonth(
    @SerialName("user_id") val userId: String,
    val name: String,
    val contributed: String = "0",
    @SerialName("contributed_common") val contributedCommon: String? = null,
    @SerialName("contributed_specific") val contributedSpecific: String = "0",
    val compensated: String = "0",
    val share: String = "0",
) {
    val common get() = contributedCommon ?: contributed
}

@Serializable data class HouseholdCategory(
    @SerialName("category_id") val categoryId: String? = null,
    @SerialName("category_name") val categoryName: String? = null,
    val amount: String,
    val shares: Map<String, String> = emptyMap(),
)

/** `get_household`: who shares the account. */
@Serializable data class HouseholdSetup(
    @SerialName("account_id") val accountId: String,
    val members: List<HouseholdMemberRef> = emptyList(),
)

@Serializable data class HouseholdMemberRef(@SerialName("user_id") val userId: String, val name: String)

@Serializable data class HouseholdContribution(
    val id: String,
    @SerialName("transaction_id") val transactionId: String,
    @SerialName("contributor_id") val contributorId: String,
    @SerialName("contributor_name") val contributorName: String,
    /** common or specific. */
    val purpose: String = "common",
    val notes: String? = null,
    val date: String,
    val amount: String,
    val currency: String,
)

/** An inflow of the household account not recorded as a contribution yet. */
@Serializable data class HouseholdCandidate(
    val id: String,
    @SerialName("transaction_id") val transactionId: String,
    val name: String = "",
    val date: String,
    val amount: String,
    val currency: String,
    @SerialName("suggested_contributor_id") val suggestedContributorId: String? = null,
)

@Serializable data class Paged<T>(val data: List<T> = emptyList())

/** `get_transaction`: the options of a movement beyond the list fields. */
@Serializable data class TransactionOptions(
    val transaction: TransactionFlags = TransactionFlags(),
    /** Set when the movement reaches a household account. */
    val household: ContributionState? = null,
)

@Serializable data class TransactionFlags(
    @SerialName("household_adjustment") val householdAdjustment: Boolean = false,
    @SerialName("household_user_ids") val householdUserIds: List<String>? = null,
)

/** «Aportación al hogar» of a movement: the household inflow it is or pays into. */
@Serializable data class ContributionState(
    @SerialName("account_id") val accountId: String,
    @SerialName("inflow_transaction_id") val inflowTransactionId: String,
    val contribution: Boolean = false,
    @SerialName("contributor_id") val contributorId: String? = null,
    val purpose: String? = null,
    @SerialName("suggested_contributor_id") val suggestedContributorId: String? = null,
    val declined: Boolean = false,
)

/** `get_transactions_breakdown`, only the user's share of household expenses («Gastos del hogar»). */
@Serializable data class BreakdownHousehold(@SerialName("household_expenses") val householdExpenses: HouseholdExpenses? = null)

@Serializable data class HouseholdExpenses(
    val total: String,
    @SerialName("household_total") val householdTotal: String,
    val accounts: List<NamedAccount> = emptyList(),
    val categories: List<HouseholdExpenseCategory> = emptyList(),
)

@Serializable data class NamedAccount(@SerialName("account_id") val accountId: String, val name: String)

@Serializable data class HouseholdExpenseCategory(
    val key: String,
    @SerialName("category_id") val categoryId: String? = null,
    val name: String,
    val color: String? = null,
    val icon: String? = null,
    /** The user's share. */
    val total: String,
    @SerialName("household_total") val householdTotal: String,
    val subcategories: List<HouseholdExpenseSubcategory> = emptyList(),
)

@Serializable data class HouseholdExpenseSubcategory(
    @SerialName("category_id") val categoryId: String,
    val name: String,
    val total: String,
    val color: String? = null,
    val icon: String? = null,
)

@Serializable data class HouseholdExpenseMovements(
    val currency: String,
    val count: Int,
    val truncated: Boolean,
    val entries: List<HouseholdExpenseMovement>,
)

@Serializable data class HouseholdExpenseMovement(
    @SerialName("entry_id") val entryId: String,
    @SerialName("transaction_id") val transactionId: String,
    val name: String,
    val date: String,
    val amount: String,
    val account: NamedRef,
)

/** Each member's common fund state: «Faltan X», «Al día» or «+X adelantado» (web core/household.ts fundPositions). */
enum class FundState { Pending, Ahead, Done }

data class FundPosition(val member: LifetimeMember, val state: FundState, val progress: Float)

private fun String?.num(): BigDecimal = this?.toBigDecimalOrNull() ?: BigDecimal.ZERO

fun fundPositions(members: List<LifetimeMember>): List<FundPosition> = members.map { member ->
    val contributed = member.common.num()
    val pending = member.shortfall.num()
    val target = contributed + pending.max(BigDecimal.ZERO)
    val state = when {
        pending.signum() > 0 -> FundState.Pending
        member.ahead.num().signum() > 0 -> FundState.Ahead
        else -> FundState.Done
    }
    val progress = if (target.signum() > 0) (contributed.toDouble() / target.toDouble()).toFloat().coerceIn(0f, 1f) else 0f
    FundPosition(member, state, progress)
}

private fun arguments(vararg values: Pair<String, JsonElement>) = fields("arguments" to JsonObject(mapOf(*values)))
private fun period(start: LocalDate, end: LocalDate) = arrayOf("start_date" to value(start.toString()), "end_date" to value(end.toString()))

/** A read-only catalog operation. */
internal suspend fun RelayRepository.action(name: String, vararg args: Pair<String, JsonElement>): String =
    authorized("/actions/$name", method = "POST", body = arguments(*args))

/** A write operation: the catalog requires a fresh idempotency key per user action. */
private suspend fun RelayRepository.write(name: String, vararg args: Pair<String, JsonElement>): String =
    action(name, *args, "idempotency_key" to value(UUID.randomUUID().toString()))

suspend fun RelayRepository.householdOverview(accountId: String?, start: LocalDate, end: LocalDate): HouseholdOverview =
    json.decodeFromString(action("get_household_overview", *period(start, end),
        *listOfNotNull(accountId?.let { "account_id" to value(it) }).toTypedArray()))

suspend fun RelayRepository.householdReport(accountId: String, start: LocalDate, end: LocalDate): HouseholdReport =
    json.decodeFromString(action("get_household_report", "account_id" to value(accountId), *period(start, end)))

suspend fun RelayRepository.householdSetup(accountId: String): HouseholdSetup =
    json.decodeFromString(action("get_household", "account_id" to value(accountId)))

suspend fun RelayRepository.householdContributions(accountId: String, start: LocalDate, end: LocalDate): List<HouseholdContribution> =
    json.decodeFromString<Paged<HouseholdContribution>>(action("list_household_contributions", "account_id" to value(accountId),
        *period(start, end), "per_page" to JsonPrimitive(100))).data

suspend fun RelayRepository.householdCandidates(accountId: String, start: LocalDate, end: LocalDate): List<HouseholdCandidate> =
    json.decodeFromString<Paged<HouseholdCandidate>>(action("list_household_contribution_candidates", "account_id" to value(accountId),
        *period(start, end), "per_page" to JsonPrimitive(50))).data

/** Records [transactionId] (an inflow of the household account) as [contributorId]'s contribution. */
suspend fun RelayRepository.recordContribution(transactionId: String, contributorId: String, purpose: String = "common") {
    write("record_household_contribution", "transaction_id" to value(transactionId), "contributor_id" to value(contributorId),
        "purpose" to value(purpose))
}

/** Unticks «Aportación al hogar»: Relay will not record that inflow again on its own. */
suspend fun RelayRepository.declineContribution(transactionId: String) {
    write("delete_household_contribution", "transaction_id" to value(transactionId))
}

suspend fun RelayRepository.recordSuggestedContributions(accountId: String, start: LocalDate, end: LocalDate): Int =
    json.decodeFromString<RecordedCount>(write("record_suggested_household_contributions", "account_id" to value(accountId), *period(start, end))).recorded

@Serializable private data class RecordedCount(val recorded: Int = 0)

suspend fun RelayRepository.transactionOptions(transactionId: String): TransactionOptions =
    json.decodeFromString(action("get_transaction", "transaction_id" to value(transactionId)))

suspend fun RelayRepository.setHouseholdAdjustment(transactionId: String, adjustment: Boolean) {
    write("update_transaction", "transaction_id" to value(transactionId), "household_adjustment" to JsonPrimitive(adjustment))
}

/** Who shares one movement of a household account; empty means everyone, by weight. */
suspend fun RelayRepository.setHouseholdSplit(transactionId: String, userIds: List<String>) {
    write("set_transaction_household_split", "transaction_id" to value(transactionId), "user_ids" to JsonArray(userIds.map(::value)))
}

/** The user's share of household expenses in a period, or null when they belong to no household account. */
suspend fun RelayRepository.householdExpenses(start: LocalDate, end: LocalDate): HouseholdExpenses? =
    json.decodeFromString<BreakdownHousehold>(action("get_transactions_breakdown", *period(start, end))).householdExpenses

suspend fun RelayRepository.householdExpenseMovements(key: String, subcategoryId: String?, start: LocalDate, end: LocalDate): HouseholdExpenseMovements {
    val args = buildList {
        addAll(period(start, end))
        add("type" to value("household"))
        add("group_key" to value(key))
        subcategoryId?.let { add("subcategory_id" to value(it)) }
    }
    return json.decodeFromString(action("get_transactions_breakdown_entries", *args.toTypedArray()))
}

