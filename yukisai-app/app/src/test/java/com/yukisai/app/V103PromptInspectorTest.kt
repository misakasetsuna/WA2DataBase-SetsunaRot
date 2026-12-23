package com.yukisai.app

import com.yukisai.app.data.LocalCacheStore
import com.yukisai.app.data.PromptInspectorLabels
import com.yukisai.app.data.PromptTemplateDto
import com.yukisai.app.data.PromptTemplatesResponse
import com.yukisai.app.data.PromptTraceDetailResponse
import com.yukisai.app.data.PromptTracesListResponse
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.file.Files

class V103PromptInspectorTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    @Test
    fun parsePromptTracesListAndDetail_handlesAllFields() {
        val listRaw = """
            {
              "ok": true,
              "has_more": true,
              "items": [
                {
                  "trace_id": 42,
                  "created_at": "2026-12-20T05:30:15.000Z",
                  "createdAtBeijing": "2026-12-20 13:30:15",
                  "channel": "primary",
                  "task_type": "private_rp_full",
                  "scope": "owner_private",
                  "model": "gemini-4-neon-medium",
                  "system_chars": 0,
                  "user_chars": 2450,
                  "response_chars": 88,
                  "prompt_preview": "【输出铁律】你现在仅做纯文本 QQ 实时对话回复…",
                  "duration_ms": 1820,
                  "ok": 1,
                  "error_text": ""
                },
                {
                  "trace_id": 41,
                  "created_at": "2026-12-20T05:29:00.000Z",
                  "channel": "vision",
                  "task_type": "vision_caption",
                  "scope": "",
                  "model": "Qwen/Qwen3-VL-8B-Instruct",
                  "system_chars": 0,
                  "user_chars": 110,
                  "response_chars": 0,
                  "prompt_preview": "请用 30-80 字的客观简洁中文描述这张图片 [附带图片: image/png, 42 KB]",
                  "duration_ms": 500,
                  "ok": 0,
                  "error_text": "Vision API HTTP 502"
                }
              ]
            }
        """.trimIndent()

        val listResp = json.decodeFromString<PromptTracesListResponse>(listRaw)
        assertTrue(listResp.ok)
        assertTrue(listResp.hasMore)
        assertEquals(2, listResp.items.size)
        assertTrue(listResp.items[0].isOk)
        assertEquals(2450, listResp.items[0].userChars)
        assertFalse(listResp.items[1].isOk)
        assertEquals("Vision API HTTP 502", listResp.items[1].errorText)

        val detailRaw = """
            {
              "ok": true,
              "trace": {
                "trace_id": 42,
                "created_at": "2026-12-20T05:30:15.000Z",
                "channel": "router",
                "task_type": "router_intent",
                "scope": "owner_private",
                "model": "deepseek-chat",
                "system_prompt": "你是前置联合路由器",
                "user_prompt": "{\"current_message\":\"下雪了\"}",
                "response_text": "{\"target_emotion\":\"温馨\"}",
                "duration_ms": 340,
                "ok": 1,
                "error_text": ""
              }
            }
        """.trimIndent()

        val detailResp = json.decodeFromString<PromptTraceDetailResponse>(detailRaw)
        assertTrue(detailResp.ok)
        assertNotNull(detailResp.trace)
        assertEquals("你是前置联合路由器", detailResp.trace?.systemPrompt)
        assertEquals("{\"target_emotion\":\"温馨\"}", detailResp.trace?.responseText)
    }

    @Test
    fun parsePromptTemplatesAndChineseTaskTypeMappings() {
        val tplRaw = """
            {
              "ok": true,
              "items": [
                {
                  "id": "owner_private_persona",
                  "channel": "primary",
                  "title": "Owner 私聊人设底座",
                  "description": "核心人设",
                  "content": "你是小木曾雪菜"
                }
              ]
            }
        """.trimIndent()
        val tplResp = json.decodeFromString<PromptTemplatesResponse>(tplRaw)
        assertTrue(tplResp.ok)
        assertEquals(1, tplResp.items.size)
        assertEquals("Owner 私聊人设底座", tplResp.items[0].title)

        assertEquals("主大脑", PromptInspectorLabels.channelName("primary"))
        assertEquals("副手", PromptInspectorLabels.channelName("router"))
        assertEquals("识图", PromptInspectorLabels.channelName("vision"))

        assertEquals("私聊全量", PromptInspectorLabels.taskTypeName("private_rp_full"))
        assertEquals("私聊增量", PromptInspectorLabels.taskTypeName("private_rp_delta"))
        assertEquals("群聊 RP", PromptInspectorLabels.taskTypeName("group_rp"))
        assertEquals("意图路由", PromptInspectorLabels.taskTypeName("router_intent"))
        assertEquals("图片识别", PromptInspectorLabels.taskTypeName("vision_caption"))
        assertEquals("日记初稿 V1", PromptInspectorLabels.taskTypeName("diary_v1"))
        assertEquals("雪菜小记 V2", PromptInspectorLabels.taskTypeName("diary_setsuna_note"))
        assertEquals("记忆压卡", PromptInspectorLabels.taskTypeName("memory_compress"))
        assertEquals("画像整理", PromptInspectorLabels.taskTypeName("profile_consolidate"))
        assertEquals("群记忆", PromptInspectorLabels.taskTypeName("group_memory"))
        assertEquals("考据问答", PromptInspectorLabels.taskTypeName("qa"))
        assertEquals("网页摘要", PromptInspectorLabels.taskTypeName("url_summary"))
        assertEquals("定时提醒", PromptInspectorLabels.taskTypeName("reminder_fire"))
        assertEquals("故障兜底", PromptInspectorLabels.taskTypeName("fallback"))
        assertEquals("12-20 13:30:15", PromptInspectorLabels.formatBeijingTime("2026-12-20T05:30:15.000Z"))
    }

    @Test
    fun localCacheStore_cachesPromptTemplatesRoundTrip() {
        val tmpDir = Files.createTempDirectory("yukisai-pi-cache-").toFile()
        try {
            val store = LocalCacheStore(tmpDir)
            val payload = PromptTemplatesResponse(
                ok = true,
                items = listOf(
                    PromptTemplateDto(
                        id = "vision_caption_prompt",
                        channel = "vision",
                        title = "识图提示词",
                        description = "多模态识图",
                        content = "客观简洁描述图片",
                    ),
                ),
            )
            assertTrue(store.write(LocalCacheStore.KEY_PROMPT_TEMPLATES, payload, PromptTemplatesResponse.serializer()))
            val loaded = store.read(LocalCacheStore.KEY_PROMPT_TEMPLATES, PromptTemplatesResponse.serializer())
            assertEquals(1, loaded?.items?.size)
            assertEquals("vision_caption_prompt", loaded?.items?.first()?.id)
        } finally {
            tmpDir.deleteRecursively()
        }
    }
}
