package app.relay.android.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.House
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.relay.android.data.LoanListItem
import app.relay.android.data.Money
import app.relay.android.data.formatMoney
import app.relay.android.data.formatRate
import app.relay.android.data.indexName
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

private val es = Locale.forLanguageTag("es-ES")
private val dayMonth = DateTimeFormatter.ofPattern("d MMM yyyy", es)
private val monthYear = DateTimeFormatter.ofPattern("MMM yyyy", es)

/** Loans tied to a household account: the account itself, or the loans it pays (web loan-household-card.ts). */
fun householdLoans(loans: List<LoanListItem>, accountId: String): List<LoanListItem> =
    loans.filter { it.account.id == accountId || it.summary.payingAccountId == accountId }

private fun Money?.text(): String = this?.let { formatMoney(it.decimal, it.currency) } ?: "—"
private fun dateText(value: String?, format: DateTimeFormatter = dayMonth): String? =
    value?.let { runCatching { LocalDate.parse(it).format(format) }.getOrNull() }

/** Mortgage summary for Hogar: debt, instalment, rate, next revision and the index it will take. */
@Composable fun HouseholdLoans(vm: AppViewModel, accountId: String, onLoan: (String) -> Unit) {
    val state by vm.loans.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.loans.open() }
    val matches = remember(state.list, accountId) { householdLoans(state.list.orEmpty(), accountId) }
    LaunchedEffect(matches) { matches.forEach { vm.loans.openDetail(it.account.id) } }
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        matches.forEach { item ->
            val detail = state.details[item.account.id]
            Panel(Modifier.fillMaxWidth()) {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.House, null, tint = Relay.secondary, modifier = Modifier.size(18.dp))
                        Spacer(Modifier.width(8.dp))
                        Text(item.account.name, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        TextButton(onClick = { onLoan(item.account.id) }) {
                            Text("Ver hipoteca", color = Relay.blue)
                            Spacer(Modifier.width(4.dp))
                            Icon(Icons.AutoMirrored.Outlined.ArrowForward, null, tint = Relay.blue, modifier = Modifier.size(16.dp))
                        }
                    }
                    val summary = item.summary
                    val repaid = ((summary.repaidRatio ?: 0.0) * 100).let { Math.round(it) }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        LoanTile("Deuda pendiente", summary.currentDebt.text(), "$repaid % amortizado", Modifier.weight(1f))
                        LoanTile("Cuota", summary.payment.text(), dateText(summary.nextPaymentDate), Modifier.weight(1f))
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        LoanTile("Tipo actual", formatRate(summary.currentRate), null, Modifier.weight(1f))
                        val next = detail?.rate?.nextRevision
                        if (next != null) {
                            LoanTile("Revisión ${dateText(next.effectiveOn).orEmpty()}", formatRate(next.rate),
                                next.newPayment?.let { "Cuota estimada ${it.text()}" }, Modifier.weight(1f))
                        } else {
                            Spacer(Modifier.weight(1f))
                        }
                    }
                    detail?.rate?.index?.latest?.let { latest ->
                        val index = detail.rate.index
                        LoanTile("${indexName(index.key, index.name) ?: "Índice"} · ${dateText(latest.month, monthYear).orEmpty()}",
                            formatRate(latest.value), "Previsión: se mantiene en ${formatRate(latest.value)}", Modifier.fillMaxWidth())
                    }
                }
            }
        }
    }
}

@Composable private fun LoanTile(label: String, value: String, hint: String?, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = Relay.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(value, style = MaterialTheme.typography.titleMedium.merge(tabular).copy(fontWeight = FontWeight.SemiBold), maxLines = 1)
        hint?.let { Text(it, style = MaterialTheme.typography.labelSmall.merge(tabular), color = Relay.subtle, maxLines = 1, overflow = TextOverflow.Ellipsis) }
    }
}
