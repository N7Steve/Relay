package app.relay.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Percent
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.relay.android.data.LoanDetail
import app.relay.android.data.LoanForeignEntry
import app.relay.android.data.LoanInterestEntries
import app.relay.android.data.LoanPrepayment
import app.relay.android.data.deleteLoanPrepayment
import app.relay.android.data.formatRate
import app.relay.android.data.formatTerm
import app.relay.android.data.prepaymentModeName
import app.relay.android.data.rateTypeName
import app.relay.android.data.removeLoanForeignEntry
import kotlinx.coroutines.CancellationException

// ── Amortizaciones ──────────────────────────────────────────────────────────

/** Web Prepayments section: extra repayments and the choice recorded for each, recorded and removed here. */
internal fun LazyListScope.prepaymentsTab(detail: LoanDetail, loans: Loans, open: (LoanSheet) -> Unit) {
    item(key = "prepayments") { PrepaymentsCard(detail, loans, open) }
}

@Composable private fun PrepaymentsCard(detail: LoanDetail, loans: Loans, open: (LoanSheet) -> Unit) {
    val id = detail.account.id
    val form = remember { LoanFormState() }
    var removing by remember { mutableStateOf<LoanPrepayment?>(null) }
    LoanCard("Amortizaciones anticipadas",
        action = if (detail.canEdit && detail.schedule != null) ({ LoanAction("Registrar", Icons.Outlined.Add) { open(LoanSheet.Prepayment) } }) else null) {
        if (detail.prepayments.isEmpty()) {
            Text("No hay amortizaciones anticipadas registradas. Prueba el efecto de una en el simulador.", color = Relay.muted)
            return@LoanCard
        }
        detail.prepayments.forEachIndexed { index, prepayment ->
            if (index > 0) HorizontalDivider(color = Relay.border)
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(loanDate(prepayment.paidOn), style = MaterialTheme.typography.bodyMedium)
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        LoanTag(prepaymentModeName(prepayment.mode), Relay.blue)
                        LoanTag(if (prepayment.linked) "Recibido" else "Sin movimiento", if (prepayment.linked) Relay.income else Relay.warning)
                    }
                    val fee = prepayment.fee?.takeIf { it.decimal.signum() != 0 }
                    listOfNotNull(fee?.let { "Comisión ${it.loanText()}" }, prepayment.notes?.takeIf { it.isNotBlank() })
                        .takeIf { it.isNotEmpty() }?.let { Text(it.joinToString(" · "), style = MaterialTheme.typography.labelMedium, color = Relay.muted) }
                }
                Spacer(Modifier.width(8.dp))
                Column(horizontalAlignment = Alignment.End) {
                    Text(prepayment.amount.loanText(), style = MaterialTheme.typography.titleSmall.merge(tabular))
                    if (detail.canEdit) {
                        Text("Eliminar", style = MaterialTheme.typography.labelLarge, color = Relay.danger,
                            modifier = Modifier.padding(top = 2.dp).clickableText { removing = prepayment })
                    }
                }
            }
        }
        LoanHint("El cuadro de amortización ya incluye estas amortizaciones. \"Sin movimiento\" indica que el dinero aún no ha llegado a la cuenta del préstamo.")
    }
    removing?.let { prepayment ->
        LoanConfirm("¿Eliminar esta amortización?",
            if (detail.terms.contractManaged) "Se elimina la amortización y también su transferencia: el contrato deja de contar con ese dinero y el cuadro se recalcula."
            else "Se elimina la amortización del cuadro, que se recalcula. El movimiento de la cuenta, si lo hay, se conserva.",
            "Eliminar", form.busy, form.error, onCancel = { removing = null; form.error = null },
            onConfirm = { form.run(loans, id, "Amortización eliminada", { removing = null }) { deleteLoanPrepayment(id, prepayment.id) } })
    }
}

// ── Contrato ────────────────────────────────────────────────────────────────

/** The contract terms, how money reaches the loan, anything the contract does not explain, and the posted interest. */
internal fun LazyListScope.contractTab(detail: LoanDetail, loans: Loans, version: Int, open: (LoanSheet) -> Unit) {
    item(key = "contract-terms") { ContractCard(detail, open) }
    item(key = "contract-movements") { MovementsCard(detail, loans, open) }
    if (detail.terms.interestTracking) item(key = "contract-interest") { InterestCard(detail, loans, version, open) }
}

@Composable private fun ContractCard(detail: LoanDetail, open: (LoanSheet) -> Unit) {
    val terms = detail.terms
    LoanCard("Contrato", action = if (detail.canEdit) ({ LoanAction("Editar condiciones", Icons.Outlined.EditNote) { open(LoanSheet.Terms) } }) else null) {
        LoanRow("Capital prestado", detail.summary.originalPrincipal.loanText())
        LoanRow("Fecha de firma", loanDate(terms.originationDate))
        LoanRow("Vencimiento", loanDate(terms.maturityDate))
        LoanRow("Plazo", "${formatTerm(terms.termMonths) ?: "—"} (${terms.termMonths ?: "—"} cuotas)")
        LoanRow("Transcurrido", formatTerm(terms.monthsElapsed) ?: "—")
        LoanRow("Tipo", rateTypeName(terms.rateType))
        LoanRow("Devengo", if (terms.daily) "Diario (días / 365)" else "Mensual (tipo / 12)")
        LoanRow("Intereses en la cuenta", if (terms.interestTracking) "Se registran automáticamente" else "No se registran")
        terms.downPayment?.let { LoanRow("Entrada aportada", it.loanText()) }
        terms.insuranceRate?.let { LoanRow("Seguro", "${formatRate(it)} anual") }
        if (terms.daily) LoanHint("Devengo diario: capital × tipo × días / 365 (366 en bisiesto).")
        if (terms.contractManaged) {
            LoanNotice("Contrato cerrado: la cuenta solo admite la cuota del préstamo, las amortizaciones registradas desde él y los intereses que calcula.",
                Relay.blue, Icons.Outlined.Lock)
        }
    }
}

@Composable private fun MovementsCard(detail: LoanDetail, loans: Loans, open: (LoanSheet) -> Unit) {
    val id = detail.account.id
    val form = remember { LoanFormState() }
    var removing by remember { mutableStateOf<LoanForeignEntry?>(null) }
    val contract = detail.contract
    LoanCard("Cuota y movimientos") {
        val series = contract.series
        if (series != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Repeat, null, tint = Relay.secondary)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(series.title, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(series.sourceAccountName ?: "—", style = MaterialTheme.typography.labelMedium, color = Relay.muted, maxLines = 1)
                        Icon(Icons.AutoMirrored.Outlined.ArrowForward, null, tint = Relay.muted, modifier = Modifier.padding(horizontal = 4.dp))
                        Text("${detail.account.name} · gestionada por el préstamo", style = MaterialTheme.typography.labelMedium, color = Relay.muted,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                series.nextRunDate?.let {
                    Column(horizontalAlignment = Alignment.End) {
                        Text(loanDate(it), style = MaterialTheme.typography.labelSmall, color = Relay.muted)
                        Text(series.nextAmount.loanText(), style = MaterialTheme.typography.titleSmall.merge(tabular))
                    }
                }
            }
        } else {
            LoanNotice("La cuota todavía no está vinculada a una serie de Agenda. Vincúlala para que el préstamo pueda recibir sus cuotas.",
                if (contract.managed) Relay.danger else Relay.blue, Icons.Outlined.Info)
            if (detail.canEdit && detail.schedule != null) LoanAction("Vincular cuota de Agenda", Icons.Outlined.Repeat) { open(LoanSheet.Series) }
        }
        if (contract.foreignEntries.isNotEmpty()) {
            LoanNotice("Movimientos ajenos al contrato: están en la cuenta del préstamo pero no son cuotas, amortizaciones ni intereses suyos. " +
                "Alteran la deuda y los intereses calculados; elimínalos si no deben estar.", Relay.danger, Icons.Outlined.WarningAmber)
            contract.foreignEntries.forEach { entry ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(entry.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(loanDate(entry.date), style = MaterialTheme.typography.labelMedium, color = Relay.muted)
                    }
                    Text(entry.amount.loanText(), style = MaterialTheme.typography.bodyMedium.merge(tabular))
                    if (detail.canEdit) {
                        Text("Eliminar", style = MaterialTheme.typography.labelLarge, color = Relay.danger,
                            modifier = Modifier.padding(start = 6.dp).clickableText { removing = entry })
                    }
                }
            }
        }
    }
    removing?.let { entry ->
        LoanConfirm("¿Eliminar este movimiento?", "«${entry.name}» se elimina de la cuenta del préstamo y la deuda y los intereses se recalculan.",
            "Eliminar", form.busy, form.error, onCancel = { removing = null; form.error = null },
            onConfirm = { form.run(loans, id, "Movimiento eliminado", { removing = null }) { removeLoanForeignEntry(id, entry.id) } })
    }
}

private const val INTEREST_SHOWN = 12

/** The interest the loan posted to its account, newest first; each opens how it was worked out. */
@Composable private fun InterestCard(detail: LoanDetail, loans: Loans, version: Int, open: (LoanSheet) -> Unit) {
    val id = detail.account.id
    var result by remember(id) { mutableStateOf<Result<LoanInterestEntries>?>(null) }
    var attempt by remember(id) { mutableStateOf(0) }
    var all by rememberSaveable(id) { mutableStateOf(false) }
    LaunchedEffect(id, version, attempt) {
        result = try {
            Result.success(loans.interestEntries(id))
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            Result.failure(error)
        }
    }
    LoanCard("Intereses registrados", subtitle = "Calculados por el préstamo en cada vencimiento", icon = Icons.Outlined.Percent) {
        val loaded = result
        when {
            loaded == null -> Skeleton(Modifier.fillMaxWidth(), height = 80.dp)
            loaded.isFailure -> ErrorBanner("No se pudieron cargar los intereses registrados.", onRetry = { attempt++ })
            else -> {
                val data = loaded.getOrThrow()
                val entries = data.entries
                if (entries.isEmpty()) Text("Aún no hay intereses registrados.", color = Relay.muted)
                (if (all) entries else entries.take(INTEREST_SHOWN)).forEachIndexed { index, entry ->
                    if (index > 0) HorizontalDivider(color = Relay.border)
                    Row(Modifier.clickableText { open(LoanSheet.Interest(entry, data.currency)) }, verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(loanDate(entry.date), style = MaterialTheme.typography.bodyMedium)
                            Text(listOfNotNull(
                                entry.from?.let { from -> "${loanDate(from)} – ${loanDate(entry.to)}" },
                                entry.days?.let { "$it días" },
                                entry.ratesText,
                            ).joinToString(" · "), style = MaterialTheme.typography.labelSmall, color = Relay.muted)
                        }
                        Text(entry.amount.loanText(), style = MaterialTheme.typography.bodyMedium.merge(tabular), color = interestTone)
                    }
                }
                if (!all && entries.size > INTEREST_SHOWN) {
                    TextButton(onClick = { all = true }) { Text("Ver los ${entries.size} cargos", color = Relay.blue) }
                }
            }
        }
    }
}
