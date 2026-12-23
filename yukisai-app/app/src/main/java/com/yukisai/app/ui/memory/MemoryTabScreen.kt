package com.yukisai.app.ui.memory

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Alarm
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.LockOpen
import androidx.compose.material.icons.rounded.Movie
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.Upload
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.yukisai.app.data.BangumiWatchingItemDto
import com.yukisai.app.data.MemoryCardDto
import com.yukisai.app.data.PersonaEvolutionNoteDto
import com.yukisai.app.data.ProfileFactDto
import com.yukisai.app.data.ReminderDto
import com.yukisai.app.data.StickerItemDto
import com.yukisai.app.ui.components.LightboxDialog
import com.yukisai.app.ui.theme.YukisaiTheme
import kotlin.math.roundToInt

@Composable
fun MemoryTabScreen(
    uiState: MemoryUiState,
    isServerConfigured: Boolean,
    resolveMediaUrl: (String) -> String,
    onEnsureLoaded: () -> Unit,
    onSelectSubTab: (MemorySubTab) -> Unit,
    onRefresh: () -> Unit,
    onUpdateFact: (Long, String, String, Int) -> Unit,
    onDeleteFact: (Long) -> Unit,
    onDeleteCard: (Long) -> Unit,
    onCreateReminder: (String, String, () -> Unit) -> Unit,
    onCancelReminder: (Long) -> Unit,
    onUploadSticker: (Uri, String, () -> Unit) -> Unit,
    onDeleteSticker: (String) -> Unit,
    onRunEvolutionNow: () -> Unit,
    onCreateEvolutionNote: (String, String, Boolean, () -> Unit) -> Unit,
    onApproveEvolutionNote: (Long) -> Unit,
    onIgnoreEvolutionNote: (Long) -> Unit,
    onToggleEvolutionPin: (PersonaEvolutionNoteDto) -> Unit,
    onUpdateEvolutionNote: (Long, String, String, Boolean) -> Unit,
    onDeleteEvolutionNote: (Long) -> Unit,
    onClearBanner: () -> Unit,
    onJumpSettings: () -> Unit,
) {
    val colors = YukisaiTheme.colors

    var editingFact by remember { mutableStateOf<ProfileFactDto?>(null) }
    var deletingFact by remember { mutableStateOf<ProfileFactDto?>(null) }
    var deletingCard by remember { mutableStateOf<MemoryCardDto?>(null) }
    var showCreateReminder by remember { mutableStateOf(false) }
    var showUploadSticker by remember { mutableStateOf(false) }
    var deletingSticker by remember { mutableStateOf<StickerItemDto?>(null) }
    var lightboxSticker by remember { mutableStateOf<Pair<String, String>?>(null) }
    var showCreateEvolution by remember { mutableStateOf(false) }
    var editingEvolution by remember { mutableStateOf<PersonaEvolutionNoteDto?>(null) }
    var deletingEvolution by remember { mutableStateOf<PersonaEvolutionNoteDto?>(null) }

    LaunchedEffect(isServerConfigured) {
        if (isServerConfigured) {
            onEnsureLoaded()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
    ) {
        // ========== TopAppBar ==========
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .padding(start = 16.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = "记忆与追番",
                fontSize = 19.sp,
                fontWeight = FontWeight.Bold,
                color = colors.text,
            )

            Row(verticalAlignment = Alignment.CenterVertically) {
                if (isServerConfigured && uiState.activeSubTab == MemorySubTab.REMINDERS) {
                    TextButton(onClick = { showCreateReminder = true }) {
                        Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(3.dp))
                        Text("新建提醒", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                if (isServerConfigured && uiState.activeSubTab == MemorySubTab.STICKERS) {
                    TextButton(onClick = { showUploadSticker = true }) {
                        Icon(Icons.Rounded.Upload, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(3.dp))
                        Text("上传表情", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                if (isServerConfigured && uiState.activeSubTab == MemorySubTab.EVOLUTION) {
                    TextButton(onClick = { showCreateEvolution = true }) {
                        Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(3.dp))
                        Text("新增默契", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
                IconButton(
                    onClick = onRefresh,
                    enabled = !uiState.isLoading && isServerConfigured,
                ) {
                    if (uiState.isLoading) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = colors.primary,
                        )
                    } else {
                        Icon(Icons.Rounded.Refresh, contentDescription = "刷新", tint = colors.textSub)
                    }
                }
            }
        }

        // ========== 6 分段横向滑动 Chip 栏（画像 / 记忆卡 / 提醒 / 追番 / 表情包 / 默契） ==========
        val pendingEvolutionCount = uiState.evolutionNotes.count { it.isPending }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 14.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MemorySubTab.entries.forEach { tab ->
                val active = uiState.activeSubTab == tab
                val showPendingDot = tab == MemorySubTab.EVOLUTION && pendingEvolutionCount > 0
                Row(
                    modifier = Modifier
                        .height(34.dp)
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (active) colors.primaryContainer else colors.surface2)
                        .border(
                            1.dp,
                            if (active) colors.primary else colors.border,
                            RoundedCornerShape(999.dp),
                        )
                        .clickable { onSelectSubTab(tab) }
                        .padding(horizontal = 13.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(
                        text = tab.label,
                        fontSize = 12.sp,
                        fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold,
                        color = if (active) colors.onPrimaryContainer else colors.textSub,
                        maxLines = 1,
                    )
                    if (showPendingDot) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(colors.amber)
                                .padding(horizontal = 5.dp, vertical = 1.dp),
                        ) {
                            Text(
                                text = pendingEvolutionCount.toString(),
                                fontSize = 9.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = Color.White,
                            )
                        }
                    }
                }
            }
        }

        // ========== 提示 / 错误横幅 ==========
        val msg = uiState.errorMessage ?: uiState.bannerMessage
        val isErr = uiState.errorMessage != null
        if (!msg.isNullOrBlank()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 4.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(if (isErr) colors.redBg else colors.greenBg)
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = msg,
                    fontSize = 12.sp,
                    color = if (isErr) colors.red else colors.green,
                    modifier = Modifier.weight(1f),
                )
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = "关闭",
                    tint = if (isErr) colors.red else colors.green,
                    modifier = Modifier
                        .size(16.dp)
                        .clickable { onClearBanner() },
                )
            }
        }

        // ========== 未配置服务器引导 ==========
        if (!isServerConfigured) {
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(24.dp),
                contentAlignment = Alignment.Center,
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(18.dp))
                        .background(colors.surface)
                        .border(1.dp, colors.border, RoundedCornerShape(18.dp))
                        .padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("尚未连接私人服务器", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = colors.text)
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "请先在「设置」填写服务器地址与访问密钥，以管理雪菜长期画像、记忆卡、提醒、Bangumi 与表情包库。",
                        fontSize = 12.5.sp,
                        color = colors.textSub,
                    )
                    Spacer(modifier = Modifier.height(12.dp))
                    TextButton(onClick = onJumpSettings) {
                        Text("去配置连接", color = colors.primary, fontWeight = FontWeight.Bold)
                    }
                }
            }
            return@Column
        }

        // ========== 子视图内容 ==========
        when (uiState.activeSubTab) {
            MemorySubTab.FACTS -> FactsSubScreen(
                facts = uiState.facts,
                isLoading = uiState.isLoading,
                onEdit = { editingFact = it },
                onDelete = { deletingFact = it },
            )

            MemorySubTab.CARDS -> CardsSubScreen(
                cards = uiState.cards,
                isLoading = uiState.isLoading,
                onDelete = { deletingCard = it },
            )

            MemorySubTab.REMINDERS -> RemindersSubScreen(
                reminders = uiState.reminders,
                isLoading = uiState.isLoading,
                onCreateClick = { showCreateReminder = true },
                onCancel = onCancelReminder,
            )

            MemorySubTab.BANGUMI -> BangumiSubScreen(
                configured = uiState.bangumiConfigured,
                items = uiState.bangumiItems,
                isLoading = uiState.isLoading,
                resolveMediaUrl = resolveMediaUrl,
            )

            MemorySubTab.STICKERS -> StickersSubScreen(
                stickers = uiState.stickers,
                isLoading = uiState.isLoading,
                resolveMediaUrl = resolveMediaUrl,
                onUploadClick = { showUploadSticker = true },
                onPreview = { st -> lightboxSticker = resolveMediaUrl(st.previewUrl) to st.filename },
                onDelete = { deletingSticker = it },
            )

            MemorySubTab.EVOLUTION -> EvolutionSubScreen(
                enabled = uiState.evolutionEnabled,
                mode = uiState.evolutionMode,
                maxActive = uiState.maxActiveEvolution,
                lastEvolvedAt = uiState.evolutionLastAt,
                notes = uiState.evolutionNotes,
                isLoading = uiState.isLoading,
                isRunning = uiState.isRunningEvolution,
                isMutating = uiState.isMutating,
                onRunNow = onRunEvolutionNow,
                onAddClick = { showCreateEvolution = true },
                onApprove = { onApproveEvolutionNote(it.noteId) },
                onIgnore = { onIgnoreEvolutionNote(it.noteId) },
                onTogglePin = onToggleEvolutionPin,
                onEdit = { editingEvolution = it },
                onDelete = { deletingEvolution = it },
            )
        }
    }

    // ========== 编辑画像弹窗 ==========
    editingFact?.let { fact ->
        EditFactDialog(
            fact = fact,
            isMutating = uiState.isMutating,
            onDismiss = { editingFact = null },
            onSave = { cat, text, weight ->
                onUpdateFact(fact.factId, cat, text, weight)
                editingFact = null
            },
        )
    }

    // ========== 删除画像二次确认 ==========
    deletingFact?.let { fact ->
        ConfirmDeleteDialog(
            title = "删除长期画像",
            message = "确定要删除这条画像吗？\n「${fact.factText}」",
            onDismiss = { deletingFact = null },
            onConfirm = {
                onDeleteFact(fact.factId)
                deletingFact = null
            },
        )
    }

    // ========== 删除记忆卡二次确认 ==========
    deletingCard?.let { card ->
        ConfirmDeleteDialog(
            title = "删除记忆卡",
            message = "确定要删除 ${card.logicDate} 的记忆卡吗？\n「${card.summary}」",
            onDismiss = { deletingCard = null },
            onConfirm = {
                onDeleteCard(card.cardId)
                deletingCard = null
            },
        )
    }

    // ========== 新建定时提醒弹窗 ==========
    if (showCreateReminder) {
        CreateReminderDialog(
            isMutating = uiState.isMutating,
            onDismiss = { showCreateReminder = false },
            onCreate = { content, timeExpr ->
                onCreateReminder(content, timeExpr) { showCreateReminder = false }
            },
        )
    }

    // ========== 上传表情包弹窗 ==========
    if (showUploadSticker) {
        UploadStickerDialog(
            isMutating = uiState.isMutating,
            onDismiss = { showUploadSticker = false },
            onUpload = { uri, name ->
                onUploadSticker(uri, name) { showUploadSticker = false }
            },
        )
    }

    // ========== 新增相处默契弹窗 ==========
    if (showCreateEvolution) {
        EvolutionNoteEditorDialog(
            existing = null,
            isMutating = uiState.isMutating,
            onDismiss = { showCreateEvolution = false },
            onSubmit = { category, content, pinned ->
                onCreateEvolutionNote(category, content, pinned) { showCreateEvolution = false }
            },
        )
    }

    // ========== 编辑相处默契弹窗 ==========
    editingEvolution?.let { note ->
        EvolutionNoteEditorDialog(
            existing = note,
            isMutating = uiState.isMutating,
            onDismiss = { editingEvolution = null },
            onSubmit = { category, content, pinned ->
                onUpdateEvolutionNote(note.noteId, category, content, pinned)
                editingEvolution = null
            },
        )
    }

    // ========== 删除相处默契二次确认 ==========
    deletingEvolution?.let { note ->
        ConfirmDeleteDialog(
            title = "删除相处默契",
            message = "确定要删除这条相处默契吗？\n「${note.content}」",
            onDismiss = { deletingEvolution = null },
            onConfirm = {
                onDeleteEvolutionNote(note.noteId)
                deletingEvolution = null
            },
        )
    }

    // ========== 删除表情包确认 ==========
    deletingSticker?.let { st ->
        ConfirmDeleteDialog(
            title = "删除表情包",
            message = "确定要从服务器删除表情包「${st.filename}」吗？",
            onDismiss = { deletingSticker = null },
            onConfirm = {
                onDeleteSticker(st.filename)
                deletingSticker = null
            },
        )
    }

    // ========== 表情包放大 Lightbox ==========
    lightboxSticker?.let { (url, name) ->
        LightboxDialog(
            imageModel = url,
            caption = name,
            onDismiss = { lightboxSticker = null },
        )
    }
}

// =========================================================================
// 1. 长期画像（Facts）
// =========================================================================
@Composable
private fun FactsSubScreen(
    facts: List<ProfileFactDto>,
    isLoading: Boolean,
    onEdit: (ProfileFactDto) -> Unit,
    onDelete: (ProfileFactDto) -> Unit,
) {
    val colors = YukisaiTheme.colors
    var selectedCategory by remember { mutableStateOf("全部") }
    val categories = remember(facts) {
        listOf("全部") + facts.map { it.category.ifBlank { "未分类" } }.distinct()
    }
    val filtered = remember(facts, selectedCategory) {
        if (selectedCategory == "全部") facts else facts.filter { it.category.ifBlank { "未分类" } == selectedCategory }
    }

    if (isLoading && facts.isEmpty()) {
        LoadingBox()
        return
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        if (categories.size > 1) {
            item(key = "fact_cat_chips") {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    categories.take(5).forEach { cat ->
                        val active = selectedCategory == cat
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(if (active) colors.primaryContainer else colors.surface)
                                .border(
                                    1.dp,
                                    if (active) colors.primary else colors.border,
                                    RoundedCornerShape(999.dp),
                                )
                                .clickable { selectedCategory = cat }
                                .padding(horizontal = 11.dp, vertical = 5.dp),
                        ) {
                            Text(
                                text = cat,
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                color = if (active) colors.onPrimaryContainer else colors.textSub,
                            )
                        }
                    }
                }
            }
        }

        if (filtered.isEmpty()) {
            item(key = "empty_facts") { EmptyHint("暂无长期画像记录") }
        } else {
            items(filtered, key = { it.factId }) { fact ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.surface)
                        .border(1.dp, if (fact.isPinned) colors.lock else colors.border, RoundedCornerShape(14.dp))
                        .clickable { onEdit(fact) }
                        .padding(12.dp),
                ) {
                    if (fact.isPinned) {
                        Box(
                            modifier = Modifier
                                .width(3.dp)
                                .height(48.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(colors.lock),
                        )
                        Spacer(modifier = Modifier.width(10.dp))
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                TagBadge(
                                    text = fact.category.ifBlank { "画像" },
                                    bg = colors.primaryContainer,
                                    fg = colors.onPrimaryContainer,
                                )
                                if (fact.isPinned) {
                                    Row(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(999.dp))
                                            .background(colors.lockBg)
                                            .padding(horizontal = 7.dp, vertical = 2.dp),
                                        verticalAlignment = Alignment.CenterVertically,
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.Lock,
                                            contentDescription = null,
                                            tint = colors.lock,
                                            modifier = Modifier.size(11.dp),
                                        )
                                        Spacer(modifier = Modifier.width(3.dp))
                                        Text(
                                            text = "置顶锁定",
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.Bold,
                                            color = colors.lock,
                                        )
                                    }
                                }
                            }
                            Text(
                                text = "权重 ${fact.weight}",
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = if (fact.isPinned) colors.lock else colors.textMuted,
                            )
                        }

                        Spacer(modifier = Modifier.height(6.dp))
                        Text(
                            text = fact.factText,
                            fontSize = 13.5.sp,
                            lineHeight = 20.sp,
                            color = colors.text,
                        )

                        Spacer(modifier = Modifier.height(8.dp))
                        HorizontalDivider(color = colors.divider)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 4.dp),
                            horizontalArrangement = Arrangement.End,
                        ) {
                            TextButton(onClick = { onEdit(fact) }) {
                                Icon(Icons.Rounded.Edit, contentDescription = null, modifier = Modifier.size(14.dp))
                                Spacer(modifier = Modifier.width(4.dp))
                                Text("编辑", fontSize = 12.sp)
                            }
                            TextButton(onClick = { onDelete(fact) }) {
                                Icon(
                                    Icons.Rounded.DeleteOutline,
                                    contentDescription = null,
                                    tint = colors.red,
                                    modifier = Modifier.size(14.dp),
                                )
                                Spacer(modifier = Modifier.width(4.dp))
                                Text("删除", fontSize = 12.sp, color = colors.red)
                            }
                        }
                    }
                }
            }
        }
    }
}

// =========================================================================
// 2. 记忆卡（Memory Cards）
// =========================================================================
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CardsSubScreen(
    cards: List<MemoryCardDto>,
    isLoading: Boolean,
    onDelete: (MemoryCardDto) -> Unit,
) {
    val colors = YukisaiTheme.colors
    if (isLoading && cards.isEmpty()) {
        LoadingBox()
        return
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        if (cards.isEmpty()) {
            item(key = "empty_cards") { EmptyHint("暂无历史事件记忆卡") }
        } else {
            items(cards, key = { it.cardId }) { card ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.surface)
                        .border(1.dp, colors.border, RoundedCornerShape(14.dp))
                        .padding(12.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            Text(
                                text = card.logicDate,
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.Bold,
                                color = colors.primary,
                            )
                            TagBadge(
                                text = "重要度 ${card.importance}",
                                bg = if (card.importance >= 75) colors.noteBg2 else colors.surface2,
                                fg = if (card.importance >= 75) colors.noteAccent else colors.textSub,
                            )
                        }
                        IconButton(
                            onClick = { onDelete(card) },
                            modifier = Modifier.size(28.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.DeleteOutline,
                                contentDescription = "删除记忆卡",
                                tint = colors.red,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = card.summary,
                        fontSize = 13.5.sp,
                        lineHeight = 20.sp,
                        color = colors.text,
                    )

                    val tags = remember(card.tagsJson) { card.parsedTags() }
                    if (tags.isNotEmpty()) {
                        Spacer(modifier = Modifier.height(8.dp))
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            tags.forEach { t ->
                                TagBadge(text = "#$t", bg = colors.surface2, fg = colors.textSub)
                            }
                        }
                    }
                }
            }
        }
    }
}

// =========================================================================
// 3. 定时提醒（Reminders）
// =========================================================================
@Composable
private fun RemindersSubScreen(
    reminders: List<ReminderDto>,
    isLoading: Boolean,
    onCreateClick: () -> Unit,
    onCancel: (Long) -> Unit,
) {
    val colors = YukisaiTheme.colors
    if (isLoading && reminders.isEmpty()) {
        LoadingBox()
        return
    }
    val pending = reminders.filter { it.status == "pending" }
    val others = reminders.filter { it.status != "pending" }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        if (reminders.isEmpty()) {
            item(key = "empty_reminders") {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 48.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("当前没有定时提醒", fontSize = 14.sp, color = colors.textSub)
                    Spacer(modifier = Modifier.height(10.dp))
                    Button(
                        onClick = onCreateClick,
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.primary),
                    ) {
                        Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("新建一条提醒")
                    }
                }
            }
        } else {
            if (pending.isNotEmpty()) {
                item(key = "hdr_pending") {
                    Text("待触发提醒（${pending.size}）", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = colors.textMuted)
                }
                items(pending, key = { "r_${it.reminderId}" }) { r ->
                    ReminderRowCard(reminder = r, onCancel = { onCancel(r.reminderId) })
                }
            }
            if (others.isNotEmpty()) {
                item(key = "hdr_others") {
                    Text(
                        text = "已触发 / 已取消（${others.size}）",
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.textMuted,
                        modifier = Modifier.padding(top = 6.dp),
                    )
                }
                items(others.take(20), key = { "r_${it.reminderId}" }) { r ->
                    ReminderRowCard(reminder = r, onCancel = null)
                }
            }
        }
    }
}

@Composable
private fun ReminderRowCard(
    reminder: ReminderDto,
    onCancel: (() -> Unit)?,
) {
    val colors = YukisaiTheme.colors
    val isPending = reminder.status == "pending"
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface)
            .border(1.dp, colors.border, RoundedCornerShape(14.dp))
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(36.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(if (isPending) colors.primaryContainer else colors.surface2),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = if (!reminder.cronExpr.isNullOrBlank()) Icons.Rounded.Repeat else Icons.Rounded.Alarm,
                contentDescription = null,
                tint = if (isPending) colors.primary else colors.textMuted,
                modifier = Modifier.size(18.dp),
            )
        }
        Spacer(modifier = Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = reminder.content,
                fontSize = 13.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (isPending) colors.text else colors.textMuted,
            )
            Spacer(modifier = Modifier.height(3.dp))
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = MemoryViewModel.formatBeijingDateTime(reminder.triggerAtUtc),
                    fontSize = 11.5.sp,
                    color = colors.textSub,
                )
                if (!reminder.cronExpr.isNullOrBlank()) {
                    TagBadge(text = "循环", bg = colors.noteBg2, fg = colors.noteAccent)
                }
                if (!isPending) {
                    TagBadge(
                        text = if (reminder.status == "cancelled") "已取消" else "已触发",
                        bg = colors.surface2,
                        fg = colors.textMuted,
                    )
                }
            }
        }
        if (onCancel != null) {
            TextButton(onClick = onCancel) {
                Text("取消", fontSize = 12.sp, color = colors.red, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

// =========================================================================
// 4. Bangumi 追番（Watching）
// =========================================================================
@Composable
private fun BangumiSubScreen(
    configured: Boolean,
    items: List<BangumiWatchingItemDto>,
    isLoading: Boolean,
    resolveMediaUrl: (String) -> String,
) {
    val colors = YukisaiTheme.colors
    if (isLoading && items.isEmpty()) {
        LoadingBox()
        return
    }
    if (!configured) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(20.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.surface)
                    .border(1.dp, colors.border, RoundedCornerShape(16.dp))
                    .padding(18.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Icon(Icons.Rounded.Movie, contentDescription = null, tint = colors.primary, modifier = Modifier.size(32.dp))
                Spacer(modifier = Modifier.height(10.dp))
                Text("尚未配置 Bangumi 令牌", fontSize = 15.sp, fontWeight = FontWeight.Bold, color = colors.text)
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "在 VPS 的 /opt/wa2-bot/env/wa2-bot.env 中配置 BANGUMI_ACCESS_TOKEN 并重启服务后，这里将自动同步你的在看番剧与更新进度。",
                    fontSize = 12.5.sp,
                    lineHeight = 19.sp,
                    color = colors.textSub,
                )
            }
        }
        return
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (items.isEmpty()) {
            item(key = "empty_bgm") { EmptyHint("当前 Bangumi 在看列表为空") }
        } else {
            items(items, key = { it.subjectId }) { item ->
                val hasUnwatched = item.unwatchedAiredSorts.isNotEmpty()
                val caughtUp = !hasUnwatched && item.airedEps > 0
                val progress = if (item.totalEps > 0) {
                    (item.watchedEps.toFloat() / item.totalEps.toFloat()).coerceIn(0f, 1f)
                } else {
                    0f
                }

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(15.dp))
                        .background(colors.surface)
                        .border(1.dp, colors.border, RoundedCornerShape(15.dp))
                        .padding(11.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    val coverUrl = item.preferredCoverUrl(resolveMediaUrl)
                    if (coverUrl.isNotBlank()) {
                        AsyncImage(
                            model = coverUrl,
                            contentDescription = item.displayName,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .size(width = 62.dp, height = 86.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(colors.surface2),
                        )
                    } else {
                        Box(
                            modifier = Modifier
                                .size(width = 62.dp, height = 86.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(colors.surface2),
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(Icons.Rounded.Movie, contentDescription = null, tint = colors.textMuted)
                        }
                    }

                    Spacer(modifier = Modifier.width(12.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = item.displayName,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            color = colors.text,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (item.nameCn.isNotBlank() && item.name.isNotBlank() && item.name != item.nameCn) {
                            Text(
                                text = item.name,
                                fontSize = 11.sp,
                                color = colors.textMuted,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }

                        Spacer(modifier = Modifier.height(7.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "已看 ${item.watchedEps} / ${if (item.totalEps > 0) item.totalEps else "?"} 集",
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.textSub,
                            )
                            if (item.nextSort != null) {
                                Text(
                                    text = "下一集：第${item.nextSort}话",
                                    fontSize = 11.sp,
                                    color = colors.primary,
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(5.dp))
                        LinearProgressIndicator(
                            progress = { progress },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(6.dp)
                                .clip(RoundedCornerShape(999.dp)),
                            color = when {
                                hasUnwatched -> colors.amber
                                caughtUp -> colors.green
                                else -> colors.primary
                            },
                            trackColor = colors.surfaceVariant,
                        )
                        Spacer(modifier = Modifier.height(7.dp))

                        val badgeText = when {
                            hasUnwatched -> {
                                val preview = item.unwatchedAiredSorts.take(3).joinToString("、") { "第${it}话" }
                                val more = if (item.unwatchedAiredSorts.size > 3) " 等共${item.unwatchedAiredSorts.size}集" else ""
                                "已更新未看：$preview$more"
                            }
                            caughtUp -> "已追平最新"
                            else -> item.statusLabel.ifBlank { "在看中" }
                        }
                        TagBadge(
                            text = badgeText,
                            bg = when {
                                hasUnwatched -> colors.amberBg
                                caughtUp -> colors.greenBg
                                else -> colors.surface2
                            },
                            fg = when {
                                hasUnwatched -> colors.amber
                                caughtUp -> colors.green
                                else -> colors.textSub
                            },
                        )
                    }
                }
            }
        }
    }
}

// =========================================================================
// 5. 表情包库（Stickers）
// =========================================================================
@Composable
private fun StickersSubScreen(
    stickers: List<StickerItemDto>,
    isLoading: Boolean,
    resolveMediaUrl: (String) -> String,
    onUploadClick: () -> Unit,
    onPreview: (StickerItemDto) -> Unit,
    onDelete: (StickerItemDto) -> Unit,
) {
    val colors = YukisaiTheme.colors
    if (isLoading && stickers.isEmpty()) {
        LoadingBox()
        return
    }
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (stickers.isEmpty()) {
            item(key = "empty_stickers") {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 48.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("表情包库还是空的", fontSize = 14.sp, color = colors.textSub)
                    Spacer(modifier = Modifier.height(10.dp))
                    Button(
                        onClick = onUploadClick,
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.primary),
                    ) {
                        Icon(Icons.Rounded.Upload, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("上传第一张表情包")
                    }
                }
            }
        } else {
            val rows = stickers.chunked(3)
            items(rows.size, key = { "st_row_$it" }) { rowIdx ->
                val rowItems = rows[rowIdx]
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(9.dp),
                ) {
                    rowItems.forEach { st ->
                        val fullUrl = resolveMediaUrl(st.previewUrl)
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(14.dp))
                                .background(colors.surface)
                                .border(1.dp, colors.border, RoundedCornerShape(14.dp))
                                .padding(6.dp),
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .aspectRatio(1f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(colors.surface2)
                                    .clickable { onPreview(st) },
                            ) {
                                AsyncImage(
                                    model = fullUrl,
                                    contentDescription = st.filename,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize(),
                                )
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .padding(4.dp)
                                        .size(22.dp)
                                        .clip(CircleShape)
                                        .background(Color.Black.copy(alpha = 0.58f))
                                        .clickable { onDelete(st) },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.Close,
                                        contentDescription = "删除",
                                        tint = Color.White,
                                        modifier = Modifier.size(13.dp),
                                    )
                                }
                            }
                            Spacer(modifier = Modifier.height(5.dp))
                            Text(
                                text = st.tags.takeIf { it.isNotEmpty() }?.joinToString(" · ") ?: st.filename,
                                fontSize = 10.5.sp,
                                lineHeight = 14.sp,
                                color = colors.textSub,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    repeat(3 - rowItems.size) {
                        Spacer(modifier = Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

// =========================================================================
// 6. 相处默契（Persona Evolution）
// =========================================================================
private val EVOLUTION_CATEGORIES = listOf("语气默契", "共同梗", "相处偏好", "避雷点")

@Composable
private fun EvolutionSubScreen(
    enabled: Boolean,
    mode: String,
    maxActive: Int,
    lastEvolvedAt: String?,
    notes: List<PersonaEvolutionNoteDto>,
    isLoading: Boolean,
    isRunning: Boolean,
    isMutating: Boolean,
    onRunNow: () -> Unit,
    onAddClick: () -> Unit,
    onApprove: (PersonaEvolutionNoteDto) -> Unit,
    onIgnore: (PersonaEvolutionNoteDto) -> Unit,
    onTogglePin: (PersonaEvolutionNoteDto) -> Unit,
    onEdit: (PersonaEvolutionNoteDto) -> Unit,
    onDelete: (PersonaEvolutionNoteDto) -> Unit,
) {
    val colors = YukisaiTheme.colors
    if (isLoading && notes.isEmpty() && lastEvolvedAt.isNullOrBlank()) {
        LoadingBox()
        return
    }
    val pendingNotes = remember(notes) { notes.filter { it.isPending } }
    val activeNotes = remember(notes) {
        notes.filterNot { it.isPending }
            .sortedWith(compareByDescending<PersonaEvolutionNoteDto> { it.isPinned }.thenByDescending { it.updatedAt })
    }
    val modeLabel = if (mode.equals("review", ignoreCase = true)) "先审后用" else "自动生效"
    val lastText = lastEvolvedAt?.takeIf { it.isNotBlank() }?.let { MemoryViewModel.formatBeijingDateTime(it) } ?: "尚未复盘"

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // 顶部概览卡片
        item(key = "evo_overview") {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.surface)
                    .border(1.dp, colors.border, RoundedCornerShape(16.dp))
                    .padding(14.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Rounded.AutoAwesome,
                            contentDescription = null,
                            tint = colors.primary,
                            modifier = Modifier.size(16.dp),
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "相处默契自进化",
                            fontSize = 14.5.sp,
                            fontWeight = FontWeight.Bold,
                            color = colors.text,
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (!enabled) {
                            TagBadge(text = "已暂停", bg = colors.redBg, fg = colors.red)
                        }
                        TagBadge(
                            text = modeLabel,
                            bg = if (mode.equals("review", ignoreCase = true)) colors.amberBg else colors.greenBg,
                            fg = if (mode.equals("review", ignoreCase = true)) colors.amber else colors.green,
                        )
                    }
                }
                Spacer(modifier = Modifier.height(6.dp))
                Text(
                    text = "上次复盘：$lastText  ·  生效中 ${activeNotes.size} / $maxActive 条",
                    fontSize = 12.sp,
                    color = colors.textSub,
                )
                Text(
                    text = "雪菜每周会自动复盘近期私聊提炼默契要点；点击锁形图标可置顶保护，防止自动迭代覆盖。",
                    fontSize = 11.5.sp,
                    lineHeight = 16.sp,
                    color = colors.textMuted,
                    modifier = Modifier.padding(top = 3.dp),
                )
                Spacer(modifier = Modifier.height(10.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Button(
                        onClick = onRunNow,
                        enabled = !isRunning && !isMutating,
                        shape = RoundedCornerShape(11.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = colors.primary),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                        modifier = Modifier.weight(1f),
                    ) {
                        if (isRunning) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(14.dp),
                                strokeWidth = 2.dp,
                                color = Color.White,
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("复盘提炼中…", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                        } else {
                            Icon(Icons.Rounded.AutoAwesome, contentDescription = null, modifier = Modifier.size(15.dp))
                            Spacer(modifier = Modifier.width(5.dp))
                            Text("立即复盘", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                    OutlinedButton(
                        onClick = onAddClick,
                        enabled = !isMutating,
                        shape = RoundedCornerShape(11.dp),
                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp),
                    ) {
                        Icon(Icons.Rounded.Add, contentDescription = null, modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("手动新增", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }

        // 待审核建议区（仅在有 pending 时渲染）
        if (pendingNotes.isNotEmpty()) {
            item(key = "evo_pending_header") {
                Text(
                    text = "待审核建议（${pendingNotes.size}）",
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.noteAccent,
                    modifier = Modifier.padding(top = 4.dp, start = 2.dp),
                )
            }
            items(pendingNotes, key = { "evo_pending_${it.noteId}" }) { note ->
                val (catBg, catFg) = evolutionCategoryColors(note.category)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.noteBg)
                        .border(1.dp, colors.noteBorder, RoundedCornerShape(14.dp))
                        .padding(12.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        TagBadge(text = note.category.ifBlank { "待审默契" }, bg = catBg, fg = catFg)
                        TagBadge(text = "待审核", bg = colors.amberBg, fg = colors.amber)
                    }
                    Spacer(modifier = Modifier.height(7.dp))
                    Text(
                        text = note.content,
                        fontSize = 13.5.sp,
                        lineHeight = 20.sp,
                        color = colors.text,
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                    ) {
                        OutlinedButton(
                            onClick = { onIgnore(note) },
                            enabled = !isMutating,
                            shape = RoundedCornerShape(9.dp),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                        ) {
                            Text("忽略", fontSize = 12.sp, color = colors.textSub)
                        }
                        Button(
                            onClick = { onApprove(note) },
                            enabled = !isMutating,
                            shape = RoundedCornerShape(9.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = colors.primary),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 4.dp),
                        ) {
                            Icon(Icons.Rounded.Check, contentDescription = null, modifier = Modifier.size(14.dp))
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("采纳生效", fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }

        // 生效中列表
        item(key = "evo_active_header") {
            Text(
                text = "生效中的相处默契（${activeNotes.size}）",
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Bold,
                color = colors.textSub,
                modifier = Modifier.padding(top = 4.dp, start = 2.dp),
            )
        }
        if (activeNotes.isEmpty()) {
            item(key = "evo_empty") {
                EmptyHint("还没有生效中的相处默契，点击上方「立即复盘」或「手动新增」即可沉淀")
            }
        } else {
            items(activeNotes, key = { "evo_active_${it.noteId}" }) { note ->
                val (catBg, catFg) = evolutionCategoryColors(note.category)
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.surface)
                        .border(
                            1.dp,
                            if (note.isPinned) colors.lock.copy(alpha = 0.45f) else colors.border,
                            RoundedCornerShape(14.dp),
                        )
                        .clickable { onEdit(note) }
                        .padding(12.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            TagBadge(text = note.category.ifBlank { "默契" }, bg = catBg, fg = catFg)
                            if (note.isPinned) {
                                TagBadge(text = "置顶保护", bg = colors.lockBg, fg = colors.lock)
                            }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            IconButton(
                                onClick = { onTogglePin(note) },
                                enabled = !isMutating,
                                modifier = Modifier.size(30.dp),
                            ) {
                                Icon(
                                    imageVector = if (note.isPinned) Icons.Rounded.Lock else Icons.Rounded.LockOpen,
                                    contentDescription = if (note.isPinned) "取消置顶保护" else "置顶保护",
                                    tint = if (note.isPinned) colors.lock else colors.textMuted,
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                            IconButton(
                                onClick = { onEdit(note) },
                                enabled = !isMutating,
                                modifier = Modifier.size(30.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Edit,
                                    contentDescription = "编辑",
                                    tint = colors.textSub,
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                            IconButton(
                                onClick = { onDelete(note) },
                                enabled = !isMutating,
                                modifier = Modifier.size(30.dp),
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.DeleteOutline,
                                    contentDescription = "删除",
                                    tint = colors.red,
                                    modifier = Modifier.size(16.dp),
                                )
                            }
                        }
                    }
                    Spacer(modifier = Modifier.height(5.dp))
                    Text(
                        text = note.content,
                        fontSize = 13.5.sp,
                        lineHeight = 20.sp,
                        color = colors.text,
                    )
                }
            }
        }
    }
}

@Composable
private fun evolutionCategoryColors(category: String): Pair<Color, Color> {
    val colors = YukisaiTheme.colors
    return when (category.trim()) {
        "语气默契" -> colors.primaryContainer to colors.onPrimaryContainer
        "共同梗" -> colors.amberBg to colors.amber
        "相处偏好" -> colors.greenBg to colors.green
        "避雷点" -> colors.redBg to colors.red
        else -> colors.surface2 to colors.textSub
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EvolutionNoteEditorDialog(
    existing: PersonaEvolutionNoteDto?,
    isMutating: Boolean,
    onDismiss: () -> Unit,
    onSubmit: (category: String, content: String, pinned: Boolean) -> Unit,
) {
    val colors = YukisaiTheme.colors
    var category by remember(existing) {
        mutableStateOf(existing?.category?.takeIf { it.isNotBlank() } ?: EVOLUTION_CATEGORIES.first())
    }
    var content by remember(existing) { mutableStateOf(existing?.content.orEmpty()) }
    var pinned by remember(existing) { mutableStateOf(existing?.isPinned ?: false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        title = {
            Text(
                text = if (existing == null) "手动新增相处默契" else "编辑相处默契",
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                color = colors.text,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("分类", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = colors.textSub)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    EVOLUTION_CATEGORIES.forEach { cat ->
                        val active = category == cat
                        val (catBg, catFg) = evolutionCategoryColors(cat)
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(if (active) catBg else colors.surface2)
                                .border(
                                    1.dp,
                                    if (active) catFg else colors.border,
                                    RoundedCornerShape(999.dp),
                                )
                                .clickable { category = cat }
                                .padding(horizontal = 10.dp, vertical = 5.dp),
                        ) {
                            Text(
                                text = cat,
                                fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                                color = if (active) catFg else colors.textSub,
                            )
                        }
                    }
                }
                OutlinedTextField(
                    value = content,
                    onValueChange = { content = it },
                    label = { Text("默契内容（简明具体，便于实时注入）", fontSize = 12.sp) },
                    placeholder = { Text("例如：吐槽工作烦躁时先顺着安慰，不要急着讲道理", fontSize = 12.sp) },
                    minLines = 2,
                    maxLines = 5,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text("置顶保护（防自动覆盖）", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
                        Text("开启后每周自动复盘不会删改或挤掉此条", fontSize = 11.sp, color = colors.textMuted)
                    }
                    Switch(
                        checked = pinned,
                        onCheckedChange = { pinned = it },
                        colors = SwitchDefaults.colors(checkedTrackColor = colors.lock),
                    )
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSubmit(category, content, pinned) },
                enabled = !isMutating && content.isNotBlank(),
            ) {
                Text(
                    text = if (existing == null) "新增" else "保存",
                    color = colors.primary,
                    fontWeight = FontWeight.Bold,
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("取消", color = colors.textSub)
            }
        },
    )
}

// =========================================================================
// 弹窗组件
// =========================================================================
@Composable
private fun EditFactDialog(
    fact: ProfileFactDto,
    isMutating: Boolean,
    onDismiss: () -> Unit,
    onSave: (String, String, Int) -> Unit,
) {
    val colors = YukisaiTheme.colors
    var category by remember(fact) { mutableStateOf(fact.category) }
    var text by remember(fact) { mutableStateOf(fact.factText) }
    var weight by remember(fact) { mutableIntStateOf(fact.weight) }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        title = { Text("编辑长期画像", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = category,
                    onValueChange = { category = it },
                    label = { Text("分类", fontSize = 12.sp) },
                    singleLine = true,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = text,
                    onValueChange = { text = it },
                    label = { Text("画像内容", fontSize = 12.sp) },
                    minLines = 2,
                    maxLines = 5,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column {
                        Text("置顶锁定保护（权重 ≥ 90）", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
                        Text("当前权重：$weight", fontSize = 11.sp, color = colors.textMuted)
                    }
                    Switch(
                        checked = weight >= 90,
                        onCheckedChange = { pinned -> weight = if (pinned) 95 else 60 },
                        colors = SwitchDefaults.colors(checkedTrackColor = colors.lock),
                    )
                }
                Slider(
                    value = weight.toFloat(),
                    onValueChange = { weight = it.roundToInt() },
                    valueRange = 10f..100f,
                    colors = SliderDefaults.colors(
                        thumbColor = if (weight >= 90) colors.lock else colors.primary,
                        activeTrackColor = if (weight >= 90) colors.lock else colors.primary,
                    ),
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(category, text, weight) },
                enabled = !isMutating && text.isNotBlank(),
            ) {
                Text("保存", color = colors.primary, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("取消", color = colors.textSub)
            }
        },
    )
}

@Composable
private fun CreateReminderDialog(
    isMutating: Boolean,
    onDismiss: () -> Unit,
    onCreate: (String, String) -> Unit,
) {
    val colors = YukisaiTheme.colors
    var content by remember { mutableStateOf("") }
    var timeExpr by remember { mutableStateOf("明天 08:30") }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        title = { Text("新建定时提醒", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = content,
                    onValueChange = { content = it },
                    label = { Text("提醒内容", fontSize = 12.sp) },
                    placeholder = { Text("例如：记得吃药 / 交实验报告", fontSize = 12.sp) },
                    singleLine = false,
                    maxLines = 3,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = timeExpr,
                    onValueChange = { timeExpr = it },
                    label = { Text("时间表达式", fontSize = 12.sp) },
                    placeholder = { Text("明天 08:30 / 30分钟后 / 每天 09:00", fontSize = 12.sp) },
                    singleLine = true,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Text(
                    text = "支持：「30分钟后」「明天 08:30」「每天 09:00」「2026-12-20 20:00」",
                    fontSize = 11.sp,
                    color = colors.textMuted,
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onCreate(content, timeExpr) },
                enabled = !isMutating && content.isNotBlank() && timeExpr.isNotBlank(),
            ) {
                Text("创建", color = colors.primary, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = colors.textSub) }
        },
    )
}

@Composable
private fun UploadStickerDialog(
    isMutating: Boolean,
    onDismiss: () -> Unit,
    onUpload: (Uri, String) -> Unit,
) {
    val colors = YukisaiTheme.colors
    var pickedUri by remember { mutableStateOf<Uri?>(null) }
    var filename by remember { mutableStateOf("") }

    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            pickedUri = uri
            if (filename.isBlank()) {
                filename = "setsuna_smile"
            }
        }
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        title = { Text("上传表情包", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text) },
        text = {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (pickedUri != null) {
                    AsyncImage(
                        model = pickedUri,
                        contentDescription = "已选表情包",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .size(110.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(colors.surface2)
                            .border(1.dp, colors.border, RoundedCornerShape(12.dp)),
                    )
                }
                OutlinedButton(
                    onClick = { launcher.launch("image/*") },
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(if (pickedUri == null) "从相册选择图片（≤ 5MB）" else "重新选择图片")
                }
                OutlinedTextField(
                    value = filename,
                    onValueChange = { filename = it },
                    label = { Text("标签文件名（自动补扩展名）", fontSize = 12.sp) },
                    placeholder = { Text("例如：害羞_微笑 或 happy_wave", fontSize = 12.sp) },
                    singleLine = true,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { pickedUri?.let { onUpload(it, filename) } },
                enabled = !isMutating && pickedUri != null && filename.isNotBlank(),
            ) {
                Text(if (isMutating) "上传中…" else "上传", color = colors.primary, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = colors.textSub) }
        },
    )
}

@Composable
private fun ConfirmDeleteDialog(
    title: String,
    message: String,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        title = { Text(title, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.text) },
        text = { Text(message, fontSize = 13.sp, lineHeight = 19.sp, color = colors.textSub) },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text("确认删除", color = colors.red, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("取消", color = colors.textSub) }
        },
    )
}

@Composable
private fun TagBadge(text: String, bg: Color, fg: Color) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .padding(horizontal = 8.dp, vertical = 2.dp),
    ) {
        Text(text = text, fontSize = 10.5.sp, fontWeight = FontWeight.SemiBold, color = fg)
    }
}

@Composable
private fun LoadingBox() {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        CircularProgressIndicator(color = YukisaiTheme.colors.primary)
    }
}

@Composable
private fun EmptyHint(text: String) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 56.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text = text, fontSize = 13.5.sp, color = YukisaiTheme.colors.textMuted)
    }
}
