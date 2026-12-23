package com.yukisai.app.ui.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.Send
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Mood
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.yukisai.app.R
import com.yukisai.app.data.ChatDisplayHelper
import com.yukisai.app.ui.components.LightboxDialog
import com.yukisai.app.ui.theme.YukisaiTheme

@Composable
fun ChatTabScreen(
    uiState: ChatUiState,
    isServerConfigured: Boolean,
    onEnsureLoaded: () -> Unit,
    onRefresh: () -> Unit,
    onLoadOlder: () -> Unit,
    onAttachImage: (android.net.Uri) -> Unit,
    onClearPendingImage: () -> Unit,
    onSend: (String) -> Unit,
    onDismissError: () -> Unit,
    onJumpSettings: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    var inputText by remember { mutableStateOf("") }
    var showQuickBar by remember { mutableStateOf(false) }
    var lightboxModel by remember { mutableStateOf<Pair<Any, String>?>(null) }

    val listState = rememberLazyListState()

    val pickImageLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) onAttachImage(uri)
    }

    LaunchedEffect(isServerConfigured) {
        if (isServerConfigured) {
            onEnsureLoaded()
        }
    }

    // 新消息到来或进入发送态时自动滚到底部
    LaunchedEffect(uiState.messages.size, uiState.isSending) {
        if (uiState.messages.isNotEmpty()) {
            val targetIdx = (uiState.messages.size - 1) + if (uiState.isSending) 1 else 0
            listState.animateScrollToItem(targetIdx.coerceAtLeast(0))
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .imePadding(),
    ) {
        // ========== 顶部栏（雪菜头像 + 在线状态小点 + 刷新） ==========
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(60.dp)
                .background(colors.surface)
                .padding(start = 16.dp, end = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(
                    painter = painterResource(id = R.drawable.ic_yukisai_brand),
                    contentDescription = "雪菜",
                    modifier = Modifier
                        .size(38.dp)
                        .clip(CircleShape)
                        .border(1.dp, colors.border, CircleShape),
                )
                Spacer(modifier = Modifier.width(10.dp))
                Column {
                    Text(
                        text = "小木曾雪菜",
                        fontSize = 15.5.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        val dotColor = when (uiState.serverOnline) {
                            true -> colors.green
                            false -> colors.red
                            null -> colors.amber
                        }
                        Box(
                            modifier = Modifier
                                .size(7.dp)
                                .clip(CircleShape)
                                .background(dotColor),
                        )
                        Spacer(modifier = Modifier.width(5.dp))
                        Text(
                            text = if (!isServerConfigured) "请先在设置中配置 VPS" else uiState.serverStatusText,
                            fontSize = 11.sp,
                            color = colors.textSub,
                        )
                    }
                }
            }

            IconButton(
                onClick = onRefresh,
                enabled = !uiState.isInitialLoading && isServerConfigured,
            ) {
                if (uiState.isInitialLoading) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.dp,
                        color = colors.primary,
                    )
                } else {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = "刷新聊天记录",
                        tint = colors.textSub,
                    )
                }
            }
        }
        HorizontalDivider(color = colors.divider)

        // 错误提示横幅
        if (!uiState.errorBanner.isNullOrBlank()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.redBg)
                    .padding(horizontal = 14.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = uiState.errorBanner,
                    fontSize = 12.sp,
                    color = colors.red,
                    modifier = Modifier.weight(1f),
                )
                Icon(
                    imageVector = Icons.Rounded.Close,
                    contentDescription = "关闭",
                    tint = colors.red,
                    modifier = Modifier
                        .size(16.dp)
                        .clickable { onDismissError() },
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
                    Text(
                        text = "尚未连接私人服务器",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = "前往「设置」填写服务器地址与访问密钥后，即可与 QQ 私聊共享同一雪菜大脑。",
                        fontSize = 12.5.sp,
                        color = colors.textSub,
                    )
                    Spacer(modifier = Modifier.height(14.dp))
                    TextButton(onClick = onJumpSettings) {
                        Text("去配置连接", color = colors.primary, fontWeight = FontWeight.Bold)
                    }
                }
            }
            return@Column
        }

        // ========== 消息气泡流 ==========
        LazyColumn(
            state = listState,
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (uiState.hasMore) {
                item(key = "load_older") {
                    Box(
                        modifier = Modifier.fillMaxWidth(),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (uiState.isLoadingOlder) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = colors.primary,
                            )
                        } else {
                            TextButton(onClick = onLoadOlder) {
                                Text(
                                    text = "加载更早消息",
                                    fontSize = 12.sp,
                                    color = colors.primary,
                                    fontWeight = FontWeight.SemiBold,
                                )
                            }
                        }
                    }
                }
            }

            if (uiState.messages.isEmpty() && !uiState.isInitialLoading) {
                item(key = "empty_chat") {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 60.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Text("还没有聊天记录", fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.textSub)
                        Spacer(modifier = Modifier.height(4.dp))
                        Text("发一句问候，或输入 /wa2 提问白色相簿2考据", fontSize = 12.sp, color = colors.textMuted)
                    }
                }
            }

            itemsIndexed(uiState.messages, key = { _, m -> m.id }) { index, msg ->
                val prevIso = uiState.messages.getOrNull(index - 1)?.createdAtIso
                if (ChatViewModel.shouldShowTimeSeparator(prevIso, msg.createdAtIso)) {
                    val label = ChatViewModel.formatChatTimeLabel(msg.createdAtIso)
                    if (label.isNotBlank()) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 4.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(colors.surface2)
                                    .padding(horizontal = 10.dp, vertical = 3.dp),
                            ) {
                                Text(text = label, fontSize = 10.5.sp, color = colors.textMuted)
                            }
                        }
                    }
                }

                ChatBubbleRow(
                    item = msg,
                    onClickImage = { model, caption -> lightboxModel = model to caption },
                )
            }

            if (uiState.isSending) {
                item(key = "typing_indicator") {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.Bottom,
                    ) {
                        Image(
                            painter = painterResource(id = R.drawable.ic_yukisai_brand),
                            contentDescription = null,
                            modifier = Modifier
                                .size(28.dp)
                                .clip(CircleShape),
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomEnd = 16.dp, bottomStart = 5.dp))
                                .background(colors.surface)
                                .border(
                                    1.dp,
                                    colors.border,
                                    RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp, bottomEnd = 16.dp, bottomStart = 5.dp),
                                )
                                .padding(horizontal = 12.dp, vertical = 9.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(13.dp),
                                strokeWidth = 1.8.dp,
                                color = colors.primary,
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "雪菜正在输入…",
                                fontSize = 12.5.sp,
                                color = colors.textSub,
                            )
                        }
                    }
                }
            }
        }

        // ========== 待发图片预览条 ==========
        uiState.pendingImage?.let { img ->
            HorizontalDivider(color = colors.divider)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.surface)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box {
                    AsyncImage(
                        model = img.uri,
                        contentDescription = "待发图片",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(56.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .border(1.dp, colors.border, RoundedCornerShape(10.dp)),
                    )
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .size(20.dp)
                            .clip(CircleShape)
                            .background(Color.Black.copy(alpha = 0.65f))
                            .clickable { onClearPendingImage() },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = "取消图片",
                            tint = Color.White,
                            modifier = Modifier.size(13.dp),
                        )
                    }
                }
                Spacer(modifier = Modifier.width(10.dp))
                Column {
                    Text("已附加图片", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
                    Text(
                        text = String.format("%.1f KB · 将交由雪菜识图", img.sizeBytes / 1024.0),
                        fontSize = 11.sp,
                        color = colors.textMuted,
                    )
                }
            }
        }

        // ========== 快捷表情 / /wa2 指令面板 ==========
        if (showQuickBar) {
            HorizontalDivider(color = colors.divider)
            val quickTokens = listOf("/wa2 ", "❄️", "😊", "🥺", "✨", "🎵", "(´▽｀)", "(｡•́︿•̀｡)", "晚安")
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(colors.surface)
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                quickTokens.take(6).forEach { tok ->
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(9.dp))
                            .background(colors.surface2)
                            .border(1.dp, colors.border, RoundedCornerShape(9.dp))
                            .clickable { inputText += tok }
                            .padding(horizontal = 9.dp, vertical = 6.dp),
                    ) {
                        Text(text = tok.trim(), fontSize = 12.sp, color = colors.text)
                    }
                }
            }
        }

        // ========== 底部输入栏 ==========
        HorizontalDivider(color = colors.divider)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(colors.surface)
                .padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            IconButton(
                onClick = { pickImageLauncher.launch("image/*") },
                enabled = !uiState.isSending,
                modifier = Modifier.size(40.dp),
            ) {
                Icon(Icons.Rounded.Image, contentDescription = "发送图片", tint = colors.textSub)
            }
            IconButton(
                onClick = { showQuickBar = !showQuickBar },
                modifier = Modifier.size(40.dp),
            ) {
                Icon(
                    Icons.Rounded.Mood,
                    contentDescription = "快捷指令与表情",
                    tint = if (showQuickBar) colors.primary else colors.textSub,
                )
            }

            Box(
                modifier = Modifier
                    .weight(1f)
                    .heightIn(min = 40.dp, max = 120.dp)
                    .clip(RoundedCornerShape(20.dp))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(20.dp))
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                if (inputText.isEmpty()) {
                    Text(
                        text = "对雪菜说点什么，或 /wa2 问考据…",
                        fontSize = 13.5.sp,
                        color = colors.textMuted,
                    )
                }
                BasicTextField(
                    value = inputText,
                    onValueChange = { inputText = it },
                    textStyle = TextStyle(
                        color = colors.text,
                        fontSize = 14.sp,
                        lineHeight = 20.sp,
                    ),
                    maxLines = 5,
                    cursorBrush = SolidColor(colors.primary),
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            Spacer(modifier = Modifier.width(6.dp))

            val canSend = !uiState.isSending && (inputText.isNotBlank() || uiState.pendingImage != null)
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(if (canSend) colors.primary else colors.surfaceVariant)
                    .clickable(enabled = canSend) {
                        val toSend = inputText
                        inputText = ""
                        showQuickBar = false
                        onSend(toSend)
                    },
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Rounded.Send,
                    contentDescription = "发送",
                    tint = if (canSend) colors.onPrimary else colors.textMuted,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }

    lightboxModel?.let { (model, caption) ->
        LightboxDialog(
            imageModel = model,
            caption = caption,
            onDismiss = { lightboxModel = null },
        )
    }
}

@Composable
private fun ChatBubbleRow(
    item: ChatBubbleItem,
    onClickImage: (Any, String) -> Unit,
) {
    val colors = YukisaiTheme.colors
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = if (item.isUser) Arrangement.End else Arrangement.Start,
        verticalAlignment = Alignment.Bottom,
    ) {
        if (!item.isUser) {
            Image(
                painter = painterResource(id = R.drawable.ic_yukisai_brand),
                contentDescription = "雪菜",
                modifier = Modifier
                    .size(28.dp)
                    .clip(CircleShape)
                    .border(0.5.dp, colors.border, CircleShape),
            )
            Spacer(modifier = Modifier.width(8.dp))
        }

        Column(
            horizontalAlignment = if (item.isUser) Alignment.End else Alignment.Start,
            modifier = Modifier.widthIn(max = 290.dp),
        ) {
            val imageModel: Any? = item.localImageUri ?: item.remoteImageUrl?.takeIf { it.isNotBlank() }
            val hasRealImage = imageModel != null
            val displayText = ChatDisplayHelper.displayTextForBubble(item.text, hasRealImage)

            // 用户发送或历史持久化同步过来的真实图片气泡（支持全屏 Lightbox 缩放）
            if (imageModel != null) {
                AsyncImage(
                    model = imageModel,
                    contentDescription = "聊天图片",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .padding(bottom = if (displayText.isNotBlank()) 6.dp else 0.dp)
                        .size(width = 185.dp, height = 148.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.surface2)
                        .border(1.dp, colors.border, RoundedCornerShape(14.dp))
                        .clickable { onClickImage(imageModel, "聊天图片") },
                )
            }

            // 雪菜补发的表情包图片气泡（走鉴权 Coil + Lightbox 放大）
            if (!item.stickerUrl.isNullOrBlank()) {
                AsyncImage(
                    model = item.stickerUrl,
                    contentDescription = item.stickerFilename ?: "表情包",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .size(136.dp)
                        .clip(RoundedCornerShape(14.dp))
                        .background(colors.noteBg)
                        .border(1.dp, colors.noteBorder, RoundedCornerShape(14.dp))
                        .clickable {
                            onClickImage(item.stickerUrl, item.stickerFilename ?: "雪菜表情包")
                        },
                )
            }

            // 文字气泡（纯图消息且已有真实图片时不重复暴露 [图片:...] 占位描述）
            if (displayText.isNotBlank()) {
                val shape = if (item.isUser) {
                    RoundedCornerShape(topStart = 17.dp, topEnd = 17.dp, bottomStart = 17.dp, bottomEnd = 5.dp)
                } else {
                    RoundedCornerShape(topStart = 17.dp, topEnd = 17.dp, bottomEnd = 17.dp, bottomStart = 5.dp)
                }
                Box(
                    modifier = Modifier
                        .clip(shape)
                        .background(if (item.isUser) colors.primary else colors.surface)
                        .then(
                            if (item.isUser) Modifier else Modifier.border(1.dp, colors.border, shape),
                        )
                        .padding(horizontal = 13.dp, vertical = 9.dp),
                ) {
                    Text(
                        text = displayText,
                        fontSize = 13.8.sp,
                        lineHeight = 21.sp,
                        color = if (item.isUser) colors.onPrimary else colors.text,
                    )
                }
            }
        }
    }
}
