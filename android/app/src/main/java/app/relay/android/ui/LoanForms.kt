package app.relay.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.relay.android.data.BONUS_KINDS
import app.relay.android.data.BonusForm
import app.relay.android.data.LOAN_SUBTYPES
import app.relay.android.data.LoanBonus
import app.relay.android.data.LoanDetail
import app.relay.android.data.LoanInterestEntry
import app.relay.android.data.LoanRateChange
import app.relay.android.data.LoanRatePeriod
import app.relay.android.data.LoanRevision
import app.relay.android.data.PeriodForm
import app.relay.android.data.PrepaymentForm
import app.relay.android.data.RelayRepository
import app.relay.android.data.TermsForm
import app.relay.android.data.addLoanIndexValue
import app.relay.android.data.addLoanPrepayment
import app.relay.android.data.amountInput
import app.relay.android.data.confirmLoanRevision
import app.relay.android.data.decimalField
import app.relay.android.data.deleteLoanBonus
import app.relay.android.data.deleteLoanPeriod
import app.relay.android.data.deleteLoanRevision
import app.relay.android.data.formatRate
import app.relay.android.data.linkLoanSeries
import app.relay.android.data.loanSubtypeName
import app.relay.android.data.monthText
import app.relay.android.data.saveLoanBonus
import app.relay.android.data.saveLoanPeriod
import app.relay.android.data.updateLoanTerms
import app.relay.android.data.validDecimal
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/** A form or detail sheet of the loan page. */
internal sealed interface LoanSheet {
    data class Period(val period: LoanRatePeriod?) : LoanSheet
    data class Bonus(val bonus: LoanBonus?) : LoanSheet
    data class Revision(val revision: LoanRevision) : LoanSheet
    data object IndexValue : LoanSheet
    data object Prepayment : LoanSheet
    data object Series : LoanSheet
    data object Terms : LoanSheet
    data class Interest(val entry: LoanInterestEntry, val currency: String) : LoanSheet
}

@Composable internal fun LoanSheetHost(sheet: LoanSheet, detail: LoanDetail, loans: Loans, onClose: () -> Unit) {
    when (sheet) {
        is LoanSheet.Period -> PeriodSheet(detail, sheet.period, loans, onClose)
        is LoanSheet.Bonus -> BonusSheet(detail, sheet.bonus, loans, onClose)
        is LoanSheet.Revision -> RevisionSheet(detail, sheet.revision, loans, onClose)
        LoanSheet.IndexValue -> IndexSheet(detail, loans, onClose)
        LoanSheet.Prepayment -> PrepaymentSheet(detail, loans, onClose)
        LoanSheet.Series -> SeriesSheet(detail, loans, onClose)
        LoanSheet.Terms -> TermsSheet(detail, loans, onClose)
        is LoanSheet.Interest -> InterestSheet(sheet.entry, sheet.currency, onClose)
    }
}

/** Busy flag and error of one form; writes run in [Loans] so they finish even if the sheet closes. */
@Stable internal class LoanFormState {
    var busy by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)

    fun run(loans: Loans, accountId: String, notice: String, onSuccess: () -> Unit, action: suspend RelayRepository.() -> Unit) {
        if (busy) return
        busy = true
        error = null
        loans.write(accountId, notice, onDone = { failure ->
            busy = false
            if (failure == null) onSuccess() else error = failure
        }, action = action)
    }
}

// ── Building blocks ─────────────────────────────────────────────────────────

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun LoanFormSheet(
    title: String,
    form: LoanFormState,
    onDismiss: () -> Unit,
    intro: String? = null,
    primary: String? = null,
    primaryEnabled: Boolean = true,
    onPrimary: () -> Unit = {},
    danger: Pair<String, () -> Unit>? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val busy by rememberUpdatedState(form.busy)
    val confirm = remember { { target: SheetValue -> target != SheetValue.Hidden || !busy } }
    ModalBottomSheet(
        onDismissRequest = { if (!form.busy) onDismiss() },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = confirm),
        containerColor = Relay.surface, contentColor = Relay.text,
    ) {
        Column(
            Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(title, style = MaterialTheme.typography.titleLarge)
            intro?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Relay.secondary) }
            content()
            form.error?.let { ErrorBanner(it) }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                danger?.let { (label, action) ->
                    TextButton(onClick = action, enabled = !form.busy) { Text(label, color = Relay.danger) }
                }
                Spacer(Modifier.weight(1f))
                TextButton(onClick = onDismiss, enabled = !form.busy) { Text(if (primary == null) "Cerrar" else "Cancelar") }
                primary?.let {
                    GradientButton(onClick = onPrimary, enabled = primaryEnabled, busy = form.busy) {
                        Text(it, color = Color.White, maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable internal fun LoanTextField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    placeholder: String? = null,
    supporting: String? = null,
    error: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Decimal,
    singleLine: Boolean = true,
) {
    OutlinedTextField(
        value = value, onValueChange = onChange, label = { Text(label) }, enabled = enabled, singleLine = singleLine,
        minLines = if (singleLine) 1 else 2, isError = error,
        placeholder = placeholder?.let { { Text(it) } }, supportingText = supporting?.let { { Text(it) } },
        keyboardOptions = KeyboardOptions(keyboardType = keyboard,
            capitalization = if (keyboard == KeyboardType.Text) KeyboardCapitalization.Sentences else KeyboardCapitalization.None),
        modifier = modifier.fillMaxWidth(),
    )
}

/** A tappable field that opens a picker (date, list). */
@Composable internal fun LoanPickerField(label: String, value: String, modifier: Modifier = Modifier, enabled: Boolean = true, date: Boolean = false,
                                         onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, enabled = enabled, modifier = modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium) {
        Column(Modifier.weight(1f).padding(vertical = 3.dp)) {
            Text(label, color = Relay.muted, style = MaterialTheme.typography.labelMedium)
            Text(value, color = Relay.text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge)
        }
        Icon(if (date) Icons.Outlined.CalendarToday else Icons.Outlined.ExpandMore, null, tint = Relay.secondary)
    }
}

@Composable internal fun LoanSelect(
    label: String,
    options: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    var open by remember { mutableStateOf(false) }
    Box(modifier.fillMaxWidth()) {
        LoanPickerField(label, options.find { it.first == selected }?.second ?: selected.ifEmpty { "—" }, enabled = enabled) { open = true }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = Relay.surface2) {
            options.forEach { (value, text) ->
                DropdownMenuItem(text = { Text(text, color = if (value == selected) Relay.blue else Relay.text) },
                    onClick = { onSelect(value); open = false })
            }
        }
    }
}

/** A date field; empty shows [emptyText]. [onChange] receives an ISO date. */
@Composable internal fun LoanDateField(
    label: String,
    value: String,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    emptyText: String = "Elige una fecha",
    month: Boolean = false,
    clearable: Boolean = false,
) {
    var picking by remember { mutableStateOf(false) }
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        val shown = when {
            value.isBlank() -> emptyText
            month -> monthText("${value.take(7)}-01") ?: value
            else -> loanDate(value)
        }
        LoanPickerField(label, shown, Modifier.weight(1f), enabled = enabled, date = true) { picking = true }
        if (clearable && value.isNotBlank()) {
            IconButton(onClick = { onChange("") }, enabled = enabled) { Icon(Icons.Outlined.Close, "Quitar fecha", tint = Relay.muted) }
        }
    }
    if (picking) LoanDatePicker(if (month && value.length == 7) "$value-01" else value, onDismiss = { picking = false }) {
        onChange(if (month) it.take(7) else it)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable private fun LoanDatePicker(date: String, onDismiss: () -> Unit, onSelect: (String) -> Unit) {
    val initial = runCatching { LocalDate.parse(date) }.getOrNull() ?: LocalDate.now()
    val state = rememberDatePickerState(initialSelectedDateMillis = initial.atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(enabled = state.selectedDateMillis != null, onClick = {
                state.selectedDateMillis?.let { onSelect(Instant.ofEpochMilli(it).atOffset(ZoneOffset.UTC).toLocalDate().toString()) }
                onDismiss()
            }) { Text("Aceptar") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancelar") } },
    ) { DatePicker(state) }
}

@Composable internal fun LoanSwitch(title: String, subtitle: String?, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).background(Relay.surface2.copy(alpha = 0.45f))
            .clickable(enabled = enabled) { onChange(!checked) }.padding(start = 14.dp, end = 10.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = Relay.text)
            subtitle?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = Relay.muted) }
        }
        Spacer(Modifier.width(10.dp))
        Switch(checked, onCheckedChange = onChange, enabled = enabled,
            colors = SwitchDefaults.colors(checkedTrackColor = Relay.violet, checkedThumbColor = Color.White))
    }
}

@Composable internal fun LoanHint(text: String) = Text(text, style = MaterialTheme.typography.labelSmall, color = Relay.muted)

/** A confirmation before something that cannot be undone. */
@Composable internal fun LoanConfirm(
    title: String,
    body: String,
    action: String,
    busy: Boolean,
    error: String? = null,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = { if (!busy) onCancel() }, containerColor = Relay.surface,
        title = { Text(title) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(body)
                error?.let { Text(it, color = Relay.danger, style = MaterialTheme.typography.bodySmall) }
            }
        },
        confirmButton = { TextButton(onClick = onConfirm, enabled = !busy) { Text(if (busy) "Un momento…" else action, color = Relay.danger) } },
        dismissButton = { TextButton(onClick = onCancel, enabled = !busy) { Text("Cancelar") } },
    )
}

// ── Rate periods, bonuses, revisions and index values ──────────────────────

/** A rate period (tramo): fixed, or an index plus a spread, from a date. As the web's period dialog. */
@Composable private fun PeriodSheet(detail: LoanDetail, period: LoanRatePeriod?, loans: Loans, onClose: () -> Unit) {
    val id = detail.account.id
    val state = remember { LoanFormState() }
    var form by remember {
        mutableStateOf(period?.let(PeriodForm::from)
            ?: PeriodForm(startsOn = if (detail.rate.periods.isEmpty()) detail.terms.originationDate.orEmpty() else ""))
    }
    var confirming by remember { mutableStateOf(false) }
    LoanFormSheet(
        title = if (period == null) "Nuevo tramo" else "Editar tramo", form = state, onDismiss = onClose,
        intro = "Un tramo define cómo se calcula el tipo desde su fecha de inicio hasta que empieza el siguiente. Pasar a tipo fijo o " +
            "cambiar de banco es un tramo nuevo; las revisiones anteriores no cambian.",
        primary = "Guardar tramo", primaryEnabled = form.valid,
        onPrimary = { state.run(loans, id, "Tramo guardado", onClose) { saveLoanPeriod(id, form, period?.id) } },
        danger = period?.id?.let { "Eliminar" to { confirming = true } },
    ) {
        LoanDateField("Fecha de inicio", form.startsOn, { form = form.copy(startsOn = it) }, enabled = !state.busy)
        LoanSelect("Tipo de tramo", listOf("fixed" to "Fijo", "variable" to "Variable"), form.kind, { form = form.copy(kind = it) },
            enabled = !state.busy)
        if (form.fixed) {
            LoanTextField("Tipo fijo sin bonificar (%)", form.baseRate, { form = form.copy(baseRate = it) }, enabled = !state.busy,
                placeholder = "2,70", error = form.baseRate.isNotBlank() && !validDecimal(form.baseRate))
        } else {
            LoanSelect("Índice de referencia", listOf("euribor_12m" to "Euríbor 12 meses"), form.referenceIndex,
                { form = form.copy(referenceIndex = it) }, enabled = !state.busy)
            LoanTextField("Diferencial sin bonificar (%)", form.spread, { form = form.copy(spread = it) }, enabled = !state.busy,
                placeholder = "1,80", error = form.spread.isNotBlank() && !validDecimal(form.spread))
        }
        LoanHint(if (form.fixed) "Se le restan las bonificaciones activas." else "El tipo es el índice más este diferencial, menos las bonificaciones activas.")
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LoanTextField("Revisión cada (meses)", form.review, { form = form.copy(review = it.filter(Char::isDigit)) }, Modifier.weight(1f),
                enabled = !state.busy, keyboard = KeyboardType.Number)
            LoanTextField("Tipo mínimo (%)", form.floorRate, { form = form.copy(floorRate = it) }, Modifier.weight(1f),
                enabled = !state.busy, placeholder = "0")
        }
        LoanTextField("Entidad (opcional)", form.lender, { form = form.copy(lender = it) }, enabled = !state.busy,
            placeholder = "Si cambias de banco", keyboard = KeyboardType.Text)
        LoanSwitch("Aplica bonificaciones", "Desmárcalo si en este tramo no se descuentan.", form.appliesBonuses, !state.busy) {
            form = form.copy(appliesBonuses = it)
        }
    }
    if (confirming && period?.id != null) {
        LoanConfirm("¿Eliminar este tramo?", "Sus revisiones calculadas se vuelven a registrar con los tramos que queden. Las confirmadas no cambian.",
            "Eliminar tramo", state.busy, onCancel = { confirming = false },
            onConfirm = { state.run(loans, id, "Tramo eliminado", { confirming = false; onClose() }) { deleteLoanPeriod(id, period.id) } })
    }
}

/** A bonus: points off the rate while a product is held. */
@Composable private fun BonusSheet(detail: LoanDetail, bonus: LoanBonus?, loans: Loans, onClose: () -> Unit) {
    val id = detail.account.id
    val state = remember { LoanFormState() }
    var form by remember { mutableStateOf(bonus?.let(BonusForm::from) ?: BonusForm()) }
    var confirming by remember { mutableStateOf(false) }
    LoanFormSheet(
        title = if (bonus == null) "Nueva bonificación" else "Editar bonificación", form = state, onDismiss = onClose,
        intro = "Rebaja del tipo por tener contratado otro producto con el banco. Los cambios se aplican desde la próxima revisión; las " +
            "revisiones registradas conservan las bonificaciones con las que se calcularon.",
        primary = "Guardar bonificación", primaryEnabled = form.valid,
        onPrimary = { state.run(loans, id, "Bonificación guardada", onClose) { saveLoanBonus(id, form, bonus?.id) } },
        danger = bonus?.id?.let { "Eliminar" to { confirming = true } },
    ) {
        LoanTextField("Nombre", form.name, { form = form.copy(name = it) }, enabled = !state.busy, placeholder = "Ej. Seguro de vida",
            keyboard = KeyboardType.Text)
        LoanSelect("Producto", BONUS_KINDS, form.kind, { form = form.copy(kind = it) }, enabled = !state.busy)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LoanTextField("Rebaja (puntos)", form.points, { form = form.copy(points = it) }, Modifier.weight(1f), enabled = !state.busy,
                placeholder = "0,30", error = form.points.isNotBlank() && !validDecimal(form.points))
            LoanTextField("Coste anual", form.annualCost, { form = form.copy(annualCost = it) }, Modifier.weight(1f), enabled = !state.busy,
                placeholder = "Opcional", error = !validDecimal(form.annualCost, optional = true, amount = true))
        }
        LoanHint("El coste es opcional: sirve para ver si la bonificación compensa.")
        LoanSwitch("Activa", "Desactívala si dejas de tener el producto.", form.active, !state.busy) { form = form.copy(active = it) }
    }
    if (confirming && bonus?.id != null) {
        LoanConfirm("¿Eliminar esta bonificación?", "Deja de aplicarse en las revisiones que aún no se han registrado.", "Eliminar",
            state.busy, onCancel = { confirming = false },
            onConfirm = { state.run(loans, id, "Bonificación eliminada", { confirming = false; onClose() }) { deleteLoanBonus(id, bonus.id) } })
    }
}

/** A recorded revision checked against the lender's notice (confirmed), or recorded again. */
@Composable private fun RevisionSheet(detail: LoanDetail, revision: LoanRevision, loans: Loans, onClose: () -> Unit) {
    val id = detail.account.id
    val revisionId = revision.id ?: return onClose()
    val state = remember { LoanFormState() }
    var rate by remember { mutableStateOf(decimalField(revision.rate)) }
    var indexValue by remember { mutableStateOf(decimalField(revision.indexValue)) }
    var confirming by remember { mutableStateOf(false) }
    val valid = validDecimal(rate) && (!revision.variable || validDecimal(indexValue, optional = true))
    LoanFormSheet(
        title = "Revisión del ${loanDate(revision.effectiveOn)}", form = state, onDismiss = onClose,
        intro = "Corrige esta revisión con los datos de la comunicación del banco. Al guardarla queda confirmada y ningún recálculo la vuelve a tocar.",
        primary = "Confirmar revisión", primaryEnabled = valid,
        onPrimary = {
            state.run(loans, id, "Revisión actualizada", onClose) {
                confirmLoanRevision(id, revisionId, rate, indexValue.takeIf { revision.variable })
            }
        },
        danger = "Recalcular" to { confirming = true },
    ) {
        Text("Calculada: ${revision.compositionText()} = ${formatRate(revision.rate)}", style = MaterialTheme.typography.bodySmall, color = Relay.muted)
        if (revision.variable) {
            LoanTextField("Valor del índice (%)", indexValue, { indexValue = it }, enabled = !state.busy,
                error = !validDecimal(indexValue, optional = true))
        }
        LoanTextField("Tipo aplicado (%)", rate, { rate = it }, enabled = !state.busy, error = rate.isNotBlank() && !validDecimal(rate))
    }
    if (confirming) {
        LoanConfirm("¿Recalcular esta revisión?", "Se elimina y se vuelve a registrar con los tramos, bonificaciones y valores del índice actuales.",
            "Recalcular", state.busy, onCancel = { confirming = false },
            onConfirm = { state.run(loans, id, "Revisión recalculada", { confirming = false; onClose() }) { deleteLoanRevision(id, revisionId) } })
    }
}

/** A monthly index value typed from the lender's notice or the BOE (super administrators). */
@Composable private fun IndexSheet(detail: LoanDetail, loans: Loans, onClose: () -> Unit) {
    val id = detail.account.id
    val state = remember { LoanFormState() }
    val indexKey = detail.rate.index?.key ?: "euribor_12m"
    // Last month: the value a revision this month takes.
    var month by remember { mutableStateOf(detail.today.minusMonths(1).toString().take(7)) }
    var value by remember { mutableStateOf("") }
    LoanFormSheet(
        title = "Añadir valor del índice", form = state, onDismiss = onClose,
        intro = "El valor mensual publicado del índice, tal y como aparece en la comunicación del banco o en el BOE. Los valores del índice son " +
            "comunes a toda la instalación.",
        primary = "Guardar valor", primaryEnabled = month.length == 7 && validDecimal(value),
        onPrimary = { state.run(loans, id, "Valor del índice guardado", onClose) { addLoanIndexValue(id, indexKey, month, value) } },
    ) {
        LoanSelect("Índice", listOf(indexKey to app.relay.android.data.indexName(indexKey, detail.rate.index?.name)), indexKey, {}, enabled = false)
        LoanDateField("Mes", month, { month = it }, enabled = !state.busy, month = true)
        LoanTextField("Valor (%)", value, { value = it }, enabled = !state.busy, placeholder = "2,207",
            error = value.isNotBlank() && !validDecimal(value))
    }
}

// ── Prepayments, the instalment series and the terms ───────────────────────

/**
 * An extra repayment recorded from the loan. With a paying account Relay creates the transfer (fee on the paying side);
 * a contract-managed loan requires it, since its account takes no other money.
 */
@Composable private fun PrepaymentSheet(detail: LoanDetail, loans: Loans, onClose: () -> Unit) {
    val id = detail.account.id
    val managed = detail.terms.contractManaged
    val accounts = detail.writeOptions?.sourceAccounts.orEmpty()
    val state = remember { LoanFormState() }
    var form by remember {
        mutableStateOf(PrepaymentForm(paidOn = detail.writeOptions?.nextPaymentDate ?: detail.today.toString(),
            sourceAccountId = if (managed) accounts.firstOrNull()?.id.orEmpty() else ""))
    }
    LoanFormSheet(
        title = "Registrar amortización anticipada", form = state, onDismiss = onClose,
        intro = "Registra lo que has adelantado al banco y lo que elegiste: menos plazo o menos cuota. El cuadro se recalcula desde esa fecha.",
        primary = "Registrar", primaryEnabled = form.valid(managed),
        onPrimary = { state.run(loans, id, "Amortización registrada", onClose) { addLoanPrepayment(id, form) } },
    ) {
        LoanDateField("Fecha", form.paidOn, { form = form.copy(paidOn = it) }, enabled = !state.busy)
        LoanTextField("Importe", form.amount, { form = form.copy(amount = it) }, enabled = !state.busy, placeholder = "10.000,00",
            error = form.amount.isNotBlank() && amountInput(form.amount).toBigDecimalOrNull()?.signum() != 1)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LoanSelect("Modalidad", listOf("reduce_term" to "Reducir plazo", "reduce_payment" to "Reducir cuota"), form.mode,
                { form = form.copy(mode = it) }, Modifier.weight(1f), enabled = !state.busy)
            LoanTextField("Comisión", form.fee, { form = form.copy(fee = it) }, Modifier.weight(1f), enabled = !state.busy, placeholder = "0,00",
                error = !validDecimal(form.fee, optional = true, amount = true))
        }
        LoanHint("Reducir plazo mantiene la cuota y adelanta el final; reducir cuota mantiene el final y baja la cuota.")
        val options = (if (managed) emptyList() else listOf("" to "Ninguna: el movimiento ya está (o llegará) en la cuenta del préstamo")) +
            accounts.map { it.id to it.name }
        LoanSelect("Se paga desde", options, form.sourceAccountId, { form = form.copy(sourceAccountId = it) }, enabled = !state.busy)
        LoanHint(
            if (managed) "Relay crea la transferencia desde esta cuenta. La cuenta del préstamo no admite movimientos que no registre el propio préstamo."
            else "Con una cuenta, Relay crea la transferencia (y la comisión en esa cuenta). Sin ella, se enlaza el movimiento que llegue al préstamo.",
        )
        if (managed && accounts.isEmpty()) {
            LoanNotice("No tienes cuentas en ${detail.summary.currency} desde las que pagar.", Relay.danger, Icons.Outlined.Info)
        }
        LoanTextField("Notas (opcional)", form.notes, { form = form.copy(notes = it) }, enabled = !state.busy, keyboard = KeyboardType.Text,
            singleLine = false)
    }
}

/** Hands the Agenda series that pays the instalment to the loan, or creates it. */
@Composable private fun SeriesSheet(detail: LoanDetail, loans: Loans, onClose: () -> Unit) {
    val id = detail.account.id
    val options = detail.writeOptions
    val candidates = options?.seriesCandidates.orEmpty()
    val state = remember { LoanFormState() }
    var title by remember { mutableStateOf(options?.defaultSeriesTitle.orEmpty()) }
    var source by remember { mutableStateOf(options?.sourceAccounts?.firstOrNull()?.id.orEmpty()) }
    val notice = "La cuota de Agenda pertenece ahora al préstamo"
    LoanFormSheet(
        title = "Cuota en Agenda", form = state, onDismiss = onClose,
        intro = "La cuota pasa a pertenecer al préstamo. Su importe en cada vencimiento sale del cuadro (cambia solo con las revisiones y " +
            "amortizaciones) y la Agenda ya no permite editar el importe, las fechas ni el destino. El historial de la serie se conserva.",
        primary = "Crear cuota", primaryEnabled = source.isNotBlank(),
        onPrimary = { state.run(loans, id, notice, onClose) { linkLoanSeries(id, sourceAccountId = source, title = title) } },
    ) {
        if (candidates.isNotEmpty()) {
            Text("Usar una serie existente", style = MaterialTheme.typography.titleSmall)
            candidates.forEach { series ->
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Relay.surface2.copy(alpha = 0.5f)).padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(series.title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                        Text(listOfNotNull(series.accountName?.let { "Desde $it" }, series.amount?.loanText(),
                            series.nextRunDate?.let { "próxima el ${loanDate(it)}" }).joinToString(" · "),
                            style = MaterialTheme.typography.labelMedium, color = Relay.muted)
                    }
                    Spacer(Modifier.width(8.dp))
                    LoanAction("Usar", null, enabled = !state.busy) {
                        state.run(loans, id, notice, onClose) { linkLoanSeries(id, seriesId = series.id) }
                    }
                }
            }
            HorizontalDivider(color = Relay.border)
            Text("O crear una nueva", style = MaterialTheme.typography.titleSmall)
        }
        LoanTextField("Nombre", title, { title = it }, enabled = !state.busy, keyboard = KeyboardType.Text)
        LoanSelect("Se paga desde", options?.sourceAccounts.orEmpty().map { it.id to it.name }, source, { source = it }, enabled = !state.busy)
    }
}

/** The loan's terms, as the web's "Editar condiciones". */
@Composable private fun TermsSheet(detail: LoanDetail, loans: Loans, onClose: () -> Unit) {
    val id = detail.account.id
    val structured = detail.rate.structured
    val state = remember { LoanFormState() }
    var form by remember { mutableStateOf(TermsForm.from(detail)) }
    val rateTypes = listOf("fixed" to "Fijo", "variable" to "Variable", "adjustable" to "Ajustable") +
        listOfNotNull(form.rateType.takeIf { it !in setOf("fixed", "variable", "adjustable") }?.let { it to it })
    LoanFormSheet(
        title = "Editar condiciones", form = state, onDismiss = onClose,
        primary = "Guardar condiciones", primaryEnabled = form.valid,
        onPrimary = { state.run(loans, id, "Condiciones guardadas", onClose) { updateLoanTerms(id, form.payload(structured)) } },
    ) {
        Text("Préstamo", style = MaterialTheme.typography.titleSmall)
        LoanTextField("Nombre", form.name, { form = form.copy(name = it) }, enabled = !state.busy, placeholder = "Ej. Hipoteca",
            keyboard = KeyboardType.Text)
        LoanSelect("Tipo de préstamo", listOf("" to "Ninguno") + LOAN_SUBTYPES.map { it to loanSubtypeName(it) }, form.subtype,
            { form = form.copy(subtype = it) }, enabled = !state.busy)
        Text("Contrato", style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            LoanTextField("Capital prestado", form.initialBalance, { form = form.copy(initialBalance = it) }, Modifier.weight(1f),
                enabled = !state.busy, placeholder = "157.500,00", error = !validDecimal(form.initialBalance, optional = true, amount = true))
            LoanTextField("Entrada aportada", form.downPayment, { form = form.copy(downPayment = it) }, Modifier.weight(1f),
                enabled = !state.busy, placeholder = "Opcional", error = !validDecimal(form.downPayment, optional = true, amount = true))
        }
        LoanDateField("Fecha de inicio", form.startDate, { form = form.copy(startDate = it) }, enabled = !state.busy,
            emptyText = "La de apertura de la cuenta", clearable = true)
        LoanTextField("Plazo (meses)", form.termMonths, { form = form.copy(termMonths = it.filter(Char::isDigit)) }, enabled = !state.busy,
            placeholder = "360", keyboard = KeyboardType.Number)
        LoanHint("La fecha de inicio es cuando se firmó y se entregó el dinero; vacía, se usa la de apertura de la cuenta.")
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LoanTextField("Tipo de interés (%)", form.interestRate, { form = form.copy(interestRate = it) }, Modifier.weight(1f),
                enabled = !state.busy, placeholder = "1,50", error = !validDecimal(form.interestRate, optional = true))
            LoanSelect("Tipo", rateTypes, form.rateType, { form = form.copy(rateType = it) }, Modifier.weight(1f), enabled = !state.busy)
        }
        LoanSelect("Cálculo de intereses", listOf("monthly" to "Mensual (tipo / 12)", "daily" to "Diario (días reales / 365)"), form.accrual,
            { form = form.copy(accrual = it) }, enabled = !state.busy)
        if (structured) LoanHint("Este préstamo usa tramos: el tipo sale de la pestaña Tipos de interés, no de este campo.")
        LoanSwitch("Registrar los intereses en esta cuenta",
            "Carga los intereses de cada cuota en el préstamo el día de su vencimiento, para que la deuda coincida con la del banco. La cuenta " +
                "queda cerrada al contrato: solo admite la cuota de su serie de Agenda, las amortizaciones registradas aquí y esos intereses.",
            form.tracking, !state.busy) { form = form.copy(tracking = it) }
        Text("Seguro", style = MaterialTheme.typography.titleSmall)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LoanTextField("Tipo del seguro (% anual)", form.insuranceRate, { form = form.copy(insuranceRate = it) }, Modifier.weight(1f),
                enabled = !state.busy, placeholder = "Opcional", error = !validDecimal(form.insuranceRate, optional = true))
            LoanSelect("Tipo de seguro", listOf("" to "Ninguno", "level_term" to "Nivelado", "decreasing_life" to "Decreciente"),
                form.insuranceType, { form = form.copy(insuranceType = it) }, Modifier.weight(1f), enabled = !state.busy)
        }
        LoanHint("La prima que cobra el banco junto a la cuota: cuenta en el coste total, no en la amortización.")
        if (form.rateType != "fixed" && !structured) {
            Text("Cambios de tipo", style = MaterialTheme.typography.titleSmall)
            LoanHint("Cada fila fija el tipo que se aplica desde su fecha hasta la siguiente. En préstamos con tramos no se usan.")
            if (form.changes.isEmpty()) Text("Sin cambios registrados.", style = MaterialTheme.typography.bodySmall, color = Relay.muted)
            form.changes.forEachIndexed { index, change ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    LoanDateField("Desde", change.effectiveDate, { date ->
                        form = form.copy(changes = form.changes.mapIndexed { i, row -> if (i == index) row.copy(effectiveDate = date) else row })
                    }, Modifier.weight(1.2f), enabled = !state.busy)
                    LoanTextField("Tipo (%)", change.rate, { rate ->
                        form = form.copy(changes = form.changes.mapIndexed { i, row -> if (i == index) row.copy(rate = rate) else row })
                    }, Modifier.weight(1f), enabled = !state.busy)
                    IconButton(onClick = { form = form.copy(changes = form.changes.filterIndexed { i, _ -> i != index }) }, enabled = !state.busy) {
                        Icon(Icons.Outlined.Close, "Quitar este cambio", tint = Relay.muted)
                    }
                }
            }
            LoanAction("Añadir cambio de tipo", Icons.Outlined.Add, enabled = !state.busy) {
                form = form.copy(changes = form.changes + LoanRateChange("", ""))
            }
        }
        if (detail.terms.contractManaged) {
            LoanNotice("Contrato cerrado: al guardar se recalculan los intereses registrados y la cuota de Agenda.", Relay.blue, Icons.Outlined.Lock)
        }
    }
}

/** How the loan worked out one interest charge; read-only, corrected at its source. */
@Composable private fun InterestSheet(entry: LoanInterestEntry, currency: String, onClose: () -> Unit) {
    val state = remember { LoanFormState() }
    LoanFormSheet(title = entry.name, form = state, onDismiss = onClose) {
        Text(entry.amount.loanText(), style = MaterialTheme.typography.headlineSmall.merge(tabular))
        Text("Calculado por el préstamo; no se puede editar ni borrar. Si no coincide con el banco, corrige su origen (el tipo de la revisión o " +
            "los movimientos) y se recalcula solo.", style = MaterialTheme.typography.bodySmall, color = Relay.muted)
        if (entry.from != null) {
            LoanRow("Periodo", "${loanDate(entry.from)} – ${loanDate(entry.to)}")
            LoanRow("Días", entry.days?.toString() ?: "—")
            LoanRow("Capital medio", loanAmount(entry.averageBalance, currency))
            entry.rates.forEach { LoanRow("Tipo aplicado", "${formatRate(it.rate)} desde el ${loanDate(it.from)}") }
            LoanRow("Cálculo", if (entry.accrual == "monthly") "Mensual (tipo / 12)" else "Diario (días / 365, 366 en bisiesto)")
            LoanHint(
                if (entry.accrual == "monthly") "Intereses = capital al inicio del periodo × tipo / 12, redondeados al céntimo."
                else "Intereses = capital de cada día × tipo / 36.500 (36.600 en años bisiestos), sumados para los días del periodo y redondeados al céntimo.",
            )
        }
    }
}
