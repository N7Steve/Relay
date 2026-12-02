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
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Dns
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import app.relay.android.data.DiskState

@Composable fun SettingsScreen(vm: AppViewModel, session: DiskState) {
    val updates by vm.updates.state.collectAsStateWithLifecycle()
    val signingOut by vm.busySigningOut.collectAsStateWithLifecycle()
    var confirmForget by remember { mutableStateOf(false) }
    val user = session.user

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding().padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("Ajustes", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.enter(0))

        Panel(Modifier.fillMaxWidth().enter(1), padding = 20.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                InitialBadge(user?.displayName ?: "?", Relay.violet, size = 52.dp, shape = CircleShape)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(user?.displayName.orEmpty(), style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(user?.email.orEmpty(), style = MaterialTheme.typography.bodyMedium, color = Relay.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }

        SectionLabel("Conexión", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(2)) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Line(Icons.Outlined.Dns, "Servidor", session.server.trimEnd('/'))
                Line(Icons.Outlined.Shield, "Cloudflare Access",
                    if (session.cloudflareAccess != null) "Service Token configurado" else "Sin Service Token",
                    tint = if (session.cloudflareAccess != null) Relay.cyan else Relay.muted)
                session.summary?.let {
                    val minutes = ((System.currentTimeMillis() - it.fetchedAt) / 60_000).coerceAtLeast(0)
                    Line(Icons.Outlined.CloudDone, "Última sincronización", if (minutes < 1) "Hace un momento" else "Hace $minutes min")
                }
            }
        }

        SectionLabel("Tema", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(3), padding = 8.dp) {
            ThemePicker(Relay.choice, vm::setTheme)
        }

        SectionLabel("Preferencias", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(3)) {
            val shared = session.summary?.sharedExpenses ?: true
            Row(Modifier.fillMaxWidth().clickable { vm.setSharedExpenses(!shared) }, verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Group, null, tint = if (shared) Relay.violet else Relay.muted, modifier = Modifier.size(20.dp))
                Spacer(Modifier.width(12.dp))
                Column(Modifier.weight(1f)) {
                    Text("Gastos compartidos", style = MaterialTheme.typography.bodyLarge, color = Relay.text)
                    Text("Muestra sus marcas y la opción en cada gasto, también en Relay web. Al ocultarlo no se borra nada.",
                        style = MaterialTheme.typography.labelSmall, color = Relay.muted)
                }
                Spacer(Modifier.width(12.dp))
                Switch(checked = shared, onCheckedChange = vm::setSharedExpenses,
                    colors = SwitchDefaults.colors(checkedTrackColor = Relay.violet, checkedThumbColor = Color.White))
            }
        }

        SectionLabel("Aplicación", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(3)) {
            Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Line(Icons.Outlined.Info, "Versión", "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
                OutlinedButton(onClick = vm::checkUpdates, enabled = !updates.checking && updates.progress == null, modifier = Modifier.fillMaxWidth()) {
                    if (updates.checking) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = Relay.violet)
                    else Icon(Icons.Outlined.SystemUpdate, null, tint = Relay.violet)
                    Spacer(Modifier.width(10.dp))
                    Text("Buscar actualizaciones", color = Relay.text)
                }
            }
        }

        SectionLabel("Sesión", Modifier.padding(top = 8.dp))
        Panel(Modifier.fillMaxWidth().enter(4)) {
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

    if (confirmForget) AlertDialog(
        onDismissRequest = { confirmForget = false },
        title = { Text("¿Olvidar la sesión?") },
        text = { Text("Se borrarán la sesión, las credenciales guardadas y los datos locales de este móvil sin avisar al servidor. Para revocarla, usa Cerrar sesión o revisa los dispositivos en Relay web.") },
        confirmButton = { TextButton(onClick = { confirmForget = false; vm.forget() }) { Text("Olvidar", color = Relay.danger) } },
        dismissButton = { TextButton(onClick = { confirmForget = false }) { Text("Cancelar") } },
        containerColor = Relay.surface,
    )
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
