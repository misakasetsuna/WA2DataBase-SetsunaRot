package com.yukisai.app.ui.memory

import android.content.Context
import android.net.Uri
import android.util.Base64
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.yukisai.app.data.BangumiWatchingItemDto
import com.yukisai.app.data.BangumiWatchingResponse
import com.yukisai.app.data.LocalCacheStore
import com.yukisai.app.data.MemoryCardDto
import com.yukisai.app.data.MemoryOverviewResponse
import com.yukisai.app.data.NetworkClient
import com.yukisai.app.data.PersonaEvolutionNoteDto
import com.yukisai.app.data.PersonaEvolutionResponse
import com.yukisai.app.data.ProfileFactDto
import com.yukisai.app.data.ReminderDto
import com.yukisai.app.data.RemindersListResponse
import com.yukisai.app.data.StickerItemDto
import com.yukisai.app.data.StickersListResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

enum class MemorySubTab(val label: String) {
    FACTS("画像"),
    CARDS("记忆卡"),
    REMINDERS("提醒"),
    BANGUMI("追番"),
    STICKERS("表情包"),
    EVOLUTION("默契"),
}

data class MemoryUiState(
    val activeSubTab: MemorySubTab = MemorySubTab.FACTS,
    val facts: List<ProfileFactDto> = emptyList(),
    val cards: List<MemoryCardDto> = emptyList(),
    val reminders: List<ReminderDto> = emptyList(),
    val bangumiConfigured: Boolean = true,
    val bangumiItems: List<BangumiWatchingItemDto> = emptyList(),
    val stickers: List<StickerItemDto> = emptyList(),
    val evolutionEnabled: Boolean = true,
    val evolutionMode: String = "auto",
    val maxActiveEvolution: Int = 15,
    val evolutionLastAt: String? = null,
    val evolutionNotes: List<PersonaEvolutionNoteDto> = emptyList(),
    val isRunningEvolution: Boolean = false,
    val isLoading: Boolean = false,
    val isMutating: Boolean = false,
    val bannerMessage: String? = null,
    val errorMessage: String? = null,
)

class MemoryViewModel(
    private val context: Context,
    private val networkClient: NetworkClient,
    private val cacheStore: LocalCacheStore? = null,
) : ViewModel() {

    private val _uiState = MutableStateFlow(MemoryUiState())
    val uiState: StateFlow<MemoryUiState> = _uiState.asStateFlow()

    private val loadedTabs = mutableSetOf<MemorySubTab>()

    init {
        hydrateFromCache()
    }

    private fun hydrateFromCache() {
        val store = cacheStore ?: return
        val mem = store.read(LocalCacheStore.KEY_MEMORY, MemoryOverviewResponse.serializer())
        val rem = store.read(LocalCacheStore.KEY_REMINDERS, RemindersListResponse.serializer())
        val bgm = store.read(LocalCacheStore.KEY_BANGUMI_WATCHING, BangumiWatchingResponse.serializer())
        val stk = store.read(LocalCacheStore.KEY_STICKERS, StickersListResponse.serializer())
        val evo = store.read(LocalCacheStore.KEY_PERSONA_EVOLUTION, PersonaEvolutionResponse.serializer())
        if (mem != null || rem != null || bgm != null || stk != null || evo != null) {
            _uiState.update { cur ->
                cur.copy(
                    facts = mem?.facts ?: cur.facts,
                    cards = mem?.cards?.sortedByDescending { c -> c.logicDate } ?: cur.cards,
                    reminders = rem?.items ?: cur.reminders,
                    bangumiConfigured = bgm?.configured ?: cur.bangumiConfigured,
                    bangumiItems = bgm?.items ?: cur.bangumiItems,
                    stickers = stk?.items ?: cur.stickers,
                    evolutionEnabled = evo?.enabled ?: cur.evolutionEnabled,
                    evolutionMode = evo?.mode ?: cur.evolutionMode,
                    maxActiveEvolution = evo?.maxActive?.takeIf { it > 0 } ?: cur.maxActiveEvolution,
                    evolutionLastAt = evo?.lastEvolvedAt ?: cur.evolutionLastAt,
                    evolutionNotes = evo?.items ?: cur.evolutionNotes,
                )
            }
        }
    }

    fun resolveMediaUrl(rawUrl: String): String = networkClient.resolveMediaUrl(rawUrl)

    fun selectSubTab(tab: MemorySubTab) {
        _uiState.update { it.copy(activeSubTab = tab, errorMessage = null) }
        if (tab !in loadedTabs) {
            refreshTab(tab)
        }
    }

    fun ensureCurrentLoaded() {
        val tab = _uiState.value.activeSubTab
        if (tab !in loadedTabs) {
            refreshTab(tab)
        }
    }

    fun refreshCurrentTab() {
        refreshTab(_uiState.value.activeSubTab)
    }

    fun refreshTab(tab: MemorySubTab) {
        viewModelScope.launch {
            val cur = _uiState.value
            val hasCachedForTab = when (tab) {
                MemorySubTab.FACTS -> cur.facts.isNotEmpty()
                MemorySubTab.CARDS -> cur.cards.isNotEmpty()
                MemorySubTab.REMINDERS -> cur.reminders.isNotEmpty()
                MemorySubTab.BANGUMI -> cur.bangumiItems.isNotEmpty()
                MemorySubTab.STICKERS -> cur.stickers.isNotEmpty()
                MemorySubTab.EVOLUTION -> cur.evolutionNotes.isNotEmpty() || !cur.evolutionLastAt.isNullOrBlank()
            }
            _uiState.update { it.copy(isLoading = !hasCachedForTab, errorMessage = null) }
            when (tab) {
                MemorySubTab.FACTS, MemorySubTab.CARDS -> {
                    val res = networkClient.getMemoryOverview()
                    res.onSuccess { data ->
                        withContext(Dispatchers.IO) {
                            cacheStore?.write(LocalCacheStore.KEY_MEMORY, data, MemoryOverviewResponse.serializer())
                        }
                        loadedTabs += MemorySubTab.FACTS
                        loadedTabs += MemorySubTab.CARDS
                        _uiState.update {
                            it.copy(
                                facts = data.facts,
                                cards = data.cards.sortedByDescending { c -> c.logicDate },
                                isLoading = false,
                            )
                        }
                    }.onFailure { err ->
                        _uiState.update {
                            it.copy(
                                isLoading = false,
                                errorMessage = if (hasCachedForTab) {
                                    "离线缓存展示中（刷新失败：${err.message ?: "请检查网络"}）"
                                } else {
                                    err.message ?: "加载记忆失败"
                                },
                            )
                        }
                    }
                }

                MemorySubTab.REMINDERS -> {
                    val res = networkClient.getReminders()
                    res.onSuccess { list ->
                        withContext(Dispatchers.IO) {
                            cacheStore?.write(
                                LocalCacheStore.KEY_REMINDERS,
                                RemindersListResponse(items = list),
                                RemindersListResponse.serializer(),
                            )
                        }
                        loadedTabs += MemorySubTab.REMINDERS
                        _uiState.update { it.copy(reminders = list, isLoading = false) }
                    }.onFailure { err ->
                        _uiState.update {
                            it.copy(
                                isLoading = false,
                                errorMessage = if (hasCachedForTab) {
                                    "离线缓存展示中（刷新失败：${err.message ?: "请检查网络"}）"
                                } else {
                                    err.message ?: "加载提醒失败"
                                },
                            )
                        }
                    }
                }

                MemorySubTab.BANGUMI -> {
                    val res = networkClient.getBangumiWatching()
                    res.onSuccess { resp ->
                        withContext(Dispatchers.IO) {
                            cacheStore?.write(
                                LocalCacheStore.KEY_BANGUMI_WATCHING,
                                resp,
                                BangumiWatchingResponse.serializer(),
                            )
                        }
                        loadedTabs += MemorySubTab.BANGUMI
                        _uiState.update {
                            it.copy(
                                bangumiConfigured = resp.configured,
                                bangumiItems = resp.items,
                                isLoading = false,
                            )
                        }
                    }.onFailure { err ->
                        _uiState.update {
                            it.copy(
                                isLoading = false,
                                errorMessage = if (hasCachedForTab) {
                                    "离线缓存展示中（刷新失败：${err.message ?: "请检查网络"}）"
                                } else {
                                    err.message ?: "加载追番失败"
                                },
                            )
                        }
                    }
                }

                MemorySubTab.STICKERS -> {
                    val res = networkClient.getStickers()
                    res.onSuccess { list ->
                        withContext(Dispatchers.IO) {
                            cacheStore?.write(
                                LocalCacheStore.KEY_STICKERS,
                                StickersListResponse(items = list),
                                StickersListResponse.serializer(),
                            )
                        }
                        loadedTabs += MemorySubTab.STICKERS
                        _uiState.update { it.copy(stickers = list, isLoading = false) }
                    }.onFailure { err ->
                        _uiState.update {
                            it.copy(
                                isLoading = false,
                                errorMessage = if (hasCachedForTab) {
                                    "离线缓存展示中（刷新失败：${err.message ?: "请检查网络"}）"
                                } else {
                                    err.message ?: "加载表情包库失败"
                                },
                            )
                        }
                    }
                }

                MemorySubTab.EVOLUTION -> {
                    val res = networkClient.getPersonaEvolution()
                    res.onSuccess { resp ->
                        withContext(Dispatchers.IO) {
                            cacheStore?.write(
                                LocalCacheStore.KEY_PERSONA_EVOLUTION,
                                resp,
                                PersonaEvolutionResponse.serializer(),
                            )
                        }
                        loadedTabs += MemorySubTab.EVOLUTION
                        _uiState.update {
                            it.copy(
                                evolutionEnabled = resp.enabled,
                                evolutionMode = resp.mode.ifBlank { "auto" },
                                maxActiveEvolution = resp.maxActive.takeIf { cap -> cap > 0 } ?: it.maxActiveEvolution,
                                evolutionLastAt = resp.lastEvolvedAt,
                                evolutionNotes = resp.items,
                                isLoading = false,
                            )
                        }
                    }.onFailure { err ->
                        _uiState.update {
                            it.copy(
                                isLoading = false,
                                errorMessage = if (hasCachedForTab) {
                                    "离线缓存展示中（刷新失败：${err.message ?: "请检查网络"}）"
                                } else {
                                    err.message ?: "加载相处默契失败"
                                },
                            )
                        }
                    }
                }
            }
        }
    }

    fun updateFact(factId: Long, category: String, factText: String, weight: Int) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.updateProfileFact(factId, category.trim(), factText.trim(), weight.coerceIn(1, 100))
            res.onSuccess {
                _uiState.update { it.copy(isMutating = false, bannerMessage = "长期画像已更新") }
                refreshTab(MemorySubTab.FACTS)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "更新失败") }
            }
        }
    }

    fun deleteFact(factId: Long) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.deleteProfileFact(factId)
            res.onSuccess {
                _uiState.update { cur ->
                    cur.copy(
                        isMutating = false,
                        facts = cur.facts.filterNot { it.factId == factId },
                        bannerMessage = "已删除该条画像",
                    )
                }
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "删除失败") }
            }
        }
    }

    fun deleteCard(cardId: Long) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.deleteMemoryCard(cardId)
            res.onSuccess {
                _uiState.update { cur ->
                    cur.copy(
                        isMutating = false,
                        cards = cur.cards.filterNot { it.cardId == cardId },
                        bannerMessage = "已删除记忆卡",
                    )
                }
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "删除失败") }
            }
        }
    }

    fun createReminder(content: String, timeExpr: String, onSuccess: () -> Unit) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.createReminder(content.trim(), timeExpr.trim())
            res.onSuccess {
                _uiState.update { it.copy(isMutating = false, bannerMessage = "已新建定时提醒") }
                onSuccess()
                refreshTab(MemorySubTab.REMINDERS)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "创建提醒失败") }
            }
        }
    }

    fun cancelReminder(reminderId: Long) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.cancelReminder(reminderId)
            res.onSuccess {
                _uiState.update { it.copy(isMutating = false, bannerMessage = "已取消该条提醒") }
                refreshTab(MemorySubTab.REMINDERS)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "取消失败") }
            }
        }
    }

    fun uploadSticker(uri: Uri, rawLabelName: String, onSuccess: () -> Unit) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val prep = prepareStickerPayload(context, uri, rawLabelName)
            if (prep.isFailure) {
                _uiState.update {
                    it.copy(
                        isMutating = false,
                        errorMessage = prep.exceptionOrNull()?.message ?: "读取表情包图片失败",
                    )
                }
                return@launch
            }
            val (filename, b64) = prep.getOrThrow()
            val res = networkClient.uploadSticker(filename, b64)
            res.onSuccess {
                _uiState.update { it.copy(isMutating = false, bannerMessage = "已上传表情包：$filename") }
                onSuccess()
                refreshTab(MemorySubTab.STICKERS)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "上传失败") }
            }
        }
    }

    fun deleteSticker(filename: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.deleteSticker(filename)
            res.onSuccess {
                _uiState.update { cur ->
                    cur.copy(
                        isMutating = false,
                        stickers = cur.stickers.filterNot { it.filename == filename },
                        bannerMessage = "已删除表情包：$filename",
                    )
                }
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "删除失败") }
            }
        }
    }

    // ========== v1.0.4: 相处默契自进化（Evolution）操作 ==========

    fun runEvolutionNow() {
        if (_uiState.value.isRunningEvolution) return
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isRunningEvolution = true,
                    errorMessage = null,
                    bannerMessage = "正在复盘近期私聊、提炼相处默契…",
                )
            }
            val res = networkClient.runPersonaEvolution()
            res.onSuccess { runResp ->
                val summary = when {
                    !runResp.message.isNullOrBlank() -> runResp.message
                    runResp.skipped -> "本次未更新默契（${runResp.reason ?: "近期对话量尚不足"}）"
                    runResp.addedCount > 0 || runResp.updatedCount > 0 || runResp.pendingCount > 0 -> {
                        buildString {
                            append("复盘完成：")
                            val parts = mutableListOf<String>()
                            if (runResp.addedCount > 0) parts += "新增 ${runResp.addedCount} 条"
                            if (runResp.updatedCount > 0) parts += "更新 ${runResp.updatedCount} 条"
                            if (runResp.pendingCount > 0) parts += "待审 ${runResp.pendingCount} 条"
                            append(parts.joinToString("，"))
                        }
                    }
                    else -> "默契复盘已完成"
                }
                _uiState.update {
                    it.copy(
                        isRunningEvolution = false,
                        maxActiveEvolution = runResp.maxActive?.takeIf { cap -> cap > 0 } ?: it.maxActiveEvolution,
                        bannerMessage = summary,
                    )
                }
                refreshTab(MemorySubTab.EVOLUTION)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isRunningEvolution = false,
                        errorMessage = err.message ?: "触发复盘失败",
                    )
                }
            }
        }
    }

    fun createEvolutionNote(
        category: String,
        content: String,
        pinned: Boolean,
        onSuccess: () -> Unit,
    ) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.createPersonaEvolutionNote(
                category = category,
                content = content,
                pinned = pinned,
                status = "active",
            )
            res.onSuccess {
                _uiState.update { it.copy(isMutating = false, bannerMessage = "已新增相处默契") }
                onSuccess()
                refreshTab(MemorySubTab.EVOLUTION)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "新增失败") }
            }
        }
    }

    fun approveEvolutionNote(noteId: Long) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.updatePersonaEvolutionNote(
                noteId = noteId,
                status = "active",
            )
            res.onSuccess {
                _uiState.update { it.copy(isMutating = false, bannerMessage = "已采纳该条默契并生效") }
                refreshTab(MemorySubTab.EVOLUTION)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "采纳失败") }
            }
        }
    }

    fun ignoreEvolutionNote(noteId: Long) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.deletePersonaEvolutionNote(noteId)
            res.onSuccess {
                _uiState.update { cur ->
                    cur.copy(
                        isMutating = false,
                        evolutionNotes = cur.evolutionNotes.filterNot { it.noteId == noteId },
                        bannerMessage = "已忽略该条待审建议",
                    )
                }
                refreshTab(MemorySubTab.EVOLUTION)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "操作失败") }
            }
        }
    }

    fun toggleEvolutionPin(note: PersonaEvolutionNoteDto) {
        viewModelScope.launch {
            val nextPinned = !note.isPinned
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.updatePersonaEvolutionNote(
                noteId = note.noteId,
                pinned = nextPinned,
            )
            res.onSuccess {
                _uiState.update {
                    it.copy(
                        isMutating = false,
                        bannerMessage = if (nextPinned) "已置顶保护（防自动覆盖）" else "已取消置顶保护",
                    )
                }
                refreshTab(MemorySubTab.EVOLUTION)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "切换置顶失败") }
            }
        }
    }

    fun updateEvolutionNote(
        noteId: Long,
        category: String,
        content: String,
        pinned: Boolean,
    ) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.updatePersonaEvolutionNote(
                noteId = noteId,
                category = category,
                content = content,
                pinned = pinned,
            )
            res.onSuccess {
                _uiState.update { it.copy(isMutating = false, bannerMessage = "已更新相处默契") }
                refreshTab(MemorySubTab.EVOLUTION)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "更新失败") }
            }
        }
    }

    fun deleteEvolutionNote(noteId: Long) {
        viewModelScope.launch {
            _uiState.update { it.copy(isMutating = true, errorMessage = null) }
            val res = networkClient.deletePersonaEvolutionNote(noteId)
            res.onSuccess {
                _uiState.update { cur ->
                    cur.copy(
                        isMutating = false,
                        evolutionNotes = cur.evolutionNotes.filterNot { it.noteId == noteId },
                        bannerMessage = "已删除该条相处默契",
                    )
                }
                refreshTab(MemorySubTab.EVOLUTION)
            }.onFailure { err ->
                _uiState.update { it.copy(isMutating = false, errorMessage = err.message ?: "删除失败") }
            }
        }
    }

    fun clearBanner() {
        _uiState.update { it.copy(bannerMessage = null, errorMessage = null) }
    }

    companion object {
        private const val MAX_STICKER_BYTES = 5 * 1024 * 1024
        private val BEIJING_ZONE = ZoneId.of("Asia/Shanghai")
        private val REMINDER_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")
        private val ALLOWED_EXTS = setOf(".png", ".jpg", ".jpeg", ".gif", ".webp")

        fun formatBeijingDateTime(isoUtc: String): String {
            return runCatching {
                Instant.parse(isoUtc).atZone(BEIJING_ZONE).format(REMINDER_FMT)
            }.getOrDefault(isoUtc)
        }

        private suspend fun prepareStickerPayload(
            context: Context,
            uri: Uri,
            rawName: String,
        ): Result<Pair<String, String>> = withContext(Dispatchers.IO) {
            runCatching {
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("无法读取图片文件")
                if (bytes.isEmpty() || bytes.size > MAX_STICKER_BYTES) {
                    throw IllegalStateException("表情包文件大小须在 1B – 5MB 之间")
                }
                val mime = (context.contentResolver.getType(uri) ?: "").lowercase()
                val inferredExt = when {
                    mime.contains("png") -> ".png"
                    mime.contains("gif") -> ".gif"
                    mime.contains("webp") -> ".webp"
                    else -> ".jpg"
                }
                var cleaned = rawName.trim()
                    .replace(Regex("[/\\\\\\u0000]"), "_")
                    .replace("..", "_")
                    .replace(Regex("\\s+"), "_")
                if (cleaned.isEmpty()) cleaned = "sticker_${System.currentTimeMillis()}"
                val dotIdx = cleaned.lastIndexOf('.')
                val ext = if (dotIdx > 0) cleaned.substring(dotIdx).lowercase() else ""
                val finalName = if (ext in ALLOWED_EXTS) cleaned else "$cleaned$inferredExt"
                val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                finalName to b64
            }
        }
    }

    class Factory(
        private val context: Context,
        private val networkClient: NetworkClient,
        private val cacheStore: LocalCacheStore? = null,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return MemoryViewModel(context.applicationContext, networkClient, cacheStore) as T
        }
    }
}
