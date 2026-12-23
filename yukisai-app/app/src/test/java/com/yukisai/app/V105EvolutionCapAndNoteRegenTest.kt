package com.yukisai.app

import com.yukisai.app.data.DiaryMarkdownCodec
import com.yukisai.app.data.LocalCacheStore
import com.yukisai.app.data.PersonaEvolutionResponse
import com.yukisai.app.data.PersonaEvolutionRunResponse
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

class V105EvolutionCapAndNoteRegenTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun personaEvolutionResponseParsesMaxActiveAndFallsBackTo15() {
        val withExplicitCap = """
            {
              "ok": true,
              "enabled": true,
              "mode": "auto",
              "max_active": 15,
              "last_evolved_at": "2026-12-22T02:00:00Z",
              "items": []
            }
        """.trimIndent()
        val parsedExplicit = json.decodeFromString<PersonaEvolutionResponse>(withExplicitCap)
        assertEquals(15, parsedExplicit.maxActive)

        val withCustomCap = """
            {
              "ok": true,
              "enabled": true,
              "mode": "review",
              "max_active": 20,
              "items": []
            }
        """.trimIndent()
        val parsedCustom = json.decodeFromString<PersonaEvolutionResponse>(withCustomCap)
        assertEquals(20, parsedCustom.maxActive)

        // 旧缓存 / 未返回 max_active 时安全回退默认 15
        val legacyWithoutCap = """
            {
              "ok": true,
              "enabled": true,
              "mode": "auto",
              "items": []
            }
        """.trimIndent()
        val parsedLegacy = json.decodeFromString<PersonaEvolutionResponse>(legacyWithoutCap)
        assertEquals(15, parsedLegacy.maxActive)

        // POST /api/v1/persona/evolution/run 同步支持可选 max_active
        val runWithCap = json.decodeFromString<PersonaEvolutionRunResponse>(
            """{"ok": true, "evolved": true, "max_active": 15, "added_count": 2}""",
        )
        assertEquals(15, runWithCap.maxActive)
        val runWithoutCap = json.decodeFromString<PersonaEvolutionRunResponse>(
            """{"ok": true, "skipped": true, "reason": "insufficient_turns"}""",
        )
        assertNull(runWithoutCap.maxActive)

        // SWR 磁盘缓存完整保留 max_active
        val cacheDir = Files.createTempDirectory("yukisai_v105_cap_cache").toFile()
        try {
            val store = LocalCacheStore(cacheDir)
            assertTrue(store.write(LocalCacheStore.KEY_PERSONA_EVOLUTION, parsedCustom, PersonaEvolutionResponse.serializer()))
            val cached = store.read(LocalCacheStore.KEY_PERSONA_EVOLUTION, PersonaEvolutionResponse.serializer())
            assertNotNull(cached)
            assertEquals(20, cached!!.maxActive)
        } finally {
            cacheDir.deleteRecursively()
        }
    }

    @Test
    fun canRegenerateSetsunaNoteAllowsWithin2DaysAndBlocksOlderEntries() {
        val today = "2026-12-22"
        val existingNote = "今天辛苦了，晚点记得早些休息。"

        // 近 2 天内（今天、昨天、前天）且已有小记 -> 允许重新生成
        assertTrue(DiaryMarkdownCodec.canRegenerateSetsunaNote("2026-12-22", today, existingNote))
        assertTrue(DiaryMarkdownCodec.canRegenerateSetsunaNote("2026-12-21", today, existingNote))
        assertTrue(DiaryMarkdownCodec.canRegenerateSetsunaNote("2026-12-20", today, existingNote))

        // 超过 2 天旧日记（3 天前、历史迁入日记）-> 严格禁止重新生成
        assertFalse(DiaryMarkdownCodec.canRegenerateSetsunaNote("2026-12-19", today, existingNote))
        assertFalse(DiaryMarkdownCodec.canRegenerateSetsunaNote("2025-12-22", today, existingNote))

        // 未来日期或小记为空 -> 禁止（空小记走初次生成按钮）
        assertFalse(DiaryMarkdownCodec.canRegenerateSetsunaNote("2026-12-23", today, existingNote))
        assertFalse(DiaryMarkdownCodec.canRegenerateSetsunaNote("2026-12-22", today, ""))
        assertFalse(DiaryMarkdownCodec.canRegenerateSetsunaNote("2026-12-22", today, "   "))

        // 与初次生成按钮严格互斥：清空旧小记后立即可走初次生成，有旧小记时走重新生成
        assertTrue(DiaryMarkdownCodec.canGenerateSetsunaNote("2026-12-22", today, ""))
        assertFalse(DiaryMarkdownCodec.canGenerateSetsunaNote("2026-12-22", today, existingNote))
    }
}
