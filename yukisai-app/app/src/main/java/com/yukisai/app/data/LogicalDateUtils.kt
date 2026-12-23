package com.yukisai.app.data

import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * 4–30 小时制逻辑日工具（与后端 `getLogicDate` 凌晨 04:00 切日规则 100% 对齐）：
 * - 凌晨 00:00–03:59 归属前一天，时间戳显示为 `24:xx`–`27:xx`；
 * - 04:00–23:59 归属当天，时间戳正常显示为 `04:00`–`23:59`。
 */
object LogicalDateUtils {
    val BEIJING_ZONE: ZoneId = ZoneId.of("Asia/Shanghai")
    const val DAY_CUTOVER_HOUR: Int = 4

    fun logicalToday(now: ZonedDateTime = ZonedDateTime.now(BEIJING_ZONE)): LocalDate {
        return if (now.hour < DAY_CUTOVER_HOUR) {
            now.toLocalDate().minusDays(1)
        } else {
            now.toLocalDate()
        }
    }

    fun logicalTodayString(now: ZonedDateTime = ZonedDateTime.now(BEIJING_ZONE)): String =
        logicalToday(now).toString()

    fun logicalYearMonth(now: ZonedDateTime = ZonedDateTime.now(BEIJING_ZONE)): YearMonth =
        YearMonth.from(logicalToday(now))

    fun format30HourTimestamp(now: ZonedDateTime = ZonedDateTime.now(BEIJING_ZONE)): String {
        val hour30 = if (now.hour < DAY_CUTOVER_HOUR) now.hour + 24 else now.hour
        return "%02d:%02d".format(hour30, now.minute)
    }

    fun format30HourFromPicker(hour24: Int, minute: Int): String {
        val clampedH = hour24.coerceIn(0, 23)
        val clampedM = minute.coerceIn(0, 59)
        val hour30 = if (clampedH < DAY_CUTOVER_HOUR) clampedH + 24 else clampedH
        return "%02d:%02d".format(hour30, clampedM)
    }
}
