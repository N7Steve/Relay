package app.relay.android.ui

import android.content.Context
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/**
 * One Relay theme as the app paints it. Surfaces follow the web's neutral scale (black, gray-900, gray-800,
 * gray-700); the gradient is the hero, primary actions and the selected tab, always dark enough for white text.
 */
@Immutable data class RelayPalette(
    val dark: Boolean,
    val bg: Color,
    val surface: Color,
    val surface2: Color,
    val surface3: Color,
    val text: Color,
    val secondary: Color,
    val muted: Color,
    val subtle: Color,
    val border: Color,
    val borderStrong: Color,
    /** Line charts and highlights. */
    val cyan: Color,
    /** Links and selected text. */
    val blue: Color,
    val violet: Color,
    val magenta: Color,
    val income: Color,
    val danger: Color,
    val warning: Color,
    /** Material primary (switches, text buttons, progress) and the ink on it. */
    val accent: Color,
    val onAccent: Color,
    val gradientStart: Color,
    val gradientEnd: Color,
    /** Soft glows behind the screens (transparent for the sober themes). */
    val glows: List<Color>,
) {
    val gradient: Brush = Brush.linearGradient(listOf(gradientStart, gradientEnd), start = Offset.Zero, end = Offset.Infinite)
}

private fun dark(
    bg: Long, surface: Long, surface2: Long, surface3: Long, text: Long, secondary: Long, muted: Long, subtle: Long,
    tint: Long, cyan: Long, blue: Long, violet: Long, magenta: Long, income: Long, danger: Long, warning: Long,
    accent: Long, onAccent: Long, gradient: Pair<Long, Long>, glows: List<Color> = emptyList(),
) = RelayPalette(
    dark = true, bg = Color(bg), surface = Color(surface), surface2 = Color(surface2), surface3 = Color(surface3),
    text = Color(text), secondary = Color(secondary), muted = Color(muted), subtle = Color(subtle),
    border = Color(tint).copy(alpha = 0.14f), borderStrong = Color(tint).copy(alpha = 0.24f),
    cyan = Color(cyan), blue = Color(blue), violet = Color(violet), magenta = Color(magenta),
    income = Color(income), danger = Color(danger), warning = Color(warning),
    accent = Color(accent), onAccent = Color(onAccent),
    gradientStart = Color(gradient.first), gradientEnd = Color(gradient.second), glows = glows,
)

/** The themes of Relay web (web/src/app/core/theme.ts), in the same order and with the same names. */
enum class ThemeChoice(val key: String, val label: String, val description: String, val palette: RelayPalette) {
    Light("light", "Claro", "Fondo claro y neutro", RelayPalette(
        dark = false, bg = Color(0xFFF7F7F7), surface = Color(0xFFFFFFFF), surface2 = Color(0xFFF0F0F0), surface3 = Color(0xFFE2E2E2),
        text = Color(0xFF171717), secondary = Color(0xFF404040), muted = Color(0xFF6B6B6B), subtle = Color(0xFF737373),
        border = Color(0xFF0B0B0B).copy(alpha = 0.09f), borderStrong = Color(0xFF0B0B0B).copy(alpha = 0.16f),
        cyan = Color(0xFF0E7490), blue = Color(0xFF2563EB), violet = Color(0xFF7C3AED), magenta = Color(0xFFC026D3),
        income = Color(0xFF15803D), danger = Color(0xFFDC2626), warning = Color(0xFFB45309),
        accent = Color(0xFF171717), onAccent = Color.White,
        gradientStart = Color(0xFF1F1F1F), gradientEnd = Color(0xFF3F3F46), glows = emptyList(),
    )),
    Dark("dark", "Oscuro", "Grises neutros sobre negro", dark(
        bg = 0xFF0B0B0B, surface = 0xFF171717, surface2 = 0xFF242424, surface3 = 0xFF363636,
        text = 0xFFF5F5F5, secondary = 0xFFCFCFCF, muted = 0xFF9E9E9E, subtle = 0xFF9E9E9E, tint = 0xFFCFCFCF,
        cyan = 0xFF22D3EE, blue = 0xFF7FA8FF, violet = 0xFFA78BFA, magenta = 0xFFE879F9,
        income = 0xFF4ADE80, danger = 0xFFF87171, warning = 0xFFFACC15,
        accent = 0xFFF5F5F5, onAccent = 0xFF171717, gradient = 0xFF2E2E33 to 0xFF45454D,
    )),
    Brand("relay", "Relay", "Los tonos del logo sobre índigo", dark(
        bg = 0xFF080A1A, surface = 0xFF161935, surface2 = 0xFF232749, surface3 = 0xFF343960,
        text = 0xFFEFF0F8, secondary = 0xFFB0B4D4, muted = 0xFF8D92B8, subtle = 0xFF9296BC, tint = 0xFFB0B4D4,
        cyan = 0xFF3FD0F5, blue = 0xFF4C78FF, violet = 0xFF8A5CFF, magenta = 0xFFC95CF0,
        income = 0xFF34D399, danger = 0xFFF87171, warning = 0xFFFBBF24,
        accent = 0xFFBBA4FF, onAccent = 0xFF080A1A, gradient = 0xFF3E66E0 to 0xFF7448E6,
        glows = listOf(Color(0xFF4C78FF), Color(0xFF8A5CFF), Color(0xFFC95CF0)),
    )),
    Ilos("ilos", "Ilos", "Grafito azulado con acento turquesa", dark(
        bg = 0xFF0B0D10, surface = 0xFF11151A, surface2 = 0xFF171C23, surface3 = 0xFF2F3843,
        text = 0xFFE6E9EF, secondary = 0xFFCDD3DC, muted = 0xFF8A94A3, subtle = 0xFF8A94A3, tint = 0xFF8A94A3,
        cyan = 0xFF4FD1C5, blue = 0xFF4FD1C5, violet = 0xFF8B9CF7, magenta = 0xFFE07AC8,
        income = 0xFF4ADE80, danger = 0xFFF87171, warning = 0xFFFBBF24,
        accent = 0xFF4FD1C5, onAccent = 0xFF062320, gradient = 0xFF0F766E to 0xFF155E75,
    )),
    Grafito("grafito", "Grafito", "Grises medios con acento acero", dark(
        bg = 0xFF191B1E, surface = 0xFF212428, surface2 = 0xFF2A2D32, surface3 = 0xFF383C42,
        text = 0xFFE8E9EB, secondary = 0xFFC9CCD1, muted = 0xFFAEB2B8, subtle = 0xFF9096A0, tint = 0xFFAEB2B8,
        cyan = 0xFFA9BDD6, blue = 0xFFA9BDD6, violet = 0xFFB4A7E6, magenta = 0xFFD9A3D3,
        income = 0xFF4ADE80, danger = 0xFFF88C86, warning = 0xFFFACC15,
        accent = 0xFFA9BDD6, onAccent = 0xFF16191D, gradient = 0xFF4A5D78 to 0xFF36475E,
    )),
    Aurora("aurora", "Aurora", "Noche polar, de menta a violeta", dark(
        bg = 0xFF0A0F14, surface = 0xFF111921, surface2 = 0xFF18222B, surface3 = 0xFF2C3843,
        text = 0xFFE8EEF2, secondary = 0xFFC8D3DB, muted = 0xFFA3B2BD, subtle = 0xFF8293A0, tint = 0xFFA3B2BD,
        cyan = 0xFF6EE7B7, blue = 0xFF6EE7B7, violet = 0xFFA78BFA, magenta = 0xFFE879F9,
        income = 0xFF4ADE80, danger = 0xFFF87171, warning = 0xFFFBBF24,
        accent = 0xFF6EE7B7, onAccent = 0xFF062018, gradient = 0xFF0E8A66 to 0xFF6246C9,
        glows = listOf(Color(0xFF6EE7B7), Color(0xFFA78BFA), Color(0xFF6EE7B7)),
    )),
    Ocaso("ocaso", "Ocaso", "Atardecer cálido, de ámbar a rosa", dark(
        bg = 0xFF120D0C, surface = 0xFF1A1412, surface2 = 0xFF241C19, surface3 = 0xFF3A2F2A,
        text = 0xFFF4ECE7, secondary = 0xFFD8CBC3, muted = 0xFFBBA99E, subtle = 0xFF9A877C, tint = 0xFFBBA99E,
        cyan = 0xFFFBBF77, blue = 0xFFFBBF77, violet = 0xFFF472B6, magenta = 0xFFF472B6,
        income = 0xFF5EE39A, danger = 0xFFFB8B8B, warning = 0xFFFCD34D,
        accent = 0xFFFBBF77, onAccent = 0xFF2A1406, gradient = 0xFFB4561A to 0xFFB8336A,
        glows = listOf(Color(0xFFFBBF77), Color(0xFFF472B6), Color(0xFFFBBF77)),
    )),
    Malva("malva", "Malva", "Noche ciruela, de lila a orquídea", dark(
        bg = 0xFF131018, surface = 0xFF1C1623, surface2 = 0xFF271F30, surface3 = 0xFF372E41,
        text = 0xFFF1ECF6, secondary = 0xFFD7CEE2, muted = 0xFFB9AEC6, subtle = 0xFF958AA3, tint = 0xFFB9AEC6,
        cyan = 0xFFCDB1F5, blue = 0xFFCDB1F5, violet = 0xFFCDB1F5, magenta = 0xFFE7A8C8,
        income = 0xFF5EE39A, danger = 0xFFFB8B8B, warning = 0xFFF6C453,
        accent = 0xFFCDB1F5, onAccent = 0xFF1E1229, gradient = 0xFF7449B8 to 0xFFA8467F,
        glows = listOf(Color(0xFFCDB1F5), Color(0xFFE7A8C8), Color(0xFFCDB1F5)),
    )),
    Medianoche("medianoche", "Medianoche", "Relay a medianoche, de azul a violeta", dark(
        bg = 0xFF05060A, surface = 0xFF0D0F16, surface2 = 0xFF161922, surface3 = 0xFF252935,
        text = 0xFFE9EBF2, secondary = 0xFFCBD0DB, muted = 0xFFA7ADBC, subtle = 0xFF828899, tint = 0xFFA7ADBC,
        cyan = 0xFF7AA2FF, blue = 0xFF7AA2FF, violet = 0xFFB18CFF, magenta = 0xFFE879F9,
        income = 0xFF4ADE80, danger = 0xFFF87171, warning = 0xFFFBBF24,
        accent = 0xFF7AA2FF, onAccent = 0xFF060A24, gradient = 0xFF3A5FD9 to 0xFF6E45D8,
        glows = listOf(Color(0xFF7AA2FF), Color(0xFFB18CFF), Color(0xFF7AA2FF)),
    )),
    Abisal("abisal", "Abisal", "Mar profundo, de turquesa a azul", dark(
        bg = 0xFF031019, surface = 0xFF091A25, surface2 = 0xFF102431, surface3 = 0xFF213A4A,
        text = 0xFFE3EEF4, secondary = 0xFFC6D6E0, muted = 0xFFA0B8C7, subtle = 0xFF7F9AAC, tint = 0xFFA0B8C7,
        cyan = 0xFF5EEAD4, blue = 0xFF5EEAD4, violet = 0xFF60A5FA, magenta = 0xFFE879F9,
        income = 0xFF4ADE80, danger = 0xFFF87171, warning = 0xFFFBBF24,
        accent = 0xFF5EEAD4, onAccent = 0xFF032421, gradient = 0xFF0F766E to 0xFF1D4ED8,
        glows = listOf(Color(0xFF5EEAD4), Color(0xFF60A5FA), Color(0xFF5EEAD4)),
    )),
    Boreal("boreal", "Boreal", "Noche boreal, de verde a rosa", dark(
        bg = 0xFF060E0B, surface = 0xFF0D1713, surface2 = 0xFF15211C, surface3 = 0xFF26342D,
        text = 0xFFE7F0EA, secondary = 0xFFC7D5CC, muted = 0xFFA3B5AA, subtle = 0xFF829489, tint = 0xFFA3B5AA,
        cyan = 0xFF86EFAC, blue = 0xFF86EFAC, violet = 0xFFF9A8D4, magenta = 0xFFF9A8D4,
        income = 0xFF4ADE80, danger = 0xFFFB8B8B, warning = 0xFFFBBF24,
        accent = 0xFF86EFAC, onAccent = 0xFF052012, gradient = 0xFF15803D to 0xFF9D3C72,
        glows = listOf(Color(0xFF86EFAC), Color(0xFFF9A8D4), Color(0xFF86EFAC)),
    )),
    Nebulosa("nebulosa", "Nebulosa", "Noche índigo, de pervinca a fucsia", dark(
        bg = 0xFF0C0919, surface = 0xFF151029, surface2 = 0xFF1F1936, surface3 = 0xFF30294B,
        text = 0xFFECEAF8, secondary = 0xFFD1CBE4, muted = 0xFFB1A9CC, subtle = 0xFF8F87B0, tint = 0xFFB1A9CC,
        cyan = 0xFFA5B4FC, blue = 0xFFA5B4FC, violet = 0xFFA5B4FC, magenta = 0xFFF0ABFC,
        income = 0xFF5EE39A, danger = 0xFFFB8B8B, warning = 0xFFF6C453,
        accent = 0xFFA5B4FC, onAccent = 0xFF14113A, gradient = 0xFF4F46E5 to 0xFFA21CAF,
        glows = listOf(Color(0xFFA5B4FC), Color(0xFFF0ABFC), Color(0xFFA5B4FC)),
    ));

    companion object {
        /** Retired web palettes read as their successor (User::LEGACY_THEMES). */
        private val legacy = mapOf("papel" to Ocaso, "niebla" to Aurora, "laguna" to Aurora, "duna" to Ocaso)

        fun from(key: String?): ThemeChoice = entries.firstOrNull { it.key == key } ?: legacy[key] ?: Brand
    }
}

/** The chosen theme lives outside the encrypted session: it is not sensitive and survives signing out. */
object ThemeStore {
    private const val FILE = "relay-ui"
    private const val KEY = "theme"

    fun load(context: Context): ThemeChoice =
        ThemeChoice.from(context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(KEY, null))

    fun save(context: Context, choice: ThemeChoice) {
        context.getSharedPreferences(FILE, Context.MODE_PRIVATE).edit().putString(KEY, choice.key).apply()
    }
}

/**
 * The active palette. Every colour reads snapshot state, so composables and draw lambdas repaint when the
 * theme changes; the names are the web's "Relay" palette roles (theme-relay.css).
 */
object Relay {
    var choice by mutableStateOf(ThemeChoice.Brand)
    val palette: RelayPalette get() = choice.palette

    val bg get() = palette.bg
    val surface get() = palette.surface
    val surface2 get() = palette.surface2
    val surface3 get() = palette.surface3
    val border get() = palette.border
    val borderStrong get() = palette.borderStrong
    val text get() = palette.text
    val secondary get() = palette.secondary
    val muted get() = palette.muted
    val subtle get() = palette.subtle

    val cyan get() = palette.cyan
    val blue get() = palette.blue
    val violet get() = palette.violet
    val magenta get() = palette.magenta

    val income get() = palette.income
    val danger get() = palette.danger
    val warning get() = palette.warning

    /** Hero cards, primary actions and the selected tab: white text always reads on it. */
    val gradient get() = palette.gradient
    /** The logo sweep used for the brand name; fixed in every theme, like the logo. */
    val logoGradient = Brush.linearGradient(listOf(Color(0xFF8A5CFF), Color(0xFF4C78FF), Color(0xFF3FD0F5)), start = Offset.Zero, end = Offset.Infinite)

    val easeOut = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)
    const val FAST = 140
    const val BASE = 240
}

/** Small uppercase label for sections. */
val eyebrow = TextStyle(fontWeight = FontWeight.SemiBold, fontSize = 11.sp, letterSpacing = 0.12.em)

/** Monetary values use tabular figures so columns line up. */
val tabular = TextStyle(fontFeatureSettings = "tnum")

private val base = Typography()
private val type = Typography(
    displayLarge = base.displayLarge.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.02).em),
    displayMedium = base.displayMedium.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.02).em),
    displaySmall = base.displaySmall.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.015).em),
    headlineLarge = base.headlineLarge.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.01).em),
    headlineMedium = base.headlineMedium.copy(fontWeight = FontWeight.SemiBold, letterSpacing = (-0.01).em),
    headlineSmall = base.headlineSmall.copy(fontWeight = FontWeight.SemiBold),
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.SemiBold),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.Medium),
    titleSmall = base.titleSmall.copy(fontWeight = FontWeight.Medium),
    bodyLarge = base.bodyLarge,
    bodyMedium = base.bodyMedium,
    bodySmall = base.bodySmall,
    labelLarge = base.labelLarge.copy(fontWeight = FontWeight.Medium),
    labelMedium = base.labelMedium,
    labelSmall = base.labelSmall,
)

private val shapes = Shapes(
    small = RoundedCornerShape(10.dp), medium = RoundedCornerShape(14.dp), large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

@Composable fun RelayTheme(content: @Composable () -> Unit) {
    val p = Relay.palette
    val scheme = if (p.dark) darkColorScheme(
        primary = p.accent, onPrimary = p.onAccent,
        secondary = p.blue, onSecondary = p.onAccent,
        tertiary = p.cyan, onTertiary = p.bg,
        background = p.bg, onBackground = p.text,
        surface = p.surface, onSurface = p.text,
        surfaceContainerLowest = p.bg, surfaceContainerLow = p.surface, surfaceContainer = p.surface,
        surfaceContainerHigh = p.surface2, surfaceContainerHighest = p.surface2,
        surfaceVariant = p.surface2, onSurfaceVariant = p.muted,
        primaryContainer = p.accent.copy(alpha = 0.18f), onPrimaryContainer = p.text,
        secondaryContainer = p.blue.copy(alpha = 0.18f), onSecondaryContainer = p.text,
        outline = p.borderStrong, outlineVariant = p.border,
        error = p.danger, onError = p.bg,
        inverseSurface = p.text, inverseOnSurface = p.bg,
    ) else lightColorScheme(
        primary = p.accent, onPrimary = p.onAccent,
        secondary = p.blue, onSecondary = Color.White,
        tertiary = p.cyan, onTertiary = Color.White,
        background = p.bg, onBackground = p.text,
        surface = p.surface, onSurface = p.text,
        surfaceContainerLowest = p.surface, surfaceContainerLow = p.surface, surfaceContainer = p.surface,
        surfaceContainerHigh = p.surface2, surfaceContainerHighest = p.surface2,
        surfaceVariant = p.surface2, onSurfaceVariant = p.muted,
        primaryContainer = p.accent.copy(alpha = 0.08f), onPrimaryContainer = p.text,
        secondaryContainer = p.blue.copy(alpha = 0.12f), onSecondaryContainer = p.text,
        outline = p.borderStrong, outlineVariant = p.border,
        error = p.danger, onError = Color.White,
        inverseSurface = p.text, inverseOnSurface = p.surface,
    )
    MaterialTheme(colorScheme = scheme, typography = type, shapes = shapes) {
        CompositionLocalProvider(LocalContentColor provides p.text, content = content)
    }
}
