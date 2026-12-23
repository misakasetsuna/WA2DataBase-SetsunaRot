package com.yukisai.app.ui.settings

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.yukisai.app.data.PromptInspectorLabels
import com.yukisai.app.data.PromptTemplateDto
import com.yukisai.app.data.PromptTraceDetailDto
import com.yukisai.app.data.PromptTraceSummaryDto
import com.yukisai.app.ui.theme.YukisaiTheme
import kotlinx.coroutines.launch

@Composable
fun PromptInspectorScreen(
    uiState: PromptInspectorUiState,
    onEnsureLoaded: () -> Unit,
    onSelectTab: (PromptInspectorTab) -> Unit,
    onSelectChannel: (String) -> Unit,
    onRefresh: () -> Unit,
    onLoadOlder: () -> Unit,
    onOpenTraceDetail: (Long) -> Unit,
    onCloseTraceDetail: () -> Unit,
    onOpenTemplateDetail: (PromptTemplateDto) -> Unit,
    onCloseTemplateDetail: () -> Unit,
    onClearError: () -> Unit,
    onBack: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbarHostState = remember { SnackbarHostState() }
    var templateChannelFilter by remember { mutableStateOf("all") }

    LaunchedEffect(Unit) {
        onEnsureLoaded()
    }

    fun copyToClipboard(label: String, text: String) {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText(label, text))
        scope.launch {
            snackbarHostState.showSnackbar("已复制「$label」（${text.length} 字）")
        }
    }

    // 返回键分层处理：优先关闭详情层，再退出透视页面
    BackHandler {
        when {
            uiState.activeTraceDetail != null -> onCloseTraceDetail()
            uiState.activeTemplateDetail != null -> onCloseTemplateDetail()
            else -> onBack()
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        Scaffold(
            containerColor = colors.bg,
            snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
        ) { innerPadding ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding),
            ) {
                when {
                    uiState.activeTraceDetail != null -> {
                        PromptTraceDetailView(
                            detail = uiState.activeTraceDetail,
                            onBack = onCloseTraceDetail,
                            onCopy = ::copyToClipboard,
                        )
                    }

                    uiState.activeTemplateDetail != null -> {
                        PromptTemplateDetailView(
                            template = uiState.activeTemplateDetail,
                            onBack = onCloseTemplateDetail,
                            onCopy = ::copyToClipboard,
                        )
                    }

                    else -> {
                        Column(modifier = Modifier.fillMaxSize()) {
                            // ========== 顶部导航栏 ==========
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(52.dp)
                                    .background(colors.surface)
                                    .padding(horizontal = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(onClick = onBack) {
                                        Icon(
                                            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                                            contentDescription = "返回",
                                            tint = colors.text,
                                        )
                                    }
                                    Text(
                                        text = "提示词透视",
                                        fontSize = 17.5.sp,
                                        fontWeight = FontWeight.Bold,
                                        color = colors.text,
                                    )
                                }
                                val busy = uiState.isLoadingTraces || uiState.isLoadingTemplates || uiState.isLoadingDetail
                                IconButton(
                                    onClick = onRefresh,
                                    enabled = !busy,
                                ) {
                                    if (busy) {
                                        CircularProgressIndicator(
                                            modifier = Modifier.size(18.dp),
                                            strokeWidth = 2.dp,
                                            color = colors.primary,
                                        )
                                    } else {
                                        Icon(
                                            imageVector = Icons.Rounded.Refresh,
                                            contentDescription = "刷新",
                                            tint = colors.textSub,
                                        )
                                    }
                                }
                            }
                            HorizontalDivider(color = colors.divider)

                            // 错误提示条
                            if (!uiState.errorMessage.isNullOrBlank()) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(horizontal = 14.dp, vertical = 6.dp)
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(colors.redBg)
                                        .padding(horizontal = 11.dp, vertical = 7.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        text = uiState.errorMessage,
                                        fontSize = 11.5.sp,
                                        color = colors.red,
                                        modifier = Modifier.weight(1f),
                                    )
                                    Icon(
                                        imageVector = Icons.Rounded.Close,
                                        contentDescription = "关闭",
                                        tint = colors.red,
                                        modifier = Modifier
                                            .size(16.dp)
                                            .clickable { onClearError() },
                                    )
                                }
                            }

                            // ========== 顶部分段切换：实时调用记录 ⇄ 静态模板总览 ==========
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 14.dp, vertical = 8.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(colors.surface2)
                                    .border(1.dp, colors.border, RoundedCornerShape(12.dp))
                                    .padding(3.dp),
                                horizontalArrangement = Arrangement.spacedBy(3.dp),
                            ) {
                                PromptInspectorTab.entries.forEach { tab ->
                                    val selected = uiState.activeTab == tab
                                    Box(
                                        modifier = Modifier
                                            .weight(1f)
                                            .height(34.dp)
                                            .clip(RoundedCornerShape(9.dp))
                                            .background(if (selected) colors.surface else Color.Transparent)
                                            .clickable { onSelectTab(tab) },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text(
                                            text = tab.label,
                                            fontSize = 12.5.sp,
                                            fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
                                            color = if (selected) colors.primary else colors.textSub,
                                        )
                                    }
                                }
                            }

                            if (uiState.activeTab == PromptInspectorTab.TRACES) {
                                // 来源筛选 Chip 行
                                ChannelFilterChipsRow(
                                    selected = uiState.selectedChannel,
                                    onSelect = onSelectChannel,
                                )

                                if (uiState.traces.isEmpty() && !uiState.isLoadingTraces) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxSize()
                                            .padding(32.dp),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text(
                                            text = "暂无该通道的实时提示词记录。\n和雪菜发条消息、写日记或发张图后即可在此透视全链路 Prompt。",
                                            fontSize = 13.sp,
                                            lineHeight = 20.sp,
                                            color = colors.textMuted,
                                        )
                                    }
                                } else {
                                    LazyColumn(
                                        modifier = Modifier.fillMaxSize(),
                                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                                        verticalArrangement = Arrangement.spacedBy(9.dp),
                                    ) {
                                        items(uiState.traces, key = { it.traceId }) { item ->
                                            TraceSummaryCard(
                                                item = item,
                                                onClick = { onOpenTraceDetail(item.traceId) },
                                            )
                                        }
                                        if (uiState.hasMoreTraces) {
                                            item(key = "load_more") {
                                                OutlinedButton(
                                                    onClick = onLoadOlder,
                                                    enabled = !uiState.isLoadingMoreTraces,
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .padding(vertical = 6.dp),
                                                    shape = RoundedCornerShape(11.dp),
                                                ) {
                                                    if (uiState.isLoadingMoreTraces) {
                                                        CircularProgressIndicator(
                                                            modifier = Modifier.size(15.dp),
                                                            strokeWidth = 2.dp,
                                                            color = colors.primary,
                                                        )
                                                        Spacer(modifier = Modifier.width(6.dp))
                                                        Text("加载更早记录…", fontSize = 12.5.sp)
                                                    } else {
                                                        Text("加载更早记录", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold)
                                                    }
                                                }
                                            }
                                        }
                                        item(key = "bottom_space") {
                                            Spacer(modifier = Modifier.height(16.dp))
                                        }
                                    }
                                }
                            } else {
                                // 静态模板总览
                                ChannelFilterChipsRow(
                                    selected = templateChannelFilter,
                                    onSelect = { templateChannelFilter = it },
                                )
                                val filteredTemplates = remember(uiState.templates, templateChannelFilter) {
                                    if (templateChannelFilter == "all") uiState.templates
                                    else uiState.templates.filter { it.channel.equals(templateChannelFilter, ignoreCase = true) }
                                }
                                if (filteredTemplates.isEmpty() && !uiState.isLoadingTemplates) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxSize()
                                            .padding(32.dp),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Text(
                                            text = "暂无静态模板，请点右上角刷新拉取。",
                                            fontSize = 13.sp,
                                            color = colors.textMuted,
                                        )
                                    }
                                } else {
                                    LazyColumn(
                                        modifier = Modifier.fillMaxSize(),
                                        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
                                        verticalArrangement = Arrangement.spacedBy(9.dp),
                                    ) {
                                        items(filteredTemplates, key = { it.id }) { tpl ->
                                            TemplateSummaryCard(
                                                template = tpl,
                                                onClick = { onOpenTemplateDetail(tpl) },
                                            )
                                        }
                                        item(key = "tpl_bottom_space") {
                                            Spacer(modifier = Modifier.height(16.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ChannelFilterChipsRow(
    selected: String,
    onSelect: (String) -> Unit,
) {
    val colors = YukisaiTheme.colors
    val channels = listOf("all" to "全部", "primary" to "主大脑", "router" to "副手", "vision" to "识图")
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        channels.forEach { (key, label) ->
            val active = selected == key
            Box(
                modifier = Modifier
                    .weight(1f)
                    .height(31.dp)
                    .clip(RoundedCornerShape(9.dp))
                    .background(if (active) colors.primaryContainer else colors.surface)
                    .border(1.dp, if (active) colors.primary else colors.border, RoundedCornerShape(9.dp))
                    .clickable { onSelect(key) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = label,
                    fontSize = 11.8.sp,
                    fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                    color = if (active) colors.onPrimaryContainer else colors.textSub,
                )
            }
        }
    }
}

@Composable
private fun ChannelBadge(channel: String) {
    val colors = YukisaiTheme.colors
    val (bg, fg) = when (channel.lowercase()) {
        "primary" -> colors.primaryContainer to colors.onPrimaryContainer
        "router" -> colors.noteBg2 to colors.noteAccent
        "vision" -> colors.greenBg to colors.green
        else -> colors.surface2 to colors.textSub
    }
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .padding(horizontal = 8.dp, vertical = 2.dp),
    ) {
        Text(
            text = PromptInspectorLabels.channelName(channel),
            fontSize = 10.5.sp,
            fontWeight = FontWeight.Bold,
            color = fg,
        )
    }
}

@Composable
private fun TraceSummaryCard(
    item: PromptTraceSummaryDto,
    onClick: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface)
            .border(1.dp, colors.border, RoundedCornerShape(14.dp))
            .clickable { onClick() }
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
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
                ChannelBadge(item.channel)
                Text(
                    text = PromptInspectorLabels.taskTypeName(item.taskType),
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                )
                Box(
                    modifier = Modifier
                        .size(7.dp)
                        .clip(CircleShape)
                        .background(if (item.isOk) colors.green else colors.red),
                )
            }
            Text(
                text = PromptInspectorLabels.formatBeijingTime(item.createdAt, item.createdAtBeijing),
                fontSize = 11.sp,
                color = colors.textMuted,
            )
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = item.model.ifBlank { "-" },
                fontSize = 11.2.sp,
                color = colors.textSub,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = "${item.durationMs}ms · 入 ${item.systemChars + item.userChars} / 出 ${item.responseChars} 字",
                fontSize = 10.8.sp,
                color = colors.textMuted,
            )
        }

        if (item.promptPreview.isNotBlank()) {
            Text(
                text = item.promptPreview,
                fontSize = 12.sp,
                lineHeight = 17.sp,
                color = colors.textSub,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (!item.isOk && item.errorText.isNotBlank()) {
            Text(
                text = "失败：${item.errorText}",
                fontSize = 11.sp,
                color = colors.red,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun TemplateSummaryCard(
    template: PromptTemplateDto,
    onClick: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.surface)
            .border(1.dp, colors.border, RoundedCornerShape(14.dp))
            .clickable { onClick() }
            .padding(13.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            ChannelBadge(template.channel)
            Text(
                text = "${template.content.length} 字 · 点击查看全文",
                fontSize = 10.8.sp,
                color = colors.textMuted,
            )
        }
        Text(
            text = template.title,
            fontSize = 13.8.sp,
            fontWeight = FontWeight.Bold,
            color = colors.text,
        )
        Text(
            text = template.description,
            fontSize = 11.8.sp,
            lineHeight = 17.sp,
            color = colors.textSub,
        )
    }
}

@Composable
private fun PromptTraceDetailView(
    detail: PromptTraceDetailDto,
    onBack: () -> Unit,
    onCopy: (label: String, text: String) -> Unit,
) {
    val colors = YukisaiTheme.colors
    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .background(colors.surface)
                .padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f),
            ) {
                IconButton(onClick = onBack) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                        contentDescription = "返回列表",
                        tint = colors.text,
                    )
                }
                Text(
                    text = "#${detail.traceId} · ${PromptInspectorLabels.taskTypeName(detail.taskType)}",
                    fontSize = 15.5.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            TextButton(
                onClick = {
                    val allText = buildString {
                        if (detail.systemPrompt.isNotBlank()) {
                            append("=== SYSTEM PROMPT ===\n").append(detail.systemPrompt).append("\n\n")
                        }
                        append("=== USER PROMPT ===\n").append(detail.userPrompt).append("\n\n")
                        append("=== AI RESPONSE ===\n").append(detail.responseText)
                    }
                    onCopy("完整记录 #${detail.traceId}", allText)
                },
            ) {
                Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(14.dp), tint = colors.primary)
                Spacer(modifier = Modifier.width(3.dp))
                Text("复制全部", fontSize = 12.sp, color = colors.primary, fontWeight = FontWeight.SemiBold)
            }
        }
        HorizontalDivider(color = colors.divider)

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // 元信息卡片
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(colors.surface)
                    .border(1.dp, colors.border, RoundedCornerShape(14.dp))
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    ChannelBadge(detail.channel)
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (detail.isOk) colors.greenBg else colors.redBg)
                            .padding(horizontal = 8.dp, vertical = 2.dp),
                    ) {
                        Text(
                            text = if (detail.isOk) "调用成功" else "调用失败",
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = if (detail.isOk) colors.green else colors.red,
                        )
                    }
                    Text(
                        text = "${detail.durationMs}ms",
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textSub,
                    )
                }
                Text(
                    text = "时间：${PromptInspectorLabels.formatBeijingTime(detail.createdAt, detail.createdAtBeijing)}  ·  模型：${detail.model.ifBlank { "-" }}",
                    fontSize = 11.8.sp,
                    color = colors.textSub,
                )
                if (detail.scope.isNotBlank()) {
                    Text(
                        text = "作用域：${detail.scope}  ·  任务标识：${detail.taskType}",
                        fontSize = 11.5.sp,
                        color = colors.textMuted,
                    )
                }
            }

            if (detail.systemPrompt.isNotBlank()) {
                PromptSectionCard(
                    title = "System Prompt",
                    content = detail.systemPrompt,
                    onCopy = { onCopy("System Prompt", detail.systemPrompt) },
                )
            }

            PromptSectionCard(
                title = "User Prompt（发给 AI 的完整输入）",
                content = detail.userPrompt.ifBlank { "（空）" },
                onCopy = { onCopy("User Prompt", detail.userPrompt) },
            )

            if (!detail.isOk && detail.errorText.isNotBlank()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.redBg)
                        .border(1.dp, colors.red.copy(alpha = 0.35f), RoundedCornerShape(14.dp))
                        .padding(12.dp),
                ) {
                    Text("错误原因", fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = colors.red)
                    Spacer(modifier = Modifier.height(4.dp))
                    SelectionContainer {
                        Text(detail.errorText, fontSize = 12.sp, lineHeight = 18.sp, color = colors.red)
                    }
                }
            }

            PromptSectionCard(
                title = "AI 原始回复",
                content = detail.responseText.ifBlank { "（无回复内容）" },
                onCopy = { onCopy("AI 原始回复", detail.responseText) },
            )

            Spacer(modifier = Modifier.height(20.dp))
        }
    }
}

@Composable
private fun PromptTemplateDetailView(
    template: PromptTemplateDto,
    onBack: () -> Unit,
    onCopy: (label: String, text: String) -> Unit,
) {
    val colors = YukisaiTheme.colors
    Column(modifier = Modifier.fillMaxSize()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(52.dp)
                .background(colors.surface)
                .padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f),
            ) {
                IconButton(onClick = onBack) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                        contentDescription = "返回模板列表",
                        tint = colors.text,
                    )
                }
                Text(
                    text = template.title,
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            TextButton(onClick = { onCopy(template.title, template.content) }) {
                Icon(Icons.Rounded.ContentCopy, contentDescription = null, modifier = Modifier.size(14.dp), tint = colors.primary)
                Spacer(modifier = Modifier.width(3.dp))
                Text("复制", fontSize = 12.sp, color = colors.primary, fontWeight = FontWeight.SemiBold)
            }
        }
        HorizontalDivider(color = colors.divider)

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                ChannelBadge(template.channel)
                Text(
                    text = "模板 ID：${template.id}  ·  ${template.content.length} 字",
                    fontSize = 11.5.sp,
                    color = colors.textMuted,
                )
            }
            Text(
                text = template.description,
                fontSize = 12.5.sp,
                lineHeight = 18.sp,
                color = colors.textSub,
            )
            PromptSectionCard(
                title = "完整提示词模板正文",
                content = template.content,
                onCopy = { onCopy(template.title, template.content) },
            )
            Spacer(modifier = Modifier.height(20.dp))
        }
    }
}

@Composable
private fun PromptSectionCard(
    title: String,
    content: String,
    onCopy: () -> Unit,
) {
    val colors = YukisaiTheme.colors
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
                modifier = Modifier.weight(1f),
            ) {
                Text(
                    text = title,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                )
                Text(
                    text = "${content.length} 字",
                    fontSize = 10.8.sp,
                    color = colors.textMuted,
                )
            }
            TextButton(
                onClick = onCopy,
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp),
            ) {
                Icon(Icons.Rounded.ContentCopy, contentDescription = "复制", modifier = Modifier.size(13.dp), tint = colors.primary)
                Spacer(modifier = Modifier.width(3.dp))
                Text("复制", fontSize = 11.5.sp, color = colors.primary, fontWeight = FontWeight.SemiBold)
            }
        }
        HorizontalDivider(color = colors.divider, modifier = Modifier.padding(vertical = 6.dp))
        SelectionContainer {
            Text(
                text = content,
                fontSize = 12.2.sp,
                lineHeight = 19.sp,
                fontFamily = FontFamily.Monospace,
                color = colors.text,
            )
        }
    }
}
