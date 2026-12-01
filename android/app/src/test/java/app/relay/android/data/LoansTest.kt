package app.relay.android.data

import java.math.BigDecimal
import java.util.Locale
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LoansTest {
    private val spain = Locale.forLanguageTag("es-ES")
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
    private fun plain(text: String) = text.replace(' ', ' ').replace(' ', ' ')

    @Test fun ratesReadAsSpanishLendersQuoteThem() {
        assertEquals("1,50 %", plain(formatRate("1.5", spain)))
        assertEquals("3,839 %", plain(formatRate("3.839", spain)))
        assertEquals("—", formatRate(null, spain))
        assertEquals("—", formatRate("n/a", spain))
    }

    @Test fun termsAreWrittenInYearsAndMonths() {
        assertEquals("30 años", formatTerm(360))
        assertEquals("1 año y 1 mes", formatTerm(13))
        assertEquals("11 meses", formatTerm(11))
        assertNull(formatTerm(null))
    }

    @Test fun periodsDescribeTheirTermsAsTheWebDoes() {
        val fixed = LoanRatePeriod(startsOn = "2025-12-12", rateKind = "fixed", baseRate = "2.7", floorRate = "0.0")
        val variable = LoanRatePeriod(startsOn = "2026-12-12", rateKind = "variable", referenceIndex = "euribor_12m", spread = "1.8",
            reviewIntervalMonths = 6, floorRate = "0.5", appliesBonuses = false, lenderName = "Bankinter")
        assertEquals("2,70 % fijo · revisión cada 12 meses", plain(fixed.termsText()))
        assertEquals("Euríbor 12 meses + 1,80 % · revisión cada 6 meses · suelo 0,50 % · sin bonificaciones · Bankinter",
            plain(variable.termsText()))
    }

    @Test fun aRevisionWithoutBonusesLeavesThemOut() {
        val revision = LoanRevision(effectiveOn = "2027-12-12", rate = "3.5", rateKind = "variable", referenceIndex = "other_index",
            referenceIndexName = "Other index", indexValue = "2.0", spread = "1.5", bonusPoints = "0.0")
        assertEquals("Other index 2,00 % + diferencial 1,50 %", plain(revision.compositionText()))
    }

    @Test fun subtypesAndModesHaveSpanishNames() {
        assertEquals("Hipoteca", loanSubtypeName("mortgage"))
        assertEquals("Préstamo", loanSubtypeName(null))
        assertEquals("Reducir cuota", prepaymentModeName("reduce_payment"))
        assertEquals("Reducir plazo", prepaymentModeName("reduce_term"))
        assertEquals("Revisable", rateTypeName("adjustable"))
    }

    @Test fun decimalsAreTypedTheSpanishWay() {
        assertEquals("3.239", decimalInput("3,239"))
        assertEquals("-0.5", decimalInput("−0,5"))
        assertEquals("1234.56", decimalInput("1.234,56"))
        assertEquals("2.7", decimalInput("2,7 %"))
        assertEquals("", decimalInput("  "))
        // Amounts: dots grouping thousands are thousands; rates keep "3.239" as three decimals.
        assertEquals("10000", amountInput("10.000"))
        assertEquals("157500", amountInput("157.500 €"))
        assertEquals("3.239", decimalInput("3.239"))
        assertEquals("3,239", decimalField("3.239"))
        assertTrue(validDecimal("", optional = true))
        assertFalse(validDecimal("abc"))
    }

    @Test fun pointsDeltaIsSigned() {
        assertEquals("+2,339 p.p.", pointsDelta(BigDecimal("2.339"), spain))
        assertEquals("−0,5 p.p.", pointsDelta(BigDecimal("-0.5"), spain))
    }

    @Test fun formsSendWhatTheWebSends() {
        val period = PeriodForm(startsOn = "2026-12-12", kind = "variable", spread = "1,80", baseRate = "9", floorRate = "").payload()
        assertEquals("1.80", period["spread"]!!.jsonPrimitive.content)
        assertEquals("", period["base_rate"]!!.jsonPrimitive.content)
        assertEquals("0", period["floor_rate"]!!.jsonPrimitive.content)
        assertEquals("euribor_12m", period["reference_index"]!!.jsonPrimitive.content)

        val prepayment = PrepaymentForm(paidOn = "2027-01-12", amount = "10.000", fee = "").payload()
        assertEquals("10000", prepayment["amount"]!!.jsonPrimitive.content)
        assertEquals("0", prepayment["fee"]!!.jsonPrimitive.content)
        assertFalse("source_account_id" in prepayment)
        assertFalse(PrepaymentForm(paidOn = "2027-01-12", amount = "100").valid(contractManaged = true))

        val fixed = TermsForm(name = "Hipoteca", rateType = "fixed", changes = listOf(LoanRateChange("2026-01-01", "3"))).payload(structured = false)
        assertFalse("rate_changes" in fixed)
        val variable = TermsForm(name = "Préstamo", rateType = "variable", changes = listOf(LoanRateChange("2026-01-01", "3,5"), LoanRateChange("", "")))
            .payload(structured = false)
        assertEquals(1, variable["rate_changes"]!!.jsonArray.size)
        assertEquals("3.5", variable["rate_changes"]!!.jsonArray[0].jsonObject["rate"]!!.jsonPrimitive.content)
        assertFalse("rate_changes" in TermsForm(name = "x", rateType = "variable").payload(structured = true))
    }

    @Test fun theSimulatorLeavesBlanksToTheServer() {
        val plain = ScenarioForm().query().toMap()
        assertEquals(mapOf("prepayment_mode" to "reduce_term", "index_shift" to "0"), plain)
        val change = ScenarioForm(prepaymentAmount = "10.000", changeKind = "fixed", changeRate = "2,5", changeSpread = "9").query().toMap()
        assertEquals("10000", change["prepayment_amount"])
        assertEquals("2.5", change["change_rate"])
        assertNull(change["change_spread"])
        assertEquals("false", change["keep_bonuses"])
    }

    @Test fun scheduleYearsAddUpEachCalendarYear() {
        val years = scheduleYears(listOf(
            LoanPayment(1, "2026-01-12", "500", "300", "200", endingBalance = "9700", past = true),
            LoanPayment(2, "2026-02-12", "500", "301", "199", prepayment = "1000", endingBalance = "8399", past = true),
            LoanPayment(3, "2027-01-12", "480", "300", "180", endingBalance = "8099"),
        ))
        assertEquals(2, years.size)
        assertEquals(BigDecimal("1000"), years[0].payment)
        assertEquals(BigDecimal("1000"), years[0].prepayment)
        assertEquals(BigDecimal("8399"), years[0].endingBalance)
        assertTrue(years[0].past)
        assertFalse(years[1].past)
    }

    @Test fun theLoanDetailDecodesEverythingTheWebReads() {
        val detail = json.decodeFromString<LoanDetail>(DETAIL)
        assertTrue(detail.canEdit)
        assertFalse(detail.canEditIndex)
        assertEquals("acc-household", detail.summary.payingAccountId)
        assertTrue(detail.terms.contractManaged)
        assertTrue(detail.terms.daily)
        assertEquals("1.6", detail.terms.leverageRatio!!.content)
        assertEquals("rp-1", detail.rate.periods.single().id)
        assertEquals("rb-1", detail.rate.bonuses.single().id)
        assertEquals("965.0", detail.rate.bonuses.single().annualSaving!!.amount.content)
        assertEquals("rr-1", detail.rate.revisions.first().id)
        assertNull(detail.rate.nextRevision!!.id)
        assertEquals("731.12", detail.rate.nextRevision!!.newPayment!!.amount.content)
        assertEquals(1, detail.rate.forecast.size)
        assertEquals("3.239", detail.rate.index!!.latest!!.value)
        assertEquals("1.1" to BigDecimal("2.139"), detail.rate.index!!.yearAgo()!!.let { it.first to it.second.stripTrailingZeros() })
        assertEquals("3.84", detail.schedule!!.payments.last().rate)
        assertEquals(12, detail.schedule!!.projection.monthsSaved)
        assertEquals("pp-1", detail.prepayments.single().id)
        assertEquals("Bankinter Hipoteca", detail.contract.series!!.sourceAccountName)
        assertEquals("fe-1", detail.contract.foreignEntries.single().id)
        assertEquals("acc-1", detail.writeOptions!!.sourceAccounts.single().id)
        assertEquals("2026-12-12", detail.writeOptions!!.nextPaymentDate)
    }

    @Test fun aScenarioPicksTheModeThatSavesMore() {
        val scenario = json.decodeFromString<LoanScenario>(SCENARIO)
        assertEquals("reduce_term", scenario.bestMode)
        assertEquals("2026-12-12", scenario.inputs.prepaymentOn)
        assertEquals(2, scenario.sensitivity.size)
        assertNull(scenario.sensitivity[0].proposal)
    }

    @Test fun interestEntriesDescribeTheirRates() {
        val entries = json.decodeFromString<LoanInterestEntries>("""
            {"currency":"EUR","interest_entries":[{"id":"e1","date":"2026-11-12","name":"Intereses","amount":{"amount":"196.41","currency":"EUR"},
            "from":"2026-10-12","to":"2026-11-12","days":31,"average_balance":"153900.0","rates":[{"from":"2026-10-12","rate":"1.5"}],"accrual":"daily"}]}
        """.trimIndent())
        assertEquals("1,50 %", plain(entries.entries.single().ratesText))
    }

    private companion object {
        val MONEY = """{"amount":"153665.1","currency":"EUR"}"""
        val ACCOUNT = """{"id":"acc-loan","name":"Hipoteca","balance_cents":15366510,"currency":"EUR","classification":"liability",
            "account_type":"loan","subtype":"mortgage","household":false,"finance_share":1,"excluded_from_net_worth":true}"""
        val DETAIL = """
        {"as_of":"2026-12-01","can_edit":true,"can_edit_index":false,"account":$ACCOUNT,
         "summary":{"currency":"EUR","current_debt":$MONEY,"original_principal":{"amount":"157500.0","currency":"EUR"},"repaid_ratio":0.0243,
           "current_rate":"1.5","rate_type":"variable","structured_rate":true,"interest_tracking":true,"payment":{"amount":"543.56","currency":"EUR"},
           "next_payment_date":"2026-12-12","next_payment_number":12,"term_months":360,"remaining_months":349,"paying_account_id":"acc-household"},
         "current_instalment":{"number":12,"date":"2026-12-12","total":{"amount":"543.56","currency":"EUR"},"principal":{"amount":"351.0","currency":"EUR"},
           "interest":{"amount":"192.56","currency":"EUR"},"insurance":{"amount":"0.0","currency":"EUR"},"ratios":{"principal":0.6458,"interest":0.3542,"insurance":0.0}},
         "terms":{"subtype":"mortgage","mortgage":true,"rate_type":"variable","interest_accrual":"daily","interest_tracking":true,"contract_managed":true,
           "origination_date":"2025-12-12","maturity_date":"2055-12-12","term_months":360,"months_elapsed":11,"remaining_months":349,
           "original_payoff_date":"2055-12-12","total_cost":null,"insurance":false,"total_insurance":null,"insurance_rate":null,"insurance_rate_type":null,
           "down_payment":{"amount":"40000.0","currency":"EUR"},"leverage_ratio":"1.6","leverage_band":"moderate","initial_balance":"157500.0",
           "interest_rate":"2.7","start_date":"2025-12-12","rate_changes":[]},
         "rate":{"structured":true,"current_rate":"1.5","exact_interest":true,
           "current":{"id":"rr-1","effective_on":"2025-12-12","rate":"1.5","rate_kind":"fixed","status":"confirmed","base_rate":"2.7","bonus_points":"1.2","composition":"x"},
           "next_revision":{"id":null,"effective_on":"2026-12-12","rate":"3.839","rate_kind":"variable","status":"projected","reference_index":"euribor_12m",
             "reference_index_name":"Euribor 12M","index_month":"2026-10-01","index_value":"3.239","spread":"1.8","bonus_points":"1.2","composition":"x",
             "new_payment":{"amount":"731.12","currency":"EUR"},"new_payment_date":"2027-01-12"},
           "revisions":[{"id":"rr-1","effective_on":"2025-12-12","rate":"1.5","rate_kind":"fixed","status":"confirmed","bonus_points":"1.2"}],
           "forecast":[{"id":null,"effective_on":"2027-12-12","rate":"3.839","rate_kind":"variable","status":"projected","bonus_points":"1.2"}],
           "index_gap":null,
           "periods":[{"id":"rp-1","starts_on":"2025-12-12","rate_kind":"fixed","base_rate":"2.7","reference_index":null,"reference_index_name":null,
             "spread":null,"floor_rate":"0.0","review_interval_months":12,"applies_bonuses":true,"lender_name":null}],
           "bonus_balance":$MONEY,
           "bonuses":[{"id":"rb-1","name":"Seguro de vida","kind":"life_insurance","points":"0.6","active":true,"annual_cost":{"amount":"176.13","currency":"EUR"},
             "annual_saving":{"amount":"965.0","currency":"EUR"},"annual_net":{"amount":"788.87","currency":"EUR"}}],
           "index":{"key":"euribor_12m","name":"Euribor 12M","auto_import":true,"latest":{"month":"2026-10-01","value":"3.239","source":"ecb"},
             "history":[{"month":"2025-10-01","value":"1.1","source":"ecb"},{"month":"2026-10-01","value":"3.239","source":"ecb"}],"assumption":"flat"}},
         "schedule":{"currency":"EUR","re_amortising":true,"opening_payment":{"amount":"543.56","currency":"EUR"},"total_interest":{"amount":"90000.0","currency":"EUR"},
           "total_paid":{"amount":"247500.0","currency":"EUR"},"remaining_interest":{"amount":"88000.0","currency":"EUR"},"payoff_date":"2055-12-12",
           "projected_payoff_date":"2054-12-12","projection":{"applicable":true,"converged":true,"months_saved":12,"interest_saved":{"amount":"3000.0","currency":"EUR"},"balloon":null},
           "payments":[{"number":1,"date":"2026-01-12","payment":"543.56","principal":"350.0","interest":"193.56","prepayment":"0.0","ending_balance":"157150.0","rate":"1.5","past":true},
             {"number":2,"date":"2027-01-12","payment":"731.12","principal":"240.0","interest":"491.12","prepayment":"0.0","ending_balance":"156910.0","rate":"3.84","past":false}]},
         "prepayments":[{"id":"pp-1","paid_on":"2026-06-12","amount":{"amount":"1000.0","currency":"EUR"},"fee":{"amount":"0.0","currency":"EUR"},"mode":"reduce_term","notes":null,"linked":true}],
         "contract":{"managed":true,"series":{"title":"Cuota Hipoteca","source_account_name":"Bankinter Hipoteca","next_run_date":"2026-12-12","next_amount":{"amount":"543.56","currency":"EUR"}},
           "foreign_entries":[{"id":"fe-1","date":"2026-05-01","name":"Ajuste","amount":{"amount":"10.0","currency":"EUR"},"entryable_type":"Transaction"}]},
         "write_options":{"source_accounts":[{"id":"acc-1","name":"Nómina"}],"series_candidates":[],"default_series_title":"Cuota Hipoteca","next_payment_date":"2026-12-12"}}
        """.trimIndent()

        val OUTCOME = """{"next_payment":{"amount":"543.56","currency":"EUR"},"payment_after_change":{"amount":"731.12","currency":"EUR"},
            "remaining_interest":{"amount":"88000.0","currency":"EUR"},"remaining_paid":{"amount":"240000.0","currency":"EUR"},
            "costs":{"amount":"0.0","currency":"EUR"},"total_cost":{"amount":"240000.0","currency":"EUR"},"payoff_date":"2055-12-12"}"""
        val SCENARIO = """
        {"as_of":"2026-12-01","currency":"EUR","structured":true,
         "inputs":{"index_shift":"0.0","change_kind":null,"change_on":"2026-12-12","prepayment_amount":"10000.0","prepayment_on":"2026-12-12","prepayment_mode":"reduce_term"},
         "latest_index":{"index_key":"euribor_12m","name":"Euribor 12M","month":"2026-10-01","value":"3.239"},
         "baseline":$OUTCOME,"proposal":$OUTCOME,"net_saving":{"amount":"9000.0","currency":"EUR"},"months_saved":30,
         "sensitivity":[{"shift":"-1.0","index_value":"2.239","baseline":$OUTCOME,"proposal":null},{"shift":"0.0","index_value":"3.239","baseline":$OUTCOME,"proposal":$OUTCOME}],
         "prepayment_modes":[{"mode":"reduce_term","outcome":$OUTCOME,"net_saving":{"amount":"9000.0","currency":"EUR"},"months_saved":30},
           {"mode":"reduce_payment","outcome":$OUTCOME,"net_saving":{"amount":"4000.0","currency":"EUR"},"months_saved":0}]}
        """.trimIndent()
    }
}
