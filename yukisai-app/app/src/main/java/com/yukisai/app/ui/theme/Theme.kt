package com.yukisai.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

@Immutable
data class YukisaiColors(
    val isDark: Boolean,
    val bg: Color,
    val surface: Color,
    val surface2: Color,
    val surfaceVariant: Color,
    val border: Color,
    val divider: Color,
    val primary: Color,
    val primaryContainer: Color,
    val onPrimary: Color,
    val onPrimaryContainer: Color,
    val text: Color,
    val textSub: Color,
    val textMuted: Color,
    // 雪菜小记专属温润暖色
    val noteBg: Color,
    val noteBg2: Color,
    val noteBorder: Color,
    val noteAccent: Color,
    val noteText: Color,
    // 状态语义色
    val green: Color,
    val greenBg: Color,
    val amber: Color,
    val amberBg: Color,
    val red: Color,
    val redBg: Color,
    val lock: Color,
    val lockBg: Color,
)

val LightYukisaiColors = YukisaiColors(
    isDark = false,
    bg = Color(0xFFF6F8FA),
    surface = Color(0xFFFFFFFF),
    surface2 = Color(0xFFEEF2F6),
    surfaceVariant = Color(0xFFE6ECF2),
    border = Color(0xFFE1E8F0),
    divider = Color(0xFFEAEFF4),
    primary = Color(0xFF3D5A80),
    primaryContainer = Color(0xFFDFEAFA),
    onPrimary = Color(0xFFFFFFFF),
    onPrimaryContainer = Color(0xFF1B3352),
    text = Color(0xFF1A232E),
    textSub = Color(0xFF536375),
    textMuted = Color(0xFF8292A4),
    noteBg = Color(0xFFFBF7F0),
    noteBg2 = Color(0xFFF4EDE1),
    noteBorder = Color(0xFFE8DEC9),
    noteAccent = Color(0xFF8A613A),
    noteText = Color(0xFF3A3026),
    green = Color(0xFF2A7B56),
    greenBg = Color(0xFFE5F4EC),
    amber = Color(0xFFB26E12),
    amberBg = Color(0xFFFCF1DD),
    red = Color(0xFFC2414B),
    redBg = Color(0xFFFDECEE),
    lock = Color(0xFF495E9E),
    lockBg = Color(0xFFE9EEF9),
)

val DarkYukisaiColors = YukisaiColors(
    isDark = true,
    bg = Color(0xFF12151C),
    surface = Color(0xFF1A1F2A),
    surface2 = Color(0xFF222836),
    surfaceVariant = Color(0xFF283040),
    border = Color(0xFF2B3344),
    divider = Color(0xFF242B3A),
    primary = Color(0xFF8DB5E0),
    primaryContainer = Color(0xFF23344B),
    onPrimary = Color(0xFF0D1B2D),
    onPrimaryContainer = Color(0xFFD7E7FA),
    text = Color(0xFFE8EEF5),
    textSub = Color(0xFF9AA8BA),
    textMuted = Color(0xFF6C7A8D),
    noteBg = Color(0xFF221E1A),
    noteBg2 = Color(0xFF2C2620),
    noteBorder = Color(0xFF3B3228),
    noteAccent = Color(0xFFDFB589),
    noteText = Color(0xFFEBE1D5),
    green = Color(0xFF58BE8F),
    greenBg = Color(0xFF182F25),
    amber = Color(0xFFE5AA4D),
    amberBg = Color(0xFF312515),
    red = Color(0xFFE5747C),
    redBg = Color(0xFF351C20),
    lock = Color(0xFF96ABE8),
    lockBg = Color(0xFF212A42),
)

val LocalYukisaiColors = staticCompositionLocalOf { LightYukisaiColors }

object YukisaiTheme {
    val colors: YukisaiColors
        @Composable get() = LocalYukisaiColors.current
}

enum class ThemeMode(val key: String, val label: String) {
    SYSTEM("system", "跟随系统"),
    LIGHT("light", "初雪浅色"),
    DARK("dark", "静夜暗黑");

    companion object {
        fun fromKey(key: String?): ThemeMode = entries.firstOrNull { it.key == key } ?: SYSTEM
    }
}

private val YukisaiTypography = Typography(
    titleLarge = TextStyle(fontSize = 19.sp, fontWeight = FontWeight.Bold, lineHeight = 26.sp),
    titleMedium = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold, lineHeight = 22.sp),
    titleSmall = TextStyle(fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, lineHeight = 20.sp),
    bodyLarge = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Normal, lineHeight = 24.sp),
    bodyMedium = TextStyle(fontSize = 13.5.sp, fontWeight = FontWeight.Normal, lineHeight = 21.sp),
    bodySmall = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Normal, lineHeight = 18.sp),
    labelMedium = TextStyle(fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, lineHeight = 16.sp),
    labelSmall = TextStyle(fontSize = 10.5.sp, fontWeight = FontWeight.Medium, lineHeight = 14.sp),
)

@Composable
fun YukisaiTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    content: @Composable () -> Unit,
) {
    val useDark = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }
    val customColors = if (useDark) DarkYukisaiColors else LightYukisaiColors
    val m3Scheme = if (useDark) {
        darkColorScheme(
            primary = customColors.primary,
            onPrimary = customColors.onPrimary,
            primaryContainer = customColors.primaryContainer,
            onPrimaryContainer = customColors.onPrimaryContainer,
            background = customColors.bg,
            onBackground = customColors.text,
            surface = customColors.surface,
            onSurface = customColors.text,
            surfaceVariant = customColors.surface2,
            onSurfaceVariant = customColors.textSub,
            outline = customColors.border,
            outlineVariant = customColors.divider,
            error = customColors.red,
            errorContainer = customColors.redBg,
        )
    } else {
        lightColorScheme(
            primary = customColors.primary,
            onPrimary = customColors.onPrimary,
            primaryContainer = customColors.primaryContainer,
            onPrimaryContainer = customColors.onPrimaryContainer,
            background = customColors.bg,
            onBackground = customColors.text,
            surface = customColors.surface,
            onSurface = customColors.text,
            surfaceVariant = customColors.surface2,
            onSurfaceVariant = customColors.textSub,
            outline = customColors.border,
            outlineVariant = customColors.divider,
            error = customColors.red,
            errorContainer = customColors.redBg,
        )
    }

    CompositionLocalProvider(LocalYukisaiColors provides customColors) {
        MaterialTheme(
            colorScheme = m3Scheme,
            typography = YukisaiTypography,
            content = content,
        )
    }
}
