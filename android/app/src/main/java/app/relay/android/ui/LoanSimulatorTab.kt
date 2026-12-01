package app.relay.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.relay.android.data.LoanDetail
import app.relay.android.data.LoanScenario
import app.relay.android.data.Money
import app.relay.android.data.ScenarioForm
import app.relay.android.data.ScenarioOutcome
import app.relay.android.data.ScenarioSensitivity
import app.relay.android.data.formatRate
import app.relay.android.data.indexName
import app.relay.android.data.monthText
import app.relay.android.data.prepaymentModeName
import app.relay.android.data.validDecimal
import java.math.BigDecimal
import kotlinx.coroutines.CancellationException

private val OUTCOME_ROWS: List<Pair<String, (ScenarioOutcome) -> Any?>> = listOf(
    "Próxima cuota" to { it.nextPayment },
    "Cuota tras el cambio" to { it.paymentAfterChange },
    "Intereses por pagar" to { it.remainingInterest },
    "Costes del cambio" to { it.costs },
    "Coste total pendiente" to { it.totalCost },
    "Fin del préstamo" to { it.payoffDate },
)

private fun outcomeText(value: Any?): String = when (value) {
    null -> "—"
    is Money -> value.loanText()
    is String -> loanDate(value)
    else -> value.toString()
}

/**
 * Web Simulator tab: the loan as it stands against an extra repayment, an index shift or a change of terms, computed
 * by the server (`GET /loans/{id}/scenario`). Nothing is saved.
 */
@Composable internal fun LoanSimulator(detail: LoanDetail, loans: Loans, version: Int) {
    val id = detail.account.id
    var form by remember(id) { mutableStateOf(ScenarioForm()) }
    var result by remember(id) { mutableStateOf<LoanScenario?>(null) }
    var error by remember(id) { mutableStateOf<String?>(null) }
    var busy by remember(id) { mutableStateOf(false) }
    var request by remember(id) { mutableStateOf<ScenarioForm?>(ScenarioForm()) }
    var generation by remember(id) { mutableIntStateOf(0) }
    val structured = detail.rate.structured

    LaunchedEffect(id, version, generation) {
        val query = request ?: return@LaunchedEffect
        busy = true
        error = null
        try {
            val scenario = loans.scenario(id, query)
            result = scenario
            // The first answer fills the server's defaults (next revision, next instalment) into what is still empty.
            form = form.copy(prepaymentOn = form.prepaymentOn.ifEmpty { scenario.inputs.prepaymentOn.orEmpty() },
                changeOn = form.changeOn.ifEmpty { scenario.inputs.changeOn.orEmpty() })
        } catch (failure: CancellationException) {
            throw failure
        } catch (failure: Throwable) {
            error = failure.message ?: "No se pudo simular."
        } finally {
            busy = false
        }
    }
    fun run(query: ScenarioForm) { request = query; generation++ }

    val valid = validDecimal(form.prepaymentAmount, optional = true, amount = true) && validDecimal(form.prepaymentFee, optional = true, amount = true) &&
        validDecimal(form.indexShift, optional = true) && validDecimal(form.changeRate, optional = true) &&
        validDecimal(form.changeSpread, optional = true) && validDecimal(form.changeCost, optional = true, amount = true)

    Column(Modifier.fillMaxWidth().padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(0.dp)) {
        LoanNotice(buildString {
            append("Compara el préstamo tal como está con un cambio de condiciones o una amortización anticipada. No se guarda nada.")
            result?.latestIndex?.let { append(" Base: ${indexName(it.indexKey, it.name)} ${formatRate(it.value)} (${monthText(it.month) ?: it.month}).") }
        }, Relay.blue, Icons.Outlined.Info)
        LoanCard("Amortización anticipada") {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                LoanTextField("Importe", form.prepaymentAmount, { form = form.copy(prepaymentAmount = it) }, Modifier.weight(1f), placeholder = "0,00",
                    error = !validDecimal(form.prepaymentAmount, optional = true, amount = true))
                LoanTextField("Comisión", form.prepaymentFee, { form = form.copy(prepaymentFee = it) }, Modifier.weight(1f), placeholder = "0,00",
                    error = !validDecimal(form.prepaymentFee, optional = true, amount = true))
            }
            LoanDateField("Fecha", form.prepaymentOn, { form = form.copy(prepaymentOn = it) }, emptyText = "La próxima cuota")
            LoanSelect("Modalidad", listOf("reduce_term" to "Reducir plazo", "reduce_payment" to "Reducir cuota"), form.prepaymentMode,
                { form = form.copy(prepaymentMode = it) })
        }
        if (structured) {
            LoanCard("Euríbor") {
                LoanTextField("Variación sobre el último valor (puntos)", form.indexShift, { form = form.copy(indexShift = it) },
                    error = !validDecimal(form.indexShift, optional = true),
                    supporting = "Se aplica a todas las revisiones futuras. Por ejemplo, 0,5 si crees que subirá medio punto.")
            }
            LoanCard("Cambio de condiciones") {
                LoanSelect("Nuevas condiciones", listOf("" to "Sin cambio", "fixed" to "Pasar a fijo", "variable" to "Otra oferta variable"),
                    form.changeKind, { form = form.copy(changeKind = it) })
                val changing = form.changeKind.isNotEmpty()
                LoanDateField("Desde", form.changeOn, { form = form.copy(changeOn = it) }, enabled = changing, emptyText = "La próxima revisión")
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (form.changeKind == "variable") {
                        LoanTextField("Diferencial (%)", form.changeSpread, { form = form.copy(changeSpread = it) }, Modifier.weight(1f),
                            error = !validDecimal(form.changeSpread, optional = true))
                    } else {
                        LoanTextField("Tipo fijo final (%)", form.changeRate, { form = form.copy(changeRate = it) }, Modifier.weight(1f), enabled = changing,
                            error = !validDecimal(form.changeRate, optional = true))
                    }
                    LoanTextField("Coste del cambio", form.changeCost, { form = form.copy(changeCost = it) }, Modifier.weight(1f), enabled = changing,
                        placeholder = "0,00", error = !validDecimal(form.changeCost, optional = true, amount = true))
                }
                LoanSwitch("Mantener las bonificaciones", null, form.keepBonuses, enabled = changing) { form = form.copy(keepBonuses = it) }
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { form = ScenarioForm(); run(ScenarioForm()) }) { Text("Restablecer") }
            GradientButton(onClick = { run(form) }, modifier = Modifier.weight(1f), enabled = valid, busy = busy) {
                Text("Simular", color = Color.White)
            }
        }
        error?.let { ErrorBanner(it, Modifier.padding(top = 12.dp)) }
        val scenario = result
        if (scenario == null) {
            if (error == null) Skeleton(Modifier.fillMaxWidth().padding(top = 12.dp), height = 160.dp)
        } else {
            ScenarioResults(scenario)
        }
    }
}

@Composable private fun ScenarioResults(scenario: LoanScenario) {
    val currency = scenario.currency
    val proposal = scenario.proposal
    if (proposal == null) {
        Row(Modifier.padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.AutoAwesome, null, tint = Relay.muted)
            Spacer(Modifier.width(8.dp))
            Text("Introduce una amortización o un cambio de condiciones para comparar.", color = Relay.muted, style = MaterialTheme.typography.bodyMedium)
        }
    } else {
        val saving = scenario.netSaving?.decimal ?: BigDecimal.ZERO
        val change = delta(proposal.paymentAfterChange, scenario.baseline.paymentAfterChange)
        LoanCard("Resultado") {
            TileGrid(listOf(
                { m -> LoanTile("Ahorro neto", scenario.netSaving.loanText(), m, hint = "Intereses ahorrados menos costes",
                    valueTone = when (saving.signum()) { 1 -> Relay.income; -1 -> Relay.danger; else -> null }) },
                { m -> LoanTile("Cuota tras el cambio", proposal.paymentAfterChange.loanText(), m,
                    hint = change?.let { "${loanSigned(it, currency)} al mes" }, hintTone = change?.let(::deltaTone)) },
                { m -> LoanTile("Meses ahorrados", "${scenario.monthsSaved ?: 0}", m, hint = "Fin ${loanDate(proposal.payoffDate)}") },
            ))
        }
    }
    if (scenario.prepaymentModes.isNotEmpty()) {
        val best = scenario.bestMode
        LoanCard("Reducir plazo o reducir cuota") {
            scenario.prepaymentModes.forEachIndexed { index, option ->
                if (index > 0) HorizontalDivider(color = Relay.border)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(prepaymentModeName(option.mode), style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                    if (option.mode == best) LoanTag("Más ahorro", Relay.income)
                }
                LoanRow("Cuota", option.outcome.paymentAfterChange.loanText())
                LoanRow("Fin", loanDate(option.outcome.payoffDate))
                LoanRow("Meses ahorrados", "${option.monthsSaved ?: 0}")
                LoanRow("Intereses por pagar", option.outcome.remainingInterest.loanText())
                LoanRow("Ahorro neto", option.netSaving.loanText(), tone = Relay.income)
            }
        }
    }
    LoanCard("Comparación", subtitle = if (proposal != null) "Actual → escenario" else null) {
        OUTCOME_ROWS.forEach { (label, pick) ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label, style = MaterialTheme.typography.bodyMedium, color = Relay.secondary, modifier = Modifier.weight(1f))
                Column(horizontalAlignment = Alignment.End) {
                    Text(outcomeText(pick(scenario.baseline)), style = MaterialTheme.typography.bodyMedium.merge(tabular),
                        color = if (proposal != null) Relay.muted else Relay.text)
                    proposal?.let { Text(outcomeText(pick(it)), style = MaterialTheme.typography.bodyMedium.merge(tabular).copy(fontWeight = FontWeight.SemiBold)) }
                }
            }
        }
    }
    if (scenario.sensitivity.isNotEmpty()) {
        LoanCard("Si el Euríbor cambia", subtitle = "Último valor −1, 0, +1 y +2 puntos") {
            scenario.sensitivity.forEachIndexed { index, row ->
                if (index > 0) HorizontalDivider(color = Relay.border)
                SensitivityRow(row, currency, proposal != null)
            }
        }
    }
}

@Composable private fun SensitivityRow(row: ScenarioSensitivity, currency: String, compare: Boolean) {
    val current = row.shift.toBigDecimalOrNull()?.signum() == 0
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(row.indexValue?.let(::formatRate) ?: row.shift, style = MaterialTheme.typography.titleSmall.merge(tabular), modifier = Modifier.weight(1f))
            if (current) LoanTag("Hoy", Relay.blue)
        }
        LoanRow("Cuota actual", row.baseline.paymentAfterChange.loanText())
        LoanRow("Intereses", row.baseline.remainingInterest.loanText())
        if (compare) {
            LoanRow("Cuota escenario", row.proposal?.paymentAfterChange.loanText())
            val cost = row.proposal?.totalCost?.let { proposal -> row.baseline.totalCost?.let { proposal.decimal - it.decimal } } ?: BigDecimal.ZERO
            LoanRow("Diferencia de coste", loanSigned(cost, currency), tone = deltaTone(cost))
        }
    }
}

private fun delta(after: Money?, before: Money?): BigDecimal? {
    if (after == null || before == null) return null
    return (after.decimal - before.decimal).takeIf { it.abs() >= BigDecimal("0.005") }
}
