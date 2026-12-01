package app.relay.android.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import app.relay.android.data.LoanDetail
import app.relay.android.data.LoanRevision
import app.relay.android.data.decimalOrZero
import app.relay.android.data.formatMoney
import app.relay.android.data.formatRate
import app.relay.android.data.indexName
import app.relay.android.data.indexSourceName
import app.relay.android.data.monthText
import app.relay.android.data.pointsDelta
import app.relay.android.data.reviewLoan
import java.math.BigDecimal
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** Years ahead of today the index chart projects: the forecast is flat, so further out only squashes the history. */
private const val FORECAST_YEARS = 5L

/**
 * Web "Tipos de interés" tab: the rate in force and how it is built, the next revision, the index history and its
 * forecast, the revisions (to confirm against the lender's letter), the periods and the bonuses, with their forms.
 */
internal fun LazyListScope.ratesTab(detail: LoanDetail, loans: Loans, open: (LoanSheet) -> Unit) {
    val rate = detail.rate
    if (!rate.structured) {
        item(key = "rate-plain") { PlainRateCard(detail, open) }
        if (detail.terms.rateChanges.isNotEmpty()) item(key = "rate-changes") { RateChangesCard(detail) }
        return
    }
    if (!rate.exactInterest) item(key = "rate-approx") {
        LoanNotice("Los intereses no se registran con devengo diario: la deuda puede diferir unos céntimos de la del banco.", Relay.blue,
            Icons.Outlined.Info, Modifier.padding(top = 12.dp))
    }
    rate.indexGap?.let { gap ->
        item(key = "rate-gap") {
            LoanNotice("Falta el valor del índice para la revisión del ${loanDate(gap)}: desde ahí no se pueden calcular los intereses.",
                Relay.danger, Icons.Outlined.WarningAmber, Modifier.padding(top = 12.dp))
        }
    }
    item(key = "rate-current") { CurrentRateCard(detail) }
    item(key = "rate-next") { NextRevisionCard(detail) }
    rate.index?.let { item(key = "rate-index") { IndexCard(detail, open) } }
    if (rate.forecast.isNotEmpty()) item(key = "rate-forecast") { ForecastCard(detail) }
    item(key = "rate-revisions") { RevisionsCard(detail, loans, open) }
    item(key = "rate-periods") { PeriodsCard(detail, open) }
    item(key = "rate-bonuses") { BonusesCard(detail, open) }
}

@Composable private fun PlainRateCard(detail: LoanDetail, open: (LoanSheet) -> Unit) {
    LoanCard("Tipo de interés", subtitle = formatRate(detail.rate.currentRate)) {
        Text("Este préstamo no tiene tramos de tipo: usa un tipo ${if (detail.summary.rateType == "fixed") "fijo" else "con los cambios registrados"}. " +
            "Describe cómo se forma el tipo (un tramo fijo, un índice más un diferencial, bonificaciones) y Relay lo revisará en cada fecha, " +
            "mantendrá intactas las revisiones pasadas y estimará la próxima cuota.", style = MaterialTheme.typography.bodyMedium, color = Relay.secondary)
        if (detail.canEdit) {
            if (detail.terms.maturityDate != null) LoanAction("Añadir tramo", Icons.Outlined.Add) { open(LoanSheet.Period(null)) }
            else LoanNotice("Indica primero la fecha de inicio y el plazo del préstamo (Editar condiciones).", Relay.blue, Icons.Outlined.Info)
        }
    }
}

/** Recorded rate changes of a loan without periods, each with its move from the rate before. */
@Composable private fun RateChangesCard(detail: LoanDetail) {
    val changes = detail.terms.rateChanges
    val today = detail.today.toString()
    val inForce = changes.lastOrNull { it.effectiveDate <= today }
    LoanCard("Cambios de tipo", subtitle = "Cada tipo se aplica desde su fecha hasta el siguiente") {
        var previous = detail.terms.interestRate
        changes.forEachIndexed { index, change ->
            if (index > 0) HorizontalDivider(color = Relay.border)
            val delta = previous?.let { change.rate.decimalOrZero() - it.decimalOrZero() }
            previous = change.rate
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(loanDate(change.effectiveDate), style = MaterialTheme.typography.bodyMedium)
                    delta?.let { Text(pointsDelta(it), style = MaterialTheme.typography.labelMedium, color = deltaTone(it)) }
                }
                Text(formatRate(change.rate), style = MaterialTheme.typography.titleSmall.merge(tabular))
                Spacer(Modifier.width(8.dp))
                when {
                    change == inForce -> LoanTag("Vigente", Relay.income)
                    change.effectiveDate > today -> LoanTag("Futuro", Relay.secondary)
                    else -> LoanTag("Anterior", Relay.muted)
                }
            }
        }
        LoanHint("Antes del primer cambio se aplica el tipo inicial del contrato (${formatRate(detail.terms.interestRate)}). " +
            "Se editan en las condiciones del préstamo.")
    }
}

/** Higher rates and instalments cost more: red; lower: green. */
internal fun deltaTone(delta: BigDecimal): Color = when (delta.signum()) { 1 -> Relay.danger; -1 -> Relay.income; else -> Relay.muted }

@Composable private fun CurrentRateCard(detail: LoanDetail) {
    val current = detail.rate.current
    LoanCard("Tipo actual", subtitle = current?.let { if (it.variable) "Variable" else "Fijo" }) {
        Text(formatRate(current?.rate ?: detail.rate.currentRate), style = MaterialTheme.typography.headlineMedium.merge(tabular))
        current?.let { TileGrid(rateParts(it)) }
        LoanRow("Cuota actual", detail.summary.payment.loanText())
    }
}

/** The parts a revision's rate is built from: index and spread (or the fixed rate), minus bonuses. */
private fun rateParts(revision: LoanRevision): List<@Composable (Modifier) -> Unit> = buildList {
    if (revision.variable) {
        add { m -> LoanTile("${indexName(revision.referenceIndex, revision.referenceIndexName)} · ${monthText(revision.indexMonth) ?: "—"}",
            formatRate(revision.indexValue), m) }
        add { m -> LoanTile("+ Diferencial", formatRate(revision.spread), m) }
    } else {
        add { m -> LoanTile("Tipo fijo", formatRate(revision.baseRate), m) }
    }
    if (revision.bonusPoints.decimalOrZero().signum() > 0) add { m -> LoanTile("− Bonificaciones", formatRate(revision.bonusPoints), m) }
}

@Composable private fun NextRevisionCard(detail: LoanDetail) {
    val next = detail.rate.nextRevision
    val days = next?.let { runCatching { ChronoUnit.DAYS.between(detail.today, LocalDate.parse(it.effectiveOn)) }.getOrNull() }
    LoanCard("Próxima revisión", subtitle = when { next == null -> null; days == 1L -> "mañana"; days != null -> "en $days días"; else -> null }) {
        if (next == null) {
            Text("Ninguna", style = MaterialTheme.typography.titleLarge)
            return@LoanCard
        }
        Text(loanDate(next.effectiveOn), style = MaterialTheme.typography.titleLarge)
        val current = detail.rate.current
        val rateDelta = current?.let { next.rate.decimalOrZero() - it.rate.decimalOrZero() }?.takeIf { it.abs() >= BigDecimal("0.0005") }
        val payment = detail.summary.payment
        val paymentDelta = next.newPayment?.let { new -> payment?.let { new.decimal - it.decimal } }?.takeIf { it.abs() >= BigDecimal("0.005") }
        TileGrid(listOf(
            { m -> LoanTile("Tipo estimado", formatRate(next.rate), m, hint = rateDelta?.let(::pointsDelta), hintTone = rateDelta?.let(::deltaTone)) },
            { m ->
                LoanTile(next.newPaymentDate?.let { "Cuota desde ${loanDate(it)}" } ?: "Nueva cuota", next.newPayment.loanText(), m,
                    hint = paymentDelta?.let { "${loanSigned(it, detail.summary.currency)} al mes" }, hintTone = paymentDelta?.let(::deltaTone))
            },
        ))
        LoanHint("${next.compositionText()} = ${formatRate(next.rate)}. " +
            if (next.variable) "Estimación con el último índice publicado; se fija con el del mes anterior a la revisión."
            else "Tipo fijo del contrato con las bonificaciones activas hoy.")
    }
}

@Composable private fun IndexCard(detail: LoanDetail, open: (LoanSheet) -> Unit) {
    val index = detail.rate.index ?: return
    LoanCard("${indexName(index.key, index.name)}: histórico y previsión",
        subtitle = if (index.autoImport) "Se descarga automáticamente del BCE" else "Descarga automática desactivada") {
        val latest = index.latest
        if (latest == null) {
            Text("Aún no hay valores del índice guardados.", color = Relay.muted)
        } else {
            val yearAgo = index.yearAgo()
            TileGrid(buildList {
                add { m -> LoanTile("Último publicado · ${monthText(latest.month) ?: "—"}", formatRate(latest.value), m) }
                yearAgo?.let { (value, delta) ->
                    add { m -> LoanTile("Hace un año", formatRate(value), m, hint = pointsDelta(delta), hintTone = deltaTone(delta)) }
                }
                add { m -> LoanTile("Previsión usada", formatRate(latest.value), m, hint = "Constante hasta el final") }
                if (detail.rate.forecast.isNotEmpty()) add { m -> LoanTile("Revisiones por delante", "${detail.rate.forecast.size}", m) }
            })
        }
        LoanChart(indexLines(detail), { formatRate(BigDecimal(it).setScale(2, java.math.RoundingMode.HALF_UP).toPlainString()) },
            today = detail.today, empty = "Aún no hay valores del índice para dibujar el histórico.")
        val values = index.history.asReversed().take(6)
        if (values.isNotEmpty() || detail.canEditIndex) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Últimos valores", style = MaterialTheme.typography.titleSmall, modifier = Modifier.weight(1f))
                if (detail.canEditIndex) LoanAction("Añadir valor", Icons.Outlined.Add) { open(LoanSheet.IndexValue) }
            }
            values.forEach { row ->
                LoanRow("${monthText(row.month) ?: row.month} · ${indexSourceName(row.source)}", formatRate(row.value))
            }
        }
    }
}

/** Index history, the flat forecast and the loan's own rate (recorded solid, projected dashed). */
private fun indexLines(detail: LoanDetail): List<ChartLine> {
    val index = detail.rate.index
    val today = detail.today
    val maturity = detail.terms.maturityDate?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    val limit = today.plusYears(FORECAST_YEARS)
    val horizon = if (maturity != null && maturity < limit) maturity else limit
    fun date(iso: String) = LocalDate.parse(iso)
    val forecast = detail.rate.forecast.filter { date(it.effectiveOn) <= horizon }
    val lines = mutableListOf<ChartLine>()
    if (index != null && index.history.isNotEmpty()) {
        lines += ChartLine("${indexName(index.key, index.name)} publicado", Relay.blue, index.history.map { date(it.month) to it.value.decimalOrZero().toDouble() })
        index.latest?.takeIf { horizon > date(it.month) }?.let { latest ->
            val value = latest.value.decimalOrZero().toDouble()
            lines += ChartLine("Previsión (último valor constante)", Relay.blue, listOf(date(latest.month) to value, horizon to value), dashed = true)
        }
    }
    val known = detail.rate.revisions.filter { it.status != "projected" }
    val lastKnown = known.lastOrNull()
    if (lastKnown != null) {
        val until = forecast.firstOrNull()?.let { date(it.effectiveOn) } ?: today.takeIf { it > date(lastKnown.effectiveOn) }
        lines += ChartLine("Tipo del préstamo", Relay.magenta,
            known.map { date(it.effectiveOn) to it.rate.decimalOrZero().toDouble() } +
                listOfNotNull(until?.let { it to lastKnown.rate.decimalOrZero().toDouble() }), step = true)
    }
    if (forecast.isNotEmpty()) {
        val tail = forecast.last()
        lines += ChartLine("Tipo previsto", Relay.magenta,
            listOfNotNull(lastKnown?.let { date(forecast.first().effectiveOn) to it.rate.decimalOrZero().toDouble() }) +
                forecast.map { date(it.effectiveOn) to it.rate.decimalOrZero().toDouble() } +
                listOfNotNull(horizon.takeIf { it > date(tail.effectiveOn) }?.let { it to tail.rate.decimalOrZero().toDouble() }),
            step = true, dashed = true)
    }
    return lines
}

@Composable private fun ForecastCard(detail: LoanDetail) {
    var all by rememberSaveable { mutableStateOf(false) }
    val forecast = detail.rate.forecast
    val schedule = detail.schedule
    LoanCard("Revisiones previstas", subtitle = "Con el último índice constante y las bonificaciones activas hoy") {
        (if (all) forecast else forecast.take(5)).forEachIndexed { index, revision ->
            if (index > 0) HorizontalDivider(color = Relay.border)
            val after = schedule?.payments?.firstOrNull { it.date > revision.effectiveOn }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(loanDate(revision.effectiveOn), style = MaterialTheme.typography.bodyMedium)
                    Text(revision.compositionText(), style = MaterialTheme.typography.labelSmall, color = Relay.muted)
                }
                Spacer(Modifier.width(8.dp))
                Column(horizontalAlignment = Alignment.End) {
                    Text(formatRate(revision.rate), style = MaterialTheme.typography.titleSmall.merge(tabular))
                    after?.let { Text("Cuota ${loanAmount(it.payment, schedule.currency)}", style = MaterialTheme.typography.labelSmall, color = Relay.muted) }
                }
            }
        }
        if (!all && forecast.size > 5) TextButton(onClick = { all = true }) { Text("Ver las ${forecast.size} revisiones", color = Relay.blue) }
    }
}

private fun statusTone(status: String): Color = when (status) {
    "pending" -> Relay.warning
    "calculated" -> Relay.blue
    "confirmed" -> Relay.income
    else -> Relay.secondary
}

@Composable private fun RevisionsCard(detail: LoanDetail, loans: Loans, open: (LoanSheet) -> Unit) {
    val id = detail.account.id
    val form = remember { LoanFormState() }
    var recalculating by remember { mutableStateOf(false) }
    LoanCard("Revisiones") {
        if (detail.canEdit) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LoanAction(if (form.busy) "Un momento…" else "Revisar ahora", Icons.Outlined.Refresh, enabled = !form.busy) {
                    form.run(loans, id, "Revisiones actualizadas", {}) { reviewLoan(id, recalculate = false) }
                }
                LoanAction("Recalcular no confirmadas", Icons.Outlined.RestartAlt, enabled = !form.busy) { recalculating = true }
            }
            form.error?.takeIf { !recalculating }?.let { ErrorBanner(it) }
        }
        val history = detail.rate.revisions.asReversed()
        if (history.isEmpty()) Text("Aún no hay revisiones.", color = Relay.muted)
        history.forEachIndexed { index, revision ->
            if (index > 0) HorizontalDivider(color = Relay.border)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(loanDate(revision.effectiveOn), style = MaterialTheme.typography.bodyMedium)
                    Text(revision.compositionText(), style = MaterialTheme.typography.labelSmall, color = Relay.muted)
                }
                Spacer(Modifier.width(8.dp))
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(formatRate(revision.rate), style = MaterialTheme.typography.titleSmall.merge(tabular))
                    LoanTag(revision.statusLabel, statusTone(revision.status))
                    if (detail.canEdit && revision.id != null) {
                        Text(if (revision.status == "confirmed") "Corregir" else "Confirmar", style = MaterialTheme.typography.labelLarge,
                            color = Relay.blue, modifier = Modifier.padding(top = 2.dp).clickableText { open(LoanSheet.Revision(revision)) })
                    }
                }
            }
        }
        LoanHint("Confirma cada revisión con la carta del banco: una revisión confirmada no vuelve a recalcularse.")
    }
    if (recalculating) {
        LoanConfirm("¿Recalcular las revisiones no confirmadas?",
            "Las revisiones calculadas se eliminan y se vuelven a registrar con los tramos, bonificaciones y valores del índice actuales. " +
                "Las confirmadas no cambian.", "Recalcular", form.busy, form.error,
            onCancel = { recalculating = false; form.error = null },
            onConfirm = { form.run(loans, id, "Revisiones recalculadas", { recalculating = false }) { reviewLoan(id, recalculate = true) } })
    }
}

@Composable private fun PeriodsCard(detail: LoanDetail, open: (LoanSheet) -> Unit) {
    LoanCard("Tramos", action = if (detail.canEdit) ({ LoanAction("Añadir tramo", Icons.Outlined.Add) { open(LoanSheet.Period(null)) } }) else null) {
        if (detail.rate.periods.isEmpty()) Text("Sin tramos.", color = Relay.muted)
        detail.rate.periods.forEachIndexed { index, period ->
            if (index > 0) HorizontalDivider(color = Relay.border)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        LoanTag(if (period.variable) "Variable" else "Fijo", if (period.variable) Relay.blue else Relay.secondary)
                        Spacer(Modifier.width(8.dp))
                        Text("desde ${loanDate(period.startsOn)}", style = MaterialTheme.typography.bodyMedium)
                    }
                    Text(period.termsText(), style = MaterialTheme.typography.labelMedium, color = Relay.muted)
                }
                if (detail.canEdit && period.id != null) {
                    Text("Editar", style = MaterialTheme.typography.labelLarge, color = Relay.blue,
                        modifier = Modifier.clickableText { open(LoanSheet.Period(period)) })
                }
            }
        }
    }
}

@Composable private fun BonusesCard(detail: LoanDetail, open: (LoanSheet) -> Unit) {
    val bonuses = detail.rate.bonuses
    LoanCard("Bonificaciones", subtitle = bonuses.takeIf { it.isNotEmpty() }?.let { "Ahorro de un año sobre la deuda actual (${detail.rate.bonusBalance.loanText()})" },
        action = if (detail.canEdit) ({ LoanAction("Añadir", Icons.Outlined.Add) { open(LoanSheet.Bonus(null)) } }) else null) {
        if (bonuses.isEmpty()) Text("Sin bonificaciones.", color = Relay.muted)
        bonuses.forEachIndexed { index, bonus ->
            if (index > 0) HorizontalDivider(color = Relay.border)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(bonus.name, style = MaterialTheme.typography.bodyMedium, color = if (bonus.active) Relay.text else Relay.muted,
                        textDecoration = if (bonus.active) null else TextDecoration.LineThrough)
                    val net = bonus.annualNet
                    Text(listOfNotNull(
                        "Inactiva".takeUnless { bonus.active },
                        bonus.annualSaving?.let { "ahorro ${it.loanText()}" },
                        bonus.annualCost?.let { "coste ${it.loanText()}" },
                        net?.let { "neto ${formatMoney(it.decimal, it.currency, signed = true)}" },
                    ).joinToString(" · "), style = MaterialTheme.typography.labelMedium, color = net?.decimal?.let(::netTone) ?: Relay.muted)
                }
                Spacer(Modifier.width(8.dp))
                Column(horizontalAlignment = Alignment.End) {
                    Text("−${formatRate(bonus.points)}", style = MaterialTheme.typography.bodyMedium.merge(tabular),
                        color = if (bonus.active) Relay.income else Relay.muted)
                    if (detail.canEdit && bonus.id != null) {
                        Text("Editar", style = MaterialTheme.typography.labelLarge, color = Relay.blue,
                            modifier = Modifier.padding(top = 2.dp).clickableText { open(LoanSheet.Bonus(bonus)) })
                    }
                }
            }
        }
    }
}

private fun netTone(value: BigDecimal): Color = when (value.signum()) { 1 -> Relay.income; -1 -> Relay.danger; else -> Relay.muted }

/** A text link with a comfortable touch target. */
internal fun Modifier.clickableText(onClick: () -> Unit): Modifier =
    clip(RoundedCornerShape(8.dp)).clickable(onClick = onClick).padding(horizontal = 6.dp, vertical = 4.dp)
