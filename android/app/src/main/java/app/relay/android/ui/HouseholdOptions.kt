package app.relay.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.relay.android.data.ContributionState
import app.relay.android.data.HouseholdMemberRef
import app.relay.android.data.Transaction
import app.relay.android.data.TransactionOptions
import app.relay.android.data.declineContribution
import app.relay.android.data.recordContribution
import app.relay.android.data.setHouseholdAdjustment
import app.relay.android.data.setHouseholdSplit
import kotlinx.coroutines.launch

/**
 * The household options of Relay web's transaction drawer, for a movement the user may write:
 * «Aportación al hogar» (an inflow of a household account, or a transfer into one) with who contributes,
 * and, on a household account, «Ajuste del hogar» and «Reparto del hogar». Each change saves at once.
 * Never on a loan's contract movement (the mortgage instalment), as on the web.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable fun HouseholdOptions(transaction: Transaction, vm: AppViewModel, enabled: Boolean) {
    val session by vm.session.collectAsStateWithLifecycle()
    val account = session?.summary?.accounts?.find { it.id == transaction.account?.id }
    // Writes need full control of the movement's account; a loan's contract movement keeps its household split.
    if (account?.writable == false || transaction.lockedBy == "loan_contract") return
    var options by remember(transaction.id) { mutableStateOf<TransactionOptions?>(null) }
    var contributionMembers by remember(transaction.id) { mutableStateOf<List<HouseholdMemberRef>>(emptyList()) }
    var splitMembers by remember(transaction.id) { mutableStateOf<List<HouseholdMemberRef>>(emptyList()) }
    var busy by remember(transaction.id) { mutableStateOf(false) }
    var error by remember(transaction.id) { mutableStateOf<String?>(null) }
    var picking by remember(transaction.id) { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(transaction.id) {
        // Optional extras: when they fail to load, the main fields still work.
        val loaded = runCatching { vm.transactionOptions(transaction.id) }.getOrNull() ?: return@LaunchedEffect
        options = loaded
        loaded.household?.let { state ->
            contributionMembers = runCatching { vm.householdSetup(state.accountId).members }.getOrDefault(emptyList())
        }
        if (account?.household == true) splitMembers = runCatching { vm.householdSetup(account.id).members }.getOrDefault(emptyList())
    }

    fun save(update: (TransactionOptions) -> TransactionOptions, change: suspend app.relay.android.data.RelayRepository.() -> Unit) {
        if (busy) return
        busy = true; error = null
        scope.launch {
            val failure = vm.householdChange(change)
            if (failure == null) options = options?.let(update) else error = failure
            busy = false
        }
    }

    val current = options ?: return
    val contribution = current.household
    val canEdit = enabled && !busy
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        contribution?.let { state ->
            val name = contributionMembers.find { it.userId == state.contributorId }?.name
            OptionSwitch(
                title = "Aportación al hogar",
                body = if (state.contribution) "Cuenta en lo que ${name ?: "este miembro"} aporta al fondo común."
                else "Desmárcalo para ajustes u otros ingresos que no son aportaciones; no contará en las métricas del hogar.",
                checked = state.contribution || picking, enabled = canEdit,
            ) { on ->
                if (on) {
                    val who = state.contributorId ?: state.suggestedContributorId
                    if (who != null) save({ it.copy(household = state.recorded(who)) }) { recordContribution(state.inflowTransactionId, who, state.purpose ?: "common") }
                    else picking = true
                } else {
                    picking = false
                    if (state.contribution) save({ it.copy(household = state.copy(contribution = false, contributorId = null, declined = true)) }) {
                        declineContribution(state.inflowTransactionId)
                    }
                }
            }
            if ((state.contribution || picking) && contributionMembers.isNotEmpty()) {
                ContributorChoice(contributionMembers, state.contributorId, canEdit) { who ->
                    picking = false
                    save({ it.copy(household = state.recorded(who)) }) { recordContribution(state.inflowTransactionId, who, state.purpose ?: "common") }
                }
            }
        }
        if (account?.household == true) {
            val flags = current.transaction
            OptionSwitch(
                title = "Ajuste del hogar",
                body = "Una salida hacia un miembro marcada así es una compensación: cambia el saldo, pero no cuenta en lo que cada uno aporta.",
                checked = flags.householdAdjustment, enabled = canEdit,
            ) { on -> save({ it.copy(transaction = it.transaction.copy(householdAdjustment = on)) }) { setHouseholdAdjustment(transaction.id, on) } }
            if (splitMembers.isNotEmpty()) {
                val chosen = flags.householdUserIds.orEmpty().toSet()
                OptionBlock("Reparto del hogar", "Quién comparte este movimiento. Sin marcar, se reparte entre todos.") {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        splitMembers.forEach { member ->
                            val active = member.userId in chosen
                            val shape = RoundedCornerShape(50)
                            Row(
                                Modifier.clip(shape).background(if (active) Relay.violet.copy(alpha = 0.16f) else Relay.surface2)
                                    .border(1.dp, if (active) Relay.violet.copy(alpha = 0.5f) else Relay.border, shape)
                                    .clickable(enabled = canEdit) {
                                        val ids = (if (active) chosen - member.userId else chosen + member.userId).toList()
                                        save({ it.copy(transaction = it.transaction.copy(householdUserIds = ids)) }) { setHouseholdSplit(transaction.id, ids) }
                                    }.padding(horizontal = 12.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(if (active) Icons.Outlined.CheckCircle else Icons.Outlined.Person, null,
                                    tint = if (active) Relay.violet else Relay.muted, modifier = Modifier.size(16.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(member.name, style = MaterialTheme.typography.labelLarge, color = Relay.text)
                            }
                        }
                    }
                }
            }
        }
        if (busy) Row(verticalAlignment = Alignment.CenterVertically) {
            CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp, color = Relay.muted)
            Spacer(Modifier.width(8.dp))
            Text("Guardando…", style = MaterialTheme.typography.labelMedium, color = Relay.muted)
        }
        error?.let { ErrorBanner(it) }
    }
}

private fun ContributionState.recorded(contributor: String) = copy(contribution = true, contributorId = contributor, declined = false)

@Composable private fun OptionBlock(title: String, body: String, content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Relay.surface2.copy(alpha = 0.45f)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = Relay.text)
            Text(body, style = MaterialTheme.typography.labelSmall, color = Relay.muted)
        }
        content()
    }
}

@Composable private fun OptionSwitch(title: String, body: String, checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
            .background(if (checked) Relay.violet.copy(alpha = 0.12f) else Relay.surface2.copy(alpha = 0.45f))
            .clickable(enabled = enabled) { onChange(!checked) }.padding(start = 14.dp, end = 10.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = Relay.text)
            Text(body, style = MaterialTheme.typography.labelSmall, color = Relay.muted)
        }
        Spacer(Modifier.width(10.dp))
        Switch(checked, onCheckedChange = onChange, enabled = enabled,
            colors = SwitchDefaults.colors(checkedTrackColor = Relay.violet, checkedThumbColor = Relay.surface))
    }
}

@Composable private fun ContributorChoice(members: List<HouseholdMemberRef>, selected: String?, enabled: Boolean, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(start = 14.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("Quién aporta", style = MaterialTheme.typography.labelLarge, color = Relay.muted, modifier = Modifier.weight(1f))
        androidx.compose.foundation.layout.Box {
            TextButton(onClick = { open = true }, enabled = enabled) {
                Text(members.find { it.userId == selected }?.name ?: "Elige un miembro", color = Relay.blue)
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = Relay.surface2) {
                members.forEach { member ->
                    DropdownMenuItem(text = { Text(member.name) }, onClick = { open = false; onPick(member.userId) })
                }
            }
        }
    }
}
