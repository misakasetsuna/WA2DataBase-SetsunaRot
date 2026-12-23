package com.yukisai.app

import com.yukisai.app.data.AgyModelsResponse
import com.yukisai.app.data.CloudSettingsDto
import com.yukisai.app.data.CloudSettingsResponse
import com.yukisai.app.data.CloudSettingsUpdateRequest
import com.yukisai.app.data.CustomApiTestRequest
import com.yukisai.app.data.CustomApiTestResponse
import com.yukisai.app.data.RouterSettingsDto
import com.yukisai.app.data.VisionSettingsDto
import com.yukisai.app.ui.diary.DiaryAutoSavePolicy
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class V101ModelsAndCustomApiTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun parseAgyModelsResponse_handlesDynamicListAndMetadata() {
        val raw = """
            {
              "ok": true,
              "cached": false,
              "fallback": false,
              "fetched_at": "2026-12-19T12:50:00.000Z",
              "models": [
                {"id": "claude-sonnet-4-6-thinking", "label": "Claude Sonnet 4.6 (Thinking)"},
                {"id": "gemini-4-neon-medium", "label": "Gemini 4 Neon (Medium)"}
              ]
            }
        """.trimIndent()

        val parsed = json.decodeFromString<AgyModelsResponse>(raw)
        assertTrue(parsed.ok)
        assertFalse(parsed.cached)
        assertFalse(parsed.fallback)
        assertEquals("2026-12-19T12:50:00.000Z", parsed.fetchedAt)
        assertEquals(2, parsed.models.size)
        assertEquals("claude-sonnet-4-6-thinking", parsed.models[0].id)
        assertEquals("Claude Sonnet 4.6 (Thinking)", parsed.models[0].displayTitle)
    }

    @Test
    fun parseCloudSettingsResponse_decodesMaskedRouterAndVisionStatus() {
        val raw = """
            {
              "ok": true,
              "settings": {
                "agy": {
                  "model": "claude-sonnet-4-6-thinking",
                  "diary_model": "gemini-4-neon-medium",
                  "group_model": "gemini-4-hydrogen-medium"
                },
                "router": {
                  "base_url": "https://api.deepseek.com/v1",
                  "model": "deepseek-chat",
                  "timeout_ms": 15000,
                  "api_key_env": "DEEPSEEK_API_KEY",
                  "api_key_configured": true,
                  "api_key_masked": "sk-***3e83"
                },
                "vision": {
                  "enabled": true,
                  "base_url": "https://api.siliconflow.cn/v1",
                  "model": "Qwen/Qwen3-VL-8B-Instruct",
                  "timeout_ms": 15000,
                  "api_key_env": "VISION_API_KEY",
                  "api_key_configured": true,
                  "api_key_masked": "***vetl"
                }
              }
            }
        """.trimIndent()

        val resp = json.decodeFromString<CloudSettingsResponse>(raw)
        assertEquals("claude-sonnet-4-6-thinking", resp.settings.agy.model)
        assertEquals("https://api.deepseek.com/v1", resp.settings.router.baseUrl)
        assertEquals("deepseek-chat", resp.settings.router.model)
        assertTrue(resp.settings.router.apiKeyConfigured)
        assertEquals("sk-***3e83", resp.settings.router.apiKeyMasked)
        assertEquals("https://api.siliconflow.cn/v1", resp.settings.vision.baseUrl)
        assertEquals("Qwen/Qwen3-VL-8B-Instruct", resp.settings.vision.model)
        assertTrue(resp.settings.vision.apiKeyConfigured)
        assertEquals("***vetl", resp.settings.vision.apiKeyMasked)
    }

    @Test
    fun settingsPatchSerialization_omitsBlankApiKeyAndReadOnlyFields() {
        val draft = CloudSettingsDto(
            router = RouterSettingsDto(
                baseUrl = "https://openrouter.ai/api/v1",
                model = "openai/gpt-4o-mini",
                timeoutMs = 15000,
                apiKeyEnv = "DEEPSEEK_API_KEY",
                apiKeyConfigured = true,
                apiKeyMasked = "sk-***9f2a",
            ),
            vision = VisionSettingsDto(
                enabled = true,
                baseUrl = "https://api.siliconflow.cn/v1",
                model = "Qwen/Qwen3-VL-8B-Instruct",
                timeoutMs = 18000,
                apiKeyEnv = "VISION_API_KEY",
                apiKeyConfigured = true,
                apiKeyMasked = "***vetl",
            ),
        )

        // 留空 Key 时：严禁序列化 api_key 字段，且不发送 api_key_masked / api_key_env / api_key_configured
        val payloadWithoutKeys = CloudSettingsUpdateRequest.fromDraft(
            draft = draft,
            routerApiKey = "   ",
            visionApiKey = "",
        ).encodeToPatchJson()
        assertFalse(payloadWithoutKeys.contains("\"api_key\""))
        assertFalse(payloadWithoutKeys.contains("api_key_masked"))
        assertFalse(payloadWithoutKeys.contains("api_key_env"))
        assertFalse(payloadWithoutKeys.contains("api_key_configured"))
        assertTrue(payloadWithoutKeys.contains("https://openrouter.ai/api/v1"))
        assertTrue(payloadWithoutKeys.contains("openai/gpt-4o-mini"))

        // 填入新 Key 时：准确包含 api_key 字段
        val payloadWithRouterKey = CloudSettingsUpdateRequest.fromDraft(
            draft = draft,
            routerApiKey = " sk-new-router-key-9999 ",
            visionApiKey = "",
        ).encodeToPatchJson()
        assertTrue(payloadWithRouterKey.contains("\"api_key\":\"sk-new-router-key-9999\""))
    }

    @Test
    fun customApiTestDto_serializesAndDeserializesCleanly() {
        val reqJson = CustomApiTestRequest(
            target = "router",
            baseUrl = "https://api.deepseek.com/v1",
            model = "deepseek-chat",
            apiKey = null,
        ).encodeToJson()
        assertFalse(reqJson.contains("api_key"))
        assertTrue(reqJson.contains("\"target\":\"router\""))

        val respRaw = """
            {"ok":true,"status":200,"latency_ms":412,"model_used":"deepseek-chat","reply_preview":"OK"}
        """.trimIndent()
        val resp = json.decodeFromString<CustomApiTestResponse>(respRaw)
        assertTrue(resp.ok)
        assertEquals(200, resp.status)
        assertEquals(412, resp.latencyMs)
        assertEquals("deepseek-chat", resp.modelUsed)
        assertEquals("OK", resp.replyPreview)
    }

    @Test
    fun diaryAutoSavePolicy_preventsEmptyNewFileAndTriggersOnEdits() {
        // 尚无改动时不触发
        assertFalse(DiaryAutoSavePolicy.shouldAutoSave(0L, 0L, "hello", hasExistingFile = true))
        assertFalse(DiaryAutoSavePolicy.shouldAutoSave(2L, 2L, "hello", hasExistingFile = true))
        // 新建空白日记仅有空白字符时不创建空文件
        assertFalse(DiaryAutoSavePolicy.shouldAutoSave(1L, 0L, "   \n", hasExistingFile = false))
        // 新建日记有正文时触发自动保存
        assertTrue(DiaryAutoSavePolicy.shouldAutoSave(1L, 0L, "今天下雪了", hasExistingFile = false))
        // 已有文件被修改（哪怕清空正文）也触发自动保存
        assertTrue(DiaryAutoSavePolicy.shouldAutoSave(3L, 2L, "", hasExistingFile = true))
    }
}
