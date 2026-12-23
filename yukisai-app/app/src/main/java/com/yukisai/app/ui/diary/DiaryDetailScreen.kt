package com.yukisai.app.ui.diary

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Intent
import android.webkit.MimeTypeMap
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.AccessTime
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.CloudDownload
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.FormatSize
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Mood
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Save
import androidx.compose.material.icons.rounded.Videocam
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import coil.compose.AsyncImage
import com.yukisai.app.R
import com.yukisai.app.data.AttachmentKind
import com.yukisai.app.data.DiaryAttachment
import com.yukisai.app.data.DiaryContentBlock
import com.yukisai.app.data.DiaryEntryItem
import com.yukisai.app.data.DiaryMarkdownCodec
import com.yukisai.app.data.DiaryStage
import com.yukisai.app.data.LogicalDateUtils
import com.yukisai.app.ui.components.LightboxDialog
import com.yukisai.app.ui.theme.YukisaiTheme
import java.io.File
import java.time.LocalDate
import kotlin.math.roundToInt

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DiaryDetailScreen(
    entry: DiaryEntryItem,
    todayDate: String,
    fontSizeSp: Float,
    isPullingCloudDraft: Boolean,
    isGeneratingNote: Boolean,
    currentTimeProvider: () -> String,
    onFontSizeChange: (Float) -> Unit,
    onBack: () -> Unit,
    onSave: (
        date: String,
        time: String,
        mood: String,
        stage: DiaryStage,
        userBody: String,
        setsunaNote: String,
        source: String,
        tags: List<String>,
        silentAutoSave: Boolean,
        onDone: (DiaryEntryItem) -> Unit,
    ) -> Unit,
    onChangeDateTime: (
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
    ) -> Unit,
    onImportAttachment: (
        date: String,
        uri: android.net.Uri,
        onImported: (DiaryAttachment, String) -> Unit,
    ) -> Unit,
    onDeleteAttachment: (
        date: String,
        relPath: String,
    ) -> Unit,
    onRepullCloudDraft: (
        date: String,
        clearOldNote: Boolean,
        onPulled: (DiaryEntryItem) -> Unit,
    ) -> Unit,
    onDeleteDiary: (
        date: String,
        onDeleted: () -> Unit,
    ) -> Unit,
    onGenerateSetsunaNote: (
        date: String,
        time: String,
        mood: String,
        finalUserText: String,
        source: String,
        tags: List<String>,
        onSuccess: (DiaryEntryItem) -> Unit,
    ) -> Unit,
) {
    val colors = YukisaiTheme.colors
    val context = LocalContext.current

    var currentDate by remember(entry.date) { mutableStateOf(entry.date) }
    var currentTime by remember(entry.date) { mutableStateOf(entry.time.ifBlank { currentTimeProvider() }) }
    var currentMood by remember(entry.date) { mutableStateOf(entry.mood) }
    var currentStage by remember(entry.date) { mutableStateOf(entry.stage) }
    var currentNote by remember(entry.date) { mutableStateOf(entry.setsunaNote) }
    var attachments by remember(entry.date) { mutableStateOf(entry.attachments) }
    var hasExistingFile by remember(entry.date) { mutableStateOf(entry.filePath.isNotBlank()) }

    // 双向块级编辑器状态（文字段与图片/视频/文件卡片文内穿插排布，100% 保持纯 .md 明文兼容）
    var blocks by remember(entry.date) { mutableStateOf(DiaryMarkdownCodec.parseBodyToBlocks(entry.userBody)) }
    var textFieldValues by remember(entry.date) {
        mutableStateOf(
            blocks.filterIsInstance<DiaryContentBlock.TextBlock>()
                .associate { it.id to TextFieldValue(it.text, TextRange(it.text.length)) },
        )
    }
    var focusedTextBlockId by remember(entry.date) {
        mutableStateOf(
            blocks.filterIsInstance<DiaryContentBlock.TextBlock>().lastOrNull()?.id ?: "txt_0",
        )
    }
    var blockSeq by remember(entry.date) { mutableLongStateOf(100L) }

    // 编辑版本号：防抖自动保存与切后台保存均按版本号校验，防止打字期间并发覆盖状态
    var editVersion by remember(entry.date) { mutableLongStateOf(0L) }
    var savedVersion by remember(entry.date) { mutableLongStateOf(0L) }
    var isSaving by remember(entry.date) { mutableStateOf(false) }
    var lastSavedByAuto by remember(entry.date) { mutableStateOf(false) }
    val dirty = editVersion > savedVersion
    var noteExpanded by remember { mutableStateOf(true) }

    var showFontSheet by remember { mutableStateOf(false) }
    var showAttachSheet by remember { mutableStateOf(false) }
    var showMoodSheet by remember { mutableStateOf(false) }
    var lightboxAttachment by remember { mutableStateOf<DiaryAttachment?>(null) }
    var pendingDeleteMedia by remember { mutableStateOf<DiaryContentBlock.MediaBlock?>(null) }
    var pendingDeleteExtraAtt by remember { mutableStateOf<DiaryAttachment?>(null) }
    var showDeleteDiaryDialog by remember { mutableStateOf(false) }
    var showRepullDraftDialog by remember { mutableStateOf(false) }
    var clearOldNoteOnRepull by remember { mutableStateOf(true) }
    var showRegenerateNoteDialog by remember { mutableStateOf(false) }

    val allowGenerateNote = remember(currentDate, todayDate, currentNote) {
        DiaryMarkdownCodec.canGenerateSetsunaNote(
            entryDate = currentDate,
            todayDate = todayDate,
            setsunaNote = currentNote,
        )
    }
    val allowRegenerateNote = remember(currentDate, todayDate, currentNote) {
        DiaryMarkdownCodec.canRegenerateSetsunaNote(
            entryDate = currentDate,
            todayDate = todayDate,
            setsunaNote = currentNote,
        )
    }
    val canRepullCloudDraft = remember(currentDate, todayDate) {
        DiaryCrossDayGuard.canRepullCloudDraft(
            entryDate = currentDate,
            todayDate = todayDate,
        )
    }

    fun currentSyncedBlocks(): List<DiaryContentBlock> = blocks.map { b ->
        if (b is DiaryContentBlock.TextBlock) {
            val tf = textFieldValues[b.id]
            if (tf != null) b.copy(text = tf.text) else b
        } else {
            b
        }
    }

    fun currentSerializedBody(): String =
        DiaryMarkdownCodec.serializeBlocksToBody(currentSyncedBlocks())

    fun resetBlocksFromBody(rawBody: String) {
        val parsed = DiaryMarkdownCodec.parseBodyToBlocks(rawBody)
        blocks = parsed
        textFieldValues = parsed.filterIsInstance<DiaryContentBlock.TextBlock>()
            .associate { it.id to TextFieldValue(it.text, TextRange(it.text.length)) }
        focusedTextBlockId = parsed.filterIsInstance<DiaryContentBlock.TextBlock>().lastOrNull()?.id ?: "txt_0"
    }

    fun resolveMediaAttachment(media: DiaryContentBlock.MediaBlock): DiaryAttachment? {
        attachments.firstOrNull { it.relativePath == media.relPath }?.let { return it }
        if (entry.filePath.isNotBlank()) {
            val mdParent = File(entry.filePath).parentFile
            val diskFile = if (mdParent != null) File(mdParent, media.relPath) else null
            if (diskFile != null && diskFile.isFile) {
                return DiaryAttachment(
                    fileName = diskFile.name,
                    relativePath = media.relPath,
                    absolutePath = diskFile.absolutePath,
                    kind = media.type,
                    sizeBytes = diskFile.length(),
                    altText = media.label,
                )
            }
        }
        return null
    }

    fun saveNow(silentAutoSave: Boolean = false, afterSave: () -> Unit = {}) {
        val targetVersion = editVersion
        val serializedBody = currentSerializedBody()
        isSaving = true
        onSave(
            currentDate,
            currentTime,
            currentMood,
            currentStage,
            serializedBody,
            currentNote,
            entry.source,
            entry.tags,
            silentAutoSave,
        ) { saved ->
            if (targetVersion > savedVersion) {
                savedVersion = targetVersion
            }
            hasExistingFile = true
            isSaving = false
            lastSavedByAuto = silentAutoSave
            attachments = saved.attachments
            currentNote = saved.setsunaNote
            currentStage = saved.stage
            afterSave()
        }
    }

    // 1) 停笔 1.5 秒防抖自动保存（打字期间自动重置计时，零卡顿、不重置光标）
    LaunchedEffect(currentDate, editVersion) {
        val bodyText = currentSerializedBody()
        if (DiaryAutoSavePolicy.shouldAutoSave(editVersion, savedVersion, bodyText, hasExistingFile)) {
            delay(DiaryAutoSavePolicy.DEBOUNCE_MS)
            val latestBody = currentSerializedBody()
            if (DiaryAutoSavePolicy.shouldAutoSave(editVersion, savedVersion, latestBody, hasExistingFile)) {
                saveNow(silentAutoSave = true)
            }
        }
    }

    // 2) 切后台 / 锁屏前立即静默落盘，防止系统回收丢字
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP) {
                val latestBody = currentSerializedBody()
                if (DiaryAutoSavePolicy.shouldAutoSave(editVersion, savedVersion, latestBody, hasExistingFile)) {
                    saveNow(silentAutoSave = true)
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    fun insertAtCursor(snippet: String) {
        val targetBlock = blocks.filterIsInstance<DiaryContentBlock.TextBlock>()
            .firstOrNull { it.id == focusedTextBlockId }
            ?: blocks.filterIsInstance<DiaryContentBlock.TextBlock>().lastOrNull()
            ?: return
        val curTf = textFieldValues[targetBlock.id] ?: TextFieldValue(targetBlock.text, TextRange(targetBlock.text.length))
        val text = curTf.text
        val selStart = curTf.selection.start.coerceIn(0, text.length)
        val selEnd = curTf.selection.end.coerceIn(0, text.length)
        val newText = text.substring(0, selStart) + snippet + text.substring(selEnd)
        val newCursor = selStart + snippet.length
        val updatedTf = TextFieldValue(newText, TextRange(newCursor))
        textFieldValues = textFieldValues + (targetBlock.id to updatedTf)
        blocks = blocks.map { b ->
            if (b is DiaryContentBlock.TextBlock && b.id == targetBlock.id) b.copy(text = newText) else b
        }
        editVersion += 1L
    }

    fun openAttachmentExternally(att: DiaryAttachment) {
        runCatching {
            val file = File(att.absolutePath)
            val contentUri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                file,
            )
            val ext = file.extension.lowercase()
            val mime = when (att.kind) {
                AttachmentKind.VIDEO -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "video/*"
                AttachmentKind.IMAGE -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "image/*"
                AttachmentKind.FILE -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "*/*"
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, mime)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(Intent.createChooser(intent, "打开 ${att.fileName}"))
        }
    }

    fun openDateTimePickers() {
        val parsed = runCatching { LocalDate.parse(currentDate) }.getOrElse { LogicalDateUtils.logicalToday() }
        val hourMin = currentTime.split(":")
        val rawHour = hourMin.getOrNull(0)?.toIntOrNull() ?: 22
        val initHour = if (rawHour in 24..27) rawHour - 24 else rawHour.coerceIn(0, 23)
        val initMinute = hourMin.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0

        DatePickerDialog(
            context,
            { _, year, monthZero, day ->
                val newDate = "%04d-%02d-%02d".format(year, monthZero + 1, day)
                TimePickerDialog(
                    context,
                    { _, h, m ->
                        val newTime = LogicalDateUtils.format30HourFromPicker(h, m)
                        onChangeDateTime(
                            currentDate,
                            newDate,
                            newTime,
                            currentMood,
                            currentStage,
                            currentSerializedBody(),
                            currentNote,
                            entry.source,
                            entry.tags,
                        ) { res ->
                            res.onSuccess { moved ->
                                currentDate = moved.date
                                currentTime = moved.time
                                attachments = moved.attachments
                                hasExistingFile = true
                                resetBlocksFromBody(moved.userBody)
                                savedVersion = editVersion
                            }
                        }
                    },
                    initHour,
                    initMinute,
                    true,
                ).show()
            },
            parsed.year,
            parsed.monthValue - 1,
            parsed.dayOfMonth,
        ).show()
    }

    val mediaLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            onImportAttachment(currentDate, uri) { att, mdLink ->
                val synced = currentSyncedBlocks()
                val targetId = focusedTextBlockId
                val curTf = textFieldValues[targetId]
                val targetText = synced.filterIsInstance<DiaryContentBlock.TextBlock>()
                    .firstOrNull { it.id == targetId }?.text.orEmpty()
                val selStart = curTf?.selection?.start?.coerceIn(0, targetText.length) ?: targetText.length
                val selEnd = curTf?.selection?.end?.coerceIn(selStart, targetText.length) ?: targetText.length

                blockSeq += 1L
                val mediaId = "media_$blockSeq"
                blockSeq += 1L
                val nextTxtId = "txt_$blockSeq"

                val newMedia = DiaryContentBlock.MediaBlock(
                    id = mediaId,
                    markdownLine = mdLink,
                    relPath = att.relativePath,
                    type = att.kind,
                    label = att.altText.ifBlank { att.fileName },
                )
                val nextBlocks = DiaryMarkdownCodec.insertMediaAtCursor(
                    blocks = synced,
                    targetTextBlockId = targetId,
                    cursorStart = selStart,
                    cursorEnd = selEnd,
                    mediaBlock = newMedia,
                    nextTextBlockId = nextTxtId,
                )
                blocks = nextBlocks
                textFieldValues = nextBlocks.filterIsInstance<DiaryContentBlock.TextBlock>()
                    .associate { tb ->
                        val prev = textFieldValues[tb.id]
                        if (prev != null && prev.text == tb.text) {
                            tb.id to prev
                        } else {
                            tb.id to TextFieldValue(tb.text, TextRange(tb.text.length))
                        }
                    }
                focusedTextBlockId = nextTxtId
                attachments = attachments.filterNot { it.relativePath == att.relativePath } + att
                editVersion += 1L
            }
        }
    }

    BackHandler {
        val latestBody = currentSerializedBody()
        if (DiaryAutoSavePolicy.shouldAutoSave(editVersion, savedVersion, latestBody, hasExistingFile)) {
            saveNow(silentAutoSave = false) { onBack() }
        } else {
            onBack()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        // ========== 顶部导航栏 ==========
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(54.dp)
                .background(colors.surface)
                .padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            IconButton(onClick = {
                val latestBody = currentSerializedBody()
                if (DiaryAutoSavePolicy.shouldAutoSave(editVersion, savedVersion, latestBody, hasExistingFile)) {
                    saveNow(silentAutoSave = false) { onBack() }
                } else {
                    onBack()
                }
            }) {
                Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = "返回", tint = colors.text)
            }

            // 可点击修改日期与时间的芯片
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(999.dp))
                    .clickable { openDateTimePickers() }
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    imageVector = Icons.Rounded.CalendarMonth,
                    contentDescription = null,
                    tint = colors.primary,
                    modifier = Modifier.size(14.dp),
                )
                Spacer(modifier = Modifier.width(5.dp))
                Text(
                    text = "$currentDate · $currentTime",
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.text,
                )
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                val statusLabel = when {
                    isSaving -> "保存中…"
                    dirty -> "待自动保存"
                    lastSavedByAuto -> "已自动保存"
                    else -> "已保存"
                }
                val statusBg = when {
                    isSaving -> colors.primaryContainer
                    dirty -> colors.amberBg
                    else -> colors.greenBg
                }
                val statusFg = when {
                    isSaving -> colors.onPrimaryContainer
                    dirty -> colors.amber
                    else -> colors.green
                }
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(statusBg)
                        .padding(horizontal = 8.dp, vertical = 3.dp),
                ) {
                    Text(
                        text = statusLabel,
                        fontSize = 10.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = statusFg,
                    )
                }
                IconButton(onClick = { saveNow(silentAutoSave = false) }) {
                    Icon(Icons.Rounded.Save, contentDescription = "保存", tint = colors.primary)
                }
                IconButton(onClick = { showDeleteDiaryDialog = true }) {
                    Icon(
                        Icons.Rounded.DeleteOutline,
                        contentDescription = "删除日记",
                        tint = colors.red,
                    )
                }
            }
        }
        HorizontalDivider(color = colors.divider)

        // ========== 正文编辑 + 附件 + 两阶段雪菜小记滚动区 ==========
        Column(
            modifier = Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 14.dp),
        ) {
            // 初稿阶段提示横幅（仅对近 2 天内尚未生成小记的日记展示）
            if (allowGenerateNote) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 12.dp)
                        .clip(RoundedCornerShape(13.dp))
                        .background(colors.primaryContainer)
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AutoAwesome,
                        contentDescription = null,
                        tint = colors.onPrimaryContainer,
                        modifier = Modifier.size(16.dp),
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = if (currentStage == DiaryStage.DRAFT) {
                            "阶段一初稿：自由修改润色、插入照片或补写没聊过的事，定稿后点击下方生成「雪菜小记」。"
                        } else {
                            "该篇尚未附带雪菜小记，编辑完后可随时让雪菜读完补写一段小记。"
                        },
                        fontSize = 12.sp,
                        lineHeight = 18.sp,
                        color = colors.onPrimaryContainer,
                    )
                }
            }

            // 心情、来源与近 2 日「重拉云端初稿」芯片行
            if (currentMood.isNotBlank() || entry.source.isNotBlank() || canRepullCloudDraft) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (currentMood.isNotBlank()) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(colors.surface2)
                                .clickable { showMoodSheet = true }
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text(
                                text = "心情：$currentMood",
                                fontSize = 11.5.sp,
                                color = colors.textSub,
                            )
                        }
                    }
                    if (entry.source.isNotBlank()) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(colors.surface2)
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text(
                                text = "来源：${entry.source}",
                                fontSize = 11.5.sp,
                                color = colors.textMuted,
                            )
                        }
                    }
                    Spacer(modifier = Modifier.weight(1f))
                    if (canRepullCloudDraft) {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(colors.surface2)
                                .border(1.dp, colors.border, RoundedCornerShape(999.dp))
                                .clickable(enabled = !isPullingCloudDraft) {
                                    clearOldNoteOnRepull = true
                                    showRepullDraftDialog = true
                                }
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            if (isPullingCloudDraft) {
                                CircularProgressIndicator(
                                    modifier = Modifier.size(12.dp),
                                    strokeWidth = 1.6.dp,
                                    color = colors.primary,
                                )
                            } else {
                                Icon(
                                    imageVector = Icons.Rounded.CloudDownload,
                                    contentDescription = null,
                                    tint = colors.primary,
                                    modifier = Modifier.size(13.dp),
                                )
                            }
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = if (isPullingCloudDraft) "重拉中…" else "重拉云端初稿",
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.primary,
                            )
                        }
                    }
                }
            }

            // ========== 文内图文混排块级编辑器（文字段 ↔ 图片/视频/文件卡片穿插排布） ==========
            val hasAnyContent = blocks.any {
                when (it) {
                    is DiaryContentBlock.TextBlock -> (textFieldValues[it.id]?.text ?: it.text).isNotEmpty()
                    is DiaryContentBlock.MediaBlock -> true
                }
            }
            val singleTextOnly = blocks.size == 1 && blocks.firstOrNull() is DiaryContentBlock.TextBlock

            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.surface)
                    .border(1.dp, colors.border, RoundedCornerShape(16.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                blocks.forEachIndexed { idx, block ->
                    when (block) {
                        is DiaryContentBlock.TextBlock -> {
                            val tfValue = textFieldValues[block.id] ?: TextFieldValue(block.text, TextRange(block.text.length))
                            val isLast = idx == blocks.lastIndex
                            val placeholderText = when {
                                idx == 0 && !hasAnyContent -> "记下今天发生的事情，随时可在底部插入时间戳或图片/视频/文件…"
                                isLast && !singleTextOnly && tfValue.text.isEmpty() -> "在此继续写点什么…"
                                else -> ""
                            }

                            Box(modifier = Modifier.fillMaxWidth()) {
                                if (tfValue.text.isEmpty() && placeholderText.isNotEmpty()) {
                                    Text(
                                        text = placeholderText,
                                        fontSize = fontSizeSp.sp,
                                        lineHeight = (fontSizeSp * 1.75f).sp,
                                        color = colors.textMuted,
                                    )
                                }
                                BasicTextField(
                                    value = tfValue,
                                    onValueChange = { next ->
                                        val textChanged = next.text != tfValue.text
                                        textFieldValues = textFieldValues + (block.id to next)
                                        if (textChanged) {
                                            blocks = blocks.map { b ->
                                                if (b is DiaryContentBlock.TextBlock && b.id == block.id) {
                                                    b.copy(text = next.text)
                                                } else {
                                                    b
                                                }
                                            }
                                            editVersion += 1L
                                        }
                                    },
                                    textStyle = TextStyle(
                                        color = colors.text,
                                        fontSize = fontSizeSp.sp,
                                        lineHeight = (fontSizeSp * 1.75f).sp,
                                    ),
                                    minLines = when {
                                        singleTextOnly -> 10
                                        isLast -> 3
                                        else -> 1
                                    },
                                    maxLines = Int.MAX_VALUE,
                                    cursorBrush = SolidColor(colors.primary),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .defaultMinSize(
                                            minHeight = when {
                                                singleTextOnly -> 200.dp
                                                isLast -> 56.dp
                                                else -> 24.dp
                                            },
                                        )
                                        .onFocusChanged { focusState ->
                                            if (focusState.isFocused) {
                                                focusedTextBlockId = block.id
                                            }
                                        },
                                )
                            }
                        }

                        is DiaryContentBlock.MediaBlock -> {
                            val resolvedAtt = resolveMediaAttachment(block)
                            InlineMediaBlockCard(
                                media = block,
                                attachment = resolvedAtt,
                                onOpenImage = { att -> lightboxAttachment = att },
                                onOpenExternal = { att -> openAttachmentExternally(att) },
                                onRequestDelete = { pendingDeleteMedia = block },
                            )
                        }
                    }
                }
            }

            // 兼容历史遗留磁盘附件：若 assets/YYYY-MM-DD/ 中存在未在正文显式引用的文件，也提供预览与删除入口
            val inlineRelPaths = remember(blocks) {
                blocks.filterIsInstance<DiaryContentBlock.MediaBlock>().map { it.relPath }.toSet()
            }
            val unreferencedAttachments = remember(attachments, inlineRelPaths) {
                attachments.filter { it.relativePath !in inlineRelPaths }
            }
            if (unreferencedAttachments.isNotEmpty()) {
                Spacer(modifier = Modifier.height(14.dp))
                Text(
                    text = "其他未在正文引用的附件（${unreferencedAttachments.size}）",
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textMuted,
                )
                Spacer(modifier = Modifier.height(8.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    unreferencedAttachments.forEach { extraAtt ->
                        val syntheticMedia = DiaryContentBlock.MediaBlock(
                            id = "extra_${extraAtt.relativePath}",
                            markdownLine = "",
                            relPath = extraAtt.relativePath,
                            type = extraAtt.kind,
                            label = extraAtt.fileName,
                        )
                        InlineMediaBlockCard(
                            media = syntheticMedia,
                            attachment = extraAtt,
                            onOpenImage = { att -> lightboxAttachment = att },
                            onOpenExternal = { att -> openAttachmentExternally(att) },
                            onRequestDelete = { pendingDeleteExtraAtt = extraAtt },
                        )
                    }
                }
            }

            // ========== 两阶段闭环：生成雪菜小记（仅近 2 天内） / 成品暖色小记卡片 ==========
            if (allowGenerateNote) {
                Spacer(modifier = Modifier.height(18.dp))
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(16.dp))
                        .background(colors.surface)
                        .border(1.dp, colors.noteBorder, RoundedCornerShape(16.dp))
                        .padding(16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Button(
                        onClick = {
                            onGenerateSetsunaNote(
                                currentDate,
                                currentTime,
                                currentMood,
                                currentSerializedBody(),
                                entry.source,
                                entry.tags,
                            ) { finalized ->
                                currentNote = finalized.setsunaNote
                                currentStage = finalized.stage
                                hasExistingFile = true
                                savedVersion = editVersion
                                noteExpanded = true
                            }
                        },
                        enabled = !isGeneratingNote && currentSerializedBody().isNotBlank(),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(44.dp),
                        shape = RoundedCornerShape(13.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = colors.primary,
                            contentColor = colors.onPrimary,
                        ),
                    ) {
                        if (isGeneratingNote) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = colors.onPrimary,
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text("雪菜正在写小记…", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                        } else {
                            Icon(Icons.Rounded.AutoAwesome, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("生成雪菜小记", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "提交你修改后的最终正文给后端，雪菜会对照初稿 V1 留意你补写的新细节，生成 120–260 字小记并写入本地 .md",
                        fontSize = 11.5.sp,
                        lineHeight = 17.sp,
                        color = colors.textMuted,
                    )
                }
            } else if (currentNote.isNotBlank()) {
                Spacer(modifier = Modifier.height(18.dp))
                // 成品双区块分割线
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    HorizontalDivider(modifier = Modifier.weight(1f), color = colors.noteBorder)
                    Text(
                        text = "  雪菜小记  ",
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.noteAccent,
                    )
                    HorizontalDivider(modifier = Modifier.weight(1f), color = colors.noteBorder)
                }

                // 温润暖色可折叠「雪菜小记」卡片
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .background(colors.noteBg)
                        .border(1.dp, colors.noteBorder, RoundedCornerShape(18.dp))
                        .padding(14.dp),
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { noteExpanded = !noteExpanded },
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Image(
                                painter = painterResource(id = R.drawable.ic_yukisai_brand),
                                contentDescription = "雪菜",
                                modifier = Modifier
                                    .size(30.dp)
                                    .clip(CircleShape)
                                    .border(1.dp, colors.noteBorder, CircleShape),
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Column {
                                Text(
                                    text = "雪菜小记",
                                    fontSize = 13.5.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = colors.noteAccent,
                                )
                                Text(
                                    text = "保存上方正文修改不会影响此区块",
                                    fontSize = 10.5.sp,
                                    color = colors.textMuted,
                                )
                            }
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            if (allowRegenerateNote) {
                                Row(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(colors.noteBg2)
                                        .border(1.dp, colors.noteBorder, RoundedCornerShape(999.dp))
                                        .clickable(
                                            enabled = !isGeneratingNote && currentSerializedBody().isNotBlank(),
                                        ) {
                                            showRegenerateNoteDialog = true
                                        }
                                        .padding(horizontal = 8.dp, vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (isGeneratingNote) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(11.dp),
                                            strokeWidth = 1.6.dp,
                                            color = colors.noteAccent,
                                        )
                                        Spacer(modifier = Modifier.width(4.dp))
                                        Text(
                                            text = "生成中…",
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.noteAccent,
                                        )
                                    } else {
                                        Icon(
                                            imageVector = Icons.Rounded.Refresh,
                                            contentDescription = "重新生成雪菜小记",
                                            tint = colors.noteAccent,
                                            modifier = Modifier.size(12.dp),
                                        )
                                        Spacer(modifier = Modifier.width(3.dp))
                                        Text(
                                            text = "重新生成",
                                            fontSize = 10.5.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.noteAccent,
                                        )
                                    }
                                }
                            }
                            Icon(
                                imageVector = if (noteExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                                contentDescription = "展开/折叠",
                                tint = colors.noteAccent,
                            )
                        }
                    }

                    AnimatedVisibility(visible = noteExpanded) {
                        Column {
                            Spacer(modifier = Modifier.height(10.dp))
                            HorizontalDivider(color = colors.noteBorder)
                            Spacer(modifier = Modifier.height(10.dp))
                            Text(
                                text = currentNote,
                                fontSize = (fontSizeSp - 0.5f).coerceAtLeast(12.5f).sp,
                                lineHeight = (fontSizeSp * 1.85f).sp,
                                color = colors.noteText,
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(24.dp))
        }

        // ========== 底部编辑器工具栏 ==========
        HorizontalDivider(color = colors.divider)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.surface)
                .padding(horizontal = 8.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.SpaceAround,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ToolbarItem(
                icon = Icons.Rounded.AccessTime,
                label = "时间戳",
                onClick = { insertAtCursor("${currentTimeProvider()} ") },
            )
            ToolbarItem(
                icon = Icons.Rounded.FormatSize,
                label = "字号 ${fontSizeSp.roundToInt()}",
                onClick = { showFontSheet = true },
            )
            ToolbarItem(
                icon = Icons.Rounded.AttachFile,
                label = "附件",
                onClick = { showAttachSheet = true },
            )
            ToolbarItem(
                icon = Icons.Rounded.Mood,
                label = currentMood.ifBlank { "心情" },
                onClick = { showMoodSheet = true },
            )
        }
    }

    // ========== 字号调节 BottomSheet ==========
    if (showFontSheet) {
        ModalBottomSheet(
            onDismissRequest = { showFontSheet = false },
            containerColor = colors.surface,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 12.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text("日记正文字号", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = colors.text)
                    Text("${fontSizeSp.roundToInt()} sp", fontSize = 14.sp, fontWeight = FontWeight.Bold, color = colors.primary)
                }
                Spacer(modifier = Modifier.height(8.dp))
                Slider(
                    value = fontSizeSp,
                    onValueChange = onFontSizeChange,
                    valueRange = 13f..22f,
                    steps = 8,
                    colors = SliderDefaults.colors(
                        thumbColor = colors.primary,
                        activeTrackColor = colors.primary,
                    ),
                )
                Text(
                    text = "预览：今天下了一点小雪，回宿舍路上买了杯热美式。",
                    fontSize = fontSizeSp.sp,
                    lineHeight = (fontSizeSp * 1.75f).sp,
                    color = colors.textSub,
                    modifier = Modifier.padding(top = 6.dp, bottom = 20.dp),
                )
            }
        }
    }

    // ========== 添加附件 BottomSheet（图片 / 视频 / 任意文件） ==========
    if (showAttachSheet) {
        ModalBottomSheet(
            onDismissRequest = { showAttachSheet = false },
            containerColor = colors.surface,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 18.dp, vertical = 10.dp),
            ) {
                Text("添加到 assets/$currentDate/", fontSize = 14.5.sp, fontWeight = FontWeight.Bold, color = colors.text)
                Spacer(modifier = Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    AttachPickTile(
                        modifier = Modifier.weight(1f),
                        icon = Icons.Rounded.Image,
                        label = "选择图片",
                        onClick = {
                            showAttachSheet = false
                            mediaLauncher.launch("image/*")
                        },
                    )
                    AttachPickTile(
                        modifier = Modifier.weight(1f),
                        icon = Icons.Rounded.Videocam,
                        label = "选择视频",
                        onClick = {
                            showAttachSheet = false
                            mediaLauncher.launch("video/*")
                        },
                    )
                    AttachPickTile(
                        modifier = Modifier.weight(1f),
                        icon = Icons.Rounded.Description,
                        label = "任意文件",
                        onClick = {
                            showAttachSheet = false
                            mediaLauncher.launch("*/*")
                        },
                    )
                }
                Spacer(modifier = Modifier.height(22.dp))
            }
        }
    }

    // ========== 心情选择 BottomSheet ==========
    if (showMoodSheet) {
        val moods = listOf("平静", "温暖", "开心", "充实", "微澜", "疲惫", "思绪", "放空")
        ModalBottomSheet(
            onDismissRequest = { showMoodSheet = false },
            containerColor = colors.surface,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 18.dp, vertical = 10.dp),
            ) {
                Text("选择今日心情标签", fontSize = 14.5.sp, fontWeight = FontWeight.Bold, color = colors.text)
                Spacer(modifier = Modifier.height(12.dp))
                moods.chunked(4).forEach { row ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        row.forEach { m ->
                            val active = currentMood == m
                            Box(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(36.dp)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (active) colors.primaryContainer else colors.surface2)
                                    .border(
                                        1.dp,
                                        if (active) colors.primary else colors.border,
                                        RoundedCornerShape(10.dp),
                                    )
                                    .clickable {
                                        if (currentMood != m) {
                                            currentMood = m
                                            editVersion += 1L
                                        }
                                        showMoodSheet = false
                                    },
                                contentAlignment = Alignment.Center,
                            ) {
                                Text(
                                    text = m,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                    color = if (active) colors.onPrimaryContainer else colors.text,
                                )
                            }
                        }
                    }
                }
                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }

    // ========== 图片全屏 Lightbox 缩放预览 ==========
    lightboxAttachment?.let { att ->
        LightboxDialog(
            imageModel = File(att.absolutePath),
            caption = att.fileName,
            onDismiss = { lightboxAttachment = null },
        )
    }

    // ========== 删除文内附件二次确认弹窗 ==========
    pendingDeleteMedia?.let { media ->
        AlertDialog(
            onDismissRequest = { pendingDeleteMedia = null },
            containerColor = colors.surface,
            title = {
                Text("删除附件？", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text)
            },
            text = {
                Text(
                    text = "将从日记正文中移除「${media.label}」并永久删除本地文件 ${media.relPath}。",
                    fontSize = 13.sp,
                    color = colors.textSub,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val synced = currentSyncedBlocks()
                    val nextBlocks = DiaryMarkdownCodec.removeMediaBlock(synced, media.id)
                    blocks = nextBlocks
                    textFieldValues = nextBlocks.filterIsInstance<DiaryContentBlock.TextBlock>()
                        .associate { tb -> tb.id to TextFieldValue(tb.text, TextRange(tb.text.length)) }
                    focusedTextBlockId = nextBlocks.filterIsInstance<DiaryContentBlock.TextBlock>().lastOrNull()?.id ?: "txt_0"
                    attachments = attachments.filterNot { it.relativePath == media.relPath }
                    pendingDeleteMedia = null
                    editVersion += 1L
                    onDeleteAttachment(currentDate, media.relPath)
                    saveNow(silentAutoSave = false)
                }) {
                    Text("确认删除", color = colors.red, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteMedia = null }) {
                    Text("取消", color = colors.textSub)
                }
            },
        )
    }

    // ========== 删除未引用遗留附件二次确认弹窗 ==========
    pendingDeleteExtraAtt?.let { extra ->
        AlertDialog(
            onDismissRequest = { pendingDeleteExtraAtt = null },
            containerColor = colors.surface,
            title = {
                Text("删除本地附件？", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text)
            },
            text = {
                Text(
                    text = "将永久删除本地文件 ${extra.relativePath}。",
                    fontSize = 13.sp,
                    color = colors.textSub,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    attachments = attachments.filterNot { it.relativePath == extra.relativePath }
                    pendingDeleteExtraAtt = null
                    onDeleteAttachment(currentDate, extra.relativePath)
                }) {
                    Text("确认删除", color = colors.red, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDeleteExtraAtt = null }) {
                    Text("取消", color = colors.textSub)
                }
            },
        )
    }

    // ========== 强制重拉云端初稿二次确认弹窗 ==========
    if (showRepullDraftDialog) {
        AlertDialog(
            onDismissRequest = { showRepullDraftDialog = false },
            containerColor = colors.surface,
            title = {
                Text("重拉 $currentDate 云端初稿？", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text)
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = if (clearOldNoteOnRepull) {
                            "将按 $currentDate 的真实聊天记录重新生成并覆盖当前正文初稿，同时清空旧的雪菜小记并重置为初稿态（本地附件会保留）。"
                        } else {
                            "将按 $currentDate 的真实聊天记录重新生成并覆盖当前正文初稿（已有的雪菜小记与本地附件会保留）。"
                        },
                        fontSize = 13.sp,
                        lineHeight = 19.sp,
                        color = colors.textSub,
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(colors.surface2)
                            .clickable { clearOldNoteOnRepull = !clearOldNoteOnRepull }
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            checked = clearOldNoteOnRepull,
                            onCheckedChange = { clearOldNoteOnRepull = it },
                            colors = CheckboxDefaults.colors(checkedColor = colors.primary),
                        )
                        Text(
                            text = "同时清空旧的雪菜小记，以便稍后重新生成",
                            fontSize = 12.5.sp,
                            lineHeight = 17.sp,
                            color = colors.text,
                        )
                    }
                }
            },
            confirmButton = {
                TextButton(
                    enabled = !isPullingCloudDraft,
                    onClick = {
                        val shouldClear = clearOldNoteOnRepull
                        showRepullDraftDialog = false
                        onRepullCloudDraft(currentDate, shouldClear) { pulled ->
                            resetBlocksFromBody(pulled.userBody)
                            currentStage = pulled.stage
                            currentMood = pulled.mood
                            currentNote = pulled.setsunaNote
                            attachments = pulled.attachments
                            hasExistingFile = true
                            savedVersion = editVersion
                            lastSavedByAuto = false
                        }
                    },
                ) {
                    Text("确认重拉", color = colors.primary, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showRepullDraftDialog = false }) {
                    Text("取消", color = colors.textSub)
                }
            },
        )
    }

    // ========== 重新生成雪菜小记二次确认弹窗 ==========
    if (showRegenerateNoteDialog) {
        AlertDialog(
            onDismissRequest = { showRegenerateNoteDialog = false },
            containerColor = colors.surface,
            title = {
                Text("重新生成雪菜小记？", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text)
            },
            text = {
                Text(
                    text = "将按你当前的最新正文重新调用后端生成「雪菜小记」，并覆盖当前卡片里的旧小记内容。是否继续？",
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                    color = colors.textSub,
                )
            },
            confirmButton = {
                TextButton(
                    enabled = !isGeneratingNote && currentSerializedBody().isNotBlank(),
                    onClick = {
                        showRegenerateNoteDialog = false
                        onGenerateSetsunaNote(
                            currentDate,
                            currentTime,
                            currentMood,
                            currentSerializedBody(),
                            entry.source,
                            entry.tags,
                        ) { finalized ->
                            currentNote = finalized.setsunaNote
                            currentStage = finalized.stage
                            hasExistingFile = true
                            savedVersion = editVersion
                            noteExpanded = true
                        }
                    },
                ) {
                    Text("确认重新生成", color = colors.primary, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showRegenerateNoteDialog = false }) {
                    Text("取消", color = colors.textSub)
                }
            },
        )
    }

    // ========== 单篇日记三端彻底删除二次确认弹窗 ==========
    if (showDeleteDiaryDialog) {
        val attHint = if (attachments.isNotEmpty()) "（含 ${attachments.size} 个本地附件）" else ""
        AlertDialog(
            onDismissRequest = { showDeleteDiaryDialog = false },
            containerColor = colors.surface,
            title = {
                Text("确认删除 $currentDate 日记？", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text)
            },
            text = {
                Text(
                    text = "将永久删除 $currentDate 的本地日记文件$attHint，并在联网时清理云端日记记录与同步副本（原始聊天记录不受影响）。此操作不可恢复。",
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                    color = colors.textSub,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    showDeleteDiaryDialog = false
                    // 标记已清理，避免防抖自动保存或切后台钩子把刚删的日记写回磁盘
                    savedVersion = editVersion
                    hasExistingFile = false
                    onDeleteDiary(currentDate) {
                        onBack()
                    }
                }) {
                    Text("确认删除", color = colors.red, fontWeight = FontWeight.Bold)
                }
            },
            dismissButton = {
                TextButton(onClick = { showDeleteDiaryDialog = false }) {
                    Text("取消", color = colors.textSub)
                }
            },
        )
    }
}

@Composable
private fun InlineMediaBlockCard(
    media: DiaryContentBlock.MediaBlock,
    attachment: DiaryAttachment?,
    onOpenImage: (DiaryAttachment) -> Unit,
    onOpenExternal: (DiaryAttachment) -> Unit,
    onRequestDelete: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    when (media.type) {
        AttachmentKind.IMAGE -> {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(13.dp))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(13.dp)),
            ) {
                if (attachment != null && File(attachment.absolutePath).isFile) {
                    AsyncImage(
                        model = File(attachment.absolutePath),
                        contentDescription = media.label,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 140.dp, max = 300.dp)
                            .clickable { onOpenImage(attachment) },
                    )
                } else {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 18.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Image,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(20.dp),
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = "本地图片未找到：${media.relPath}",
                            fontSize = 12.sp,
                            color = colors.textMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }

                // 右上角半透明圆形删除按钮
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(8.dp)
                        .size(26.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.56f))
                        .clickable { onRequestDelete() },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "删除图片",
                        tint = Color.White,
                        modifier = Modifier.size(15.dp),
                    )
                }
            }
        }

        AttachmentKind.VIDEO -> {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(12.dp))
                    .clickable(enabled = attachment != null) { attachment?.let(onOpenExternal) }
                    .padding(9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(width = 64.dp, height = 44.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color(0xFF2B3D54)),
                    contentAlignment = Alignment.Center,
                ) {
                    if (attachment != null && File(attachment.absolutePath).isFile) {
                        AsyncImage(
                            model = File(attachment.absolutePath),
                            contentDescription = media.label,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    Box(
                        modifier = Modifier
                            .size(24.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.55f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PlayArrow,
                            contentDescription = "播放",
                            tint = Color.White,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
                Spacer(modifier = Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = attachment?.fileName ?: media.label,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = colors.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = if (attachment != null) {
                            "视频 · ${formatByteSize(attachment.sizeBytes)} · 点击播放"
                        } else {
                            "本地视频未找到：${media.relPath}"
                        },
                        fontSize = 11.sp,
                        color = colors.textMuted,
                    )
                }
                IconButton(onClick = onRequestDelete) {
                    Icon(
                        imageVector = Icons.Rounded.DeleteOutline,
                        contentDescription = "删除视频",
                        tint = colors.red,
                        modifier = Modifier.size(19.dp),
                    )
                }
            }
        }

        AttachmentKind.FILE -> {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(12.dp))
                    .clickable(enabled = attachment != null) { attachment?.let(onOpenExternal) }
                    .padding(horizontal = 10.dp, vertical = 9.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    modifier = Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.primaryContainer),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Description,
                        contentDescription = null,
                        tint = colors.primary,
                        modifier = Modifier.size(20.dp),
                    )
                }
                Spacer(modifier = Modifier.width(10.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = attachment?.fileName ?: media.label,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        color = colors.text,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = if (attachment != null) {
                            "${formatByteSize(attachment.sizeBytes)} · 点击使用系统应用打开"
                        } else {
                            "本地文件未找到：${media.relPath}"
                        },
                        fontSize = 11.sp,
                        color = colors.textMuted,
                    )
                }
                IconButton(onClick = onRequestDelete) {
                    Icon(
                        imageVector = Icons.Rounded.DeleteOutline,
                        contentDescription = "删除文件",
                        tint = colors.red,
                        modifier = Modifier.size(19.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun ToolbarItem(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    onClick: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .clickable { onClick() }
            .padding(horizontal = 10.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = label, tint = colors.textSub, modifier = Modifier.size(17.dp))
        Spacer(modifier = Modifier.width(4.dp))
        Text(text = label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.textSub)
    }
}

@Composable
private fun AttachPickTile(
    modifier: Modifier = Modifier,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    onClick: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = modifier
            .height(76.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface2)
            .border(1.dp, colors.border, RoundedCornerShape(14.dp))
            .clickable { onClick() },
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Icon(icon, contentDescription = label, tint = colors.primary, modifier = Modifier.size(22.dp))
        Spacer(modifier = Modifier.height(6.dp))
        Text(text = label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
    }
}

private fun formatByteSize(bytes: Long): String {
    return when {
        bytes < 1024L -> "${bytes}B"
        bytes < 1024L * 1024L -> String.format("%.1f KB", bytes / 1024.0)
        else -> String.format("%.1f MB", bytes / (1024.0 * 1024.0))
    }
}
