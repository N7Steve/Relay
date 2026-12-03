package app.relay.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.relay.android.data.CategoryOption
import app.relay.android.data.Account
import app.relay.android.data.NamedRef
import app.relay.android.data.TagRef
import app.relay.android.data.Transaction
import app.relay.android.data.currencyDigits
import app.relay.android.data.minorToDecimal
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import kotlinx.coroutines.CancellationException
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

internal enum class Picker { Category, Merchant, Tags }

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun TransactionEditor(transaction: Transaction, state: TransactionEditState, accounts: List<Account>, vm: AppViewModel) {
    val fields = transaction.editorFields
    val transferAmount = remember(transaction, accounts) { transferAmountEditable(transaction, accounts) }
    val originalAmount = minorToDecimal(transaction.amountCents, transaction.currency)
    var name by rememberSaveable(transaction.id) { mutableStateOf(transaction.name) }
    var amount by rememberSaveable(transaction.id) { mutableStateOf(originalAmount.toPlainString().replace('.', ',')) }
    var date by rememberSaveable(transaction.id) { mutableStateOf(transaction.date) }
    var categoryId by rememberSaveable(transaction.id) { mutableStateOf(transaction.category?.id) }
    var categoryLabel by rememberSaveable(transaction.id) { mutableStateOf(transaction.category?.name) }
    var categoryColor by rememberSaveable(transaction.id) { mutableStateOf(transaction.category?.color) }
    var categoryIconName by rememberSaveable(transaction.id) { mutableStateOf(transaction.category?.icon) }
    var merchantId by rememberSaveable(transaction.id) { mutableStateOf(transaction.merchant?.id) }
    var merchantLabel by rememberSaveable(transaction.id) { mutableStateOf(transaction.merchant?.name) }
    var merchantLogo by rememberSaveable(transaction.id) { mutableStateOf(transaction.merchant?.logoUrl) }
    var tagIds by rememberSaveable(transaction.id) { mutableStateOf(transaction.tags.map { it.id }) }
    // Names and colours for the chips; ids alone survive configuration changes.
    val knownTags = remember(transaction.id) { mutableStateMapOf<String, TagRef>().apply { transaction.tags.forEach { put(it.id, it) } } }
    var notes by rememberSaveable(transaction.id) { mutableStateOf(transaction.notes.orEmpty()) }
    var shared by rememberSaveable(transaction.id) { mutableStateOf(transaction.sharedExpense) }
    var picker by rememberSaveable(transaction.id) { mutableStateOf<Picker?>(null) }
    var pickingDate by rememberSaveable(transaction.id) { mutableStateOf(false) }

    val parsed = amount.trim().takeIf { it.matches(Regex("[0-9]+([,.][0-9]+)?")) }
        ?.replace(',', '.')?.toBigDecimalOrNull()
    val validAmount = parsed != null && parsed.stripTrailingZeros().scale() <= currencyDigits(transaction.currency) &&
        runCatching { parsed.movePointRight(currencyDigits(transaction.currency)).longValueExact() }.isSuccess
    val nameChanged = name != transaction.name
    val changes = buildJsonObject {
        if ("name" in fields && nameChanged) put("name", name.trim())
        if ("date" in fields && date != transaction.date) put("date", date)
        if ("amount" in fields && parsed != null && parsed.compareTo(originalAmount) != 0) {
            put("amount", if (transaction.isIncome) parsed.negate().toPlainString() else parsed.toPlainString())
        }
        if ("category_id" in fields && categoryId != transaction.category?.id) {
            categoryId?.let { put("category_id", it) } ?: put("category_id", JsonNull)
        }
        if ("merchant_id" in fields && merchantId != transaction.merchant?.id) {
            merchantId?.let { put("merchant_id", it) } ?: put("merchant_id", JsonNull)
        }
        if ("tag_ids" in fields && tagIds.toSet() != transaction.tags.map { it.id }.toSet()) {
            put("tag_ids", JsonArray(tagIds.map { JsonPrimitive(it) }))
        }
        if ("notes" in fields && notes.trim() != transaction.notes.orEmpty().trim()) put("notes", notes.trim())
        if ("shared_expense" in fields && shared != transaction.sharedExpense) put("shared_expense", shared)
    }
    val newTransferAmount = parsed?.takeIf { transferAmount && validAmount && it.signum() > 0 && it.compareTo(originalAmount) != 0 }?.toPlainString()
    val canSave = (changes.isNotEmpty() || newTransferAmount != null) && !(nameChanged && name.isBlank()) &&
        (("amount" !in fields && !transferAmount) || (validAmount && parsed!!.signum() > 0))
    val saving by rememberUpdatedState(state.saving)
    val confirmSheetState = remember { { target: SheetValue -> target != SheetValue.Hidden || !saving } }

    ModalBottomSheet(
        onDismissRequest = vm::cancelEdit,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = confirmSheetState),
        containerColor = Relay.surface,
        contentColor = Relay.text,
    ) {
        Column(
            Modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(if (fields == listOf("notes")) "Notas" else editLabel(fields), style = MaterialTheme.typography.titleLarge)
            lockHint(transaction)?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = Relay.muted) }
            if ("name" in fields) OutlinedTextField(
                value = name, onValueChange = { name = it }, label = { Text("Nombre") },
                singleLine = true, enabled = !state.saving, isError = nameChanged && name.isBlank(),
                modifier = Modifier.fillMaxWidth(),
            ) else Text(transaction.name, color = Relay.muted, style = MaterialTheme.typography.bodyLarge)
            if ("amount" in fields || transferAmount) OutlinedTextField(
                value = amount, onValueChange = { amount = it }, label = { Text("Importe · ${transaction.currency}") },
                singleLine = true, enabled = !state.saving, isError = !validAmount,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                supportingText = {
                    Text(when {
                        !validAmount -> "Introduce un importe válido."
                        transferAmount -> "Cambia en las dos cuentas de la transferencia."
                        transaction.isIncome -> "Ingreso"
                        else -> "Gasto"
                    })
                },
                modifier = Modifier.fillMaxWidth(),
            )
            if ("date" in fields) EditorChoice("Fecha", numericDate(date), state.saving, dateChoice = true) { pickingDate = true }
            if ("category_id" in fields) EditorChoice(
                "Categoría", categoryLabel ?: "Sin categoría", state.saving,
                leading = { IconBadge(categoryIcon(categoryIconName), if (categoryId == null) Relay.muted else categoryTone(categoryColor), size = 34.dp) },
            ) { picker = Picker.Category }
            if ("merchant_id" in fields) EditorChoice(
                "Comercio", merchantLabel ?: "Sin comercio", state.saving,
                leading = {
                    val id = merchantId
                    val label = merchantLabel
                    if (id == null || label == null) IconBadge(Icons.Outlined.Storefront, Relay.muted, size = 34.dp)
                    else MerchantBadge(NamedRef(id, label, merchantLogo), 34.dp)
                },
            ) { picker = Picker.Merchant }
            if ("tag_ids" in fields) TagsChoice(tagIds.mapNotNull(knownTags::get), state.saving) { picker = Picker.Tags }
            if ("shared_expense" in fields && LocalSharedExpenses.current) SharedExpenseCheck(shared, !state.saving) { shared = it }
            // «Aportación al hogar», «Ajuste del hogar» and «Reparto del hogar» save at once, as in Relay web.
            if (transaction.lockedBy != "loan_contract") HouseholdOptions(transaction, vm, enabled = !state.saving)
            if ("notes" in fields) NotesField(notes, !state.saving) { notes = it }
            state.error?.let { ErrorBanner(it) }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                TextButton(onClick = vm::cancelEdit, enabled = !state.saving) { Text("Cancelar") }
                GradientButton(onClick = { vm.saveTransaction(changes, newTransferAmount) }, modifier = Modifier.weight(1f), enabled = canSave, busy = state.saving) {
                    Text("Guardar cambios", color = Color.White)
                }
            }
        }
    }

    if (pickingDate) EditDateDialog(date, onDismiss = { pickingDate = false }) { date = it }
    when (picker) {
        Picker.Category -> CategoryPicker(categoryId, vm, onDismiss = { picker = null }) { choice ->
            categoryId = choice?.id
            categoryLabel = choice?.let { option -> option.parent?.let { "${it.name} / ${option.name}" } ?: option.name }
            categoryColor = choice?.color
            categoryIconName = choice?.icon
            picker = null
        }
        Picker.Merchant -> MerchantPicker(merchantId, vm, onDismiss = { picker = null }) { choice ->
            merchantId = choice?.id
            merchantLabel = choice?.label
            merchantLogo = choice?.logoUrl
            picker = null
        }
        Picker.Tags -> TagPicker(tagIds, knownTags.values.toList(), vm, onDismiss = { picker = null }) { chosen ->
            chosen.forEach { knownTags[it.id] = it }
            tagIds = chosen.map { it.id }
            picker = null
        }
        null -> Unit
    }
}

@Composable internal fun EditorChoice(
    label: String,
    value: String,
    busy: Boolean,
    dateChoice: Boolean = false,
    leading: (@Composable () -> Unit)? = null,
    onClick: () -> Unit,
) {
    OutlinedButton(onClick = onClick, enabled = !busy, modifier = Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium) {
        leading?.let {
            it()
            Spacer(Modifier.width(12.dp))
        }
        Column(Modifier.weight(1f).padding(vertical = 3.dp)) {
            Text(label, color = Relay.muted, style = MaterialTheme.typography.labelMedium)
            Text(value, color = Relay.text, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyLarge)
        }
        Icon(if (dateChoice) Icons.Outlined.CalendarToday else Icons.Outlined.ExpandMore, null, tint = Relay.secondary)
    }
}

/**
 * A done transfer's amount changes on both legs (update_transfer), as in Relay web: between two accounts the user
 * may write to, in one currency, unless a loan's contract, Agenda or a portfolio operation manages it.
 */
internal fun transferAmountEditable(transaction: Transaction, accounts: List<Account>): Boolean {
    val other = transaction.transfer?.otherAccount ?: return false
    if (transaction.nativeOperation != null || transaction.lockedBy == "loan_contract" || transaction.lockedBy == "scheduled") return false
    val legs = listOf(transaction.account?.id, other.id).map { id -> accounts.find { it.id == id } }
    return legs.all { it != null && it.writable } && legs.mapNotNull { it?.currency }.distinct().size == 1
}

/** The web's "Gasto compartido" check: a shared expense counts half in adjusted spending. */
@Composable internal fun SharedExpenseCheck(checked: Boolean, enabled: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium)
            .background(if (checked) Relay.violet.copy(alpha = 0.12f) else Relay.surface2.copy(alpha = 0.45f))
            .clickable(enabled = enabled) { onChange(!checked) }.padding(start = 14.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Group, null, tint = if (checked) Relay.violet else Relay.muted, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text("Gasto compartido", style = MaterialTheme.typography.bodyLarge, color = Relay.text)
            Text("Cuenta la mitad en tus gastos ajustados", style = MaterialTheme.typography.labelSmall, color = Relay.muted)
        }
        Checkbox(checked, onCheckedChange = onChange, enabled = enabled,
            colors = CheckboxDefaults.colors(checkedColor = Relay.violet, uncheckedColor = Relay.muted, checkmarkColor = Color.White))
    }
}

@Composable internal fun NotesField(notes: String, enabled: Boolean, onChange: (String) -> Unit) {
    OutlinedTextField(
        value = notes, onValueChange = onChange, label = { Text("Notas") }, enabled = enabled,
        minLines = 2, maxLines = 6, modifier = Modifier.fillMaxWidth(),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun TagsChoice(tags: List<TagRef>, busy: Boolean, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, enabled = !busy, modifier = Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.medium) {
        Column(Modifier.weight(1f).padding(vertical = 3.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Etiquetas", color = Relay.muted, style = MaterialTheme.typography.labelMedium)
            if (tags.isEmpty()) {
                Text("Sin etiquetas", color = Relay.text, style = MaterialTheme.typography.bodyLarge)
            } else {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    tags.forEach { TagChip(it) }
                }
            }
        }
        Icon(Icons.Outlined.ExpandMore, null, tint = Relay.secondary)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun EditDateDialog(date: String, onDismiss: () -> Unit, onSelect: (String) -> Unit) {
    val selected = rememberDatePickerState(initialSelectedDateMillis = LocalDate.parse(date).atStartOfDay().toInstant(ZoneOffset.UTC).toEpochMilli())
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(
                enabled = selected.selectedDateMillis != null,
                onClick = {
                    selected.selectedDateMillis?.let { onSelect(Instant.ofEpochMilli(it).atOffset(ZoneOffset.UTC).toLocalDate().toString()) }
                    onDismiss()
                },
            ) { Text("Aceptar") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancelar") } },
    ) { DatePicker(selected) }
}

/** Loads picker options once per attempt; failures stay retryable. */
@Composable private fun <T> rememberOptions(attempt: Int, load: suspend () -> List<T>): Result<List<T>>? {
    val result by produceState<Result<List<T>>?>(null, attempt) {
        value = null
        value = try {
            Result.success(load())
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Result.failure(error)
        }
    }
    return result
}

@Composable private fun PickerSearch(query: String, onChange: (String) -> Unit, placeholder: String) {
    OutlinedTextField(
        value = query, onValueChange = onChange, singleLine = true, modifier = Modifier.fillMaxWidth(),
        placeholder = { Text(placeholder, color = Relay.subtle) },
        leadingIcon = { Icon(Icons.Outlined.Search, null, tint = Relay.muted) },
        shape = MaterialTheme.shapes.medium,
    )
}

@Composable private fun PickerStatus(result: Result<*>?, vm: AppViewModel, empty: Boolean, onRetry: () -> Unit) {
    when {
        result == null -> Box(Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(Modifier.size(26.dp), color = Relay.violet, strokeWidth = 2.5.dp)
        }
        result.isFailure -> ErrorBanner(vm.describe(result.exceptionOrNull()!!), Modifier.padding(vertical = 8.dp), onRetry)
        empty -> Text("Sin coincidencias", color = Relay.muted, modifier = Modifier.padding(12.dp))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun CategoryPicker(selectedId: String?, vm: AppViewModel, onDismiss: () -> Unit, onSelect: (CategoryOption?) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var attempt by rememberSaveable { mutableStateOf(0) }
    val result = rememberOptions(attempt) { vm.categories() }
    val all = result?.getOrNull().orEmpty()
    val search = query.trim()
    // Parents alphabetically, each followed by its subcategories; a flat match list while searching.
    val rows = remember(all, search) {
        if (search.isNotEmpty()) {
            all.filter { it.name.contains(search, true) || it.parent?.name?.contains(search, true) == true }.map { it to (it.parent != null) }
        } else {
            val ids = all.map { it.id }.toSet()
            val children = all.filter { it.parent != null }.groupBy { it.parent!!.id }
            all.filter { it.parent == null }.flatMap { parent -> listOf(parent to false) + children[parent.id].orEmpty().map { it to true } } +
                all.filter { it.parent != null && it.parent.id !in ids }.map { it to false }
        }
    }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Relay.surface, contentColor = Relay.text) {
        Column(Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Categoría", style = MaterialTheme.typography.titleLarge)
            PickerSearch(query, { query = it }, "Buscar categoría")
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 520.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (search.isEmpty()) item(key = "none") {
                    CategoryRow("Sin categoría", null, Relay.muted, categoryIcon("circle-dashed"), child = false, selected = selectedId == null) { onSelect(null) }
                }
                items(rows, key = { it.first.id }) { (option, child) ->
                    CategoryRow(option.name, option.parent?.name?.takeIf { search.isNotEmpty() }, categoryTone(option.color), categoryIcon(option.icon),
                        child = child && search.isEmpty(), selected = option.id == selectedId) { onSelect(option) }
                }
                item(key = "status") { PickerStatus(result, vm, empty = result?.isSuccess == true && rows.isEmpty()) { attempt++ } }
            }
        }
    }
}

@Composable private fun CategoryRow(
    name: String,
    parent: String?,
    tone: Color,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    child: Boolean,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().padding(start = if (child) 24.dp else 0.dp).clip(RoundedCornerShape(14.dp))
            .then(if (selected) Modifier.background(tone.copy(alpha = 0.14f)) else Modifier)
            .clickable(onClick = onClick).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconBadge(icon, tone, size = if (child) 32.dp else 40.dp)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            parent?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = Relay.muted, maxLines = 1) }
            Text(name, style = if (child) MaterialTheme.typography.bodyMedium else MaterialTheme.typography.bodyLarge,
                color = Relay.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (selected) Icon(Icons.Outlined.Check, "Seleccionada", tint = tone)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun TagPicker(
    selectedIds: List<String>,
    known: List<TagRef>,
    vm: AppViewModel,
    onDismiss: () -> Unit,
    onApply: (List<TagRef>) -> Unit,
) {
    var query by rememberSaveable { mutableStateOf("") }
    var attempt by rememberSaveable { mutableStateOf(0) }
    val chosen = remember { mutableStateListOf<String>().apply { addAll(selectedIds) } }
    val result = rememberOptions(attempt) { vm.tags() }
    // Tags already on the movement stay visible even when they belong to someone else.
    val all = remember(result, known) { (result?.getOrNull().orEmpty() + known).distinctBy { it.id }.sortedBy { it.name.lowercase() } }
    val search = query.trim()
    val rows = all.filter { search.isEmpty() || it.name.contains(search, true) }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Relay.surface, contentColor = Relay.text) {
        Column(Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Etiquetas", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                if (chosen.isNotEmpty()) TextButton(onClick = { chosen.clear() }) { Text("Quitar todas", color = Relay.muted) }
            }
            PickerSearch(query, { query = it }, "Buscar etiqueta")
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 440.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                items(rows, key = { it.id }) { tag ->
                    val selected = tag.id in chosen
                    val tone = categoryTone(tag.color)
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
                            .then(if (selected) Modifier.background(tone.copy(alpha = 0.12f)) else Modifier)
                            .clickable { if (selected) chosen.remove(tag.id) else chosen.add(tag.id) }
                            .padding(horizontal = 10.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.size(32.dp).clip(CircleShape).background(tone.copy(alpha = 0.18f)), contentAlignment = Alignment.Center) {
                            Box(Modifier.size(12.dp).clip(CircleShape).background(tone))
                        }
                        Spacer(Modifier.width(12.dp))
                        Text(tag.name, style = MaterialTheme.typography.bodyLarge, color = Relay.text, modifier = Modifier.weight(1f),
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Icon(if (selected) Icons.Outlined.CheckCircle else Icons.Outlined.RadioButtonUnchecked,
                            if (selected) "Seleccionada" else null, tint = if (selected) tone else Relay.muted)
                    }
                }
                item(key = "status") { PickerStatus(result, vm, empty = result?.isSuccess == true && rows.isEmpty()) { attempt++ } }
            }
            GradientButton(onClick = { onApply(chosen.mapNotNull { id -> all.find { it.id == id } }) }, modifier = Modifier.fillMaxWidth(),
                enabled = result?.isSuccess == true) {
                Text(if (chosen.isEmpty()) "Sin etiquetas" else "Aplicar ${chosen.size} etiqueta${if (chosen.size == 1) "" else "s"}", color = Color.White)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable internal fun MerchantPicker(selectedId: String?, vm: AppViewModel, onDismiss: () -> Unit, onSelect: (NamedRef?) -> Unit) {
    var query by rememberSaveable { mutableStateOf("") }
    var attempt by rememberSaveable { mutableStateOf(0) }
    val result = rememberOptions(attempt) { vm.merchants() }
    val search = query.trim()
    val rows = remember(result, search) { result?.getOrNull().orEmpty().filter { it.label.contains(search, ignoreCase = true) } }
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Relay.surface, contentColor = Relay.text) {
        Column(Modifier.fillMaxWidth().imePadding().navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("Comercio", style = MaterialTheme.typography.titleLarge)
            PickerSearch(query, { query = it }, "Buscar comercio")
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 520.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (search.isEmpty()) item(key = "none") {
                    MerchantRow("Sin comercio", selectedId == null, onClick = { onSelect(null) }) {
                        IconBadge(Icons.Outlined.Storefront, Relay.muted, size = 40.dp)
                    }
                }
                items(rows, key = { it.id }) { option ->
                    MerchantRow(option.label, option.id == selectedId, onClick = { onSelect(option) }) { MerchantBadge(option, 40.dp) }
                }
                item(key = "status") { PickerStatus(result, vm, empty = result?.isSuccess == true && rows.isEmpty()) { attempt++ } }
            }
        }
    }
}

@Composable private fun MerchantRow(name: String, selected: Boolean, onClick: () -> Unit, badge: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
            .then(if (selected) Modifier.background(Relay.violet.copy(alpha = 0.14f)) else Modifier)
            .clickable(onClick = onClick).padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        badge()
        Spacer(Modifier.width(12.dp))
        Text(name, style = MaterialTheme.typography.bodyLarge, color = Relay.text, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f))
        if (selected) Icon(Icons.Outlined.Check, "Seleccionado", tint = Relay.violet)
    }
}
