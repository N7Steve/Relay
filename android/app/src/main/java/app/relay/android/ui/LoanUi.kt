package app.relay.android.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.relay.android.data.Money
import app.relay.android.data.formatMoney
import java.math.BigDecimal
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Shared pieces of the loan screens: formatting, cards, tiles, tags and the chart. */

internal val loanSpanish: Locale = Locale.forLanguageTag("es-ES")
private val loanLongDate = DateTimeFormatter.ofPattern("d MMM yyyy", loanSpanish)
private val loanAxisDate = DateTimeFormatter.ofPattern("MMM yy", loanSpanish)

/** "12 dic 2026", or "—". */
internal fun loanDate(iso: String?): String = iso?.let { runCatching { LocalDate.parse(it).format(loanLongDate) }.getOrNull() } ?: "—"

internal fun Money?.loanText(): String = this?.let { formatMoney(it.decimal, it.currency) } ?: "—"

/** A decimal string in the loan's currency, or "—". */
internal fun loanAmount(value: String?, currency: String): String =
    value?.toBigDecimalOrNull()?.let { formatMoney(it, currency) } ?: "—"

internal fun loanSigned(value: BigDecimal, currency: String): String = formatMoney(value, currency, signed = true)

internal fun percentText(ratio: Double) = String.format(loanSpanish, "%.1f %%", ratio * 100)

/** Principal, interest and insurance keep one colour each across the section. */
internal val principalTone get() = Relay.cyan
internal val interestTone get() = Relay.magenta
internal val insuranceTone get() = Relay.warning

/** A card of the loan page: title, optional subtitle and action, content below. */
@Composable internal fun LoanCard(
    title: String,
    modifier: Modifier = Modifier,
    subtitle: String? = null,
    icon: ImageVector? = null,
    action: (@Composable RowScope.() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Panel(modifier.fillMaxWidth().padding(top = 12.dp)) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                icon?.let {
                    Icon(it, null, tint = Relay.secondary, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(title, color = Relay.text, style = MaterialTheme.typography.titleMedium)
                    subtitle?.let { Text(it, color = Relay.muted, style = MaterialTheme.typography.labelMedium) }
                }
                action?.invoke(this)
            }
            content()
        }
    }
}

/** A labelled figure, as the web's loan tiles. */
@Composable internal fun LoanTile(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    hint: String? = null,
    hintTone: Color? = null,
    valueTone: Color? = null,
) {
    Column(modifier.clip(RoundedCornerShape(14.dp)).background(Relay.surface2.copy(alpha = 0.55f)).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = Relay.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Text(value, style = MaterialTheme.typography.titleSmall.merge(tabular).copy(fontWeight = FontWeight.SemiBold),
            color = valueTone ?: Relay.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
        hint?.let { Text(it, style = MaterialTheme.typography.labelSmall, color = hintTone ?: Relay.subtle, maxLines = 2, overflow = TextOverflow.Ellipsis) }
    }
}

/** Tiles two per row. */
@Composable internal fun TileGrid(tiles: List<@Composable (Modifier) -> Unit>) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        tiles.chunked(2).forEach { pair ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                pair.forEach { it(Modifier.weight(1f)) }
                if (pair.size == 1) Spacer(Modifier.weight(1f))
            }
        }
    }
}

/** Label on the left, value on the right. */
@Composable internal fun LoanRow(label: String, value: String, modifier: Modifier = Modifier, tone: Color? = null, dot: Color? = null) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        dot?.let {
            Box(Modifier.size(10.dp).clip(CircleShape).background(it))
            Spacer(Modifier.width(10.dp))
        }
        Text(label, style = MaterialTheme.typography.bodyMedium, color = Relay.secondary, modifier = Modifier.weight(1f))
        Spacer(Modifier.width(12.dp))
        Text(value, style = MaterialTheme.typography.bodyMedium.merge(tabular), color = tone ?: Relay.text)
    }
}

/** Small rounded status label. */
@Composable internal fun LoanTag(text: String, tone: Color, modifier: Modifier = Modifier) {
    Text(text, style = MaterialTheme.typography.labelSmall, color = tone, maxLines = 1,
        modifier = modifier.clip(RoundedCornerShape(50)).background(tone.copy(alpha = 0.14f)).padding(horizontal = 8.dp, vertical = 3.dp))
}

/** An inline notice: information, a warning or an error. */
@Composable internal fun LoanNotice(text: String, tone: Color, icon: ImageVector, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(14.dp)
    Row(
        modifier.fillMaxWidth().clip(shape).background(tone.copy(alpha = 0.10f)).border(1.dp, tone.copy(alpha = 0.28f), shape)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(icon, null, tint = tone, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.bodySmall, color = Relay.text, modifier = Modifier.weight(1f))
    }
}

/** A text action of a card ("Añadir", "Editar"). */
@Composable internal fun LoanAction(label: String, icon: ImageVector?, enabled: Boolean = true, onClick: () -> Unit) {
    Row(
        Modifier.clip(RoundedCornerShape(50)).background(Relay.blue.copy(alpha = if (enabled) 0.14f else 0.06f))
            .clickable(enabled = enabled, onClick = onClick).padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        icon?.let {
            Icon(it, null, tint = Relay.blue, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(label, style = MaterialTheme.typography.labelLarge, color = if (enabled) Relay.blue else Relay.muted, maxLines = 1)
    }
}

/** One line of a chart; [step] holds each value until the next point. */
internal data class ChartLine(
    val label: String,
    val color: Color,
    val points: List<Pair<LocalDate, Double>>,
    val dashed: Boolean = false,
    val step: Boolean = false,
)

/** A date chart for the loan page: gridlines with values, a marker for today and a legend. */
@OptIn(ExperimentalLayoutApi::class)
@Composable internal fun LoanChart(
    lines: List<ChartLine>,
    format: (Double) -> String,
    modifier: Modifier = Modifier,
    today: LocalDate? = null,
    floorZero: Boolean = false,
    empty: String = "Aún no hay datos para dibujar.",
) {
    val drawn = lines.filter { it.points.isNotEmpty() }
    if (drawn.none { it.points.size > 1 }) {
        Text(empty, style = MaterialTheme.typography.bodyMedium, color = Relay.muted)
        return
    }
    val measurer = rememberTextMeasurer()
    val all = drawn.flatMap { it.points }
    val minX = all.minOf { it.first.toEpochDay() }.toFloat()
    val maxX = all.maxOf { it.first.toEpochDay() }.toFloat().let { if (it == minX) it + 1 else it }
    var minY = all.minOf { it.second }
    var maxY = all.maxOf { it.second }
    if (floorZero) minY = minOf(0.0, minY)
    if (maxY == minY) { maxY += 1.0; if (!floorZero) minY -= 1.0 }
    val pad = (maxY - minY) * 0.08
    if (!(floorZero && minY == 0.0)) minY -= pad
    maxY += pad
    val labelStyle = TextStyle(fontSize = 10.sp, color = Relay.muted)
    val gridColor = Relay.border
    val todayColor = Relay.secondary
    val first = LocalDate.ofEpochDay(minX.toLong())
    val last = LocalDate.ofEpochDay(maxX.toLong())

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Canvas(Modifier.fillMaxWidth().height(170.dp)) {
            val labels = listOf(maxY, (maxY + minY) / 2, minY).map { measurer.measure(format(it), labelStyle) }
            val left = labels.maxOf { it.size.width } + 8.dp.toPx()
            val bottom = 18.dp.toPx()
            val top = 6.dp.toPx()
            val width = size.width - left
            val height = size.height - bottom - top
            fun x(date: LocalDate) = left + width * ((date.toEpochDay() - minX) / (maxX - minX))
            fun y(value: Double) = top + height * (1 - ((value - minY) / (maxY - minY)).toFloat())
            labels.forEachIndexed { index, layout ->
                val lineY = top + height * index / 2f
                drawLine(gridColor, Offset(left, lineY), Offset(size.width, lineY))
                drawText(layout, topLeft = Offset(0f, lineY - layout.size.height / 2f))
            }
            listOf(first to 0f, last to 1f).forEach { (date, fraction) ->
                val layout = measurer.measure(date.format(loanAxisDate), labelStyle)
                val lx = (left + width * fraction - layout.size.width * fraction).coerceAtLeast(left)
                drawText(layout, topLeft = Offset(lx, size.height - layout.size.height))
            }
            today?.takeIf { it.toEpochDay() in minX.toLong()..maxX.toLong() }?.let { date ->
                val tx = x(date)
                drawLine(todayColor.copy(alpha = 0.5f), Offset(tx, top), Offset(tx, top + height),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(4f, 6f)))
            }
            drawn.forEach { line ->
                val path = Path()
                line.points.forEachIndexed { index, (date, value) ->
                    val px = x(date)
                    val py = y(value)
                    if (index == 0) path.moveTo(px, py)
                    else {
                        if (line.step) path.lineTo(px, y(line.points[index - 1].second))
                        path.lineTo(px, py)
                    }
                }
                drawPath(path, line.color, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round,
                    pathEffect = if (line.dashed) PathEffect.dashPathEffect(floatArrayOf(10f, 8f)) else null))
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            drawn.distinctBy { it.label }.forEach { line ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.width(14.dp).height(3.dp).clip(RoundedCornerShape(50))
                        .background(if (line.dashed) line.color.copy(alpha = 0.5f) else line.color))
                    Spacer(Modifier.width(6.dp))
                    Text(line.label, style = MaterialTheme.typography.labelSmall, color = Relay.muted)
                }
            }
        }
    }
}
