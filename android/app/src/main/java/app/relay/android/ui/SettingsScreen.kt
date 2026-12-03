package app.relay.android.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.ShowChart
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.CleaningServices
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Paid
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Science
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.relay.android.BuildConfig
import app.relay.android.data.Account
import app.relay.android.data.DiskState
import app.relay.android.data.NetWorthRange

@Composable fun SettingsScreen(vm: AppViewModel, session: DiskState) {
    val updates by vm.updates.state.collectAsStateWithLifecycle()
    val summaryState by vm.summary.collectAsStateWithLifecycle()
    val signingOut by vm.busySigningOut.collectAsStateWithLifecycle()
    var confirmForget by remember { mutableStateOf(false) }
    var confirmClearCreds by remember { mutableStateOf(false) }
    var editProfile by remember { mutableStateOf(false) }
    var pickTheme by remember { mutableStateOf(false) }
    var pickDefaultAccount by remember { mutableStateOf(false) }
    var pickNetWorthRange by remember { mutableStateOf(false) }
    var pickMonthStartDay by remember { mutableStateOf(false) }

    val user = session.user
    val summary = session.summary
    val listedAccounts = remember(summary?.accounts) {
        summary?.accounts.orEmpty().filter { it.listed }.sortedBy { it.name.lowercase() }
    }
    val defaultAccount = listedAccounts.find { it.id == session.preferences.defaultAccountId }
    val roleLabel = when (summary?.userRole) {
        "super_admin" -> "Superadministrador"
        "admin" -> "Administrador"
        "member" -> "Miembro"
        "guest" -> "Invitado"
        else -> null
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Ajustes", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.enter(0))

        Panel(Modifier.fillMaxWidth().enter(1), padding = 20.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                InitialBadge(user?.displayName ?: "?", Relay.violet, size = 52.dp, shape = CircleShape)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(user?.displayName.orEmpty(), style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(user?.email.orEmpty(), style = MaterialTheme.typography.bodyMedium, color = Relay.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    roleLabel?.let {
                        Text(it, style = MaterialTheme.typography.labelSmall, color = Relay.violet)
                    }
                }
                IconButton(onClick = { editProfile = true }) {
                    Icon(Icons.Outlined.Edit, "Editar perfil", tint = Relay.muted)
                }
            }
        }

        SectionLabel("Preferencias", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(2)) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(
                    Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable { pickTheme = true }.padding(vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ThemeSwatch(Relay.palette)
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text("Tema", style = MaterialTheme.typography.labelMedium, color = Relay.muted)
                        Text("${Relay.choice.label} · ${Relay.choice.description}", style = MaterialTheme.typography.bodyMedium, color = Relay.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    Icon(Icons.Outlined.ChevronRight, null, tint = Relay.muted, modifier = Modifier.size(20.dp))
                }
                Divider()
                ActionLine(
                    icon = Icons.Outlined.AccountBalance,
                    label = "Cuenta predeterminada",
                    value = defaultAccount?.name ?: "Todas las cuentas",
                    subtitle = "Cuenta inicial al abrir Movimientos y al registrar.",
                    onClick = { pickDefaultAccount = true },
                )
                Divider()
                ActionLine(
                    icon = Icons.AutoMirrored.Outlined.ShowChart,
                    label = "Rango de patrimonio",
                    value = rangeDescription(session.preferences.netWorthRange),
                    onClick = { pickNetWorthRange = true },
                )
                Divider()
                val shared = summary?.sharedExpenses ?: true
                ToggleLine(
                    icon = Icons.Outlined.Group,
                    title = "Gastos compartidos",
                    subtitle = "Muestra sus marcas y la opción en cada gasto, también en Relay web. Al ocultarlo no se borra nada.",
                    checked = shared,
                    onCheckedChange = vm::setSharedExpenses,
                )
                Divider()
                val preview = summary?.previewFeatures ?: false
                ToggleLine(
                    icon = Icons.Outlined.Science,
                    title = "Funciones en pruebas",
                    subtitle = "Activa novedades experimentales en tu cuenta, también en Relay web.",
                    checked = preview,
                    onCheckedChange = vm::setPreviewFeatures,
                )
            }
        }

        SectionLabel("Familia y contabilidad", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(3)) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                summary?.familyName?.takeIf { it.isNotBlank() }?.let { name ->
                    Line(Icons.Outlined.Home, "Familia", name)
                    Divider()
                }
                val currency = summary?.familyCurrency ?: summary?.balanceSheet?.currency
                currency?.let {
                    Line(Icons.Outlined.Paid, "Moneda principal", it)
                    Divider()
                }
                val startDay = summary?.monthStartDay ?: 1
                val canEditMonth = summary?.isFamilyAdmin == true
                if (canEditMonth) {
                    ActionLine(
                        icon = Icons.Outlined.CalendarMonth,
                        label = "Inicio de mes contable",
                        value = "Día $startDay de cada mes",
                        subtitle = "Define cuándo empieza cada mes en Resumen e Informes.",
                        onClick = { pickMonthStartDay = true },
                    )
                } else {
                    Line(Icons.Outlined.CalendarMonth, "Inicio de mes contable", "Día $startDay de cada mes")
                }
            }
        }

        SectionLabel("Conexión y sincronización", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(4)) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Line(Icons.Outlined.Dns, "Servidor", session.server.trimEnd('/'))
                Line(
                    Icons.Outlined.Shield,
                    "Cloudflare Access",
                    if (session.cloudflareAccess != null) "Service Token configurado" else "Sin Service Token",
                    tint = if (session.cloudflareAccess != null) Relay.cyan else Relay.muted,
                )
                summary?.let {
                    val minutes = ((System.currentTimeMillis() - it.fetchedAt) / 60_000).coerceAtLeast(0)
                    Line(Icons.Outlined.CloudDone, "Última sincronización", if (minutes < 1) "Hace un momento" else "Hace $minutes min")
                }
                OutlinedButton(onClick = vm::refreshSummary, enabled = !summaryState.loading, modifier = Modifier.fillMaxWidth()) {
                    if (summaryState.loading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = Relay.violet)
                    else Icon(Icons.Outlined.Refresh, null, tint = Relay.violet)
                    Spacer(Modifier.width(10.dp))
                    Text("Sincronizar ahora", color = Relay.text)
                }
                if (session.savedCredentials != null) {
                    Divider()
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Outlined.Key, null, tint = Relay.muted, modifier = Modifier.size(20.dp))
                        Spacer(Modifier.width(14.dp))
                        Column(Modifier.weight(1f)) {
                            Text("Credenciales guardadas", style = MaterialTheme.typography.labelMedium, color = Relay.muted)
                            Text("Acceso rápido activo en este móvil", style = MaterialTheme.typography.bodyMedium, color = Relay.text)
                        }
                        TextButton(onClick = { confirmClearCreds = true }) {
                            Text("Borrar", color = Relay.danger)
                        }
                    }
                }
            }
        }

        SectionLabel("Aplicación", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(5)) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Line(Icons.Outlined.Info, "Versión", "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
                OutlinedButton(onClick = vm::checkUpdates, enabled = !updates.checking && updates.progress == null, modifier = Modifier.fillMaxWidth()) {
                    if (updates.checking) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = Relay.violet)
                    else Icon(Icons.Outlined.SystemUpdate, null, tint = Relay.violet)
                    Spacer(Modifier.width(10.dp))
                    Text("Buscar actualizaciones", color = Relay.text)
                }
                TextButton(onClick = vm::clearLogoCache, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Outlined.CleaningServices, null, tint = Relay.muted)
                    Spacer(Modifier.width(10.dp))
                    Text("Vaciar caché de logos", color = Relay.text)
                }
            }
        }

        SectionLabel("Sesión", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(6)) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedButton(onClick = vm::signOut, enabled = !signingOut, modifier = Modifier.fillMaxWidth()) {
                    if (signingOut) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = Relay.text)
                    else Icon(Icons.AutoMirrored.Outlined.Logout, null, tint = Relay.text)
                    Spacer(Modifier.width(10.dp))
                    Text("Cerrar sesión", color = Relay.text)
                }
                TextButton(onClick = { confirmForget = true }, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Outlined.DeleteOutline, null, tint = Relay.danger)
                    Spacer(Modifier.width(10.dp))
                    Text("Olvidar en este móvil", color = Relay.danger)
                }
            }
        }
        Spacer(Modifier.height(12.dp))
    }

    if (editProfile) {
        ProfileDialog(
            firstName = user?.firstName.orEmpty(),
            lastName = user?.lastName.orEmpty(),
            onDismiss = { editProfile = false },
            onSave = { first, last -> vm.updateProfile(first, last) { editProfile = false } },
        )
    }

    if (pickTheme) {
        AlertDialog(
            onDismissRequest = { pickTheme = false },
            title = { Text("Tema") },
            text = {
                Box(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                    ThemePicker(Relay.choice) { choice -> vm.setTheme(choice); pickTheme = false }
                }
            },
            confirmButton = { TextButton(onClick = { pickTheme = false }) { Text("Cerrar") } },
            containerColor = Relay.surface,
        )
    }

    if (pickDefaultAccount) {
        DefaultAccountDialog(
            accounts = listedAccounts,
            selectedId = session.preferences.defaultAccountId,
            onSelect = { id -> vm.setDefaultAccount(id); pickDefaultAccount = false },
            onDismiss = { pickDefaultAccount = false },
        )
    }

    if (pickNetWorthRange) {
        AlertDialog(
            onDismissRequest = { pickNetWorthRange = false },
            title = { Text("Rango de patrimonio") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    NetWorthRange.entries.forEach { range ->
                        OptionRow(
                            label = rangeDescription(range),
                            selected = range == session.preferences.netWorthRange,
                            onClick = { vm.selectNetWorthRange(range); pickNetWorthRange = false },
                        )
                    }
                }
            },
            confirmButton = { TextButton(onClick = { pickNetWorthRange = false }) { Text("Cerrar") } },
            containerColor = Relay.surface,
        )
    }

    if (pickMonthStartDay) {
        val currentDay = summary?.monthStartDay ?: 1
        AlertDialog(
            onDismissRequest = { pickMonthStartDay = false },
            title = { Text("Inicio de mes contable") },
            text = {
                Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    (1..28).forEach { day ->
                        OptionRow(
                            label = "Día $day",
                            selected = day == currentDay,
                            onClick = { vm.setMonthStartDay(day); pickMonthStartDay = false },
                        )
                    }
                }
            },
            confirmButton = { TextButton(onClick = { pickMonthStartDay = false }) { Text("Cerrar") } },
            containerColor = Relay.surface,
        )
    }

    if (confirmClearCreds) AlertDialog(
        onDismissRequest = { confirmClearCreds = false },
        title = { Text("¿Borrar credenciales guardadas?") },
        text = { Text("Tu sesión actual seguirá abierta, pero la próxima vez que cierres sesión tendrás que volver a escribir tu contraseña.") },
        confirmButton = { TextButton(onClick = { confirmClearCreds = false; vm.clearSavedCredentials() }) { Text("Borrar", color = Relay.danger) } },
        dismissButton = { TextButton(onClick = { confirmClearCreds = false }) { Text("Cancelar") } },
        containerColor = Relay.surface,
    )

    if (confirmForget) AlertDialog(
        onDismissRequest = { confirmForget = false },
        title = { Text("¿Olvidar la sesión?") },
        text = { Text("Se borrarán la sesión, las credenciales guardadas y los datos locales de este móvil sin avisar al servidor. Para revocarla, usa Cerrar sesión o revisa los dispositivos en Relay web.") },
        confirmButton = { TextButton(onClick = { confirmForget = false; vm.forget() }) { Text("Olvidar", color = Relay.danger) } },
        dismissButton = { TextButton(onClick = { confirmForget = false }) { Text("Cancelar") } },
        containerColor = Relay.surface,
    )
}

@Composable private fun ProfileDialog(
    firstName: String,
    lastName: String,
    onDismiss: () -> Unit,
    onSave: (String, String) -> Unit,
) {
    var first by remember { mutableStateOf(firstName) }
    var last by remember { mutableStateOf(lastName) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Editar perfil") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = first,
                    onValueChange = { first = it },
                    label = { Text("Nombre") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = last,
                    onValueChange = { last = it },
                    label = { Text("Apellidos") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(first, last) }) { Text("Guardar", color = Relay.violet) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancelar") }
        },
        containerColor = Relay.surface,
    )
}

@Composable private fun DefaultAccountDialog(
    accounts: List<Account>,
    selectedId: String?,
    onSelect: (String?) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Cuenta predeterminada") },
        text = {
            Column(Modifier.heightIn(max = 360.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                OptionRow(label = "Todas las cuentas", selected = selectedId == null, onClick = { onSelect(null) })
                accounts.forEach { account ->
                    OptionRow(label = account.name, selected = account.id == selectedId, onClick = { onSelect(account.id) })
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Cerrar") } },
        containerColor = Relay.surface,
    )
}

@Composable private fun OptionRow(label: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
            .background(if (selected) Relay.surface2 else Color.Transparent)
            .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = MaterialTheme.typography.bodyLarge, color = Relay.text, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (selected) Icon(Icons.Outlined.CheckCircle, "Seleccionado", tint = Relay.palette.accent, modifier = Modifier.size(20.dp))
    }
}

private fun rangeDescription(range: NetWorthRange): String = when (range) {
    NetWorthRange.Month -> "Último mes (1M)"
    NetWorthRange.Quarter -> "Últimos 3 meses (3M)"
    NetWorthRange.Half -> "Últimos 6 meses (6M)"
    NetWorthRange.Year -> "Último año (1A)"
    NetWorthRange.TwoYears -> "Últimos 2 años (2A)"
}

@Composable private fun Divider() {
    HorizontalDivider(color = Relay.border, thickness = 1.dp)
}

@Composable private fun ToggleLine(
    icon: ImageVector,
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(Modifier.fillMaxWidth().clickable { onCheckedChange(!checked) }.padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = if (checked) Relay.violet else Relay.muted, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = Relay.text)
            Text(subtitle, style = MaterialTheme.typography.labelSmall, color = Relay.muted)
        }
        Spacer(Modifier.width(12.dp))
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            colors = SwitchDefaults.colors(checkedTrackColor = Relay.violet, checkedThumbColor = Color.White),
        )
    }
}

@Composable private fun ActionLine(
    icon: ImageVector,
    label: String,
    value: String,
    subtitle: String? = null,
    onClick: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClick = onClick).padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = Relay.muted, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = Relay.muted)
            Text(value, style = MaterialTheme.typography.bodyMedium, color = Relay.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
            subtitle?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = Relay.muted) }
        }
        Icon(Icons.Outlined.ChevronRight, null, tint = Relay.muted, modifier = Modifier.size(20.dp))
    }
}

/** The Relay web themes, each previewed with its background, surface and gradient. */
@Composable private fun ThemePicker(selected: ThemeChoice, onSelect: (ThemeChoice) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        ThemeChoice.entries.forEach { choice ->
            val active = choice == selected
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
                    .background(if (active) Relay.surface2 else Color.Transparent)
                    .clickable { onSelect(choice) }.padding(horizontal = 10.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ThemeSwatch(choice.palette)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(choice.label, style = MaterialTheme.typography.bodyLarge, color = Relay.text)
                    Text(choice.description, style = MaterialTheme.typography.labelMedium, color = Relay.muted, maxLines = 1,
                        overflow = TextOverflow.Ellipsis)
                }
                if (active) Icon(Icons.Outlined.CheckCircle, "Seleccionado", tint = Relay.palette.accent, modifier = Modifier.size(22.dp))
            }
        }
    }
}

@Composable private fun ThemeSwatch(palette: RelayPalette) {
    val shape = RoundedCornerShape(12.dp)
    Box(Modifier.size(44.dp).clip(shape).background(palette.bg).border(1.dp, palette.borderStrong, shape).padding(6.dp)) {
        Box(Modifier.fillMaxSize().clip(RoundedCornerShape(7.dp)).background(palette.surface2))
        Box(Modifier.size(16.dp).align(Alignment.BottomEnd).clip(CircleShape).background(palette.gradient))
        Box(Modifier.padding(start = 4.dp, top = 5.dp).size(width = 16.dp, height = 4.dp).clip(RoundedCornerShape(50)).background(palette.text))
        Box(Modifier.padding(start = 4.dp, top = 12.dp).size(width = 10.dp, height = 4.dp).clip(RoundedCornerShape(50)).background(palette.muted))
    }
}

@Composable private fun Line(icon: ImageVector, label: String, value: String, tint: Color = Relay.muted) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = tint, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = Relay.muted)
            Text(value, style = MaterialTheme.typography.bodyMedium, color = Relay.text, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}
