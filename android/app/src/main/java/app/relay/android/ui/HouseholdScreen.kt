package app.relay.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.TrendingUp
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ChevronLeft
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.HourglassEmpty
import androidx.compose.material.icons.outlined.TaskAlt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.relay.android.data.ContributionMonth
import app.relay.android.data.FundPosition
import app.relay.android.data.FundState
import app.relay.android.data.HouseholdCandidate
import app.relay.android.data.HouseholdContribution
import app.relay.android.data.HouseholdMemberRef
import app.relay.android.data.HouseholdOverview
import app.relay.android.data.HouseholdReport
import app.relay.android.data.formatMoney
import app.relay.android.data.fundPositions
import java.math.BigDecimal
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

private val es = Locale.forLanguageTag("es-ES")
private val monthTitle = DateTimeFormatter.ofPattern("MMMM yyyy", es)
private val shortMonthName = DateTimeFormatter.ofPattern("MMM", es)
private val dayMonthYear = DateTimeFormatter.ofPattern("d MMM yyyy", es)

/** Member series colours, in member order (web MEMBER_COLORS: blue, orange, violet, pink); later members share grey. */
private val memberColors = listOf(Color(0xFF3B82F6), Color(0xFFF97316), Color(0xFF8B5CF6), Color(0xFFEC4899))
private fun memberColor(index: Int): Color = memberColors.getOrNull(index) ?: Color(0xFF9CA3AF)

private fun String?.amount(): BigDecimal = this?.toBigDecimalOrNull() ?: BigDecimal.ZERO
private fun money(value: String?, currency: String, signed: Boolean = false) = formatMoney(value.amount(), currency, signed = signed)
private fun dateText(value: String?): String = value?.let { runCatching { LocalDate.parse(it).format(dayMonthYear) }.getOrNull() } ?: ""

@OptIn(ExperimentalMaterial3Api::class)
@Composable fun HouseholdScreen(vm: AppViewModel, onLoan: (String) -> Unit) {
    val hub = vm.household
    val state by hub.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { hub.open() }
    val overview = state.overview
    val positions = remember(overview?.lifetime) { fundPositions(overview?.lifetime?.members.orEmpty()) }
    val order = remember(positions) { positions.mapIndexed { index, position -> position.member.userId to index }.toMap() }

    PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = hub::refresh, modifier = Modifier.fillMaxSize()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 96.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item(key = "title") {
                Column(Modifier.statusBarsPadding().padding(top = 20.dp, bottom = 4.dp).enter(0)) {
                    Text("CUENTAS COMPARTIDAS", style = eyebrow, color = Relay.muted)
                    Text("Hogar", style = MaterialTheme.typography.headlineMedium)
                }
            }
            item(key = "portfolio") { PortfolioCard(overview, Modifier.enter(1)) }
            overview?.history?.takeIf { it.points.size >= 2 }?.let { history ->
                item(key = "history") {
                    Panel(Modifier.fillMaxWidth()) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text("Evolución del último año", style = MaterialTheme.typography.titleMedium)
                            history.trend?.let { trend ->
                                val change = trend.value.amount()
                                val good = if (trend.favorableDirection == "down") change.signum() < 0 else change.signum() > 0
                                val tone = when { change.signum() == 0 -> Relay.text; good -> Relay.income; else -> Relay.danger }
                                val percent = trend.percent?.let { " (${String.format(es, "%.1f %%", kotlin.math.abs(it))})" }.orEmpty()
                                Text("${money(trend.value, overview.currency, signed = true)}$percent desde el ${dateText(history.startDate)}",
                                    color = tone, style = MaterialTheme.typography.bodyMedium.merge(tabular))
                            }
                            WorthChart(history.points.map { it.value.amount() })
                        }
                    }
                }
            }
            if (overview != null && overview.accounts.size > 1) item(key = "accounts") {
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    overview.accounts.forEach { account ->
                        val active = account.accountId == overview.accountId
                        Text(account.name, style = MaterialTheme.typography.labelLarge, color = if (active) Color.White else Relay.secondary,
                            modifier = Modifier.clip(RoundedCornerShape(50)).then(if (active) Modifier.background(Relay.gradient) else Modifier.background(Relay.surface2))
                                .clickable { hub.select(account.accountId) }.padding(horizontal = 14.dp, vertical = 8.dp))
                    }
                }
            }
            if (overview == null && state.error == null) item(key = "skeleton") {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) { repeat(3) { Skeleton(Modifier.fillMaxWidth(), height = 120.dp) } }
            }
            if (overview != null && overview.accountId == null) item(key = "none") {
                EmptyState("No participas en ninguna cuenta de hogar",
                    "Configura los miembros de una cuenta compartida desde Relay web para repartir sus gastos y registrar aportaciones.")
            }
            state.error?.let { error -> item(key = "error") { ErrorBanner(error, onRetry = hub::retry) } }
            state.notice?.let { notice -> item(key = "notice") { NoticeBanner(notice, hub::dismissNotice) } }

            if (overview?.accountId != null) {
                item(key = "month") { MonthBar(state, overview.selected?.name.orEmpty(), hub::previous, hub::next, hub::goToCurrent) }
                overview.lifetime?.let { lifetime ->
                    item(key = "fund") { FundCard(lifetime.startDate, lifetime.currency, positions, state.report, overview.contributionMonths, state.month) }
                }
                val report = state.report
                if (report == null) {
                    if (state.loading) item(key = "report-skeleton") { Skeleton(Modifier.fillMaxWidth(), height = 160.dp) }
                } else {
                    item(key = "totals") { MonthTotals(report) }
                    item(key = "members") { MembersMonth(report, positions, order) }
                    item(key = "categories") { CategoriesMonth(report, state) }
                }
                state.candidates?.takeIf { it.isNotEmpty() }?.let { candidates ->
                    item(key = "candidates") {
                        CandidatesCard(candidates, state.members, state.canWrite, state.busy, hub::recordSuggested, hub::record)
                    }
                }
                state.contributions?.let { contributions ->
                    item(key = "contributions") { ContributionsCard(contributions, state.canWrite, state.busy, hub::decline) }
                }
                if (overview.adjustments.isNotEmpty()) item(key = "adjustments") { CompensationsCard(overview) }
                item(key = "mortgage") { HouseholdLoans(vm, overview.accountId, onLoan) }
            }
        }
    }
}

@Composable private fun PortfolioCard(overview: HouseholdOverview?, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp)).background(Relay.gradient).padding(22.dp)) {
        Column {
            Text("PATRIMONIO CONJUNTO", style = eyebrow, color = Color.White.copy(alpha = 0.75f))
            Spacer(Modifier.height(8.dp))
            val portfolio = overview?.portfolio
            when {
                overview == null -> Box(Modifier.width(180.dp).height(34.dp).clip(RoundedCornerShape(10.dp)).background(Color.White.copy(alpha = 0.2f)))
                portfolio == null -> Text(if (overview.wealthAccounts) "Faltan tipos de cambio para parte de estos datos." else "No hay cuentas incluidas en el patrimonio del hogar.",
                    color = Color.White.copy(alpha = 0.85f), style = MaterialTheme.typography.bodyMedium)
                else -> {
                    Text(money(portfolio.net, overview.currency), style = MaterialTheme.typography.displaySmall.merge(tabular), color = Color.White, maxLines = 1)
                    Spacer(Modifier.height(14.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        HeroFigure("Activos del hogar", money(portfolio.assets, overview.currency))
                        HeroFigure("Deudas del hogar", money(portfolio.liabilities, overview.currency), alignEnd = true)
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            Text("Suma de activos menos deudas de los integrantes, sin hipotecas. Cada cuenta compartida se cuenta una vez.",
                style = MaterialTheme.typography.labelSmall, color = Color.White.copy(alpha = 0.7f))
        }
    }
}

@Composable private fun HeroFigure(label: String, value: String, alignEnd: Boolean = false) {
    Column(horizontalAlignment = if (alignEnd) Alignment.End else Alignment.Start) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = Color.White.copy(alpha = 0.75f))
        Text(value, style = MaterialTheme.typography.titleMedium.merge(tabular).copy(fontWeight = FontWeight.SemiBold), color = Color.White)
    }
}

@Composable private fun NoticeBanner(message: String, onDismiss: () -> Unit) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(Relay.income.copy(alpha = 0.10f)).border(1.dp, Relay.income.copy(alpha = 0.3f), shape)
            .padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.CheckCircle, null, tint = Relay.income, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(10.dp))
        Text(message, style = MaterialTheme.typography.bodyMedium, color = Relay.text, modifier = Modifier.weight(1f))
        TextButton(onClick = onDismiss) { Text("Cerrar", color = Relay.income) }
    }
}

@Composable private fun MonthBar(state: HouseholdState, accountName: String, onPrevious: () -> Unit, onNext: () -> Unit, onToday: () -> Unit) {
    val month = state.month ?: return
    Panel(Modifier.fillMaxWidth(), padding = 6.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onPrevious) { Icon(Icons.Outlined.ChevronLeft, "Mes anterior", tint = Relay.text) }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(month.format(monthTitle).replaceFirstChar { it.uppercase() }, style = MaterialTheme.typography.titleMedium)
                Text(accountName, style = MaterialTheme.typography.labelMedium, color = Relay.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (!state.isCurrentMonth) TextButton(onClick = onToday) { Text("Hoy", color = Relay.blue) }
            IconButton(onClick = onNext, enabled = !state.isCurrentMonth) {
                Icon(Icons.Outlined.ChevronRight, "Mes siguiente", tint = if (state.isCurrentMonth) Relay.subtle.copy(alpha = 0.4f) else Relay.text)
            }
        }
    }
}

private fun FundPosition.tone(): Color = when (state) { FundState.Pending -> Relay.warning; FundState.Ahead -> Relay.blue; FundState.Done -> Relay.income }
private fun FundPosition.icon(): ImageVector = when (state) {
    FundState.Pending -> Icons.Outlined.HourglassEmpty
    FundState.Ahead -> Icons.AutoMirrored.Outlined.TrendingUp
    FundState.Done -> Icons.Outlined.TaskAlt
}
private fun FundPosition.status(currency: String): String = when (state) {
    FundState.Pending -> "Faltan ${money(member.shortfall, currency)}"
    FundState.Ahead -> "+${money(member.ahead, currency)} adelantado"
    FundState.Done -> "Al día"
}

@Composable private fun StatusPill(position: FundPosition, currency: String) {
    val tone = position.tone()
    Row(Modifier.clip(RoundedCornerShape(50)).background(tone.copy(alpha = 0.14f)).padding(horizontal = 9.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Icon(position.icon(), null, tint = tone, modifier = Modifier.size(13.dp))
        Spacer(Modifier.width(4.dp))
        Text(position.status(currency), style = MaterialTheme.typography.labelMedium.merge(tabular), color = tone, maxLines = 1)
    }
}

@Composable private fun CardTitle(title: String, subtitle: String? = null) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        subtitle?.let { Text(it, style = MaterialTheme.typography.labelMedium, color = Relay.muted) }
    }
}

/** The accumulated common fund per member (pending or ahead of who put in most) and the monthly chart. */
@Composable private fun FundCard(
    since: String,
    currency: String,
    positions: List<FundPosition>,
    report: HouseholdReport?,
    months: List<ContributionMonth>?,
    selected: LocalDate?,
) {
    Panel(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            CardTitle("Fondo común", "Acumulado desde el ${dateText(since)} · se compara con quien más ha aportado")
            positions.forEachIndexed { index, position ->
                val monthly = report?.members?.find { it.userId == position.member.userId }?.common?.amount()?.takeIf { it.signum() != 0 }
                Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Relay.surface2.copy(alpha = 0.6f)).padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        InitialBadge(position.member.name, memberColor(index), size = 32.dp, shape = CircleShape)
                        Spacer(Modifier.width(10.dp))
                        Text(position.member.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        StatusPill(position, currency)
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
                        Text("Aportado ", style = MaterialTheme.typography.bodySmall, color = Relay.muted)
                        Text(money(position.member.common, currency), style = MaterialTheme.typography.titleMedium.merge(tabular).copy(fontWeight = FontWeight.SemiBold))
                        Spacer(Modifier.weight(1f))
                        monthly?.let { Text("${formatMoney(it, currency)} este mes", style = MaterialTheme.typography.labelMedium.merge(tabular), color = Relay.secondary) }
                    }
                    Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(50)).background(Relay.surface3)) {
                        Box(Modifier.fillMaxWidth(position.progress).fillMaxHeight().clip(RoundedCornerShape(50)).background(position.tone()))
                    }
                }
            }
            HorizontalDivider(color = Relay.border)
            CardTitle("Aportaciones por mes", "Fondo común, en $currency")
            when {
                months == null -> Text("No se puede mostrar el gráfico: falta un tipo de cambio.", style = MaterialTheme.typography.bodyMedium, color = Relay.muted)
                months.isEmpty() -> Text("Aún no hay aportaciones al fondo común.", style = MaterialTheme.typography.bodyMedium, color = Relay.muted)
                else -> ContributionsChart(months, positions.map { it.member.userId to it.member.name }, currency, selected)
            }
        }
    }
}

/** Grouped bars per month, one per member in fund order so colours match the tiles. */
@Composable private fun ContributionsChart(months: List<ContributionMonth>, members: List<Pair<String, String>>, currency: String, selected: LocalDate?) {
    val values = months.map { row -> members.map { (id, _) -> row.members[id].amount().toFloat().coerceAtLeast(0f) } }
    val top = values.flatten().maxOrNull()?.takeIf { it > 0f } ?: 1f
    val selectedKey = selected?.toString()
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("Máximo ${formatMoney(BigDecimal(top.toDouble()), currency)}", style = MaterialTheme.typography.labelSmall, color = Relay.subtle)
        Canvas(Modifier.fillMaxWidth().height(120.dp)) {
            val groups = months.size
            val slot = size.width / groups
            val gap = slot * 0.22f
            val bar = ((slot - gap) / members.size.coerceAtLeast(1)).coerceAtLeast(1f)
            listOf(0f, 0.5f, 1f).forEach { fraction ->
                val y = size.height * (1 - fraction)
                drawLine(Relay.border, Offset(0f, y), Offset(size.width, y))
            }
            months.forEachIndexed { index, row ->
                if (row.month == selectedKey) drawRoundRect(Relay.surface3.copy(alpha = 0.6f), Offset(slot * index, 0f), Size(slot, size.height), CornerRadius(6f, 6f))
                values[index].forEachIndexed { position, value ->
                    val height = size.height * (value / top)
                    if (height > 0f) drawRoundRect(memberColor(position), Offset(slot * index + gap / 2 + bar * position, size.height - height),
                        Size(bar * 0.86f, height), CornerRadius(3f, 3f))
                }
            }
        }
        Row(Modifier.fillMaxWidth()) {
            months.forEachIndexed { index, row ->
                val date = runCatching { LocalDate.parse(row.month) }.getOrNull()
                val label = date?.let {
                    val name = it.format(shortMonthName).removeSuffix(".")
                    if (index == 0 || it.monthValue == 1) "$name ${it.year % 100}" else name
                }.orEmpty()
                Text(label, Modifier.weight(1f), style = MaterialTheme.typography.labelSmall, color = Relay.muted, textAlign = TextAlign.Center, maxLines = 1)
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            members.forEachIndexed { index, (_, name) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(9.dp).clip(RoundedCornerShape(3.dp)).background(memberColor(index)))
                    Spacer(Modifier.width(6.dp))
                    Text(name, style = MaterialTheme.typography.labelMedium, color = Relay.secondary, maxLines = 1)
                }
            }
        }
    }
}

@Composable private fun MonthTotals(report: HouseholdReport) {
    val totals = report.totals
    val currency = report.currency
    val tiles = buildList {
        add(Triple("Gastos del hogar", money(totals.expenses, currency),
            totals.mortgagePaid.amount().takeIf { it.signum() != 0 }?.let { "Incluye ${formatMoney(it, currency)} de hipoteca" }))
        add(Triple("Aportado al fondo común", money(totals.contributionsCommon, currency), null))
        if (totals.contributionsSpecific.amount().signum() != 0) add(Triple("Para gastos concretos", money(totals.contributionsSpecific, currency), null))
        if (totals.compensations.amount().signum() != 0) add(Triple("Compensaciones", money(totals.compensations, currency), "Fuera de lo que cada uno aporta"))
        if (totals.withdrawals.amount().signum() != 0) add(Triple("Retirado", money(totals.withdrawals, currency), null))
        if (totals.pendingCount > 0) add(Triple("Pendiente de revisar", money(totals.pendingAmount, currency),
            if (totals.pendingCount == 1) "1 entrada" else "${totals.pendingCount} entradas"))
        if (totals.otherOutflows.amount().signum() != 0) add(Triple("Otras salidas", money(totals.otherOutflows, currency), null))
        add(Triple("Movimiento neto", money(totals.netActivity, currency, signed = true), null))
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        tiles.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { (label, value, hint) ->
                    Panel(Modifier.weight(1f), padding = 12.dp) {
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(label, style = MaterialTheme.typography.labelMedium, color = Relay.muted, maxLines = 2)
                            Text(value, style = MaterialTheme.typography.titleMedium.merge(tabular).copy(fontWeight = FontWeight.SemiBold),
                                color = if (label.startsWith("Aportado") || label.startsWith("Para gastos")) Relay.income else Relay.text, maxLines = 1)
                            hint?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = Relay.subtle, maxLines = 2) }
                        }
                    }
                }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

@Composable private fun MembersMonth(report: HouseholdReport, positions: List<FundPosition>, order: Map<String, Int>) {
    Panel(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CardTitle("Miembros este mes", "Lo que aportó cada uno, su parte de los gastos y su situación en el fondo común.")
            report.members.forEachIndexed { index, member ->
                if (index > 0) HorizontalDivider(color = Relay.border)
                val position = positions.find { it.member.userId == member.userId }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.size(10.dp).clip(RoundedCornerShape(3.dp)).background(order[member.userId]?.let(::memberColor) ?: Relay.subtle))
                        Spacer(Modifier.width(10.dp))
                        Text(member.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        position?.let { StatusPill(it, report.currency) }
                    }
                    val detail = buildString {
                        append("Aportó ${money(member.common, report.currency)} al fondo · le corresponde ${money(member.share, report.currency)} de los gastos")
                        if (member.contributedSpecific.amount().signum() > 0) append(" · ${money(member.contributedSpecific, report.currency)} para gastos concretos")
                        if (member.compensated.amount().signum() > 0) append(" · compensado ${money(member.compensated, report.currency)}")
                    }
                    Text(detail, style = MaterialTheme.typography.bodySmall.merge(tabular), color = Relay.secondary, modifier = Modifier.padding(start = 20.dp))
                }
            }
        }
    }
}

@Composable private fun CategoriesMonth(report: HouseholdReport, state: HouseholdState) {
    Panel(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CardTitle("Gastos por categoría", "Gasto del mes y la parte de cada miembro.")
            if (report.categories.isEmpty()) {
                Text("No hay gastos este mes.", style = MaterialTheme.typography.bodyMedium, color = Relay.muted)
            } else {
                val largest = report.categories.maxOf { it.amount.amount().abs() }
                report.categories.forEach { row ->
                    val look = row.categoryId?.let(state.categories::get)
                    val tone = if (row.categoryId == null) Relay.secondary else categoryTone(look?.color)
                    val icon = categoryIcon(if (row.categoryId == null) UNCATEGORIZED_ICON else look?.icon)
                    val split = report.members.mapNotNull { member ->
                        row.shares[member.userId]?.takeIf { it.amount().signum() != 0 }?.let { "${member.name} ${money(it, report.currency)}" }
                    }.joinToString(" · ")
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconBadge(icon, tone, size = 32.dp)
                        Spacer(Modifier.width(12.dp))
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(row.categoryName ?: "Sin categoría", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(money(row.amount, report.currency), style = MaterialTheme.typography.bodyMedium.merge(tabular).copy(fontWeight = FontWeight.SemiBold))
                            }
                            val fraction = if (largest.signum() > 0) (row.amount.amount().abs().toDouble() / largest.toDouble()).toFloat().coerceIn(0f, 1f) else 0f
                            Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(50)).background(Relay.surface3)) {
                                Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(tone))
                            }
                            if (split.isNotEmpty()) Text(split, style = MaterialTheme.typography.labelSmall.merge(tabular), color = Relay.muted, maxLines = 2)
                        }
                    }
                }
            }
        }
    }
}

/** Inflows not recorded as contributions yet; members with write access record them. */
@Composable private fun CandidatesCard(
    candidates: List<HouseholdCandidate>,
    members: List<HouseholdMemberRef>,
    canWrite: Boolean,
    busy: Boolean,
    onSuggested: () -> Unit,
    onRecord: (HouseholdCandidate, String) -> Unit,
) {
    Panel(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CardTitle("Pendientes de revisar", "Entradas del mes que aún no cuentan como aportación.")
            if (canWrite && candidates.any { it.suggestedContributorId != null }) {
                OutlinedButton(onClick = onSuggested, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
                    if (busy) CircularProgressIndicator(Modifier.size(16.dp), strokeWidth = 2.dp, color = Relay.text)
                    else Text("Registrar las sugeridas", color = Relay.text)
                }
            }
            candidates.forEachIndexed { index, candidate ->
                if (index > 0) HorizontalDivider(color = Relay.border)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(candidate.name.ifBlank { "Entrada" }, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val suggested = members.find { it.userId == candidate.suggestedContributorId }?.name
                        Text(listOfNotNull(shortDate(candidate.date), suggested?.let { "sugerido: $it" }).joinToString(" · "),
                            style = MaterialTheme.typography.labelMedium, color = Relay.muted)
                    }
                    Text(money(candidate.amount.amount().abs().toPlainString(), candidate.currency), style = MaterialTheme.typography.bodyMedium.merge(tabular),
                        color = Relay.income)
                    if (canWrite && members.isNotEmpty()) MemberPicker(members, candidate.suggestedContributorId, busy) { onRecord(candidate, it) }
                }
            }
        }
    }
}

@Composable private fun MemberPicker(members: List<HouseholdMemberRef>, suggested: String?, busy: Boolean, onPick: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { open = true }, enabled = !busy) { Text("Registrar", color = Relay.blue) }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = Relay.surface2) {
            Text("Quién aporta", style = MaterialTheme.typography.labelMedium, color = Relay.muted, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            members.forEach { member ->
                DropdownMenuItem(text = { Text(member.name + if (member.userId == suggested) " · sugerido" else "") },
                    onClick = { open = false; onPick(member.userId) })
            }
        }
    }
}

@Composable private fun ContributionsCard(contributions: List<HouseholdContribution>, canWrite: Boolean, busy: Boolean, onRemove: (HouseholdContribution) -> Unit) {
    var removing by remember { mutableStateOf<HouseholdContribution?>(null) }
    Panel(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CardTitle("Detalle de aportaciones", if (contributions.isEmpty()) "No hay aportaciones registradas este mes." else
                "${contributions.size} aportación${if (contributions.size == 1) "" else "es"} este mes")
            contributions.forEachIndexed { index, row ->
                if (index > 0) HorizontalDivider(color = Relay.border)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(row.contributorName, style = MaterialTheme.typography.bodyMedium, maxLines = 1)
                        Text(listOfNotNull(shortDate(row.date), if (row.purpose == "specific") "Gasto concreto" else "Fondo común",
                            row.notes?.takeIf { it.isNotBlank() }).joinToString(" · "),
                            style = MaterialTheme.typography.labelMedium, color = Relay.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    Text(money(row.amount.amount().abs().toPlainString(), row.currency), style = MaterialTheme.typography.bodyMedium.merge(tabular), color = Relay.income)
                    if (canWrite) TextButton(onClick = { removing = row }, enabled = !busy) { Text("Quitar", color = Relay.danger) }
                }
            }
        }
    }
    removing?.let { row ->
        AlertDialog(
            onDismissRequest = { removing = null }, containerColor = Relay.surface,
            title = { Text("¿Quitar la aportación?") },
            text = { Text("El movimiento se conserva y deja de contar como aportación; Relay no volverá a registrarlo automáticamente.") },
            confirmButton = { TextButton(onClick = { removing = null; onRemove(row) }) { Text("Quitar", color = Relay.danger) } },
            dismissButton = { TextButton(onClick = { removing = null }) { Text("Cancelar") } },
        )
    }
}

@Composable private fun CompensationsCard(overview: HouseholdOverview) {
    Panel(Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CardTitle("Compensaciones", "Salidas marcadas como ajuste del hogar: cambian el saldo, pero no cuentan en lo que cada uno aporta.")
            overview.adjustments.forEach { row ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(row.name, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(shortDate(row.date), style = MaterialTheme.typography.labelMedium, color = Relay.muted)
                    }
                    Text(money(row.amount.amount().abs().toPlainString(), row.currency), style = MaterialTheme.typography.bodyMedium.merge(tabular))
                }
            }
        }
    }
}
