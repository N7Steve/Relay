package app.relay.android.data

import app.relay.android.ui.ThemeChoice
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HouseholdTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

    @Test fun decodesTheOverviewAsTheActionReturnsIt() {
        val overview = json.decodeFromString<HouseholdOverview>("""
            {"currency":"EUR","start_date":"2026-12-01","end_date":"2026-12-31","account_id":"h1",
             "accounts":[{"account_id":"h1","name":"Bankinter Hipoteca","currency":"EUR","capabilities":{"read":true,"annotate":true,"write":true}}],
             "wealth_accounts":true,"portfolio":{"assets":"120000.5","liabilities":"3000","net":"117000.5"},
             "history":{"start_date":"2025-12-01","end_date":"2026-12-01","points":[{"date":"2025-12-01","value":"100000"},{"date":"2026-12-01","value":"117000.5"}],
               "trend":{"current":"117000.5","previous":"100000","value":"17000.5","percent":17.0,"favorable_direction":"up"}},
             "lifetime":{"start_date":"2025-12-12","end_date":"2026-12-01","currency":"EUR","members":[
               {"user_id":"u1","name":"Esteban","share_weight":1,"contributed":"10200","contributed_common":"10200","contributed_specific":"0","withdrawn":"0","shortfall":"0","ahead":"200"},
               {"user_id":"u2","name":"María","share_weight":1,"contributed":"10000","contributed_common":"10000","contributed_specific":"0","withdrawn":"0","shortfall":"200","ahead":"0"},
               {"user_id":"u3","name":"Daniel","share_weight":1,"contributed":"10200","contributed_common":"10200","contributed_specific":"0","withdrawn":"0","shortfall":"0","ahead":"0"}]},
             "contribution_months":[{"month":"2026-11-01","members":{"u1":"600","u2":"600"}}],
             "adjustments":[{"id":"e1","transaction_id":"t1","name":"Devolución","date":"2026-12-03","amount":"40","currency":"EUR","account_id":"h1"}],
             "expenses":[]}
        """.trimIndent())

        assertEquals("Bankinter Hipoteca", overview.selected?.name)
        assertTrue(overview.selected!!.writable)
        assertEquals("117000.5", overview.portfolio?.net)
        assertEquals(1, overview.adjustments.size)
        val positions = fundPositions(overview.lifetime!!.members)
        assertEquals(listOf(FundState.Ahead, FundState.Pending, FundState.Done), positions.map { it.state })
        assertEquals(10000f / 10200f, positions[1].progress, 0.0001f)
        assertEquals(1f, positions[0].progress, 0f)
    }

    @Test fun overviewWithoutHouseholdOrRatesStaysUsable() {
        val overview = json.decodeFromString<HouseholdOverview>("""
            {"currency":"EUR","start_date":"2026-12-01","end_date":"2026-12-31","account_id":null,"accounts":[],
             "wealth_accounts":false,"portfolio":null,"history":null,"lifetime":null,"contribution_months":null,"adjustments":[],"expenses":[]}
        """.trimIndent())
        assertNull(overview.accountId)
        assertNull(overview.contributionMonths)
        assertFalse(overview.wealthAccounts)
    }

    @Test fun decodesTheMonthlyReportAndTransactionOptions() {
        val report = json.decodeFromString<HouseholdReport>("""
            {"account_id":"h1","account_name":"Bankinter Hipoteca","currency":"EUR","start_date":"2026-11-01","end_date":"2026-11-30",
             "totals":{"expenses":"620.4","contributions":"1200","contributions_common":"1200","contributions_specific":"0","withdrawals":"0",
               "compensations":"40","other_inflows":"0","pending_amount":"0","pending_count":0,"other_outflows":"0","net_activity":"539.6","mortgage_paid":"543.56"},
             "members":[{"user_id":"u1","name":"Esteban","share_weight":1,"contributed":"600","contributed_common":"600","contributed_specific":"0",
               "withdrawn":"0","compensated":"40","share":"206.8","balance":"393.2","common_fund":{"target":"600","pending":"0","ahead":"0"}}],
             "categories":[{"category_id":null,"category_name":null,"amount":"620.4","shares":{"u1":"206.8"}}]}
        """.trimIndent())
        assertEquals("543.56", report.totals.mortgagePaid)
        assertEquals("206.8", report.categories.single().shares["u1"])

        val options = json.decodeFromString<TransactionOptions>("""
            {"id":"e9","transaction_id":"t9","name":"Transferencia","date":"2026-11-02","amount":"-600","currency":"EUR",
             "transaction":{"category_id":null,"kind":"funds_movement","household_user_ids":["u1","u2"],"household_adjustment":false,"household_contribution":true},
             "household":{"account_id":"h1","inflow_transaction_id":"t10","contribution":true,"contributor_id":"u1","purpose":"common",
               "suggested_contributor_id":null,"declined":false}}
        """.trimIndent())
        assertEquals("t10", options.household?.inflowTransactionId)
        assertEquals(listOf("u1", "u2"), options.transaction.householdUserIds)
    }

    @Test fun householdExpensesAreOptionalInTheBreakdown() {
        val none = json.decodeFromString<BreakdownHousehold>("""{"groups":[],"totals":{},"household_expenses":null}""")
        assertNull(none.householdExpenses)
        val some = json.decodeFromString<BreakdownHousehold>("""
            {"groups":[],"household_expenses":{"total":"206.8","household_total":"620.4","accounts":[{"account_id":"h1","name":"Bankinter Hipoteca"}],
             "categories":[{"key":"c1","category_id":"c1","name":"Hipoteca","color":"#6471eb","icon":"house","total":"181.19","household_total":"543.56","account_ids":["h1"]}]}}
        """.trimIndent())
        assertEquals("181.19", some.householdExpenses?.categories?.single()?.total)
    }

    @Test fun accountsCountTheirShareAndDebtsLeftOutOfNetWorth() {
        val household = Account(id = "h1", name = "Común", balanceCents = 90_000, currency = "EUR", household = true, financeShare = 1.0 / 3)
        val mortgage = Account(id = "m1", name = "Hipoteca", balanceCents = 15_366_510, currency = "EUR", classification = "liability",
            excludedFromNetWorth = true)
        assertEquals(30_000, household.shareCents)
        assertEquals(30_000, household.netWorthCents)
        assertEquals(0, mortgage.netWorthCents)
        assertEquals(15_366_510, mortgage.shareCents)
    }

    @Test fun realMovementsLeaveOutTransfersValuationsAndInterest() {
        fun tx(kind: String? = null, transfer: TransferRef? = null, native: String? = null) =
            Transaction(id = "t", date = "2026-12-01", currency = "EUR", kind = kind, transfer = transfer, nativeOperation = native)
        assertTrue(tx("standard").isRealMovement)
        assertFalse(tx("loan_interest").isRealMovement)
        assertFalse(tx("investment_value_adjustment").isRealMovement)
        assertFalse(tx(transfer = TransferRef("x")).isRealMovement)
        assertFalse(tx(native = "valuation").isRealMovement)
    }

    @Test fun themesMatchTheWebChoicesAndLegacyNames() {
        assertEquals(
            listOf("light", "dark", "relay", "ilos", "grafito", "aurora", "ocaso", "malva", "medianoche", "abisal", "boreal", "nebulosa"),
            ThemeChoice.entries.map { it.key },
        )
        assertEquals(ThemeChoice.Brand, ThemeChoice.from("future-theme"))
        assertEquals(ThemeChoice.Aurora, ThemeChoice.from("laguna"))
        assertEquals(ThemeChoice.Ocaso, ThemeChoice.from("duna"))
        assertEquals(ThemeChoice.Brand, ThemeChoice.from(null))
        assertFalse(ThemeChoice.Light.palette.dark)
        assertTrue(ThemeChoice.entries.filter { it != ThemeChoice.Light }.all { it.palette.dark })
    }
}
