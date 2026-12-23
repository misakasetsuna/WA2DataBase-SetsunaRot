package com.yukisai.app.ui.placeholders

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.yukisai.app.ui.theme.YukisaiTheme

@Composable
fun ChatPlaceholderScreen(
    isServerConfigured: Boolean,
    onJumpSettings: () -> Unit,
) {
    PlaceholderTemplate(
        title = "雪菜聊天",
        badge = "Phase 3 即将上线",
        icon = Icons.Rounded.ChatBubbleOutline,
        headline = "与 QQ 共享同一大脑的备用聊天室",
        description = "后端 /api/v1/chat/history 与 /api/v1/chat/send 已就绪。Phase 3 将在此接入实时气泡对话、图片识图、雪菜表情包与 /wa2 考据直通。",
        isServerConfigured = isServerConfigured,
        onJumpSettings = onJumpSettings,
    )
}

@Composable
fun MemoryPlaceholderScreen(
    isServerConfigured: Boolean,
    onJumpSettings: () -> Unit,
) {
    PlaceholderTemplate(
        title = "记忆与追番",
        badge = "Phase 4 即将上线",
        icon = Icons.Rounded.AutoAwesome,
        headline = "长期画像 · 事件卡 · Bangumi 追番 · 提醒 · 表情包库",
        description = "后端 /api/v1/bangumi/watching、/api/v1/memory、/api/v1/reminders 与 /api/v1/stickers 已就绪。Phase 4 将在此提供 5 宫格完整管理视图。",
        isServerConfigured = isServerConfigured,
        onJumpSettings = onJumpSettings,
    )
}

@Composable
private fun PlaceholderTemplate(
    title: String,
    badge: String,
    icon: ImageVector,
    headline: String,
    description: String,
    isServerConfigured: Boolean,
    onJumpSettings: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .padding(horizontal = 16.dp, vertical = 14.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = title,
                fontSize = 19.sp,
                fontWeight = FontWeight.Bold,
                color = colors.text,
            )
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(colors.primaryContainer)
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(
                    text = badge,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.onPrimaryContainer,
                )
            }
        }

        Spacer(modifier = Modifier.height(24.dp))

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(18.dp))
                .background(colors.surface)
                .border(1.dp, colors.border, RoundedCornerShape(18.dp))
                .padding(20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .size(56.dp)
                    .clip(RoundedCornerShape(16.dp))
                    .background(colors.primaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = icon,
                    contentDescription = title,
                    tint = colors.primary,
                    modifier = Modifier.size(28.dp),
                )
            }
            Spacer(modifier = Modifier.height(14.dp))
            Text(
                text = headline,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                color = colors.text,
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = description,
                fontSize = 13.sp,
                lineHeight = 20.sp,
                color = colors.textSub,
            )
            Spacer(modifier = Modifier.height(16.dp))
            Button(
                onClick = onJumpSettings,
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = if (isServerConfigured) colors.primaryContainer else colors.primary,
                    contentColor = if (isServerConfigured) colors.onPrimaryContainer else colors.onPrimary,
                ),
            ) {
                Text(
                    text = if (isServerConfigured) "查看服务器连接状态" else "前往设置配置 VPS 连接",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}
