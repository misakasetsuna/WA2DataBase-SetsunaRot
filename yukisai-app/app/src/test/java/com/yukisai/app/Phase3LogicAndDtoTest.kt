package com.yukisai.app

import com.yukisai.app.data.BangumiWatchingResponse
import com.yukisai.app.data.ChatHistoryResponse
import com.yukisai.app.data.ChatSendResponse
import com.yukisai.app.data.DiaryMarkdownCodec
import com.yukisai.app.data.MemoryOverviewResponse
import com.yukisai.app.data.RemindersListResponse
import com.yukisai.app.data.StickersListResponse
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class Phase3LogicAndDtoTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun canGenerateSetsunaNote_enforcesTwoDayBoundaryAndExistingNoteGuard() {
        val today = "2026-12-19"

        // 今天 / 昨天 / 前天 且无小记 -> 允许
        assertTrue(DiaryMarkdownCodec.canGenerateSetsunaNote("2026-12-19", today, ""))
        assertTrue(DiaryMarkdownCodec.canGenerateSetsunaNote("2026-12-18", today, ""))
        assertTrue(DiaryMarkdownCodec.canGenerateSetsunaNote("2026-12-17", today, "   "))

        // 3 天前及更早（如 Diarium 迁入旧日记）-> 禁止
        assertFalse(DiaryMarkdownCodec.canGenerateSetsunaNote("2026-12-16", today, ""))
        assertFalse(DiaryMarkdownCodec.canGenerateSetsunaNote("2025-09-08", today, ""))

        // 未来日期 -> 禁止
        assertFalse(DiaryMarkdownCodec.canGenerateSetsunaNote("2026-12-20", today, ""))

        // 已有雪菜小记 -> 禁止
        assertFalse(DiaryMarkdownCodec.canGenerateSetsunaNote("2026-12-19", today, "今天辛苦啦。"))

        // 非法日期格式 -> 禁止
        assertFalse(DiaryMarkdownCodec.canGenerateSetsunaNote("invalid-date", today, ""))
    }

    @Test
    fun parseChatDtos_historyAndSendWithSticker() {
        val historyJson = """
            {
              "ok": true,
              "items": [
                {
                  "turn_id": 101,
                  "logic_date": "2026-12-19",
                  "role": "user",
                  "content": "雪菜晚安",
                  "has_media": false,
                  "created_at": "2026-12-19T14:30:00.000Z"
                },
                {
                  "turn_id": 102,
                  "logic_date": "2026-12-19",
                  "role": "assistant",
                  "content": "晚安，早点睡吧。",
                  "has_media": true,
                  "created_at": "2026-12-19T14:30:02.000Z"
                }
              ],
              "has_more": true
            }
        """.trimIndent()
        val history = json.decodeFromString<ChatHistoryResponse>(historyJson)
        assertTrue(history.ok)
        assertTrue(history.hasMore)
        assertEquals(2, history.items.size)
        assertEquals(101L, history.items[0].turnId)
        assertEquals("assistant", history.items[1].role)
        assertTrue(history.items[1].hasMedia)

        val sendJson = """
            {
              "ok": true,
              "replies": ["我在呢。", "刚忙完吗？"],
              "sticker": {
                "filename": "setsuna_smile.png",
                "url": "/api/v1/stickers/file/setsuna_smile.png"
              },
              "user_turn_id": 103,
              "assistant_turn_ids": [104],
              "created_at": "2026-12-19T14:35:00.000Z"
            }
        """.trimIndent()
        val send = json.decodeFromString<ChatSendResponse>(sendJson)
        assertTrue(send.ok)
        assertEquals(listOf("我在呢。", "刚忙完吗？"), send.replies)
        assertNotNull(send.sticker)
        assertEquals("setsuna_smile.png", send.sticker!!.filename)
        assertEquals(103L, send.userTurnId)
        assertEquals(listOf(104L), send.assistantTurnIds)
    }

    @Test
    fun parseTab3Dtos_memoryRemindersBangumiAndStickers() {
        // 1. Memory (facts + cards)
        val memJson = """
            {
              "facts": [
                {
                  "fact_id": 7,
                  "category": "偏好",
                  "fact_text": "喜欢白学和冰美式",
                  "weight": 95,
                  "updated_at": "2026-12-18T10:00:00.000Z"
                }
              ],
              "cards": [
                {
                  "card_id": 12,
                  "logic_date": "2026-12-19",
                  "summary": "【日记补充】晚上去操场跑了五公里",
                  "tags_json": "[\"日记补充\",\"每日日记\"]",
                  "importance": 75,
                  "created_at": "2026-12-19T15:00:00.000Z"
                }
              ]
            }
        """.trimIndent()
        val mem = json.decodeFromString<MemoryOverviewResponse>(memJson)
        assertEquals(1, mem.facts.size)
        assertTrue(mem.facts[0].isPinned)
        assertEquals(1, mem.cards.size)
        assertEquals(listOf("日记补充", "每日日记"), mem.cards[0].parsedTags())

        // 2. Reminders
        val remJson = """
            {
              "items": [
                {
                  "reminder_id": 3,
                  "trigger_at_utc": "2026-12-20T00:30:00.000Z",
                  "cron_expr": "0 8 * * *",
                  "content": "吃早饭",
                  "status": "pending",
                  "created_at": "2026-12-19T12:00:00.000Z"
                }
              ]
            }
        """.trimIndent()
        val rem = json.decodeFromString<RemindersListResponse>(remJson)
        assertEquals(1, rem.items.size)
        assertEquals("0 8 * * *", rem.items[0].cronExpr)
        assertEquals("pending", rem.items[0].status)

        // 3. Bangumi Watching
        val bgmJson = """
            {
              "ok": true,
              "configured": true,
              "items": [
                {
                  "subject_id": 537738,
                  "name": "Toaru Anbu no Item",
                  "name_cn": "某暗部的少女共栖",
                  "image": "https://lain.bgm.tv/pic/cover/c/item.jpg",
                  "watched_eps": 9,
                  "total_eps": 12,
                  "aired_eps": 10,
                  "unwatched_aired_sorts": [10],
                  "next_sort": 10,
                  "status_label": "已更新未看：第10话"
                }
              ]
            }
        """.trimIndent()
        val bgm = json.decodeFromString<BangumiWatchingResponse>(bgmJson)
        assertTrue(bgm.ok)
        assertTrue(bgm.configured)
        assertEquals("某暗部的少女共栖", bgm.items[0].displayName)
        assertEquals(listOf(10), bgm.items[0].unwatchedAiredSorts)

        // 4. Stickers
        val stJson = """
            {
              "items": [
                {
                  "filename": "害羞_微笑.png",
                  "tags": ["害羞", "微笑"],
                  "sizeBytes": 42100,
                  "previewUrl": "/api/v1/stickers/file/%E5%AE%B3%E7%BE%9E_%E5%BE%AE%E7%AC%91.png"
                }
              ]
            }
        """.trimIndent()
        val st = json.decodeFromString<StickersListResponse>(stJson)
        assertEquals(1, st.items.size)
        assertEquals(listOf("害羞", "微笑"), st.items[0].tags)
        assertEquals(42100L, st.items[0].sizeBytes)
    }
}
