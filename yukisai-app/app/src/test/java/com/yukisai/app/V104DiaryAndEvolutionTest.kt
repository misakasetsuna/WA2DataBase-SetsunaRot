package com.yukisai.app

import com.yukisai.app.data.CloudSettingsDto
import com.yukisai.app.data.CloudSettingsUpdateRequest
import com.yukisai.app.data.DiaryRepository
import com.yukisai.app.data.LocalCacheStore
import com.yukisai.app.data.PersonaEvolutionNoteDto
import com.yukisai.app.data.PersonaEvolutionResponse
import com.yukisai.app.data.PersonaSettingsDto
import com.yukisai.app.data.TriggerDiaryNowRequest
import com.yukisai.app.data.UpdatePersonaEvolutionRequest
import com.yukisai.app.ui.diary.DiaryCrossDayGuard
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

class V104DiaryAndEvolutionTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun crossDayGuardRejectsMismatchedLogicDateAndEnforcesRepullWindow() {
        // 严格日期匹配
        assertTrue(DiaryCrossDayGuard.isMatchingDate("2026-12-21", "2026-12-21"))
        assertFalse(DiaryCrossDayGuard.isMatchingDate("2026-12-20", "2026-12-21"))
        assertFalse(DiaryCrossDayGuard.isMatchingDate("", "2026-12-21"))
        assertFalse(DiaryCrossDayGuard.isMatchingDate(null, "2026-12-21"))
        assertFalse(DiaryCrossDayGuard.isMatchingDate("not-a-date", "2026-12-21"))

        // 近 2 个逻辑日重拉窗口边界（0..2 天允许，3 天及以上或未来日期禁止）
        assertTrue(DiaryCrossDayGuard.canRepullCloudDraft("2026-12-21", "2026-12-21"))
        assertTrue(DiaryCrossDayGuard.canRepullCloudDraft("2026-12-20", "2026-12-21"))
        assertTrue(DiaryCrossDayGuard.canRepullCloudDraft("2026-12-19", "2026-12-21"))
        assertFalse(DiaryCrossDayGuard.canRepullCloudDraft("2026-12-18", "2026-12-21"))
        assertFalse(DiaryCrossDayGuard.canRepullCloudDraft("2026-12-22", "2026-12-21"))
    }

    @Test
    fun deleteEntryInRootRemovesTargetAndAssetsWithoutTouchingOtherDates() {
        val rootDir = Files.createTempDirectory("yukisai_v104_delete_test").toFile()
        try {
            val monthDir = File(rootDir, "2026/12")
            val assetsKeep = File(monthDir, "assets/2026-12-20")
            val assetsDel = File(monthDir, "assets/2026-12-21")
            assetsKeep.mkdirs()
            assetsDel.mkdirs()

            val mdKeep = File(monthDir, "2026-12-20.md").apply { writeText("keep-body", Charsets.UTF_8) }
            val picKeep = File(assetsKeep, "01.jpg").apply { writeBytes(byteArrayOf(1, 2, 3)) }

            val mdDel = File(monthDir, "2026-12-21.md").apply { writeText("del-body", Charsets.UTF_8) }
            val picDel = File(assetsDel, "01.jpg").apply { writeBytes(byteArrayOf(4, 5, 6)) }
            val vidDel = File(assetsDel, "02.mp4").apply { writeBytes(byteArrayOf(7, 8, 9)) }

            val (deletedAny, relPaths) = DiaryRepository.deleteEntryInRoot(rootDir, "2026-12-21")
            assertTrue(deletedAny)
            assertTrue("2026/12/2026-12-21.md" in relPaths)
            assertTrue("2026/12/assets/2026-12-21/01.jpg" in relPaths)
            assertTrue("2026/12/assets/2026-12-21/02.mp4" in relPaths)
            assertEquals(3, relPaths.size)

            // 目标日期文件与附件目录均已彻底删除
            assertFalse(mdDel.exists())
            assertFalse(picDel.exists())
            assertFalse(vidDel.exists())
            assertFalse(assetsDel.exists())

            // 相邻日期完全不受影响
            assertTrue(mdKeep.isFile)
            assertEquals("keep-body", mdKeep.readText(Charsets.UTF_8))
            assertTrue(picKeep.isFile)
            assertEquals(3, picKeep.length())

            // 路径穿越非法日期参数必须被拦截
            val (badDeleted, badPaths) = DiaryRepository.deleteEntryInRoot(rootDir, "../2026-12-20")
            assertFalse(badDeleted)
            assertTrue(badPaths.isEmpty())
            assertTrue(mdKeep.isFile)
        } finally {
            rootDir.deleteRecursively()
        }
    }

    @Test
    fun personaEvolutionDtosAndSettingsPatchSerializeCleanly() {
        val raw = """
            {
              "ok": true,
              "enabled": true,
              "mode": "review",
              "last_evolved_at": "2026-12-21T02:30:00Z",
              "items": [
                {
                  "note_id": 11,
                  "category": "语气默契",
                  "content": "吐槽工作时先顺着安慰再聊方案",
                  "status": "active",
                  "pinned": 1,
                  "confidence": 0.92,
                  "created_at": "2026-12-14T00:00:00Z",
                  "updated_at": "2026-12-21T02:30:00Z"
                },
                {
                  "note_id": 12,
                  "category": "共同梗",
                  "content": "深夜喝热牛奶会调侃早睡约定",
                  "status": "pending",
                  "pinned": 0,
                  "confidence": 0.78
                }
              ]
            }
        """.trimIndent()

        val parsed = json.decodeFromString<PersonaEvolutionResponse>(raw)
        assertTrue(parsed.ok)
        assertTrue(parsed.enabled)
        assertEquals("review", parsed.mode)
        assertEquals("2026-12-21T02:30:00Z", parsed.lastEvolvedAt)
        assertEquals(2, parsed.items.size)

        val activeNote: PersonaEvolutionNoteDto = parsed.items[0]
        assertTrue(activeNote.isPinned)
        assertFalse(activeNote.isPending)

        val pendingNote: PersonaEvolutionNoteDto = parsed.items[1]
        assertFalse(pendingNote.isPinned)
        assertTrue(pendingNote.isPending)

        // PUT /api/v1/persona/evolution/:id 仅发送非空字段
        val approveJson = CloudSettingsUpdateRequest.patchJson.encodeToString(
            UpdatePersonaEvolutionRequest(status = "active"),
        )
        assertTrue(approveJson.contains("\"status\":\"active\""))
        assertFalse(approveJson.contains("category"))
        assertFalse(approveJson.contains("content"))
        assertFalse(approveJson.contains("pinned"))

        // POST /api/v1/actions/diary-now 序列化
        val diaryReqJson = CloudSettingsUpdateRequest.patchJson.encodeToString(
            TriggerDiaryNowRequest(logicDate = "2026-12-21", forceRegenerate = true),
        )
        assertTrue(diaryReqJson.contains("\"logic_date\":\"2026-12-21\""))
        assertTrue(diaryReqJson.contains("\"force_regenerate\":true"))

        // PUT /api/v1/settings persona 包含 evolution_enabled 与 evolution_mode
        val draft = CloudSettingsDto(
            persona = PersonaSettingsDto(
                customNickname = "阿宇",
                evolutionEnabled = false,
                evolutionMode = "review",
            ),
        )
        val settingsPatchJson = CloudSettingsUpdateRequest.fromDraft(draft).encodeToPatchJson()
        assertTrue(settingsPatchJson.contains("\"evolution_enabled\":false"))
        assertTrue(settingsPatchJson.contains("\"evolution_mode\":\"review\""))

        // SWR 缓存往返校验
        val cacheDir = Files.createTempDirectory("yukisai_v104_cache_test").toFile()
        try {
            val store = LocalCacheStore(cacheDir)
            assertTrue(store.write(LocalCacheStore.KEY_PERSONA_EVOLUTION, parsed, PersonaEvolutionResponse.serializer()))
            val cached = store.read(LocalCacheStore.KEY_PERSONA_EVOLUTION, PersonaEvolutionResponse.serializer())
            assertNotNull(cached)
            assertEquals("review", cached!!.mode)
            assertEquals(2, cached.items.size)
            assertEquals("语气默契", cached.items[0].category)
        } finally {
            cacheDir.deleteRecursively()
        }
    }
}
