package com.yukisai.app.ui.diary

import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.yukisai.app.data.DiaryAttachment
import com.yukisai.app.data.DiaryEntryItem
import com.yukisai.app.data.DiaryMarkdownCodec
import com.yukisai.app.data.DiaryRepository
import com.yukisai.app.data.DiaryStage
import com.yukisai.app.data.LogicalDateUtils
import com.yukisai.app.data.NetworkClient
import com.yukisai.app.data.SyncProgress
import com.yukisai.app.data.SyncRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit

object DiaryCrossDayGuard {
    private val DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")

    /**
     * 严苛校验云端返回的 `logic_date` 与本地目标日期完全一致，彻底杜绝跨日初稿错位覆盖。
     */
    fun isMatchingDate(cloudLogicDate: String?, targetDate: String): Boolean {
        val cleanTarget = targetDate.trim()
        val cleanCloud = cloudLogicDate?.trim().orEmpty()
        if (!DATE_REGEX.matches(cleanTarget) || !DATE_REGEX.matches(cleanCloud)) return false
        return cleanCloud == cleanTarget
    }

    /**
     * 仅对最近 2 个逻辑日内（含今日）的日记展示「重拉云端初稿」入口，保护历史归档日记不被误覆盖。
     */
    fun canRepullCloudDraft(entryDate: String, todayDate: String, maxDays: Long = 2L): Boolean {
        val entry = runCatching { LocalDate.parse(entryDate.trim()) }.getOrNull() ?: return false
        val today = runCatching { LocalDate.parse(todayDate.trim()) }.getOrNull() ?: return false
        val diff = ChronoUnit.DAYS.between(entry, today)
        return diff in 0L..maxDays
    }
}

object DiaryAutoSavePolicy {
    const val DEBOUNCE_MS: Long = 1500L

    /**
     * 决定是否触发自动保存：
     * - 必须存在尚未落盘的编辑版本（editVersion > savedVersion）；
     * - 已有正文内容，或对应日期文件已存在（避免空白新建日记还没写字就生成空 .md）。
     */
    fun shouldAutoSave(
        editVersion: Long,
        savedVersion: Long,
        bodyText: String,
        hasExistingFile: Boolean,
    ): Boolean {
        if (editVersion <= savedVersion) return false
        return bodyText.isNotBlank() || hasExistingFile
    }
}

enum class DiaryViewMode {
    TIMELINE,
    CALENDAR,
}

data class DiaryUiState(
    val entries: List<DiaryEntryItem> = emptyList(),
    val onThisDayEntries: List<DiaryEntryItem> = emptyList(),
    val isLoading: Boolean = true,
    val searchQuery: String = "",
    val viewMode: DiaryViewMode = DiaryViewMode.TIMELINE,
    val calendarMonth: YearMonth = LogicalDateUtils.logicalYearMonth(),
    val selectedCalendarDate: String = "",
    val syncProgress: SyncProgress = SyncProgress(),
    val syncedPaths: Set<String> = emptySet(),
    val isPullingCloudDraft: Boolean = false,
    val isGeneratingNote: Boolean = false,
    val activeDetailEntry: DiaryEntryItem? = null,
    val statusBanner: String? = null,
)

class DiaryViewModel(
    private val diaryRepository: DiaryRepository,
    private val networkClient: NetworkClient,
    private val syncRepository: SyncRepository,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        DiaryUiState(selectedCalendarDate = diaryRepository.todayDateString()),
    )
    val uiState: StateFlow<DiaryUiState> = _uiState.asStateFlow()
    private val saveMutex = Mutex()

    init {
        reloadEntries()
    }

    fun todayDate(): String = diaryRepository.todayDateString()
    fun currentTime(): String = diaryRepository.currentTimeString()

    fun reloadEntries() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true) }
            val synced = _uiState.value.syncedPaths
            val list = diaryRepository.loadAllEntries(synced)
            val otd = diaryRepository.findOnThisDay(list)
            val activeDate = _uiState.value.activeDetailEntry?.date
            val refreshedActive = activeDate?.let { d -> list.firstOrNull { it.date == d } }
            _uiState.update {
                it.copy(
                    entries = list,
                    onThisDayEntries = otd,
                    isLoading = false,
                    activeDetailEntry = refreshedActive ?: it.activeDetailEntry,
                )
            }
        }
    }

    fun setSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun setViewMode(mode: DiaryViewMode) {
        _uiState.update { it.copy(viewMode = mode) }
    }

    fun shiftCalendarMonth(deltaMonths: Long) {
        _uiState.update { it.copy(calendarMonth = it.calendarMonth.plusMonths(deltaMonths)) }
    }

    fun selectCalendarDate(date: String) {
        _uiState.update { it.copy(selectedCalendarDate = date) }
    }

    fun openEntry(entry: DiaryEntryItem) {
        _uiState.update { it.copy(activeDetailEntry = entry) }
    }

    fun openOrCreateDate(date: String = diaryRepository.todayDateString()) {
        val existing = _uiState.value.entries.firstOrNull { it.date == date }
        if (existing != null) {
            _uiState.update { it.copy(activeDetailEntry = existing) }
            return
        }
        val blank = DiaryEntryItem(
            date = date,
            time = diaryRepository.currentTimeString(),
            mood = "平静",
            stage = DiaryStage.DRAFT,
            hasSetsunaNote = false,
            source = "",
            updatedAt = diaryRepository.currentIsoString(),
            tags = emptyList(),
            userBody = "",
            setsunaNote = "",
            excerpt = "",
            filePath = "",
            relativePath = diaryRepository.relativePathForDate(date),
            attachments = emptyList(),
            firstImagePath = null,
            syncedToCloud = false,
        )
        _uiState.update { it.copy(activeDetailEntry = blank) }
    }

    fun closeDetail() {
        _uiState.update { it.copy(activeDetailEntry = null) }
        reloadEntries()
    }

    fun clearBanner() {
        _uiState.update { it.copy(statusBanner = null) }
    }

    fun showBanner(message: String) {
        _uiState.update { it.copy(statusBanner = message) }
    }

    /**
     * 从云端拉取指定逻辑日的初稿（V1）：
     * - `forceRegenerate == false`：优先 GET `/api/v1/diaries/:targetDate`，缺失时触发 POST `/api/v1/actions/diary-now` 并显式传入 `logic_date`；
     * - `forceRegenerate == true`：强制按 `targetDate` 重新基于当日聊天记录生成并覆盖本地初稿正文（保留既有雪菜小记）；
     * - 写入前强制经由 [DiaryCrossDayGuard.isMatchingDate] 校验 `cloudDiary.logicDate == targetDate`，不匹配立即拦截并拒写磁盘。
     */
    fun pullTodayCloudDraft(
        targetDate: String = diaryRepository.todayDateString(),
        forceRegenerate: Boolean = false,
        clearOldNote: Boolean = false,
        onPulled: ((DiaryEntryItem) -> Unit)? = null,
    ) {
        val cleanTarget = targetDate.trim().ifBlank { diaryRepository.todayDateString() }
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isPullingCloudDraft = true,
                    statusBanner = if (forceRegenerate) {
                        "正在强制重拉 $cleanTarget 云端初稿…"
                    } else {
                        "正在从云端拉取 $cleanTarget 初稿…"
                    },
                )
            }

            val cloudDiary = if (forceRegenerate) {
                val triggered = networkClient.triggerDiaryNow(
                    logicDate = cleanTarget,
                    forceRegenerate = true,
                )
                val res = triggered.getOrNull()
                if (res == null) {
                    _uiState.update {
                        it.copy(
                            isPullingCloudDraft = false,
                            statusBanner = triggered.exceptionOrNull()?.message ?: "重拉云端初稿失败",
                        )
                    }
                    return@launch
                }
                if (res.logicDate.isNotBlank() && !DiaryCrossDayGuard.isMatchingDate(res.logicDate, cleanTarget)) {
                    _uiState.update {
                        it.copy(
                            isPullingCloudDraft = false,
                            statusBanner = "安全拦截：云端返回日期（${res.logicDate}）与目标日期（$cleanTarget）不一致，已阻止跨日覆盖",
                        )
                    }
                    return@launch
                }
                if (res.action == "skipped" && res.diary == null) {
                    _uiState.update {
                        it.copy(
                            isPullingCloudDraft = false,
                            statusBanner = "云端 $cleanTarget 暂无足够聊天记录（${res.reason ?: "skipped"}）",
                        )
                    }
                    return@launch
                }
                res.diary ?: networkClient.getCloudDiary(cleanTarget).getOrNull()
            } else {
                val existingCloud = networkClient.getCloudDiary(cleanTarget)
                existingCloud.getOrNull() ?: run {
                    if (existingCloud.isFailure) {
                        _uiState.update {
                            it.copy(
                                isPullingCloudDraft = false,
                                statusBanner = existingCloud.exceptionOrNull()?.message ?: "拉取云端初稿失败",
                            )
                        }
                        return@launch
                    }
                    val triggered = networkClient.triggerDiaryNow(
                        logicDate = cleanTarget,
                        forceRegenerate = false,
                    )
                    val res = triggered.getOrNull()
                    if (res == null) {
                        _uiState.update {
                            it.copy(
                                isPullingCloudDraft = false,
                                statusBanner = triggered.exceptionOrNull()?.message ?: "触发云端初稿失败",
                            )
                        }
                        return@launch
                    }
                    if (res.logicDate.isNotBlank() && !DiaryCrossDayGuard.isMatchingDate(res.logicDate, cleanTarget)) {
                        _uiState.update {
                            it.copy(
                                isPullingCloudDraft = false,
                                statusBanner = "安全拦截：云端返回日期（${res.logicDate}）与目标日期（$cleanTarget）不一致，已阻止跨日覆盖",
                            )
                        }
                        return@launch
                    }
                    if (res.action == "skipped" && res.diary == null) {
                        _uiState.update {
                            it.copy(
                                isPullingCloudDraft = false,
                                statusBanner = "云端 $cleanTarget 暂无足够聊天记录（${res.reason ?: "skipped"}），可直接手写",
                            )
                        }
                        return@launch
                    }
                    res.diary ?: networkClient.getCloudDiary(cleanTarget).getOrNull()
                }
            }

            if (cloudDiary == null) {
                _uiState.update {
                    it.copy(isPullingCloudDraft = false, statusBanner = "未获取到 $cleanTarget 云端初稿")
                }
                return@launch
            }

            // 跨日终极防线：核对返回 DTO 的 logic_date 必须严格等于目标日期
            if (!DiaryCrossDayGuard.isMatchingDate(cloudDiary.logicDate, cleanTarget)) {
                _uiState.update {
                    it.copy(
                        isPullingCloudDraft = false,
                        statusBanner = "安全拦截：云端返回日期（${cloudDiary.logicDate.ifBlank { "未知" }}）与目标日期（$cleanTarget）不一致，已阻止跨日覆盖",
                    )
                }
                return@launch
            }

            val parsedFromMd = if (cloudDiary.contentMd.isNotBlank()) {
                DiaryMarkdownCodec.parse(cloudDiary.contentMd, cleanTarget)
            } else {
                null
            }
            val bodyText = cloudDiary.pureUserText.ifBlank {
                parsedFromMd?.userBody ?: cloudDiary.draftV1Md
            }.trim()
            val noteText = cloudDiary.setsunaNote.ifBlank { parsedFromMd?.setsunaNote.orEmpty() }.trim()
            val stage = if (noteText.isNotBlank()) DiaryStage.FINALIZED else DiaryStage.fromWire(cloudDiary.stage)

            // 合并策略：forceRegenerate 时用最新云端正文直接覆写；常规拉取仅在本地为空时填入，避免误覆盖手写内容
            val local = diaryRepository.loadEntry(cleanTarget)
            val mergedBody = if (forceRegenerate) {
                bodyText
            } else if (local != null && local.userBody.isNotBlank()) {
                local.userBody
            } else {
                bodyText
            }
            val shouldClearNote = forceRegenerate && clearOldNote
            val mergedNote = if (shouldClearNote) {
                ""
            } else {
                local?.setsunaNote?.ifBlank { noteText } ?: noteText
            }
            val finalStage = when {
                shouldClearNote -> DiaryStage.DRAFT
                mergedNote.isNotBlank() -> DiaryStage.FINALIZED
                else -> stage
            }

            val saved = saveMutex.withLock {
                diaryRepository.saveEntry(
                    date = cleanTarget,
                    time = local?.time?.ifBlank { diaryRepository.currentTimeString() }
                        ?: diaryRepository.currentTimeString(),
                    mood = if (forceRegenerate && cloudDiary.moodTag.isNotBlank()) {
                        cloudDiary.moodTag
                    } else {
                        local?.mood?.ifBlank { cloudDiary.moodTag.ifBlank { "平静" } }
                            ?: cloudDiary.moodTag.ifBlank { "平静" }
                    },
                    stage = finalStage,
                    userBody = mergedBody,
                    setsunaNote = mergedNote,
                    source = local?.source.orEmpty(),
                    tags = local?.tags.orEmpty(),
                )
            }
            reloadEntries()
            _uiState.update {
                it.copy(
                    isPullingCloudDraft = false,
                    activeDetailEntry = saved,
                    statusBanner = when {
                        shouldClearNote -> "已重拉 $cleanTarget 云端初稿并清空旧小记，可编辑后重新生成"
                        forceRegenerate -> "已重新拉取 $cleanTarget 云端初稿"
                        else -> "已拉取 $cleanTarget 云端日记${if (finalStage == DiaryStage.DRAFT) "初稿（V1）" else ""}"
                    },
                )
            }
            onPulled?.invoke(saved)
        }
    }

    /**
     * 单篇日记彻底删除（本地优先 + 异步尽力清理云端日记记录与同步副本，离线不阻塞）。
     */
    fun deleteDiary(
        date: String,
        onDeleted: () -> Unit = {},
    ) {
        val cleanDate = date.trim()
        viewModelScope.launch {
            val (_, deletedSyncRelPaths) = saveMutex.withLock {
                diaryRepository.deleteEntry(cleanDate)
            }
            _uiState.update { cur ->
                val remaining = cur.entries.filterNot { it.date == cleanDate }
                cur.copy(
                    entries = remaining,
                    onThisDayEntries = diaryRepository.findOnThisDay(remaining),
                    activeDetailEntry = if (cur.activeDetailEntry?.date == cleanDate) null else cur.activeDetailEntry,
                    statusBanner = "已删除 $cleanDate 日记",
                )
            }
            onDeleted()
            reloadEntries()

            // 后台尽力同步清理云端日记与同步文件（保留原始聊天记录），离线静默忽略
            viewModelScope.launch {
                runCatching { networkClient.deleteCloudDiary(cleanDate) }
                val pathsToClean = if (deletedSyncRelPaths.isNotEmpty()) {
                    deletedSyncRelPaths
                } else {
                    listOf(diaryRepository.relativePathForDate(cleanDate))
                }
                pathsToClean.forEach { rel ->
                    runCatching { networkClient.deleteSyncFile(rel) }
                }
            }
        }
    }

    fun saveDiary(
        date: String,
        time: String,
        mood: String,
        stage: DiaryStage,
        userBody: String,
        setsunaNote: String,
        source: String,
        tags: List<String>,
        silentAutoSave: Boolean = false,
        onSaved: (DiaryEntryItem) -> Unit = {},
    ) {
        viewModelScope.launch {
            val saved = saveMutex.withLock {
                diaryRepository.saveEntry(
                    date = date,
                    time = time,
                    mood = mood,
                    stage = stage,
                    userBody = userBody,
                    setsunaNote = setsunaNote,
                    source = source,
                    tags = tags,
                )
            }
            _uiState.update { cur ->
                val updatedList = cur.entries
                    .filterNot { it.date == saved.date }
                    .plus(saved)
                    .sortedByDescending { it.date }
                val nextActive = if (cur.activeDetailEntry?.date == saved.date) saved else cur.activeDetailEntry
                cur.copy(
                    entries = updatedList,
                    onThisDayEntries = diaryRepository.findOnThisDay(updatedList),
                    activeDetailEntry = nextActive,
                )
            }
            if (!silentAutoSave) {
                reloadEntries()
            }
            onSaved(saved)
        }
    }

    fun changeDiaryDateTime(
        oldDate: String,
        newDate: String,
        newTime: String,
        mood: String,
        stage: DiaryStage,
        userBody: String,
        setsunaNote: String,
        source: String,
        tags: List<String>,
        onResult: (Result<DiaryEntryItem>) -> Unit,
    ) {
        viewModelScope.launch {
            val res = diaryRepository.moveEntryDate(
                oldDate = oldDate,
                newDate = newDate,
                newTime = newTime,
                mood = mood,
                stage = stage,
                userBody = userBody,
                setsunaNote = setsunaNote,
                source = source,
                tags = tags,
            )
            res.onSuccess { moved ->
                _uiState.update {
                    it.copy(
                        activeDetailEntry = moved,
                        statusBanner = if (oldDate != newDate) "已迁移至 $newDate（含附件目录）" else "时间已更新为 $newTime",
                    )
                }
                reloadEntries()
            }.onFailure { err ->
                _uiState.update { it.copy(statusBanner = err.message ?: "日期迁移失败") }
            }
            onResult(res)
        }
    }

    fun importAttachment(
        date: String,
        uri: Uri,
        onImported: (DiaryAttachment, String) -> Unit,
    ) {
        viewModelScope.launch {
            val res = diaryRepository.importAttachmentFromUri(date, uri)
            res.onSuccess { (att, mdLink) ->
                onImported(att, mdLink)
            }.onFailure { err ->
                _uiState.update { it.copy(statusBanner = "导入附件失败：${err.message}") }
            }
        }
    }

    /**
     * 物理删除本地附件文件，并在已配置云端同步时异步尝试清理中转站副本。
     */
    fun deleteAttachment(date: String, relPath: String) {
        viewModelScope.launch {
            diaryRepository.deleteAttachmentFile(date, relPath)
            val parts = date.split("-")
            if (parts.size == 3 && relPath.startsWith("assets/")) {
                val syncRelPath = "${parts[0]}/${parts[1]}/$relPath"
                runCatching { networkClient.deleteSyncFile(syncRelPath) }
            }
        }
    }

    /**
     * 阶段二核心闭环：提交用户定稿正文 V2 -> 调用 POST /api/v1/diaries/:date/generate-note ->
     * 写入本地 .md 并切换为成品双区块态（上方你的正文 + 下方雪菜小记卡片）。
     */
    fun generateSetsunaNote(
        date: String,
        time: String,
        mood: String,
        finalUserText: String,
        source: String,
        tags: List<String>,
        onSuccess: (DiaryEntryItem) -> Unit,
    ) {
        if (finalUserText.trim().isEmpty()) {
            _uiState.update { it.copy(statusBanner = "请先写下今天的日记正文，再让雪菜写小记") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isGeneratingNote = true, statusBanner = "雪菜正在对照初稿阅读你今天的日记…") }
            val result = networkClient.generateSetsunaNote(date, finalUserText)
            result.onSuccess { cloudDiary ->
                val note = cloudDiary.setsunaNote.trim()
                val saved = diaryRepository.saveEntry(
                    date = date,
                    time = time,
                    mood = mood.ifBlank { cloudDiary.moodTag.ifBlank { "温暖" } },
                    stage = DiaryStage.FINALIZED,
                    userBody = finalUserText,
                    setsunaNote = note,
                    source = source,
                    tags = tags,
                )
                _uiState.update {
                    it.copy(
                        isGeneratingNote = false,
                        activeDetailEntry = saved,
                        statusBanner = "雪菜小记已生成并写入本地明文日记",
                    )
                }
                reloadEntries()
                onSuccess(saved)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isGeneratingNote = false,
                        statusBanner = err.message ?: "生成雪菜小记失败",
                    )
                }
            }
        }
    }

    fun runIncrementalSync() {
        if (_uiState.value.syncProgress.inProgress) return
        viewModelScope.launch {
            val res = syncRepository.runIncrementalSync { prog ->
                _uiState.update { it.copy(syncProgress = prog) }
            }
            res.onSuccess { finalProg ->
                val manifest = networkClient.fetchSyncManifest().getOrNull().orEmpty()
                _uiState.update {
                    it.copy(
                        syncProgress = finalProg,
                        syncedPaths = manifest.map { f -> f.path }.toSet(),
                        statusBanner = finalProg.currentStep,
                    )
                }
                reloadEntries()
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        syncProgress = SyncProgress(inProgress = false, lastError = err.message),
                        statusBanner = "同步失败：${err.message}",
                    )
                }
            }
        }
    }

    class Factory(
        private val diaryRepository: DiaryRepository,
        private val networkClient: NetworkClient,
        private val syncRepository: SyncRepository,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return DiaryViewModel(diaryRepository, networkClient, syncRepository) as T
        }
    }
}
