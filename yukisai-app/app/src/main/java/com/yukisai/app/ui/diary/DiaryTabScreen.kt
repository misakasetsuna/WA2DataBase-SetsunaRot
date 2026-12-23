package com.yukisai.app.ui.diary

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.ChevronLeft
import androidx.compose.material.icons.rounded.ChevronRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudDownload
import androidx.compose.material.icons.rounded.CloudQueue
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.yukisai.app.R
import com.yukisai.app.data.DiaryEntryItem
import com.yukisai.app.data.DiaryStage
import com.yukisai.app.ui.theme.YukisaiTheme
import java.io.File
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DiaryTabScreen(
    uiState: DiaryUiState,
    hasAllFilesAccess: Boolean,
    todayDate: String,
    onSearchChange: (String) -> Unit,
    onViewModeChange: (DiaryViewMode) -> Unit,
    onShiftMonth: (Long) -> Unit,
    onSelectCalendarDate: (String) -> Unit,
    onOpenEntry: (DiaryEntryItem) -> Unit,
    onOpenOrCreateDate: (String) -> Unit,
    onPullCloudDraft: () -> Unit,
    onTriggerSync: () -> Unit,
    onShowNotice: (String) -> Unit,
    onDismissBanner: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    val context = LocalContext.current
    var searchExpanded by remember { mutableStateOf(false) }
    var showOnThisDaySheet by remember { mutableStateOf(false) }
    var showFabMenu by remember { mutableStateOf(false) }

    val filteredEntries = remember(uiState.entries, uiState.searchQuery) {
        val q = uiState.searchQuery.trim()
        if (q.isEmpty()) {
            uiState.entries
        } else {
            uiState.entries.filter { e ->
                e.date.contains(q, ignoreCase = true) ||
                    e.userBody.contains(q, ignoreCase = true) ||
                    e.setsunaNote.contains(q, ignoreCase = true) ||
                    e.mood.contains(q, ignoreCase = true) ||
                    e.tags.any { it.contains(q, ignoreCase = true) }
            }
        }
    }

    val groupedByMonth = remember(filteredEntries) {
        filteredEntries.groupBy { it.date.take(7) } // YYYY-MM
    }

    val entryByDate = remember(uiState.entries) {
        uiState.entries.associateBy { it.date }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // ========== TopAppBar ==========
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .padding(start = 16.dp, end = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "Yukisai",
                        fontSize = 19.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(colors.surface2)
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                    ) {
                        Text(
                            text = "${uiState.entries.size} 篇",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Medium,
                            color = colors.textSub,
                        )
                    }
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    // 历史今日专属 TopAppBar 入口（有往年同日日记时显示暖色角标小圆点）
                    IconButton(onClick = {
                        if (uiState.onThisDayEntries.isNotEmpty()) {
                            showOnThisDaySheet = true
                        } else {
                            onShowNotice("往年今天还没有留下日记")
                        }
                    }) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = Icons.Rounded.History,
                                contentDescription = "历史今日",
                                tint = if (uiState.onThisDayEntries.isNotEmpty()) colors.noteAccent else colors.textSub,
                            )
                            if (uiState.onThisDayEntries.isNotEmpty()) {
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .size(7.dp)
                                        .clip(CircleShape)
                                        .background(colors.noteAccent),
                                )
                            }
                        }
                    }
                    IconButton(onClick = {
                        searchExpanded = !searchExpanded
                        if (!searchExpanded) onSearchChange("")
                    }) {
                        Icon(
                            imageVector = if (searchExpanded) Icons.Rounded.Close else Icons.Rounded.Search,
                            contentDescription = "搜索",
                            tint = colors.textSub,
                        )
                    }
                    IconButton(
                        onClick = onPullCloudDraft,
                        enabled = !uiState.isPullingCloudDraft,
                    ) {
                        if (uiState.isPullingCloudDraft) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = colors.primary,
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Rounded.CloudDownload,
                                contentDescription = "拉取今日云端初稿",
                                tint = colors.textSub,
                            )
                        }
                    }
                    IconButton(
                        onClick = onTriggerSync,
                        enabled = !uiState.syncProgress.inProgress,
                    ) {
                        if (uiState.syncProgress.inProgress) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = colors.primary,
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Rounded.Sync,
                                contentDescription = "增量同步到 VPS",
                                tint = colors.primary,
                            )
                        }
                    }
                }
            }

            // ========== 搜索输入框 ==========
            if (searchExpanded) {
                OutlinedTextField(
                    value = uiState.searchQuery,
                    onValueChange = onSearchChange,
                    placeholder = { Text("搜索日期、正文、雪菜小记或标签…", fontSize = 13.sp) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 4.dp),
                )
            }

            // ========== 分段控制器：时间线 / 日历 ==========
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 6.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(12.dp))
                    .padding(3.dp),
                horizontalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                listOf(DiaryViewMode.TIMELINE to "时间线", DiaryViewMode.CALENDAR to "日历").forEach { (mode, label) ->
                    val active = uiState.viewMode == mode
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(32.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .background(if (active) colors.surface else Color.Transparent)
                            .clickable { onViewModeChange(mode) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = label,
                            fontSize = 12.5.sp,
                            fontWeight = if (active) FontWeight.Bold else FontWeight.SemiBold,
                            color = if (active) colors.primary else colors.textSub,
                        )
                    }
                }
            }

            // ========== Android 11+ 全盘存储权限提示条 ==========
            if (!hasAllFilesAccess && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.amberBg)
                        .clickable {
                            val intent = Intent(
                                Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                                Uri.parse("package:${context.packageName}"),
                            )
                            context.startActivity(intent)
                        }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        modifier = Modifier.weight(1f),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.FolderOpen,
                            contentDescription = null,
                            tint = colors.amber,
                            modifier = Modifier.size(16.dp),
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = "点此授予外部存储权限，直接读取 Documents/YukisaiDiary",
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = colors.amber,
                        )
                    }
                    Icon(
                        imageVector = Icons.Rounded.ChevronRight,
                        contentDescription = null,
                        tint = colors.amber,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }

            // ========== 同步进度条 / 状态提示条 ==========
            if (uiState.syncProgress.inProgress) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(11.dp))
                        .background(colors.primaryContainer)
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = uiState.syncProgress.currentStep,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.onPrimaryContainer,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                        if (uiState.syncProgress.total > 0) {
                            Text(
                                text = "${uiState.syncProgress.completed}/${uiState.syncProgress.total}",
                                fontSize = 11.sp,
                                color = colors.onPrimaryContainer,
                            )
                        }
                    }
                    Spacer(modifier = Modifier.height(6.dp))
                    if (uiState.syncProgress.total > 0) {
                        LinearProgressIndicator(
                            progress = {
                                (uiState.syncProgress.completed.toFloat() / uiState.syncProgress.total.toFloat())
                                    .coerceIn(0f, 1f)
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(4.dp)
                                .clip(RoundedCornerShape(999.dp)),
                            color = colors.primary,
                        )
                    } else {
                        LinearProgressIndicator(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(4.dp)
                                .clip(RoundedCornerShape(999.dp)),
                            color = colors.primary,
                        )
                    }
                }
            } else if (!uiState.statusBanner.isNullOrBlank()) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(11.dp))
                        .background(colors.primaryContainer)
                        .padding(horizontal = 12.dp, vertical = 7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = uiState.statusBanner,
                        fontSize = 12.sp,
                        color = colors.onPrimaryContainer,
                        modifier = Modifier.weight(1f),
                    )
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "关闭提示",
                        tint = colors.onPrimaryContainer,
                        modifier = Modifier
                            .size(16.dp)
                            .clickable { onDismissBanner() },
                    )
                }
            }

            // ========== 主视图切换：时间线 / 日历 ==========
            if (uiState.viewMode == DiaryViewMode.TIMELINE) {
                TimelineContent(
                    groupedByMonth = groupedByMonth,
                    isLoading = uiState.isLoading,
                    todayDate = todayDate,
                    onOpenEntry = onOpenEntry,
                )
            } else {
                CalendarContent(
                    month = uiState.calendarMonth,
                    todayDate = todayDate,
                    selectedDate = uiState.selectedCalendarDate.ifBlank { todayDate },
                    entryByDate = entryByDate,
                    onShiftMonth = onShiftMonth,
                    onSelectDate = onSelectCalendarDate,
                    onOpenEntry = onOpenEntry,
                    onCreateDate = onOpenOrCreateDate,
                )
            }
        }

        // ========== 右下角悬浮按钮（写今日 / 拉取云端初稿） ==========
        val hasToday = entryByDate.containsKey(todayDate)
        ExtendedFloatingActionButton(
            onClick = { showFabMenu = true },
            containerColor = colors.primary,
            contentColor = colors.onPrimary,
            shape = RoundedCornerShape(18.dp),
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 16.dp, bottom = 16.dp),
            icon = {
                Icon(
                    imageVector = Icons.Rounded.Edit,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                )
            },
            text = {
                Text(
                    text = if (hasToday) "打开今日" else "写今天",
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            },
        )
    }

    // ========== FAB 快捷操作 BottomSheet ==========
    if (showFabMenu) {
        ModalBottomSheet(
            onDismissRequest = { showFabMenu = false },
            containerColor = colors.surface,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 18.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text(
                    text = "今日日记 · $todayDate",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                )
                FabSheetAction(
                    icon = Icons.Rounded.Edit,
                    title = if (entryByDate.containsKey(todayDate)) "打开并继续编辑今日日记" else "直接手写今日日记",
                    subtitle = "保存为纯明文 YYYY/MM/$todayDate.md",
                    onClick = {
                        showFabMenu = false
                        onOpenOrCreateDate(todayDate)
                    },
                )
                FabSheetAction(
                    icon = Icons.Rounded.CloudDownload,
                    title = "从云端拉取今日初稿（V1）",
                    subtitle = "若今天聊过天但还没生成，自动触发云端整理初版流水账",
                    onClick = {
                        showFabMenu = false
                        onPullCloudDraft()
                    },
                )
                Spacer(modifier = Modifier.height(16.dp))
            }
        }
    }

    // ========== 历史今日（On This Day）BottomSheet ==========
    if (showOnThisDaySheet) {
        ModalBottomSheet(
            onDismissRequest = { showOnThisDaySheet = false },
            containerColor = colors.surface,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 8.dp),
            ) {
                Text(
                    text = "历史今日（共 ${uiState.onThisDayEntries.size} 篇往年记忆）",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.noteAccent,
                )
                Spacer(modifier = Modifier.height(10.dp))
                uiState.onThisDayEntries.forEach { entry ->
                    DiaryCompactCard(
                        entry = entry,
                        isToday = false,
                        onClick = {
                            showOnThisDaySheet = false
                            onOpenEntry(entry)
                        },
                    )
                }
                Spacer(modifier = Modifier.height(20.dp))
            }
        }
    }
}

@Composable
private fun TimelineContent(
    groupedByMonth: Map<String, List<DiaryEntryItem>>,
    isLoading: Boolean,
    todayDate: String,
    onOpenEntry: (DiaryEntryItem) -> Unit,
) {
    val colors = YukisaiTheme.colors
    if (isLoading && groupedByMonth.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = colors.primary)
        }
        return
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 88.dp),
    ) {
        if (groupedByMonth.isEmpty()) {
            item(key = "empty_state") {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 56.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = "还没有日记记录",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textSub,
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "点击右下角写今天，或导入 YukisaiDiary 到手机 Documents/YukisaiDiary",
                        fontSize = 12.5.sp,
                        color = colors.textMuted,
                    )
                }
            }
        } else {
            groupedByMonth.forEach { (ym, monthEntries) ->
                val parts = ym.split("-")
                val headerLabel = if (parts.size == 2) "${parts[0]}年 ${parts[1]}月" else ym
                item(key = "month_$ym") {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 6.dp, bottom = 6.dp, start = 2.dp, end = 2.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = headerLabel,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = colors.textMuted,
                        )
                        Text(
                            text = "${monthEntries.size} 篇",
                            fontSize = 11.sp,
                            color = colors.textMuted,
                        )
                    }
                }
                items(monthEntries, key = { it.date }) { entry ->
                    DiaryCompactCard(
                        entry = entry,
                        isToday = entry.date == todayDate,
                        onClick = { onOpenEntry(entry) },
                    )
                }
            }
        }
    }
}

@Composable
private fun DiaryCompactCard(
    entry: DiaryEntryItem,
    isToday: Boolean,
    onClick: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    val parsedDate = remember(entry.date) { runCatching { LocalDate.parse(entry.date) }.getOrNull() }
    val dayNum = parsedDate?.dayOfMonth?.toString()?.padStart(2, '0') ?: entry.date.takeLast(2)
    val weekdayText = remember(parsedDate) {
        when (parsedDate?.dayOfWeek) {
            DayOfWeek.MONDAY -> "周一"
            DayOfWeek.TUESDAY -> "周二"
            DayOfWeek.WEDNESDAY -> "周三"
            DayOfWeek.THURSDAY -> "周四"
            DayOfWeek.FRIDAY -> "周五"
            DayOfWeek.SATURDAY -> "周六"
            DayOfWeek.SUNDAY -> "周日"
            null -> ""
        }
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 9.dp)
            .clip(RoundedCornerShape(15.dp))
            .background(colors.surface)
            .border(1.dp, colors.border, RoundedCornerShape(15.dp))
            .clickable { onClick() }
            .padding(horizontal = 12.dp, vertical = 11.dp),
    ) {
        // 左侧竖排日期列（还原原型 .dc-date）
        Column(
            modifier = Modifier
                .width(42.dp)
                .padding(end = 8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = dayNum,
                fontSize = 22.sp,
                fontWeight = FontWeight.SemiBold,
                color = if (isToday) colors.primary else colors.text,
                lineHeight = 24.sp,
            )
            Spacer(modifier = Modifier.height(3.dp))
            Text(
                text = weekdayText,
                fontSize = 11.sp,
                fontWeight = if (isToday) FontWeight.SemiBold else FontWeight.Normal,
                color = if (isToday) colors.primary else colors.textMuted,
            )
        }

        // 右侧主内容列
        Column(modifier = Modifier.weight(1f)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = listOfNotNull(
                        entry.time.ifBlank { null },
                        entry.mood.ifBlank { null },
                        if (entry.source == "diarium") "Diarium" else null,
                    ).joinToString(" · ").ifBlank { entry.date },
                    fontSize = 11.5.sp,
                    color = colors.textMuted,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    if (entry.stage == DiaryStage.DRAFT && !entry.hasSetsunaNote) {
                        StatusPill(text = "初稿", bg = colors.primaryContainer, fg = colors.onPrimaryContainer)
                    } else if (entry.hasSetsunaNote) {
                        StatusPill(text = "雪菜小记", bg = colors.noteBg2, fg = colors.noteAccent)
                    }
                    Box(
                        modifier = Modifier
                            .size(18.dp)
                            .clip(CircleShape)
                            .background(if (entry.syncedToCloud) colors.greenBg else colors.surface2),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = if (entry.syncedToCloud) Icons.Rounded.CloudDone else Icons.Rounded.CloudQueue,
                            contentDescription = if (entry.syncedToCloud) "已同步" else "仅本地",
                            tint = if (entry.syncedToCloud) colors.green else colors.textMuted,
                            modifier = Modifier.size(11.dp),
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(6.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Text(
                    text = entry.excerpt.ifBlank { "（无正文）" },
                    fontSize = 13.5.sp,
                    lineHeight = 20.sp,
                    color = colors.textSub,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                if (entry.firstImagePath != null) {
                    AsyncImage(
                        model = File(entry.firstImagePath),
                        contentDescription = null,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(54.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .border(0.5.dp, colors.border, RoundedCornerShape(10.dp)),
                    )
                }
            }

            // 温润暖色雪菜小记一行预览（还原原型 .dc-note）
            if (entry.setsunaNote.isNotBlank()) {
                Spacer(modifier = Modifier.height(8.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(colors.noteBg)
                        .border(0.5.dp, colors.noteBorder, RoundedCornerShape(10.dp))
                        .padding(horizontal = 8.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Image(
                        painter = painterResource(id = R.drawable.ic_yukisai_brand),
                        contentDescription = null,
                        modifier = Modifier
                            .size(16.dp)
                            .clip(CircleShape),
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = entry.setsunaNote.replace("\n", " "),
                        fontSize = 12.sp,
                        color = colors.noteText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            // 附件计数脚标
            if (entry.attachments.isNotEmpty()) {
                Spacer(modifier = Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = Icons.Rounded.Image,
                        contentDescription = null,
                        tint = colors.textMuted,
                        modifier = Modifier.size(12.dp),
                    )
                    Spacer(modifier = Modifier.width(4.dp))
                    Text(
                        text = "${entry.attachments.size} 个附件",
                        fontSize = 11.sp,
                        color = colors.textMuted,
                    )
                }
            }
        }
    }
}

@Composable
private fun CalendarContent(
    month: YearMonth,
    todayDate: String,
    selectedDate: String,
    entryByDate: Map<String, DiaryEntryItem>,
    onShiftMonth: (Long) -> Unit,
    onSelectDate: (String) -> Unit,
    onOpenEntry: (DiaryEntryItem) -> Unit,
    onCreateDate: (String) -> Unit,
) {
    val colors = YukisaiTheme.colors
    val firstDayOfMonth = month.atDay(1)
    val leadingBlanks = firstDayOfMonth.dayOfWeek.value % 7 // Sun = 0 .. Sat = 6
    val daysInMonth = month.lengthOfMonth()
    val totalCells = ((leadingBlanks + daysInMonth + 6) / 7) * 7
    val selectedEntry = entryByDate[selectedDate]

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 4.dp, bottom = 88.dp),
    ) {
        item(key = "calendar_card") {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(colors.surface)
                    .border(1.dp, colors.border, RoundedCornerShape(18.dp))
                    .padding(12.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    IconButton(onClick = { onShiftMonth(-1) }) {
                        Icon(Icons.Rounded.ChevronLeft, contentDescription = "上月", tint = colors.textSub)
                    }
                    Text(
                        text = "${month.year}年 ${month.monthValue.toString().padStart(2, '0')}月",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                    IconButton(onClick = { onShiftMonth(1) }) {
                        Icon(Icons.Rounded.ChevronRight, contentDescription = "下月", tint = colors.textSub)
                    }
                }

                Row(modifier = Modifier.fillMaxWidth()) {
                    listOf("日", "一", "二", "三", "四", "五", "六").forEach { w ->
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .padding(bottom = 6.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(text = w, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = colors.textMuted)
                        }
                    }
                }

                for (row in 0 until (totalCells / 7)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 2.dp),
                    ) {
                        for (col in 0 until 7) {
                            val idx = row * 7 + col
                            val dayNum = idx - leadingBlanks + 1
                            if (dayNum !in 1..daysInMonth) {
                                Spacer(modifier = Modifier.weight(1f).height(42.dp))
                            } else {
                                val dateStr = month.atDay(dayNum).toString()
                                val entry = entryByDate[dateStr]
                                val isSelected = dateStr == selectedDate
                                val isToday = dateStr == todayDate
                                Box(
                                    modifier = Modifier
                                        .weight(1f)
                                        .height(42.dp)
                                        .padding(horizontal = 2.dp)
                                        .clip(RoundedCornerShape(11.dp))
                                        .background(
                                            when {
                                                isSelected -> colors.primary
                                                isToday -> colors.primaryContainer
                                                else -> Color.Transparent
                                            },
                                        )
                                        .clickable {
                                            onSelectDate(dateStr)
                                            if (entry != null && isSelected) {
                                                onOpenEntry(entry)
                                            }
                                        },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                        Text(
                                            text = dayNum.toString(),
                                            fontSize = 13.sp,
                                            fontWeight = if (isSelected || isToday) FontWeight.Bold else FontWeight.Medium,
                                            color = when {
                                                isSelected -> colors.onPrimary
                                                isToday -> colors.onPrimaryContainer
                                                else -> colors.text
                                            },
                                        )
                                        Spacer(modifier = Modifier.height(2.dp))
                                        Row(
                                            horizontalArrangement = Arrangement.spacedBy(3.dp),
                                            modifier = Modifier.height(5.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                        ) {
                                            if (entry != null) {
                                                Box(
                                                    modifier = Modifier
                                                        .size(4.5.dp)
                                                        .clip(CircleShape)
                                                        .background(if (isSelected) colors.onPrimary else colors.primary),
                                                )
                                                if (entry.hasSetsunaNote) {
                                                    Box(
                                                        modifier = Modifier
                                                            .size(4.5.dp)
                                                            .clip(CircleShape)
                                                            .background(
                                                                if (isSelected) Color(0xFFF8D49D) else colors.noteAccent,
                                                            ),
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                Spacer(modifier = Modifier.height(8.dp))
                HorizontalDivider(color = colors.divider)
                Spacer(modifier = Modifier.height(8.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(colors.primary))
                    Spacer(modifier = Modifier.width(5.dp))
                    Text("有日记", fontSize = 11.sp, color = colors.textMuted)
                    Spacer(modifier = Modifier.width(18.dp))
                    Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(colors.noteAccent))
                    Spacer(modifier = Modifier.width(5.dp))
                    Text("含雪菜小记", fontSize = 11.sp, color = colors.textMuted)
                }
            }
            Spacer(modifier = Modifier.height(12.dp))
        }

        item(key = "selected_day_preview") {
            if (selectedEntry != null) {
                DiaryCompactCard(
                    entry = selectedEntry,
                    isToday = selectedDate == todayDate,
                    onClick = { onOpenEntry(selectedEntry) },
                )
            } else {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.surface)
                        .border(1.dp, colors.border, RoundedCornerShape(14.dp))
                        .clickable { onCreateDate(selectedDate) }
                        .padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column {
                        Text(
                            text = "$selectedDate 暂无日记",
                            fontSize = 13.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.text,
                        )
                        Text(
                            text = "点此补记这一天的生活碎片",
                            fontSize = 12.sp,
                            color = colors.textMuted,
                        )
                    }
                    TextButton(onClick = { onCreateDate(selectedDate) }) {
                        Text("去补记", color = colors.primary, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

@Composable
private fun StatusPill(text: String, bg: Color, fg: Color) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .padding(horizontal = 7.dp, vertical = 2.dp),
    ) {
        Text(text = text, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = fg)
    }
}

@Composable
private fun FabSheetAction(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    title: String,
    subtitle: String,
    onClick: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface2)
            .clickable { onClick() }
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(38.dp)
                .clip(RoundedCornerShape(11.dp))
                .background(colors.primaryContainer),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = colors.primary, modifier = Modifier.size(20.dp))
        }
        Spacer(modifier = Modifier.width(12.dp))
        Column(modifier = Modifier.weight(1f)) {
            Text(title, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
            Text(subtitle, fontSize = 11.5.sp, color = colors.textMuted)
        }
    }
}
