package com.yukisai.app.ui.settings

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoGraph
import androidx.compose.material.icons.rounded.Backup
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.EditNote
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.FolderOpen
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.ManageSearch
import androidx.compose.material.icons.rounded.NetworkCheck
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.RestartAlt
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.yukisai.app.data.AgyUsageResponse
import com.yukisai.app.data.AppSettings
import com.yukisai.app.data.AuditLogItemDto
import com.yukisai.app.data.CloudSettingsDto
import com.yukisai.app.data.HealthCheckResult
import com.yukisai.app.data.NetworkClient
import com.yukisai.app.data.SettingsRepository
import com.yukisai.app.ui.theme.ThemeMode
import com.yukisai.app.ui.theme.YukisaiTheme
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

@Composable
fun SettingsTabScreen(
    settings: AppSettings,
    cloudState: Tab4CloudUiState,
    settingsRepository: SettingsRepository,
    networkClient: NetworkClient,
    hasAllFilesAccess: Boolean,
    localDiaryCount: Int,
    syncInProgress: Boolean,
    onEnsureCloudLoaded: () -> Unit,
    onRefreshCloudAll: () -> Unit,
    onRefreshAgyModels: () -> Unit,
    onTestCustomApi: (target: String, baseUrl: String, model: String, apiKey: String) -> Unit,
    onSaveCloudSettings: (
        draft: CloudSettingsDto,
        primaryApiKey: String,
        routerApiKey: String,
        visionApiKey: String,
        onSaved: () -> Unit,
    ) -> Unit,
    onQueryAgyUsage: () -> Unit,
    onTriggerDiaryNow: () -> Unit,
    onResetSession: () -> Unit,
    onTriggerBackupNow: () -> Unit,
    onRefreshAudit: () -> Unit,
    onOpenPromptInspector: () -> Unit,
    onClearCloudFeedback: () -> Unit,
    onTriggerSync: () -> Unit,
    onRefreshDiaries: () -> Unit,
    onRequestManualLock: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var serverUrl by remember(settings.serverUrl) { mutableStateOf(settings.serverUrl) }
    var authToken by remember(settings.authToken) { mutableStateOf(settings.authToken) }
    var tokenVisible by remember { mutableStateOf(false) }
    var trustSelfSigned by remember(settings.trustSelfSigned) { mutableStateOf(settings.trustSelfSigned) }
    var diaryRootPath by remember(settings.diaryRootPath) { mutableStateOf(settings.diaryRootPath) }

    var testingHealth by remember { mutableStateOf(false) }
    var healthResult by remember { mutableStateOf<HealthCheckResult?>(null) }
    var savedFeedback by remember { mutableStateOf<String?>(null) }
    var auditExpanded by remember { mutableStateOf(false) }

    LaunchedEffect(settings.isServerConfigured) {
        if (settings.isServerConfigured) {
            onEnsureCloudLoaded()
        }
    }

    LaunchedEffect(savedFeedback) {
        if (savedFeedback != null) {
            kotlinx.coroutines.delay(2500)
            savedFeedback = null
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 14.dp, vertical = 10.dp),
    ) {
        // ========== 顶部标题栏 ==========
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(48.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text = "设置与状态",
                fontSize = 19.sp,
                fontWeight = FontWeight.Bold,
                color = colors.text,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                val toast = savedFeedback ?: cloudState.toastMessage
                if (!toast.isNullOrBlank()) {
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(999.dp))
                            .background(colors.greenBg)
                            .padding(horizontal = 9.dp, vertical = 4.dp),
                    ) {
                        Text(
                            text = toast,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.green,
                            maxLines = 1,
                        )
                    }
                }
                if (settings.isServerConfigured) {
                    IconButton(
                        onClick = onRefreshCloudAll,
                        enabled = !cloudState.isLoadingCloud,
                    ) {
                        if (cloudState.isLoadingCloud) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp,
                                color = colors.primary,
                            )
                        } else {
                            Icon(Icons.Rounded.Refresh, contentDescription = "刷新云端状态", tint = colors.textSub)
                        }
                    }
                }
            }
        }

        // 错误提示横幅
        if (!cloudState.errorMessage.isNullOrBlank()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(bottom = 8.dp)
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.redBg)
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = cloudState.errorMessage,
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
                        .clickable { onClearCloudFeedback() },
                )
            }
        }

        // =========================================================================
        // 区块 1 · App 本地连接与偏好
        // =========================================================================
        BlockHeading("区块 1 · App 本地连接与偏好")

        SettingsCard {
            OutlinedTextField(
                value = serverUrl,
                onValueChange = { serverUrl = it },
                label = { Text("服务器地址", fontSize = 12.sp) },
                placeholder = { Text(AppSettings.DEFAULT_SERVER_URL, fontSize = 12.sp) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            )
            Spacer(modifier = Modifier.height(10.dp))
            OutlinedTextField(
                value = authToken,
                onValueChange = { authToken = it },
                label = { Text("访问密钥（Bearer Token）", fontSize = 12.sp) },
                placeholder = { Text("输入 web.auth_token", fontSize = 12.sp) },
                singleLine = true,
                visualTransformation = if (tokenVisible) VisualTransformation.None else PasswordVisualTransformation(),
                trailingIcon = {
                    IconButton(onClick = { tokenVisible = !tokenVisible }) {
                        Icon(
                            imageVector = if (tokenVisible) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                            contentDescription = "切换显示",
                            tint = colors.textSub,
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            )
            Spacer(modifier = Modifier.height(10.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("信任当前私人服务器自签证书", fontSize = 13.sp, fontWeight = FontWeight.Medium, color = colors.text)
                    Text(
                        text = if (settings.certFingerprintSha256.isNotBlank()) {
                            "已记录 TOFU 指纹：${settings.certFingerprintSha256.take(23)}…"
                        } else {
                            "首次测通后自动记录证书 SHA-256 指纹"
                        },
                        fontSize = 11.sp,
                        color = colors.textMuted,
                    )
                }
                Switch(
                    checked = trustSelfSigned,
                    onCheckedChange = { trustSelfSigned = it },
                    colors = SwitchDefaults.colors(checkedTrackColor = colors.primary),
                )
            }

            Spacer(modifier = Modifier.height(12.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(
                    onClick = {
                        scope.launch {
                            settingsRepository.updateServerConfig(
                                serverUrl = serverUrl,
                                authToken = authToken,
                                trustSelfSigned = trustSelfSigned,
                            )
                            savedFeedback = "连接配置已保存"
                            onRefreshCloudAll()
                        }
                    },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = colors.primary,
                        contentColor = colors.onPrimary,
                    ),
                ) {
                    Text("保存配置", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                }

                OutlinedButton(
                    onClick = {
                        scope.launch {
                            testingHealth = true
                            healthResult = null
                            settingsRepository.updateServerConfig(
                                serverUrl = serverUrl,
                                authToken = authToken,
                                trustSelfSigned = trustSelfSigned,
                            )
                            val previewSettings = settings.copy(
                                serverUrl = serverUrl.trim().trimEnd('/'),
                                authToken = authToken.trim(),
                                trustSelfSigned = trustSelfSigned,
                            )
                            healthResult = networkClient.testHealth(previewSettings)
                            testingHealth = false
                            if (healthResult?.ok == true) onRefreshCloudAll()
                        }
                    },
                    enabled = !testingHealth,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    if (testingHealth) {
                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = colors.primary)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("测试中…", fontSize = 13.sp)
                    } else {
                        Icon(Icons.Rounded.NetworkCheck, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(5.dp))
                        Text("连通性测试", fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            healthResult?.let { res ->
                Spacer(modifier = Modifier.height(10.dp))
                val panelBg = if (res.ok) colors.greenBg else colors.redBg
                val panelFg = if (res.ok) colors.green else colors.red
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(panelBg)
                        .padding(horizontal = 11.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (res.ok) {
                        Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = colors.green, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                    }
                    Text(
                        text = if (res.ok) {
                            "连接成功 · HTTPS 已加密 · RSS ${res.health?.memory?.rssMb ?: 0.0} MB"
                        } else {
                            "连接失败：${res.errorMessage ?: "未知错误"}"
                        },
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                        color = panelFg,
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        // 外观、阅读、指纹锁与本地日记存储
        SettingsCard {
            Text("主题模式（初雪静谧）", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
            Spacer(modifier = Modifier.height(8.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(12.dp))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(12.dp))
                    .padding(3.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                ThemeMode.entries.forEach { mode ->
                    val selected = settings.themeMode == mode
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(33.dp)
                            .clip(RoundedCornerShape(9.dp))
                            .background(if (selected) colors.surface else Color.Transparent)
                            .clickable { scope.launch { settingsRepository.setThemeMode(mode) } },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = mode.label,
                            fontSize = 12.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = if (selected) colors.primary else colors.textSub,
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(12.dp))
            HorizontalDivider(color = colors.divider)
            Spacer(modifier = Modifier.height(10.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("日记默认字号", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
                Text("${settings.diaryFontSizeSp.roundToInt()} sp", fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = colors.primary)
            }
            Slider(
                value = settings.diaryFontSizeSp,
                onValueChange = { sp -> scope.launch { settingsRepository.setDiaryFontSizeSp(sp) } },
                valueRange = 13f..22f,
                steps = 8,
                colors = SliderDefaults.colors(thumbColor = colors.primary, activeTrackColor = colors.primary),
            )

            HorizontalDivider(color = colors.divider)
            Spacer(modifier = Modifier.height(10.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("启用指纹 / 生物识别锁", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
                    Text("冷启动及切后台超时自动重锁", fontSize = 11.sp, color = colors.textMuted)
                }
                Switch(
                    checked = settings.biometricEnabled,
                    onCheckedChange = { scope.launch { settingsRepository.setBiometricEnabled(it) } },
                    colors = SwitchDefaults.colors(checkedTrackColor = colors.primary),
                )
            }
            Spacer(modifier = Modifier.height(8.dp))
            val timeouts = listOf(0 to "关闭", 1 to "1分", 3 to "3分", 5 to "5分", 15 to "15分")
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                timeouts.forEach { (min, label) ->
                    val selected = settings.relockTimeoutMinutes == min
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(30.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (selected) colors.primaryContainer else colors.surface2)
                            .border(1.dp, if (selected) colors.primary else colors.border, RoundedCornerShape(8.dp))
                            .clickable { scope.launch { settingsRepository.setRelockTimeoutMinutes(min) } },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = label,
                            fontSize = 11.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = if (selected) colors.onPrimaryContainer else colors.textSub,
                        )
                    }
                }
            }
            if (settings.biometricEnabled) {
                Spacer(modifier = Modifier.height(8.dp))
                OutlinedButton(
                    onClick = onRequestManualLock,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Icon(Icons.Rounded.Lock, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("立即锁定屏幕", fontSize = 12.5.sp)
                }
            }

            Spacer(modifier = Modifier.height(12.dp))
            HorizontalDivider(color = colors.divider)
            Spacer(modifier = Modifier.height(10.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.FolderOpen, contentDescription = null, tint = colors.primary, modifier = Modifier.size(17.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("本地明文日记：$localDiaryCount 篇", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
                }
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(if (hasAllFilesAccess) colors.greenBg else colors.amberBg)
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                ) {
                    Text(
                        text = if (hasAllFilesAccess) "已授权存储" else "未授全盘权限",
                        fontSize = 10.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (hasAllFilesAccess) colors.green else colors.amber,
                    )
                }
            }
            Spacer(modifier = Modifier.height(8.dp))
            OutlinedTextField(
                value = diaryRootPath,
                onValueChange = { diaryRootPath = it },
                label = { Text("明文日记根目录", fontSize = 12.sp) },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(11.dp),
            )
            Spacer(modifier = Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    onClick = {
                        scope.launch {
                            settingsRepository.setDiaryRootPath(diaryRootPath)
                            savedFeedback = "目录已更新"
                            onRefreshDiaries()
                        }
                    },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("重新扫描", fontSize = 12.sp)
                }
                Button(
                    onClick = onTriggerSync,
                    enabled = !syncInProgress && settings.isServerConfigured,
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = colors.primary),
                ) {
                    Icon(Icons.Rounded.Sync, contentDescription = null, modifier = Modifier.size(15.dp))
                    Spacer(modifier = Modifier.width(5.dp))
                    Text(if (syncInProgress) "同步中…" else "一键增量同步", fontSize = 12.sp)
                }
            }
            if (!hasAllFilesAccess && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Spacer(modifier = Modifier.height(8.dp))
                OutlinedButton(
                    onClick = {
                        val intent = Intent(
                            Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                            Uri.parse("package:${context.packageName}"),
                        )
                        context.startActivity(intent)
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("去系统设置授予外部存储管理权限", fontSize = 12.sp, color = colors.amber)
                }
            }
        }

        // =========================================================================
        // 区块 2 · 系统状态、快捷运维与审计
        // =========================================================================
        if (settings.isServerConfigured) {
            BlockHeading("区块 2 · 系统状态、快捷运维与审计")
            SettingsCard {
                // 顶部状态 4 宫格指标
                val h = cloudState.health
                val qqLabel = when {
                    h == null -> "未拉取"
                    h.transport.qqOfflineAlert -> "离线告警"
                    h.transport.qqOnline == true && h.transport.qqGood != false -> "在线"
                    h.transport.qqOnline == false -> "离线"
                    else -> "待回报"
                }
                val qqDotColor = when {
                    h == null -> colors.textMuted
                    h.transport.qqOfflineAlert || h.transport.qqOnline == false -> colors.red
                    h.transport.qqOnline == true -> colors.green
                    else -> colors.amber
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    MetricChip(Modifier.weight(1f), "QQ 状态", qqLabel, qqDotColor)
                    MetricChip(Modifier.weight(1f), "VPS RSS", if (h != null) "${h.memory.rssMb}M" else "--")
                    MetricChip(Modifier.weight(1f), "会话轮数", if (h != null) "${h.agy.sessionTurns}/${h.agy.maxReuseTurns}" else "--")
                    MetricChip(Modifier.weight(1f), "粘性槽", if (h != null) "${h.stickySlotsCount}" else "--")
                }

                Spacer(modifier = Modifier.height(12.dp))

                // 4 个快捷运维按钮（2x2 网格）
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OpsButton(
                        modifier = Modifier.weight(1f),
                        icon = Icons.Rounded.AutoGraph,
                        label = "查询主大脑额度",
                        busy = cloudState.runningAction == "agy-usage",
                        enabled = cloudState.runningAction == null,
                        onClick = onQueryAgyUsage,
                    )
                    OpsButton(
                        modifier = Modifier.weight(1f),
                        icon = Icons.Rounded.EditNote,
                        label = "立即写今日日记",
                        busy = cloudState.runningAction == "diary-now",
                        enabled = cloudState.runningAction == null,
                        onClick = onTriggerDiaryNow,
                    )
                }
                Spacer(modifier = Modifier.height(8.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OpsButton(
                        modifier = Modifier.weight(1f),
                        icon = Icons.Rounded.RestartAlt,
                        label = "压缩并刷新会话",
                        busy = cloudState.runningAction == "reset-session",
                        enabled = cloudState.runningAction == null,
                        onClick = onResetSession,
                    )
                    OpsButton(
                        modifier = Modifier.weight(1f),
                        icon = Icons.Rounded.Backup,
                        label = "立即执行在线热备",
                        busy = cloudState.runningAction == "backup-now",
                        enabled = cloudState.runningAction == null,
                        onClick = onTriggerBackupNow,
                    )
                }

                Spacer(modifier = Modifier.height(10.dp))
                // v1.0.3 独立全屏入口：提示词透视（Prompt Inspector）
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.primaryContainer)
                        .border(1.dp, colors.primary.copy(alpha = 0.25f), RoundedCornerShape(12.dp))
                        .clickable { onOpenPromptInspector() }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.weight(1f),
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.ManageSearch,
                            contentDescription = null,
                            tint = colors.onPrimaryContainer,
                            modifier = Modifier.size(20.dp),
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Column {
                            Text(
                                text = "提示词透视（Prompt Inspector）",
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                color = colors.onPrimaryContainer,
                            )
                            Text(
                                text = "查看主大脑 / 副手 / 识图实时 Prompt 全文与 8 组静态模板",
                                fontSize = 10.8.sp,
                                color = colors.onPrimaryContainer.copy(alpha = 0.8f),
                            )
                        }
                    }
                    Icon(
                        imageVector = Icons.Rounded.ExpandMore,
                        contentDescription = "进入",
                        tint = colors.onPrimaryContainer,
                        modifier = Modifier.size(18.dp),
                    )
                }

                // 运维结果输出条
                if (!cloudState.actionOutput.isNullOrBlank()) {
                    Spacer(modifier = Modifier.height(10.dp))
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(colors.surface2)
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                    ) {
                        Text(
                            text = cloudState.actionOutput,
                            fontSize = 11.5.sp,
                            lineHeight = 17.sp,
                            color = colors.textSub,
                        )
                    }
                }

                // agy 额度彩色进度条卡片（多模型 + 北京时间倒计时 + 群聊每日额度）
                cloudState.agyUsage?.let { usage ->
                    Spacer(modifier = Modifier.height(12.dp))
                    AgyQuotaCard(usage = usage)
                }

                // 最近 20 轮对话审计账单（可折叠）
                Spacer(modifier = Modifier.height(12.dp))
                HorizontalDivider(color = colors.divider)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { auditExpanded = !auditExpanded }
                        .padding(top = 10.dp, bottom = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "最近 20 轮对话审计账单（${cloudState.auditLogs.size} 条）",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.text,
                    )
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        TextButton(onClick = onRefreshAudit) {
                            Text("刷新", fontSize = 11.5.sp, color = colors.primary)
                        }
                        Icon(
                            imageVector = if (auditExpanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                            contentDescription = null,
                            tint = colors.textMuted,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                }
                AnimatedVisibility(visible = auditExpanded) {
                    AuditLedgerList(logs = cloudState.auditLogs)
                }
            }

            // =========================================================================
            // 区块 3 · 云端热更新运行设置（7 大手风琴分组，动态模型 + 自定义 API）
            // =========================================================================
            BlockHeading("区块 3 · 云端热更新运行设置（7 大分组）")
            if (cloudState.cloudSettings != null) {
                CloudSettingsAccordion(
                    initialSettings = cloudState.cloudSettings,
                    agyModels = cloudState.agyModels,
                    modelsProvider = cloudState.modelsProvider,
                    isLoadingModels = cloudState.isLoadingModels,
                    modelsFallback = cloudState.modelsFallback,
                    isSaving = cloudState.isSavingCloud,
                    testingApiTarget = cloudState.testingApiTarget,
                    primaryTestResult = cloudState.primaryTestResult,
                    routerTestResult = cloudState.routerTestResult,
                    visionTestResult = cloudState.visionTestResult,
                    onRefreshModels = onRefreshAgyModels,
                    onTestCustomApi = onTestCustomApi,
                    onSave = onSaveCloudSettings,
                )
            } else {
                SettingsCard {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = if (cloudState.isLoadingCloud) "正在拉取云端 49 项运行设置…" else "尚未拉取云端设置",
                            fontSize = 12.5.sp,
                            color = colors.textSub,
                        )
                        TextButton(onClick = onRefreshCloudAll) {
                            Text("立即拉取", color = colors.primary, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(32.dp))
    }
}

@Composable
private fun AgyQuotaCard(usage: AgyUsageResponse) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.surface2)
            .border(1.dp, colors.border, RoundedCornerShape(12.dp))
            .padding(11.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("主大脑实时额度监控", fontSize = 12.5.sp, fontWeight = FontWeight.Bold, color = colors.text)
        if (usage.quotas.isEmpty()) {
            Text(
                text = usage.rawOutput.ifBlank { "未解析到分段额度（剩余：${usage.remainingPercent ?: "--"}%）" },
                fontSize = 11.5.sp,
                color = colors.textSub,
            )
        } else {
            usage.quotas.forEach { q ->
                val pct = (q.remainingPercent / 100.0).toFloat().coerceIn(0f, 1f)
                val barColor = when {
                    q.remainingPercent >= 50.0 -> colors.green
                    q.remainingPercent >= 20.0 -> colors.amber
                    else -> colors.red
                }
                Column {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = "${q.modelGroup} · ${q.windowLabel}",
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.text,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            text = "${q.remainingPercent.roundToInt()}%",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Bold,
                            color = barColor,
                        )
                    }
                    Spacer(modifier = Modifier.height(4.dp))
                    LinearProgressIndicator(
                        progress = { pct },
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(6.dp)
                            .clip(RoundedCornerShape(999.dp)),
                        color = barColor,
                        trackColor = colors.surfaceVariant,
                    )
                    val resetLine = listOfNotNull(q.resetCountdown, q.resetAtBeijing).joinToString(" · ")
                    if (resetLine.isNotBlank()) {
                        Text(
                            text = resetLine,
                            fontSize = 10.5.sp,
                            color = colors.textMuted,
                            modifier = Modifier.padding(top = 2.dp),
                        )
                    }
                }
            }
        }

        usage.groupDailyAgy?.let { grp ->
            HorizontalDivider(color = colors.divider)
            val ratio = if (grp.limit > 0) (grp.used.toFloat() / grp.limit.toFloat()).coerceIn(0f, 1f) else 0f
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("群聊每日 agy 消耗（${grp.logicDate}）", fontSize = 11.5.sp, color = colors.textSub)
                Text("${grp.used} / ${grp.limit}", fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = colors.primary)
            }
            LinearProgressIndicator(
                progress = { ratio },
                modifier = Modifier
                    .fillMaxWidth()
                    .height(5.dp)
                    .clip(RoundedCornerShape(999.dp)),
                color = if (ratio >= 0.9f) colors.red else colors.primary,
                trackColor = colors.surfaceVariant,
            )
        }
    }
}

@Composable
private fun AuditLedgerList(logs: List<AuditLogItemDto>) {
    val colors = YukisaiTheme.colors
    if (logs.isEmpty()) {
        Text(
            text = "暂无审计日志记录",
            fontSize = 12.sp,
            color = colors.textMuted,
            modifier = Modifier.padding(vertical = 8.dp),
        )
        return
    }
    Column(
        modifier = Modifier.padding(top = 6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        logs.forEach { item ->
            val model = item.payload?.agy?.model?.ifBlank { "-" } ?: "-"
            val durSec = item.payload?.agy?.durationMs?.let { String.format("%.1fs", it / 1000.0) } ?: "-"
            val tokens = item.payload?.tokens?.let { t ->
                if (item.payload.agy?.usedResume == true) "Δ${t.totalDelta} tok" else "${t.totalFull} tok"
            } ?: "-"
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(colors.surface2)
                    .padding(horizontal = 10.dp, vertical = 7.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "${item.createdAtBeijing.ifBlank { item.createdAt.take(16) }} · ${item.scope}",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.text,
                    )
                    Text(
                        text = if (item.payload?.agy?.usedFallback == true) "降级 DeepSeek" else model,
                        fontSize = 10.5.sp,
                        color = if (item.payload?.agy?.usedFallback == true) colors.amber else colors.primary,
                    )
                }
                Spacer(modifier = Modifier.height(2.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Text(
                        text = "输入 $tokens${if (item.payload?.agy?.usedResume == true) " · 复用会话" else ""}",
                        fontSize = 10.5.sp,
                        color = colors.textMuted,
                    )
                    Text(
                        text = "耗时 $durSec",
                        fontSize = 10.5.sp,
                        color = colors.textMuted,
                    )
                }
            }
        }
    }
}

@Composable
private fun OpsButton(
    modifier: Modifier = Modifier,
    icon: ImageVector,
    label: String,
    busy: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Row(
        modifier = modifier
            .height(40.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(colors.surface2)
            .border(1.dp, colors.border, RoundedCornerShape(11.dp))
            .clickable(enabled = enabled && !busy) { onClick() }
            .padding(horizontal = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        if (busy) {
            CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = colors.primary)
        } else {
            Icon(icon, contentDescription = null, tint = colors.primary, modifier = Modifier.size(16.dp))
        }
        Spacer(modifier = Modifier.width(6.dp))
        Text(
            text = if (busy) "执行中…" else label,
            fontSize = 11.8.sp,
            fontWeight = FontWeight.SemiBold,
            color = colors.text,
            maxLines = 1,
        )
    }
}

@Composable
private fun BlockHeading(text: String) {
    val colors = YukisaiTheme.colors
    Text(
        text = text,
        fontSize = 12.sp,
        fontWeight = FontWeight.Bold,
        color = colors.primary,
        modifier = Modifier.padding(start = 4.dp, top = 14.dp, bottom = 7.dp),
    )
}

@Composable
private fun SettingsCard(content: @Composable () -> Unit) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(colors.surface)
            .border(1.dp, colors.border, RoundedCornerShape(16.dp))
            .padding(14.dp),
    ) {
        content()
    }
}

@Composable
private fun MetricChip(
    modifier: Modifier = Modifier,
    label: String,
    value: String,
    dotColor: Color? = null,
) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(10.dp))
            .background(colors.surface2)
            .padding(horizontal = 4.dp, vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (dotColor != null) {
                Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                Spacer(modifier = Modifier.width(4.dp))
            }
            Text(text = value, fontSize = 11.5.sp, fontWeight = FontWeight.Bold, color = colors.text, maxLines = 1)
        }
        Spacer(modifier = Modifier.height(2.dp))
        Text(text = label, fontSize = 9.5.sp, color = colors.textMuted, maxLines = 1)
    }
}
