package com.yukisai.app

import com.yukisai.app.data.AgyUsageResponse
import com.yukisai.app.data.AuditLogsResponse
import com.yukisai.app.data.BangumiWatchingItemDto
import com.yukisai.app.data.ChatDisplayHelper
import com.yukisai.app.data.CloudSettingsResponse
import com.yukisai.app.data.DiaryMarkdownCodec
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Phase4SettingsAndChatMediaTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun chatDisplayHelper_hidesVisionPlaceholderWhenRealImageExists() {
        // 纯图消息 + 有真实图片 -> 返回空串（不暴露 [图片:...] 冗长描述）
        assertEquals(
            "",
            ChatDisplayHelper.displayTextForBubble(
                "[图片:Q版动漫女孩微笑着挥手，背景为浅蓝色]",
                hasRealImage = true,
            ),
        )
        assertEquals(
            "",
            ChatDisplayHelper.displayTextForBubble(
                "[发了一张图片，暂未加载出来]",
                hasRealImage = true,
            ),
        )

        // 图文同发 + 有真实图片 -> 仅保留用户实际文字
        assertEquals(
            "你看窗外下雪了",
            ChatDisplayHelper.displayTextForBubble(
                "你看窗外下雪了[图片:雪夜校园操场]",
                hasRealImage = true,
            ),
        )

        // 旧历史记录无真实图片 -> 保留原样文本不丢信息
        assertEquals(
            "[图片:桌上的热咖啡]",
            ChatDisplayHelper.displayTextForBubble(
                "[图片:桌上的热咖啡]",
                hasRealImage = false,
            ),
        )
    }

    @Test
    fun bangumiCoverUrl_prefersVpsProxyAndFallsBackToDirectImage() {
        val itemWithProxy = BangumiWatchingItemDto(
            subjectId = 537738,
            nameCn = "某暗部的少女共栖",
            image = "https://lain.bgm.tv/pic/cover/c/item.jpg",
            coverProxyUrl = "/api/v1/bangumi/cover?url=https%3A%2F%2Flain.bgm.tv%2Fpic%2Fcover%2Fc%2Fitem.jpg",
        )
        assertEquals(
            "https://example.com:33181/api/v1/bangumi/cover?url=https%3A%2F%2Flain.bgm.tv%2Fpic%2Fcover%2Fc%2Fitem.jpg",
            itemWithProxy.preferredCoverUrl { "https://example.com:33181$it" },
        )

        val itemWithoutProxy = itemWithProxy.copy(coverProxyUrl = null)
        assertEquals(
            "https://lain.bgm.tv/pic/cover/c/item.jpg",
            itemWithoutProxy.preferredCoverUrl { "https://example.com:33181$it" },
        )

        // 同步白名单天然忽略 .nomedia
        assertFalse(DiaryMarkdownCodec.isValidSyncRelPath(".nomedia"))
        assertFalse(DiaryMarkdownCodec.isValidSyncRelPath("2026/12/.nomedia"))
    }

    @Test
    fun parseTab4CloudSettingsAgyUsageAndAuditLogs() {
        val settingsJson = """
            {
              "settings": {
                "agy": {
                  "model": "gemini-4-neon-medium",
                  "diary_model": "gemini-4-neon-high",
                  "group_model": "gemini-4-hydrogen-medium",
                  "print_timeout_sec": 75,
                  "low_quota_alert_percent": 15,
                  "session_reuse_enabled": true,
                  "max_reuse_gap_minutes": 480,
                  "max_reuse_turns": 30
                },
                "vision": { "enabled": true },
                "alerts": { "edge_offline_minutes": 5 },
                "postcheck": { "forbid_haruki_in_private": true },
                "persona": {
                  "custom_nickname": "阿晴",
                  "private_extra_prompt": "天气冷提醒多穿衣",
                  "group_extra_prompt": "群里轻松吐槽"
                },
                "owner_tools": {
                  "web_search_enabled": true,
                  "reminders_enabled": true,
                  "url_reader_enabled": true,
                  "bangumi_enabled": true
                },
                "debounce": { "window_ms": 4000, "max_wait_ms": 12000 },
                "delivery": { "split_enabled": true, "delay_scale": 1.0, "qq_face_enabled": true },
                "stickers": { "enabled": true, "probability": 0.25 },
                "nightmare": { "prob_rel0": 0.05, "prob_rel1": 0.15, "prob_rel2": 0.6 },
                "prompt": { "max_tokens": 8000, "recent_window_turns": 12 },
                "sticky": { "default_turns": 5 },
                "retrieval": { "lorebook_budget_tokens": 450, "scene_top_k": 2, "vector_enabled": true },
                "diary": {
                  "auto_goodnight_enabled": true,
                  "fallback_hour_cst": 4,
                  "min_turns_to_write": 3,
                  "min_turns_to_append": 4,
                  "include_setsuna_note": true
                },
                "phase4": {
                  "enabled": true,
                  "whitelist_groups": ["12345678"],
                  "group_daily_agy_limit": 50,
                  "wake_prefixes": ["/rp ", "#雪菜 "],
                  "group_qa_enabled": true,
                  "group_stickers_enabled": true,
                  "group_nightmare_enabled": false,
                  "group_rp_cooldown_sec": 8,
                  "group_qa_cooldown_sec": 15,
                  "group_context_messages": 20
                }
              }
            }
        """.trimIndent()
        val parsed = json.decodeFromString<CloudSettingsResponse>(settingsJson)
        assertEquals("gemini-4-neon-high", parsed.settings.agy.diaryModel)
        assertEquals("阿晴", parsed.settings.persona.customNickname)
        assertEquals(listOf("12345678"), parsed.settings.phase4.whitelistGroups)
        assertTrue(parsed.settings.phase4.enabled)

        val usageJson = """
            {
              "ok": true,
              "remainingPercent": 62.5,
              "lowQuotaWarning": null,
              "quotas": [
                {
                  "modelGroup": "Gemini Models",
                  "windowLabel": "Five Hour Limit Remaining",
                  "remainingPercent": 62.5,
                  "resetAtUtc": "2026-12-19T16:00:00Z",
                  "resetAtBeijing": "12-20 00:00 北京时间",
                  "resetCountdown": "3小时后重置"
                }
              ],
              "groupDailyAgy": { "used": 4, "limit": 50, "logicDate": "2026-12-19" }
            }
        """.trimIndent()
        val usage = json.decodeFromString<AgyUsageResponse>(usageJson)
        assertTrue(usage.ok)
        assertEquals(1, usage.quotas.size)
        assertEquals(4, usage.groupDailyAgy?.used)

        val auditJson = """
            {
              "items": [
                {
                  "log_id": 88,
                  "scope": "owner_private",
                  "turn_id": 120,
                  "created_at": "2026-12-19T12:00:00.000Z",
                  "createdAtBeijing": "12-19 20:00:00",
                  "payload": {
                    "tokens": { "total_full": 3200, "total_delta": 420 },
                    "agy": { "model": "gemini-4-neon-medium", "used_resume": true, "duration_ms": 2450, "used_fallback": false },
                    "haruki_rewrite": false
                  }
                }
              ]
            }
        """.trimIndent()
        val audit = json.decodeFromString<AuditLogsResponse>(auditJson)
        assertEquals(1, audit.items.size)
        assertEquals("12-19 20:00:00", audit.items[0].createdAtBeijing)
        assertEquals(2450, audit.items[0].payload?.agy?.durationMs)
    }
}
