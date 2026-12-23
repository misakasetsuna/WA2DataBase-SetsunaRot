package com.yukisai.app.data

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

enum class DiaryStage(val wireValue: String) {
    DRAFT("draft"),
    FINALIZED("finalized");

    companion object {
        fun fromWire(value: String?): DiaryStage =
            if (value.equals("draft", ignoreCase = true)) DRAFT else FINALIZED
    }
}

enum class AttachmentKind {
    IMAGE,
    VIDEO,
    FILE,
}

data class DiaryAttachment(
    val fileName: String,
    val relativePath: String, // e.g. assets/2026-12-19/01.jpg
    val absolutePath: String,
    val kind: AttachmentKind,
    val sizeBytes: Long,
    val altText: String = "",
)

data class DiaryFrontmatter(
    val date: String,
    val time: String = "",
    val mood: String = "",
    val stage: DiaryStage = DiaryStage.FINALIZED,
    val hasSetsunaNote: Boolean = false,
    val source: String = "",
    val updatedAt: String = "",
    val tags: List<String> = emptyList(),
)

data class DiaryDocument(
    val frontmatter: DiaryFrontmatter,
    val userBody: String,
    val setsunaNote: String = "",
    val draftV1: String = "",
)

data class DiaryEntryItem(
    val date: String, // YYYY-MM-DD
    val time: String, // HH:mm
    val mood: String,
    val stage: DiaryStage,
    val hasSetsunaNote: Boolean,
    val source: String,
    val updatedAt: String,
    val tags: List<String>,
    val userBody: String,
    val setsunaNote: String,
    val excerpt: String,
    val filePath: String,
    val relativePath: String, // YYYY/MM/YYYY-MM-DD.md
    val attachments: List<DiaryAttachment>,
    val firstImagePath: String?,
    val syncedToCloud: Boolean = false,
)

// ========== Sync Models ==========

@Serializable
data class SyncFileEntry(
    val path: String,
    val size: Long,
    val sha256: String,
    @SerialName("mtime_ms") val mtimeMs: Long,
)

@Serializable
data class SyncManifestResponse(
    val ok: Boolean = true,
    val files: List<SyncFileEntry> = emptyList(),
)

@Serializable
data class SyncPutResponse(
    val ok: Boolean = true,
    val path: String = "",
    val size: Long = 0L,
    val sha256: String = "",
    @SerialName("mtime_ms") val mtimeMs: Long = 0L,
)

data class LocalSyncFile(
    val relativePath: String,
    val absolutePath: String,
    val size: Long,
    val sha256: String,
    val mtimeMs: Long,
)

data class SyncDiffPlan(
    val toUpload: List<LocalSyncFile>,
    val toPullFromRemote: List<SyncFileEntry>,
    val unchangedPaths: Set<String>,
)

data class SyncProgress(
    val inProgress: Boolean = false,
    val currentStep: String = "",
    val completed: Int = 0,
    val total: Int = 0,
    val uploadedCount: Int = 0,
    val pulledCount: Int = 0,
    val failedCount: Int = 0,
    val lastError: String? = null,
)

// ========== Cloud API DTOs ==========

@Serializable
data class HealthTransportDto(
    val mode: String = "",
    val running: Boolean = false,
    val qqOnline: Boolean? = null,
    val qqGood: Boolean? = null,
    val qqOfflineAlert: Boolean = false,
)

@Serializable
data class HealthMemoryDto(
    val rssMb: Double = 0.0,
    val heapUsedMb: Double = 0.0,
)

@Serializable
data class HealthAgyDto(
    val remainingPercent: Double? = null,
    val lowQuotaWarning: String? = null,
    val sessionTurns: Int = 0,
    val maxReuseTurns: Int = 25,
    val sessionActive: Boolean = false,
)

@Serializable
data class HealthResponse(
    val ok: Boolean = false,
    val tlsEnabled: Boolean = false,
    val transport: HealthTransportDto = HealthTransportDto(),
    val agy: HealthAgyDto = HealthAgyDto(),
    val memory: HealthMemoryDto = HealthMemoryDto(),
    val stickySlotsCount: Int = 0,
)

@Serializable
data class CloudDiaryDetailDto(
    @SerialName("logic_date") val logicDate: String = "",
    val title: String = "",
    @SerialName("mood_tag") val moodTag: String = "",
    val stage: String = "finalized",
    @SerialName("draft_v1_md") val draftV1Md: String = "",
    @SerialName("pure_user_text") val pureUserText: String = "",
    @SerialName("setsuna_note") val setsunaNote: String = "",
    @SerialName("content_md") val contentMd: String = "",
    @SerialName("updated_at") val updatedAt: String = "",
)

@Serializable
data class CloudDiaryDetailResponse(
    val diary: CloudDiaryDetailDto? = null,
)

@Serializable
data class GenerateNoteRequest(
    @SerialName("user_text") val userText: String,
)

@Serializable
data class GenerateNoteResponse(
    val ok: Boolean = false,
    val diary: CloudDiaryDetailDto? = null,
    val error: String? = null,
)

@Serializable
data class TriggerDiaryNowRequest(
    @SerialName("logic_date") val logicDate: String? = null,
    @SerialName("force_regenerate") val forceRegenerate: Boolean = false,
)

@Serializable
data class TriggerDiaryNowResultDto(
    val action: String = "",
    val logicDate: String = "",
    val reason: String? = null,
    val diary: CloudDiaryDetailDto? = null,
)

@Serializable
data class TriggerDiaryNowResponse(
    val ok: Boolean = false,
    val result: TriggerDiaryNowResultDto? = null,
    val error: String? = null,
)

// ========== Phase 3: Tab 2 Chat DTOs ==========

@Serializable
data class ChatHistoryItemDto(
    @SerialName("turn_id") val turnId: Long = 0L,
    @SerialName("logic_date") val logicDate: String = "",
    val role: String = "user",
    val content: String = "",
    @SerialName("has_media") val hasMedia: Boolean = false,
    @SerialName("media_url") val mediaUrl: String? = null,
    @SerialName("created_at") val createdAt: String = "",
)

@Serializable
data class ChatHistoryResponse(
    val ok: Boolean = false,
    val items: List<ChatHistoryItemDto> = emptyList(),
    @SerialName("has_more") val hasMore: Boolean = false,
)

@Serializable
data class ChatSendRequest(
    val text: String? = null,
    @SerialName("image_base64") val imageBase64: String? = null,
    @SerialName("image_mime") val imageMime: String? = null,
)

@Serializable
data class ChatStickerDto(
    val filename: String = "",
    val url: String = "",
)

@Serializable
data class ChatSendResponse(
    val ok: Boolean = false,
    val replies: List<String> = emptyList(),
    val sticker: ChatStickerDto? = null,
    @SerialName("user_turn_id") val userTurnId: Long = 0L,
    @SerialName("user_media_url") val userMediaUrl: String? = null,
    @SerialName("media_url") val mediaUrl: String? = null,
    @SerialName("assistant_turn_ids") val assistantTurnIds: List<Long> = emptyList(),
    @SerialName("created_at") val createdAt: String = "",
    val error: String? = null,
)

object ChatDisplayHelper {
    private val VISION_PLACEHOLDER_REGEX = Regex("\\[图片:[^\\]]*\\]|\\[发了一张图片，暂未加载出来\\]")

    /**
     * 当该条消息已有真实图片可渲染时，剥离 `[图片:...]` 识图占位文本：
     * - 若原本仅为纯图消息，返回空串（UI 仅展示真实图片气泡）；
     * - 若图文同发，返回干净的用户文字（上方图片 + 下方文字）。
     */
    fun displayTextForBubble(rawContent: String, hasRealImage: Boolean): String {
        if (!hasRealImage) return rawContent.trim()
        return VISION_PLACEHOLDER_REGEX.replace(rawContent, "")
            .replace(Regex("\\n{3,}"), "\n\n")
            .trim()
    }
}

// ========== Phase 3: Tab 3 Memory / Reminders / Bangumi / Stickers DTOs ==========

@Serializable
data class ProfileFactDto(
    @SerialName("fact_id") val factId: Long = 0L,
    val category: String = "",
    @SerialName("fact_text") val factText: String = "",
    val weight: Int = 50,
    @SerialName("updated_at") val updatedAt: String = "",
) {
    val isPinned: Boolean get() = weight >= 90
}

@Serializable
data class MemoryCardDto(
    @SerialName("card_id") val cardId: Long = 0L,
    @SerialName("logic_date") val logicDate: String = "",
    val summary: String = "",
    @SerialName("tags_json") val tagsJson: String = "[]",
    val importance: Int = 50,
    @SerialName("created_at") val createdAt: String = "",
) {
    fun parsedTags(): List<String> {
        val raw = tagsJson.trim()
        if (!raw.startsWith("[") || !raw.endsWith("]")) return emptyList()
        val inner = raw.substring(1, raw.length - 1).trim()
        if (inner.isEmpty()) return emptyList()
        return inner.split(",")
            .map { it.trim().trim('"').trim('\'') }
            .filter { it.isNotEmpty() }
    }
}

@Serializable
data class MemoryOverviewResponse(
    val facts: List<ProfileFactDto> = emptyList(),
    val cards: List<MemoryCardDto> = emptyList(),
)

@Serializable
data class UpdateFactRequest(
    val category: String,
    @SerialName("fact_text") val factText: String,
    val weight: Int,
)

@Serializable
data class ReminderDto(
    @SerialName("reminder_id") val reminderId: Long = 0L,
    @SerialName("trigger_at_utc") val triggerAtUtc: String = "",
    @SerialName("cron_expr") val cronExpr: String? = null,
    val content: String = "",
    val status: String = "pending",
    @SerialName("created_at") val createdAt: String = "",
)

@Serializable
data class RemindersListResponse(
    val items: List<ReminderDto> = emptyList(),
)

@Serializable
data class CreateReminderRequest(
    val content: String,
    @SerialName("time_expr") val timeExpr: String,
)

@Serializable
data class CreateReminderResponse(
    val ok: Boolean = false,
    @SerialName("reminder_id") val reminderId: Long = 0L,
    val error: String? = null,
)

@Serializable
data class BangumiWatchingItemDto(
    @SerialName("subject_id") val subjectId: Long = 0L,
    val name: String = "",
    @SerialName("name_cn") val nameCn: String = "",
    val image: String = "",
    @SerialName("cover_proxy_url") val coverProxyUrl: String? = null,
    @SerialName("watched_eps") val watchedEps: Int = 0,
    @SerialName("total_eps") val totalEps: Int = 0,
    @SerialName("aired_eps") val airedEps: Int = 0,
    @SerialName("unwatched_aired_sorts") val unwatchedAiredSorts: List<Int> = emptyList(),
    @SerialName("next_sort") val nextSort: Int? = null,
    @SerialName("status_label") val statusLabel: String = "",
) {
    val displayName: String get() = nameCn.ifBlank { name }.ifBlank { "#$subjectId" }

    fun preferredCoverUrl(resolvePrivateUrl: (String) -> String): String {
        val proxy = coverProxyUrl?.trim().orEmpty()
        return if (proxy.isNotEmpty()) resolvePrivateUrl(proxy) else image
    }
}

@Serializable
data class BangumiWatchingResponse(
    val ok: Boolean = false,
    val configured: Boolean = false,
    val items: List<BangumiWatchingItemDto> = emptyList(),
    val error: String? = null,
)

@Serializable
data class StickerItemDto(
    val filename: String = "",
    val tags: List<String> = emptyList(),
    val sizeBytes: Long = 0L,
    val previewUrl: String = "",
)

@Serializable
data class StickersListResponse(
    val items: List<StickerItemDto> = emptyList(),
)

@Serializable
data class UploadStickerRequest(
    val filename: String,
    @SerialName("content_base64") val contentBase64: String,
)

@Serializable
data class UploadStickerResponse(
    val ok: Boolean = false,
    val filename: String = "",
    val tags: List<String> = emptyList(),
    val sizeBytes: Long = 0L,
    val previewUrl: String = "",
    val error: String? = null,
)

// ========== Phase 4: Tab 4 云端 49 项热更新设置、运维动作与审计 DTO ==========

@Serializable
data class AgySettingsDto(
    val provider: String = "agy_cli",
    @SerialName("api_base_url") val apiBaseUrl: String = "",
    @SerialName("api_key_env") val apiKeyEnv: String = "PRIMARY_LLM_API_KEY",
    @SerialName("api_key_configured") val apiKeyConfigured: Boolean = false,
    @SerialName("api_key_masked") val apiKeyMasked: String = "",
    val model: String = "gemini-4-neon-medium",
    @SerialName("diary_model") val diaryModel: String = "gemini-4-neon-medium",
    @SerialName("group_model") val groupModel: String = "gemini-4-hydrogen-medium",
    @SerialName("print_timeout_sec") val printTimeoutSec: Int = 60,
    @SerialName("low_quota_alert_percent") val lowQuotaAlertPercent: Int = 10,
    @SerialName("session_reuse_enabled") val sessionReuseEnabled: Boolean = true,
    @SerialName("max_reuse_gap_minutes") val maxReuseGapMinutes: Int = 360,
    @SerialName("max_reuse_turns") val maxReuseTurns: Int = 25,
)

@Serializable
data class RouterSettingsDto(
    @SerialName("base_url") val baseUrl: String = "https://api.deepseek.com/v1",
    val model: String = "deepseek-chat",
    @SerialName("timeout_ms") val timeoutMs: Int = 12000,
    @SerialName("api_key_env") val apiKeyEnv: String = "DEEPSEEK_API_KEY",
    @SerialName("api_key_configured") val apiKeyConfigured: Boolean = false,
    @SerialName("api_key_masked") val apiKeyMasked: String = "",
)

@Serializable
data class VisionSettingsDto(
    val enabled: Boolean = true,
    @SerialName("base_url") val baseUrl: String = "https://api.siliconflow.cn/v1",
    val model: String = "Qwen/Qwen3-VL-8B-Instruct",
    @SerialName("timeout_ms") val timeoutMs: Int = 15000,
    @SerialName("api_key_env") val apiKeyEnv: String = "VISION_API_KEY",
    @SerialName("api_key_configured") val apiKeyConfigured: Boolean = false,
    @SerialName("api_key_masked") val apiKeyMasked: String = "",
)

@Serializable
data class AlertsSettingsDto(@SerialName("edge_offline_minutes") val edgeOfflineMinutes: Int = 5)

@Serializable
data class PostcheckSettingsDto(@SerialName("forbid_haruki_in_private") val forbidHarukiInPrivate: Boolean = true)

@Serializable
data class PersonaSettingsDto(
    @SerialName("custom_nickname") val customNickname: String = "",
    @SerialName("private_extra_prompt") val privateExtraPrompt: String = "",
    @SerialName("group_extra_prompt") val groupExtraPrompt: String = "",
    @SerialName("evolution_enabled") val evolutionEnabled: Boolean = true,
    @SerialName("evolution_mode") val evolutionMode: String = "auto",
)

@Serializable
data class OwnerToolsSettingsDto(
    @SerialName("web_search_enabled") val webSearchEnabled: Boolean = true,
    @SerialName("reminders_enabled") val remindersEnabled: Boolean = true,
    @SerialName("url_reader_enabled") val urlReaderEnabled: Boolean = true,
    @SerialName("bangumi_enabled") val bangumiEnabled: Boolean = true,
)

@Serializable
data class DebounceSettingsDto(
    @SerialName("window_ms") val windowMs: Int = 4000,
    @SerialName("max_wait_ms") val maxWaitMs: Int = 12000,
)

@Serializable
data class DeliverySettingsDto(
    @SerialName("split_enabled") val splitEnabled: Boolean = true,
    @SerialName("delay_scale") val delayScale: Double = 1.0,
    @SerialName("qq_face_enabled") val qqFaceEnabled: Boolean = true,
)

@Serializable
data class StickersSettingsDto(
    val enabled: Boolean = true,
    val probability: Double = 0.2,
)

@Serializable
data class NightmareSettingsDto(
    @SerialName("prob_rel0") val probRel0: Double = 0.05,
    @SerialName("prob_rel1") val probRel1: Double = 0.15,
    @SerialName("prob_rel2") val probRel2: Double = 0.60,
)

@Serializable
data class PromptSettingsDto(
    @SerialName("max_tokens") val maxTokens: Int = 8000,
    @SerialName("recent_window_turns") val recentWindowTurns: Int = 12,
)

@Serializable
data class StickySettingsDto(@SerialName("default_turns") val defaultTurns: Int = 5)

@Serializable
data class RetrievalSettingsDto(
    @SerialName("lorebook_budget_tokens") val lorebookBudgetTokens: Int = 450,
    @SerialName("scene_top_k") val sceneTopK: Int = 2,
    @SerialName("vector_enabled") val vectorEnabled: Boolean = true,
)

@Serializable
data class DiarySettingsDto(
    @SerialName("auto_goodnight_enabled") val autoGoodnightEnabled: Boolean = true,
    @SerialName("fallback_hour_cst") val fallbackHourCst: Int = 4,
    @SerialName("min_turns_to_write") val minTurnsToWrite: Int = 3,
    @SerialName("min_turns_to_append") val minTurnsToAppend: Int = 4,
    @SerialName("include_setsuna_note") val includeSetsunaNote: Boolean = true,
)

@Serializable
data class Phase4SettingsDto(
    val enabled: Boolean = false,
    @SerialName("whitelist_groups") val whitelistGroups: List<String> = emptyList(),
    @SerialName("group_daily_agy_limit") val groupDailyAgyLimit: Int = 50,
    @SerialName("wake_prefixes") val wakePrefixes: List<String> = listOf("/rp ", "#雪菜 "),
    @SerialName("group_qa_enabled") val groupQaEnabled: Boolean = true,
    @SerialName("group_stickers_enabled") val groupStickersEnabled: Boolean = true,
    @SerialName("group_nightmare_enabled") val groupNightmareEnabled: Boolean = false,
    @SerialName("group_rp_cooldown_sec") val groupRpCooldownSec: Int = 8,
    @SerialName("group_qa_cooldown_sec") val groupQaCooldownSec: Int = 15,
    @SerialName("group_context_messages") val groupContextMessages: Int = 20,
)

@Serializable
data class CloudSettingsDto(
    val agy: AgySettingsDto = AgySettingsDto(),
    val router: RouterSettingsDto = RouterSettingsDto(),
    val vision: VisionSettingsDto = VisionSettingsDto(),
    val alerts: AlertsSettingsDto = AlertsSettingsDto(),
    val postcheck: PostcheckSettingsDto = PostcheckSettingsDto(),
    val persona: PersonaSettingsDto = PersonaSettingsDto(),
    @SerialName("owner_tools") val ownerTools: OwnerToolsSettingsDto = OwnerToolsSettingsDto(),
    val debounce: DebounceSettingsDto = DebounceSettingsDto(),
    val delivery: DeliverySettingsDto = DeliverySettingsDto(),
    val stickers: StickersSettingsDto = StickersSettingsDto(),
    val nightmare: NightmareSettingsDto = NightmareSettingsDto(),
    val prompt: PromptSettingsDto = PromptSettingsDto(),
    val sticky: StickySettingsDto = StickySettingsDto(),
    val retrieval: RetrievalSettingsDto = RetrievalSettingsDto(),
    val diary: DiarySettingsDto = DiarySettingsDto(),
    val phase4: Phase4SettingsDto = Phase4SettingsDto(),
)

@Serializable
data class CloudSettingsResponse(
    val ok: Boolean = true,
    val settings: CloudSettingsDto = CloudSettingsDto(),
    val ignoredKeys: List<String> = emptyList(),
)

@Serializable
data class AgyUsageQuotaItemDto(
    val modelGroup: String = "",
    val windowLabel: String = "",
    val remainingPercent: Double = 0.0,
    val resetAtUtc: String? = null,
    val resetAtBeijing: String? = null,
    val resetCountdown: String? = null,
)

@Serializable
data class GroupDailyAgyDto(
    val used: Int = 0,
    val limit: Int = 50,
    val logicDate: String = "",
)

@Serializable
data class AgyUsageResponse(
    val ok: Boolean = false,
    val remainingPercent: Double? = null,
    val lowQuotaWarning: String? = null,
    val quotas: List<AgyUsageQuotaItemDto> = emptyList(),
    val rawOutput: String = "",
    val groupDailyAgy: GroupDailyAgyDto? = null,
)

@Serializable
data class ResetSessionResponse(
    val ok: Boolean = false,
    val compressed: Boolean = false,
    val archivedCount: Int = 0,
    val sessionReset: Boolean = false,
)

@Serializable
data class BackupNowResponse(
    val ok: Boolean = false,
    val stdout: String = "",
    val stderr: String = "",
    val error: String? = null,
)

@Serializable
data class AuditTokensDto(
    @SerialName("total_full") val totalFull: Int = 0,
    @SerialName("total_delta") val totalDelta: Int = 0,
)

@Serializable
data class AuditAgyDto(
    val model: String = "",
    @SerialName("used_resume") val usedResume: Boolean = false,
    @SerialName("duration_ms") val durationMs: Int = 0,
    @SerialName("used_fallback") val usedFallback: Boolean = false,
)

@Serializable
data class AuditPayloadDto(
    val tokens: AuditTokensDto? = null,
    val agy: AuditAgyDto? = null,
    @SerialName("haruki_rewrite") val harukiRewrite: Boolean = false,
)

@Serializable
data class AuditLogItemDto(
    @SerialName("log_id") val logId: Long = 0L,
    val scope: String = "",
    @SerialName("turn_id") val turnId: Long? = null,
    @SerialName("created_at") val createdAt: String = "",
    val createdAtBeijing: String = "",
    val payload: AuditPayloadDto? = null,
)

@Serializable
data class AuditLogsResponse(
    val items: List<AuditLogItemDto> = emptyList(),
)

// ========== v1.0.1: 动态 agy 模型列表 & 自定义 OpenAI 兼容 API DTO ==========

@Serializable
data class AgyModelItemDto(
    val id: String = "",
    val label: String = "",
) {
    val displayTitle: String get() = label.ifBlank { id }
}

@Serializable
data class AgyModelsResponse(
    val ok: Boolean = false,
    val provider: String = "agy_cli",
    val models: List<AgyModelItemDto> = emptyList(),
    val cached: Boolean = false,
    val fallback: Boolean = false,
    @SerialName("fetched_at") val fetchedAt: String = "",
)

@Serializable
data class AgySettingsPatchDto(
    val provider: String,
    @SerialName("api_base_url") val apiBaseUrl: String,
    @SerialName("api_key") val apiKey: String? = null,
    val model: String,
    @SerialName("diary_model") val diaryModel: String,
    @SerialName("group_model") val groupModel: String,
    @SerialName("print_timeout_sec") val printTimeoutSec: Int,
    @SerialName("low_quota_alert_percent") val lowQuotaAlertPercent: Int,
    @SerialName("session_reuse_enabled") val sessionReuseEnabled: Boolean,
    @SerialName("max_reuse_gap_minutes") val maxReuseGapMinutes: Int,
    @SerialName("max_reuse_turns") val maxReuseTurns: Int,
)

@Serializable
data class RouterSettingsPatchDto(
    @SerialName("base_url") val baseUrl: String,
    val model: String,
    @SerialName("timeout_ms") val timeoutMs: Int,
    @SerialName("api_key") val apiKey: String? = null,
)

@Serializable
data class VisionSettingsPatchDto(
    val enabled: Boolean,
    @SerialName("base_url") val baseUrl: String,
    val model: String,
    @SerialName("timeout_ms") val timeoutMs: Int,
    @SerialName("api_key") val apiKey: String? = null,
)

@Serializable
data class CloudSettingsUpdateRequest(
    val agy: AgySettingsPatchDto,
    val router: RouterSettingsPatchDto,
    val vision: VisionSettingsPatchDto,
    val alerts: AlertsSettingsDto,
    val postcheck: PostcheckSettingsDto,
    val persona: PersonaSettingsDto,
    @SerialName("owner_tools") val ownerTools: OwnerToolsSettingsDto,
    val debounce: DebounceSettingsDto,
    val delivery: DeliverySettingsDto,
    val stickers: StickersSettingsDto,
    val nightmare: NightmareSettingsDto,
    val prompt: PromptSettingsDto,
    val sticky: StickySettingsDto,
    val retrieval: RetrievalSettingsDto,
    val diary: DiarySettingsDto,
    val phase4: Phase4SettingsDto,
) {
    fun encodeToPatchJson(): String = patchJson.encodeToString(this)

    companion object {
        @OptIn(ExperimentalSerializationApi::class)
        val patchJson: Json = Json {
            encodeDefaults = true
            explicitNulls = false
            ignoreUnknownKeys = true
        }

        /**
         * 构造 `PUT /api/v1/settings` 补丁：
         * - 绝不发送只读脱敏字段（`api_key_env` / `api_key_configured` / `api_key_masked`）；
         * - `primaryApiKey` / `routerApiKey` / `visionApiKey` 为空或纯空白时置 null 并在序列化时彻底省略 `api_key` 字段，防止误覆写服务端已有 Key。
         */
        fun fromDraft(
            draft: CloudSettingsDto,
            routerApiKey: String? = null,
            visionApiKey: String? = null,
            primaryApiKey: String? = null,
        ): CloudSettingsUpdateRequest {
            val cleanPrimaryKey = primaryApiKey?.trim()?.takeIf { it.isNotEmpty() }
            val cleanRouterKey = routerApiKey?.trim()?.takeIf { it.isNotEmpty() }
            val cleanVisionKey = visionApiKey?.trim()?.takeIf { it.isNotEmpty() }
            return CloudSettingsUpdateRequest(
                agy = AgySettingsPatchDto(
                    provider = if (draft.agy.provider == "openai_compat") "openai_compat" else "agy_cli",
                    apiBaseUrl = draft.agy.apiBaseUrl.trim(),
                    apiKey = cleanPrimaryKey,
                    model = draft.agy.model.trim(),
                    diaryModel = draft.agy.diaryModel.trim(),
                    groupModel = draft.agy.groupModel.trim(),
                    printTimeoutSec = draft.agy.printTimeoutSec,
                    lowQuotaAlertPercent = draft.agy.lowQuotaAlertPercent,
                    sessionReuseEnabled = draft.agy.sessionReuseEnabled,
                    maxReuseGapMinutes = draft.agy.maxReuseGapMinutes,
                    maxReuseTurns = draft.agy.maxReuseTurns,
                ),
                router = RouterSettingsPatchDto(
                    baseUrl = draft.router.baseUrl.trim(),
                    model = draft.router.model.trim(),
                    timeoutMs = draft.router.timeoutMs,
                    apiKey = cleanRouterKey,
                ),
                vision = VisionSettingsPatchDto(
                    enabled = draft.vision.enabled,
                    baseUrl = draft.vision.baseUrl.trim(),
                    model = draft.vision.model.trim(),
                    timeoutMs = draft.vision.timeoutMs,
                    apiKey = cleanVisionKey,
                ),
                alerts = draft.alerts,
                postcheck = draft.postcheck,
                persona = draft.persona,
                ownerTools = draft.ownerTools,
                debounce = draft.debounce,
                delivery = draft.delivery,
                stickers = draft.stickers,
                nightmare = draft.nightmare,
                prompt = draft.prompt,
                sticky = draft.sticky,
                retrieval = draft.retrieval,
                diary = draft.diary,
                phase4 = draft.phase4,
            )
        }
    }
}

@Serializable
data class CustomApiTestRequest(
    val target: String,
    @SerialName("base_url") val baseUrl: String? = null,
    val model: String? = null,
    @SerialName("api_key") val apiKey: String? = null,
) {
    fun encodeToJson(): String = CloudSettingsUpdateRequest.patchJson.encodeToString(this)
}

@Serializable
data class CustomApiTestResponse(
    val ok: Boolean = false,
    val status: Int = 0,
    @SerialName("latency_ms") val latencyMs: Int = 0,
    @SerialName("model_used") val modelUsed: String = "",
    @SerialName("reply_preview") val replyPreview: String = "",
    val error: String? = null,
)

// ========== v1.0.3: 全链路提示词透视（Prompt Inspector）DTO ==========

@Serializable
data class PromptTraceSummaryDto(
    @SerialName("trace_id") val traceId: Long = 0L,
    @SerialName("created_at") val createdAt: String = "",
    val createdAtBeijing: String = "",
    val channel: String = "primary",
    @SerialName("task_type") val taskType: String = "",
    val scope: String = "",
    val model: String = "",
    @SerialName("system_chars") val systemChars: Int = 0,
    @SerialName("user_chars") val userChars: Int = 0,
    @SerialName("response_chars") val responseChars: Int = 0,
    @SerialName("prompt_preview") val promptPreview: String = "",
    @SerialName("duration_ms") val durationMs: Int = 0,
    val ok: Int = 1,
    @SerialName("error_text") val errorText: String = "",
) {
    val isOk: Boolean get() = ok != 0
}

@Serializable
data class PromptTracesListResponse(
    val ok: Boolean = false,
    val items: List<PromptTraceSummaryDto> = emptyList(),
    @SerialName("has_more") val hasMore: Boolean = false,
)

@Serializable
data class PromptTraceDetailDto(
    @SerialName("trace_id") val traceId: Long = 0L,
    @SerialName("created_at") val createdAt: String = "",
    val createdAtBeijing: String = "",
    val channel: String = "primary",
    @SerialName("task_type") val taskType: String = "",
    val scope: String = "",
    val model: String = "",
    @SerialName("system_prompt") val systemPrompt: String = "",
    @SerialName("user_prompt") val userPrompt: String = "",
    @SerialName("response_text") val responseText: String = "",
    @SerialName("duration_ms") val durationMs: Int = 0,
    val ok: Int = 1,
    @SerialName("error_text") val errorText: String = "",
) {
    val isOk: Boolean get() = ok != 0
}

@Serializable
data class PromptTraceDetailResponse(
    val ok: Boolean = false,
    val trace: PromptTraceDetailDto? = null,
    val error: String? = null,
)

@Serializable
data class PromptTemplateDto(
    val id: String = "",
    val channel: String = "primary",
    val title: String = "",
    val description: String = "",
    val content: String = "",
)

@Serializable
data class PromptTemplatesResponse(
    val ok: Boolean = false,
    val items: List<PromptTemplateDto> = emptyList(),
)

object PromptInspectorLabels {
    private val BEIJING_ZONE = java.time.ZoneId.of("Asia/Shanghai")
    private val FMT_FULL = java.time.format.DateTimeFormatter.ofPattern("MM-dd HH:mm:ss")

    fun channelName(channel: String): String = when (channel.lowercase()) {
        "primary" -> "主大脑"
        "router" -> "副手"
        "vision" -> "识图"
        "all" -> "全部"
        else -> channel
    }

    fun taskTypeName(taskType: String): String = when (taskType.lowercase()) {
        "private_rp_full" -> "私聊全量"
        "private_rp_delta" -> "私聊增量"
        "group_rp" -> "群聊 RP"
        "router_intent" -> "意图路由"
        "vision_caption" -> "图片识别"
        "diary_v1" -> "日记初稿 V1"
        "diary_setsuna_note" -> "雪菜小记 V2"
        "memory_compress" -> "记忆压卡"
        "profile_consolidate" -> "画像整理"
        "group_memory" -> "群记忆"
        "qa" -> "考据问答"
        "url_summary" -> "网页摘要"
        "reminder_fire" -> "定时提醒"
        "fallback" -> "故障兜底"
        "name_rewrite" -> "称呼改写"
        else -> taskType.ifBlank { "未知任务" }
    }

    fun formatBeijingTime(createdAtIso: String, fallbackBeijing: String = ""): String {
        val parsed = runCatching {
            java.time.Instant.parse(createdAtIso).atZone(BEIJING_ZONE).format(FMT_FULL)
        }.getOrNull()
        if (!parsed.isNullOrBlank()) return parsed
        return fallbackBeijing.ifBlank { createdAtIso }
    }
}

// ========== v1.0.4: 相处默契自进化（Persona Evolution）DTO ==========

@Serializable
data class PersonaEvolutionNoteDto(
    @SerialName("note_id") val noteId: Long = 0L,
    val category: String = "语气默契",
    val content: String = "",
    val status: String = "active",
    val pinned: Int = 0,
    val confidence: Double = 0.0,
    @SerialName("created_at") val createdAt: String = "",
    @SerialName("updated_at") val updatedAt: String = "",
) {
    val isPinned: Boolean get() = pinned != 0
    val isPending: Boolean get() = status.equals("pending", ignoreCase = true)
}

@Serializable
data class PersonaEvolutionResponse(
    val ok: Boolean = false,
    val enabled: Boolean = true,
    val mode: String = "auto",
    @SerialName("max_active") val maxActive: Int = 15,
    @SerialName("last_evolved_at") val lastEvolvedAt: String? = null,
    val items: List<PersonaEvolutionNoteDto> = emptyList(),
    val error: String? = null,
)

@Serializable
data class PersonaEvolutionRunResponse(
    val ok: Boolean = false,
    val evolved: Boolean = false,
    val skipped: Boolean = false,
    val reason: String? = null,
    @SerialName("max_active") val maxActive: Int? = null,
    @SerialName("added_count") val addedCount: Int = 0,
    @SerialName("updated_count") val updatedCount: Int = 0,
    @SerialName("pending_count") val pendingCount: Int = 0,
    val message: String? = null,
    val error: String? = null,
)

@Serializable
data class CreatePersonaEvolutionRequest(
    val category: String,
    val content: String,
    val pinned: Int = 0,
    val status: String = "active",
)

@Serializable
data class UpdatePersonaEvolutionRequest(
    val category: String? = null,
    val content: String? = null,
    val pinned: Int? = null,
    val status: String? = null,
)
