package com.yukisai.app

import com.yukisai.app.data.AgyModelsResponse
import com.yukisai.app.data.AgySettingsDto
import com.yukisai.app.data.AttachmentKind
import com.yukisai.app.data.CloudSettingsDto
import com.yukisai.app.data.CloudSettingsUpdateRequest
import com.yukisai.app.data.DiaryContentBlock
import com.yukisai.app.data.DiaryMarkdownCodec
import com.yukisai.app.data.HealthResponse
import com.yukisai.app.data.LocalCacheStore
import com.yukisai.app.data.LogicalDateUtils
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime

class V102UpgradeTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun logicalDateUtils_implements4To30HourClockCorrectly() {
        val zone = ZoneId.of("Asia/Shanghai")

        // 凌晨 00:05 归属前一天且输出 24:05
        val t0005 = ZonedDateTime.of(2026, 12, 20, 0, 5, 0, 0, zone)
        assertEquals(LocalDate.of(2026, 12, 19), LogicalDateUtils.logicalToday(t0005))
        assertEquals("2026-12-19", LogicalDateUtils.logicalTodayString(t0005))
        assertEquals("24:05", LogicalDateUtils.format30HourTimestamp(t0005))

        // 凌晨 03:59 仍归属前一天且输出 27:59
        val t0359 = ZonedDateTime.of(2026, 12, 20, 3, 59, 0, 0, zone)
        assertEquals(LocalDate.of(2026, 12, 19), LogicalDateUtils.logicalToday(t0359))
        assertEquals("27:59", LogicalDateUtils.format30HourTimestamp(t0359))

        // 凌晨 04:00 正式切入新一天且输出 04:00
        val t0400 = ZonedDateTime.of(2026, 12, 20, 4, 0, 0, 0, zone)
        assertEquals(LocalDate.of(2026, 12, 20), LogicalDateUtils.logicalToday(t0400))
        assertEquals("04:00", LogicalDateUtils.format30HourTimestamp(t0400))

        // 夜间 23:45 正常归属当天
        val t2345 = ZonedDateTime.of(2026, 12, 20, 23, 45, 0, 0, zone)
        assertEquals(LocalDate.of(2026, 12, 20), LogicalDateUtils.logicalToday(t2345))
        assertEquals("23:45", LogicalDateUtils.format30HourTimestamp(t2345))
    }

    @Test
    fun diaryMarkdownCodec_inlineBlocksRoundTripSplitAndDelete() {
        val original = """
            早上推开窗，地面薄薄一层雪。

            ![雪景](assets/2026-12-20/snow.jpg)

            中午和朋友吃拉面。

            [视频: clip.mp4](assets/2026-12-20/clip.mp4)

            晚上写完代码。
        """.trimIndent()

        // 1) 解析为交替块序列 [T, M, T, M, T] 并无损往返
        val blocks = DiaryMarkdownCodec.parseBodyToBlocks(original)
        assertEquals(5, blocks.size)
        assertTrue(blocks[0] is DiaryContentBlock.TextBlock)
        assertTrue(blocks[1] is DiaryContentBlock.MediaBlock)
        assertTrue(blocks[2] is DiaryContentBlock.TextBlock)
        assertTrue(blocks[3] is DiaryContentBlock.MediaBlock)
        assertTrue(blocks[4] is DiaryContentBlock.TextBlock)
        assertEquals(AttachmentKind.IMAGE, (blocks[1] as DiaryContentBlock.MediaBlock).type)
        assertEquals(AttachmentKind.VIDEO, (blocks[3] as DiaryContentBlock.MediaBlock).type)
        assertEquals(original, DiaryMarkdownCodec.serializeBlocksToBody(blocks))

        // 2) 光标切分插图：在首段文字正中间插入新图片块
        val firstTxt = blocks[0] as DiaryContentBlock.TextBlock
        val newMedia = DiaryContentBlock.MediaBlock(
            id = "media_inserted",
            markdownLine = "![coffee](assets/2026-12-20/coffee.png)",
            relPath = "assets/2026-12-20/coffee.png",
            type = AttachmentKind.IMAGE,
            label = "coffee",
        )
        val afterInsert = DiaryMarkdownCodec.insertMediaAtCursor(
            blocks = blocks,
            targetTextBlockId = firstTxt.id,
            cursorStart = 5, // "早上推开窗" | "，地面薄薄一层雪。"
            cursorEnd = 5,
            mediaBlock = newMedia,
            nextTextBlockId = "txt_after_coffee",
        )
        assertEquals(7, afterInsert.size)
        assertEquals("早上推开窗", (afterInsert[0] as DiaryContentBlock.TextBlock).text)
        assertEquals("assets/2026-12-20/coffee.png", (afterInsert[1] as DiaryContentBlock.MediaBlock).relPath)
        assertEquals("，地面薄薄一层雪。", (afterInsert[2] as DiaryContentBlock.TextBlock).text)

        // 3) 删除 MediaBlock 后相邻 TextBlock 自动合并
        val afterRemove = DiaryMarkdownCodec.removeMediaBlock(afterInsert, "media_inserted")
        assertEquals(5, afterRemove.size)
        val mergedFirst = afterRemove[0] as DiaryContentBlock.TextBlock
        assertTrue(mergedFirst.text.contains("早上推开窗"))
        assertTrue(mergedFirst.text.contains("，地面薄薄一层雪。"))
        val serializedAfterRemove = DiaryMarkdownCodec.serializeBlocksToBody(afterRemove)
        assertFalse(serializedAfterRemove.contains("coffee.png"))
        assertTrue(serializedAfterRemove.contains("snow.jpg"))
    }

    @Test
    fun localCacheStore_atomicReadWriteAndClearAll() {
        val tmpDir: File = Files.createTempDirectory("yukisai-cache-test-").toFile()
        try {
            val store = LocalCacheStore(tmpDir)
            assertNull(store.read(LocalCacheStore.KEY_HEALTH, HealthResponse.serializer()))

            val sample = HealthResponse(ok = true, tlsEnabled = true, stickySlotsCount = 4)
            assertTrue(store.write(LocalCacheStore.KEY_HEALTH, sample, HealthResponse.serializer()))

            val loaded = store.read(LocalCacheStore.KEY_HEALTH, HealthResponse.serializer())
            assertNotNull(loaded)
            assertEquals(true, loaded?.ok)
            assertEquals(4, loaded?.stickySlotsCount)

            store.clearAll()
            assertNull(store.read(LocalCacheStore.KEY_HEALTH, HealthResponse.serializer()))
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun primaryMultiEngineDto_omitsBlankApiKeyAndPreservesProvider() {
        val draft = CloudSettingsDto(
            agy = AgySettingsDto(
                provider = "openai_compat",
                apiBaseUrl = "https://openrouter.ai/api/v1",
                apiKeyEnv = "PRIMARY_LLM_API_KEY",
                apiKeyConfigured = true,
                apiKeyMasked = "sk-***77ab",
                model = "anthropic/claude-sonnet-4",
            ),
        )

        val jsonBlankKey = CloudSettingsUpdateRequest.fromDraft(
            draft = draft,
            primaryApiKey = "   ",
        ).encodeToPatchJson()
        assertTrue(jsonBlankKey.contains("\"provider\":\"openai_compat\""))
        assertTrue(jsonBlankKey.contains("\"api_base_url\":\"https://openrouter.ai/api/v1\""))
        assertFalse(jsonBlankKey.contains("\"api_key\""))
        assertFalse(jsonBlankKey.contains("api_key_masked"))
        assertFalse(jsonBlankKey.contains("api_key_configured"))

        val jsonWithKey = CloudSettingsUpdateRequest.fromDraft(
            draft = draft,
            primaryApiKey = "sk-new-primary-key-8899",
        ).encodeToPatchJson()
        assertTrue(jsonWithKey.contains("\"api_key\":\"sk-new-primary-key-8899\""))

        val modelsResp = json.decodeFromString<AgyModelsResponse>(
            """{"ok":true,"provider":"openai_compat","models":[{"id":"anthropic/claude-sonnet-4","label":"Claude Sonnet 4"}]}""",
        )
        assertEquals("openai_compat", modelsResp.provider)
        assertEquals(1, modelsResp.models.size)
    }
}
