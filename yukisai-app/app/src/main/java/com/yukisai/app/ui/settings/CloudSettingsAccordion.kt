package com.yukisai.app.ui.settings

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.material.icons.rounded.NetworkCheck
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Save
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.yukisai.app.data.AgyModelItemDto
import com.yukisai.app.data.CloudSettingsDto
import com.yukisai.app.data.CustomApiTestResponse
import com.yukisai.app.ui.theme.YukisaiTheme

private val DEFAULT_AGY_MODEL_OPTIONS = listOf(
    AgyModelItemDto("gemini-4-neon-medium", "Gemini 4 Neon (Medium)"),
    AgyModelItemDto("gemini-4-neon-low", "Gemini 4 Neon (Low)"),
    AgyModelItemDto("gemini-4-neon-high", "Gemini 4 Neon (High)"),
    AgyModelItemDto("gemini-4-hydrogen-medium", "Gemini 4 Hydrogen (Medium)"),
    AgyModelItemDto("gemini-4-hydrogen-low", "Gemini 4 Hydrogen (Low)"),
    AgyModelItemDto("gemini-4-hydrogen-high", "Gemini 4 Hydrogen (High)"),
)

/**
 * 区块 3 · 云端热更新运行设置（严格 1:1 对齐 src/web/ui.ts 全部 7 大分组，主大脑多引擎自由切换 + 副手/识图自定义 API 单向写 Key）。
 */
@Composable
fun CloudSettingsAccordion(
    initialSettings: CloudSettingsDto,
    agyModels: List<AgyModelItemDto>,
    modelsProvider: String,
    isLoadingModels: Boolean,
    modelsFallback: Boolean,
    isSaving: Boolean,
    testingApiTarget: String?,
    primaryTestResult: CustomApiTestResponse?,
    routerTestResult: CustomApiTestResponse?,
    visionTestResult: CustomApiTestResponse?,
    onRefreshModels: () -> Unit,
    onTestCustomApi: (target: String, baseUrl: String, model: String, apiKey: String) -> Unit,
    onSave: (
        draft: CloudSettingsDto,
        primaryApiKey: String,
        routerApiKey: String,
        visionApiKey: String,
        onSaved: () -> Unit,
    ) -> Unit,
) {
    val colors = YukisaiTheme.colors
    var draft by remember(initialSettings) { mutableStateOf(initialSettings) }
    var groupsText by remember(initialSettings) {
        mutableStateOf(initialSettings.phase4.whitelistGroups.joinToString(","))
    }
    var prefixesText by remember(initialSettings) {
        mutableStateOf(initialSettings.phase4.wakePrefixes.joinToString(","))
    }
    // 单向写入 API Key 状态（保存成功后立即清空，绝不持久化到本地）
    var primaryApiKey by remember { mutableStateOf("") }
    var routerApiKey by remember { mutableStateOf("") }
    var visionApiKey by remember { mutableStateOf("") }

    val isOpenAiPrimary = draft.agy.provider == "openai_compat"
    val effectiveModels = remember(agyModels, isOpenAiPrimary) {
        when {
            agyModels.isNotEmpty() -> agyModels
            isOpenAiPrimary -> emptyList()
            else -> DEFAULT_AGY_MODEL_OPTIONS
        }
    }

    // 默认折叠状态：分组 1 展开，分组 2–7 默认折叠
    var openG1 by remember { mutableStateOf(true) }
    var openG2 by remember { mutableStateOf(false) }
    var openG3 by remember { mutableStateOf(false) }
    var openG4 by remember { mutableStateOf(false) }
    var openG5 by remember { mutableStateOf(false) }
    var openG6 by remember { mutableStateOf(false) }
    var openG7 by remember { mutableStateOf(false) }

    LaunchedEffect(initialSettings) {
        draft = initialSettings
        groupsText = initialSettings.phase4.whitelistGroups.joinToString(",")
        prefixesText = initialSettings.phase4.wakePrefixes.joinToString(",")
    }

    fun buildFinalDto(): CloudSettingsDto {
        val parsedGroups = groupsText.split(",")
            .map { it.trim() }
            .filter { Regex("^\\d{4,16}$").matches(it) }
        val parsedPrefixes = prefixesText.split(",")
            .filter { it.trim().isNotEmpty() }
            .take(8)
        return draft.copy(
            phase4 = draft.phase4.copy(
                whitelistGroups = parsedGroups,
                wakePrefixes = if (parsedPrefixes.isNotEmpty()) parsedPrefixes else draft.phase4.wakePrefixes,
            ),
        )
    }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        // ========== 分组 1 · 主大脑引擎与全局基础 ==========
        AccordionGroupCard(
            title = "分组 1 · 主大脑引擎与全局基础",
            countLabel = if (isOpenAiPrimary) "API" else "CLI",
            scopeBadge = "全局",
            badgeBg = colors.surface2,
            badgeFg = colors.textSub,
            expanded = openG1,
            onToggle = { openG1 = !openG1 },
        ) {
            // 主大脑引擎分段切换（彻底摆脱单一 CLI 绑定）
            Spacer(modifier = Modifier.height(8.dp))
            Text("主大脑运行引擎", fontSize = 12.8.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
            Text(
                text = "切换后私聊、群聊、日记与定时提醒将全部无缝接管，故障仍自动走副手兜底",
                fontSize = 11.sp,
                lineHeight = 15.sp,
                color = colors.textMuted,
            )
            Spacer(modifier = Modifier.height(6.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(11.dp))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(11.dp))
                    .padding(3.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                listOf(
                    "agy_cli" to "Antigravity 订阅 CLI",
                    "openai_compat" to "自定义 OpenAI API",
                ).forEach { (key, label) ->
                    val selected = draft.agy.provider == key
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(34.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (selected) colors.surface else Color.Transparent)
                            .clickable {
                                draft = draft.copy(agy = draft.agy.copy(provider = key))
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = label,
                            fontSize = 11.8.sp,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = if (selected) colors.primary else colors.textSub,
                        )
                    }
                }
            }

            // 选中自定义 OpenAI 兼容 API 时展开主大脑 Base URL / 只写不读 API Key / 连通测试
            AnimatedVisibility(visible = isOpenAiPrimary) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 10.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.surface2)
                        .border(1.dp, colors.border, RoundedCornerShape(12.dp))
                        .padding(horizontal = 11.dp, vertical = 6.dp),
                ) {
                    TextSettingRow(
                        label = "主大脑 Base URL",
                        desc = "如 https://openrouter.ai/api/v1 或 https://generativelanguage.googleapis.com/v1beta/openai",
                        value = draft.agy.apiBaseUrl,
                        maxLen = 240,
                        multiline = false,
                        placeholder = "https://openrouter.ai/api/v1",
                        onChange = { draft = draft.copy(agy = draft.agy.copy(apiBaseUrl = it)) },
                    )
                    WriteOnlyApiKeyRow(
                        label = "主大脑 API Key（单向写入）",
                        configured = draft.agy.apiKeyConfigured,
                        masked = draft.agy.apiKeyMasked,
                        envName = draft.agy.apiKeyEnv,
                        value = primaryApiKey,
                        onChange = { primaryApiKey = it },
                        showDivider = false,
                    )
                    CustomApiTestBar(
                        buttonLabel = "测试主大脑 API",
                        testing = testingApiTarget == "primary",
                        enabled = testingApiTarget == null,
                        result = primaryTestResult,
                        onClick = {
                            onTestCustomApi(
                                "primary",
                                draft.agy.apiBaseUrl.trim(),
                                draft.agy.model.trim(),
                                primaryApiKey.trim(),
                            )
                        },
                    )
                }
            }

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(top = 8.dp, bottom = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                val engineTag = if (modelsProvider == "openai_compat") "API /models" else "订阅 CLI"
                Text(
                    text = if (agyModels.isNotEmpty()) {
                        "主大脑模型库（$engineTag）：已加载 ${agyModels.size} 项${if (modelsFallback) "（兜底）" else ""}"
                    } else if (isOpenAiPrimary) {
                        "主大脑模型库：保存 Base URL 后点刷新拉取 /models，或直接手输模型 ID"
                    } else {
                        "主大脑模型库：内置预设（支持自由手输新 ID）"
                    },
                    fontSize = 11.sp,
                    color = colors.textMuted,
                    modifier = Modifier.weight(1f),
                )
                TextButton(
                    onClick = onRefreshModels,
                    enabled = !isLoadingModels,
                ) {
                    if (isLoadingModels) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(13.dp),
                            strokeWidth = 1.8.dp,
                            color = colors.primary,
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("拉取中…", fontSize = 11.5.sp, color = colors.primary)
                    } else {
                        Icon(
                            Icons.Rounded.Refresh,
                            contentDescription = "刷新模型列表",
                            tint = colors.primary,
                            modifier = Modifier.size(14.dp),
                        )
                        Spacer(modifier = Modifier.width(3.dp))
                        Text("刷新模型", fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = colors.primary)
                    }
                }
            }
            EditableModelComboRow(
                label = "Owner 私聊 RP 主大脑模型",
                desc = "一对一私聊主模型，可下拉选择或自由输入任意新模型 ID",
                value = draft.agy.model,
                options = effectiveModels,
                onSelect = { draft = draft.copy(agy = draft.agy.copy(model = it)) },
            )
            EditableModelComboRow(
                label = "每日伪日记模型",
                desc = "生成初稿与雪菜小记使用的主大脑模型",
                value = draft.agy.diaryModel,
                options = effectiveModels,
                onSelect = { draft = draft.copy(agy = draft.agy.copy(diaryModel = it)) },
            )
            EditableModelComboRow(
                label = "白名单群聊 RP 模型",
                desc = "群聊唤醒模型，推荐兼顾速度与成本的模型",
                value = draft.agy.groupModel,
                options = effectiveModels,
                onSelect = { draft = draft.copy(agy = draft.agy.copy(groupModel = it)) },
            )
            IntSettingRow(
                label = "单次主大脑超时（秒）",
                desc = "30–120 秒，超时自动切副手 API 兜底",
                value = draft.agy.printTimeoutSec,
                range = 30..120,
                onChange = { draft = draft.copy(agy = draft.agy.copy(printTimeoutSec = it)) },
            )
            IntSettingRow(
                label = "主大脑低额度预警阈值（%）",
                desc = "1–50%，订阅额度低于此值触发预警提示",
                value = draft.agy.lowQuotaAlertPercent,
                range = 1..50,
                onChange = { draft = draft.copy(agy = draft.agy.copy(lowQuotaAlertPercent = it)) },
            )
            BoolSettingRow(
                label = "图片/表情包识图总开关",
                desc = "关闭后不再调用视觉模型识图",
                checked = draft.vision.enabled,
                onCheckedChange = { draft = draft.copy(vision = draft.vision.copy(enabled = it)) },
            )
            IntSettingRow(
                label = "QQ 中转断联告警（分钟）",
                desc = "1–60 分钟，国内协议端掉线超时标红",
                value = draft.alerts.edgeOfflineMinutes,
                range = 1..60,
                onChange = { draft = draft.copy(alerts = draft.alerts.copy(edgeOfflineMinutes = it)) },
                showDivider = false,
            )
        }

        // ========== 分组 2 · 私聊专属与人设微调（12 项） ==========
        AccordionGroupCard(
            title = "分组 2 · 私聊专属与人设微调",
            countLabel = "12 项",
            scopeBadge = "仅私聊",
            badgeBg = colors.noteBg2,
            badgeFg = colors.noteAccent,
            expanded = openG2,
            onToggle = { openG2 = !openG2 },
        ) {
            BoolSettingRow(
                label = "长周期连续会话 KV 复用",
                desc = "同日断续私聊复用 agy 会话更连贯更省额",
                checked = draft.agy.sessionReuseEnabled,
                onCheckedChange = { draft = draft.copy(agy = draft.agy.copy(sessionReuseEnabled = it)) },
            )
            IntSettingRow(
                label = "最长跨时段复用（分钟）",
                desc = "10–10080 分钟（最长 7 天），默认 360",
                value = draft.agy.maxReuseGapMinutes,
                range = 10..10080,
                onChange = { draft = draft.copy(agy = draft.agy.copy(maxReuseGapMinutes = it)) },
            )
            IntSettingRow(
                label = "同会话满轮压缩换档阈值",
                desc = "5–200 轮，默认 25，满轮压卡刷新上下文",
                value = draft.agy.maxReuseTurns,
                range = 5..200,
                onChange = { draft = draft.copy(agy = draft.agy.copy(maxReuseTurns = it)) },
            )
            BoolSettingRow(
                label = "私聊禁称“春希”硬拦网",
                desc = "仅作用于私聊，防止漏嘴直呼春希/北原",
                checked = draft.postcheck.forbidHarukiInPrivate,
                onCheckedChange = { draft = draft.copy(postcheck = draft.postcheck.copy(forbidHarukiInPrivate = it)) },
            )
            TextSettingRow(
                label = "私聊专属称呼（≤20字）",
                desc = "留空默认称“你”，填写后雪菜会自然使用",
                value = draft.persona.customNickname,
                maxLen = 20,
                multiline = false,
                placeholder = "留空默认称“你”",
                onChange = { draft = draft.copy(persona = draft.persona.copy(customNickname = it)) },
            )
            BoolSettingRow(
                label = "私聊受控联网总开关",
                desc = "允许雪菜查询天气/新闻等实时信息",
                checked = draft.ownerTools.webSearchEnabled,
                onCheckedChange = { draft = draft.copy(ownerTools = draft.ownerTools.copy(webSearchEnabled = it)) },
            )
            BoolSettingRow(
                label = "私聊定时提醒总开关",
                desc = "允许对话中直接设定定时提醒",
                checked = draft.ownerTools.remindersEnabled,
                onCheckedChange = { draft = draft.copy(ownerTools = draft.ownerTools.copy(remindersEnabled = it)) },
            )
            BoolSettingRow(
                label = "私聊自动读网页开关",
                desc = "发送网页链接时自动读取页面摘要",
                checked = draft.ownerTools.urlReaderEnabled,
                onCheckedChange = { draft = draft.copy(ownerTools = draft.ownerTools.copy(urlReaderEnabled = it)) },
            )
            BoolSettingRow(
                label = "私聊 Bangumi 追番管理",
                desc = "允许标记追番进度、收藏、打分与短评",
                checked = draft.ownerTools.bangumiEnabled,
                onCheckedChange = { draft = draft.copy(ownerTools = draft.ownerTools.copy(bangumiEnabled = it)) },
            )
            TextSettingRow(
                label = "私聊人设附加微调指令（≤300字）",
                desc = "实时热注入私聊人设底座末尾，立即生效",
                value = draft.persona.privateExtraPrompt,
                maxLen = 300,
                multiline = true,
                placeholder = "例如：最近天气冷，聊天时多提醒注意保暖。",
                onChange = { draft = draft.copy(persona = draft.persona.copy(privateExtraPrompt = it)) },
            )
            BoolSettingRow(
                label = "相处默契每周自进化",
                desc = "开启后每周自动复盘近期私聊提炼相处默契要点",
                checked = draft.persona.evolutionEnabled,
                onCheckedChange = {
                    draft = draft.copy(persona = draft.persona.copy(evolutionEnabled = it))
                },
            )
            EvolutionModeSettingRow(
                mode = draft.persona.evolutionMode,
                onChange = { nextMode ->
                    draft = draft.copy(persona = draft.persona.copy(evolutionMode = nextMode))
                },
            )
        }

        // ========== 分组 3 · 表达节奏、表情与噩梦（10 项） ==========
        AccordionGroupCard(
            title = "分组 3 · 表达节奏、表情与噩梦",
            countLabel = "10 项",
            scopeBadge = "私聊+群聊 RP",
            badgeBg = colors.primaryContainer,
            badgeFg = colors.onPrimaryContainer,
            expanded = openG3,
            onToggle = { openG3 = !openG3 },
        ) {
            IntSettingRow(
                label = "连发防抖等待（ms）",
                desc = "500–15000 毫秒，默认 4000",
                value = draft.debounce.windowMs,
                range = 500..15000,
                onChange = { draft = draft.copy(debounce = draft.debounce.copy(windowMs = it)) },
            )
            IntSettingRow(
                label = "最长强制封窗（ms）",
                desc = "2000–30000 毫秒，默认 12000",
                value = draft.debounce.maxWaitMs,
                range = 2000..30000,
                onChange = { draft = draft.copy(debounce = draft.debounce.copy(maxWaitMs = it)) },
            )
            BoolSettingRow(
                label = "情绪拟真拆句开关",
                desc = "开启拆分为多条气泡，关闭则整段单条发出",
                checked = draft.delivery.splitEnabled,
                onCheckedChange = { draft = draft.copy(delivery = draft.delivery.copy(splitEnabled = it)) },
            )
            DoubleSettingRow(
                label = "打字停顿倍率（0–2.0）",
                desc = "默认 1.0；填 0 表示拆句气泡秒发",
                value = draft.delivery.delayScale,
                min = 0.0,
                max = 2.0,
                onChange = { draft = draft.copy(delivery = draft.delivery.copy(delayScale = it)) },
            )
            BoolSettingRow(
                label = "QQ 原生小黄脸开关",
                desc = "控制是否允许附带 QQ 系统小黄脸表情",
                checked = draft.delivery.qqFaceEnabled,
                onCheckedChange = { draft = draft.copy(delivery = draft.delivery.copy(qqFaceEnabled = it)) },
            )
            BoolSettingRow(
                label = "自定义表情包总开关",
                desc = "控制是否从表情包库自动挑图补发",
                checked = draft.stickers.enabled,
                onCheckedChange = { draft = draft.copy(stickers = draft.stickers.copy(enabled = it)) },
            )
            DoubleSettingRow(
                label = "表情包触发概率（0–1）",
                desc = "默认 0.2（20%），仅情绪匹配时生效",
                value = draft.stickers.probability,
                min = 0.0,
                max = 1.0,
                onChange = { draft = draft.copy(stickers = draft.stickers.copy(probability = it)) },
            )
            DoubleSettingRow(
                label = "噩梦概率 rel=0（闲聊）",
                desc = "默认 0.05，无关日常闲聊极低概率闪现",
                value = draft.nightmare.probRel0,
                min = 0.0,
                max = 1.0,
                onChange = { draft = draft.copy(nightmare = draft.nightmare.copy(probRel0 = it)) },
            )
            DoubleSettingRow(
                label = "噩梦概率 rel=1（微触及）",
                desc = "默认 0.15，聊到雪/机场/过往伤痛时",
                value = draft.nightmare.probRel1,
                min = 0.0,
                max = 1.0,
                onChange = { draft = draft.copy(nightmare = draft.nightmare.copy(probRel1 = it)) },
            )
            DoubleSettingRow(
                label = "噩梦概率 rel=2（强相关）",
                desc = "默认 0.60；直接追问噩梦始终放行",
                value = draft.nightmare.probRel2,
                min = 0.0,
                max = 1.0,
                onChange = { draft = draft.copy(nightmare = draft.nightmare.copy(probRel2 = it)) },
                showDivider = false,
            )
        }

        // ========== 分组 4 · 记忆、检索与上下文预算（6 项，默认折叠） ==========
        AccordionGroupCard(
            title = "分组 4 · 记忆、检索与上下文预算",
            countLabel = "6 项",
            scopeBadge = "进阶",
            badgeBg = colors.surface2,
            badgeFg = colors.textMuted,
            expanded = openG4,
            onToggle = { openG4 = !openG4 },
        ) {
            IntSettingRow(
                label = "单轮净输入 Token 上限",
                desc = "3000–12000，默认 8000，超出按优先级裁切",
                value = draft.prompt.maxTokens,
                range = 3000..12000,
                onChange = { draft = draft.copy(prompt = draft.prompt.copy(maxTokens = it)) },
            )
            IntSettingRow(
                label = "私聊原文窗口轮数",
                desc = "6–20 轮，默认 12，保留最近一字不差原文",
                value = draft.prompt.recentWindowTurns,
                range = 6..20,
                onChange = { draft = draft.copy(prompt = draft.prompt.copy(recentWindowTurns = it)) },
            )
            IntSettingRow(
                label = "粘性槽默认保留轮数",
                desc = "3–10 轮，默认 5，设定卡与场景保持不断片",
                value = draft.sticky.defaultTurns,
                range = 3..10,
                onChange = { draft = draft.copy(sticky = draft.sticky.copy(defaultTurns = it)) },
            )
            IntSettingRow(
                label = "世界书 Token 预算",
                desc = "200–800，默认 450，单轮注入原子卡片上限",
                value = draft.retrieval.lorebookBudgetTokens,
                range = 200..800,
                onChange = { draft = draft.copy(retrieval = draft.retrieval.copy(lorebookBudgetTokens = it)) },
            )
            IntSettingRow(
                label = "每轮注入原著场景条数",
                desc = "1–4 条，默认 2",
                value = draft.retrieval.sceneTopK,
                range = 1..4,
                onChange = { draft = draft.copy(retrieval = draft.retrieval.copy(sceneTopK = it)) },
            )
            BoolSettingRow(
                label = "向量语义检索开关",
                desc = "开启混合检索，关闭则纯本地 FTS5 召回",
                checked = draft.retrieval.vectorEnabled,
                onCheckedChange = { draft = draft.copy(retrieval = draft.retrieval.copy(vectorEnabled = it)) },
                showDivider = false,
            )
        }

        // ========== 分组 5 · 每日雪菜伪日记（5 项，默认折叠） ==========
        AccordionGroupCard(
            title = "分组 5 · 每日雪菜伪日记",
            countLabel = "5 项",
            scopeBadge = "仅私聊",
            badgeBg = colors.noteBg2,
            badgeFg = colors.noteAccent,
            expanded = openG5,
            onToggle = { openG5 = !openG5 },
        ) {
            BoolSettingRow(
                label = "晚安意图自动写日记",
                desc = "道晚安且聊满最低轮数自动生成今日初稿",
                checked = draft.diary.autoGoodnightEnabled,
                onCheckedChange = { draft = draft.copy(diary = draft.diary.copy(autoGoodnightEnabled = it)) },
            )
            IntSettingRow(
                label = "凌晨兜底结算小时（北京时间）",
                desc = "0–23，默认 4（凌晨 04:00）自动补写或补记",
                value = draft.diary.fallbackHourCst,
                range = 0..23,
                onChange = { draft = draft.copy(diary = draft.diary.copy(fallbackHourCst = it)) },
            )
            IntSettingRow(
                label = "当日最少聊满几轮才写",
                desc = "1–20 轮，默认 3",
                value = draft.diary.minTurnsToWrite,
                range = 1..20,
                onChange = { draft = draft.copy(diary = draft.diary.copy(minTurnsToWrite = it)) },
            )
            IntSettingRow(
                label = "晚安后补聊几轮追加【深夜补记】",
                desc = "1–20 轮，默认 4，文末无损追加",
                value = draft.diary.minTurnsToAppend,
                range = 1..20,
                onChange = { draft = draft.copy(diary = draft.diary.copy(minTurnsToAppend = it)) },
            )
            BoolSettingRow(
                label = "附带「雪菜小记」",
                desc = "控制日记流程是否附带雪菜视角小记",
                checked = draft.diary.includeSetsunaNote,
                onCheckedChange = { draft = draft.copy(diary = draft.diary.copy(includeSetsunaNote = it)) },
                showDivider = false,
            )
        }

        // ========== 分组 6 · 白名单群聊精细控制（11 项） ==========
        AccordionGroupCard(
            title = "分组 6 · 白名单群聊精细控制",
            countLabel = "11 项",
            scopeBadge = "仅群聊",
            badgeBg = colors.lockBg,
            badgeFg = colors.lock,
            expanded = openG6,
            onToggle = { openG6 = !openG6 },
        ) {
            BoolSettingRow(
                label = "Phase 4 群聊总开关",
                desc = "关闭时所有群聊 0 检索、0 调模型、完全静默",
                checked = draft.phase4.enabled,
                onCheckedChange = { draft = draft.copy(phase4 = draft.phase4.copy(enabled = it)) },
            )
            TextSettingRow(
                label = "白名单群号（逗号分隔）",
                desc = "仅响应列表内群号，群聊与私聊记忆 100% 隔离",
                value = groupsText,
                maxLen = 200,
                multiline = false,
                placeholder = "如 12345678,87654321",
                onChange = { groupsText = it },
            )
            IntSettingRow(
                label = "群聊每日 agy 上限（次）",
                desc = "0–5000，默认 50，超限自动降级 DeepSeek",
                value = draft.phase4.groupDailyAgyLimit,
                range = 0..5000,
                onChange = { draft = draft.copy(phase4 = draft.phase4.copy(groupDailyAgyLimit = it)) },
            )
            TextSettingRow(
                label = "群 RP 唤醒前缀（逗号分隔）",
                desc = "除 @ 与引用外，可用前缀显式唤醒雪菜",
                value = prefixesText,
                maxLen = 120,
                multiline = false,
                placeholder = "/rp ,#雪菜 ",
                onChange = { prefixesText = it },
            )
            BoolSettingRow(
                label = "群聊 /wa2 考据开关",
                desc = "白名单群友 /wa2 考据（强制 DeepSeek，0 agy 消耗）",
                checked = draft.phase4.groupQaEnabled,
                onCheckedChange = { draft = draft.copy(phase4 = draft.phase4.copy(groupQaEnabled = it)) },
            )
            BoolSettingRow(
                label = "群聊自定义表情包开关",
                desc = "独立控制群聊 RP 是否补发自定义表情包",
                checked = draft.phase4.groupStickersEnabled,
                onCheckedChange = { draft = draft.copy(phase4 = draft.phase4.copy(groupStickersEnabled = it)) },
            )
            BoolSettingRow(
                label = "群聊噩梦碎片开关",
                desc = "独立控制群聊是否可能触发 L2 噩梦碎片",
                checked = draft.phase4.groupNightmareEnabled,
                onCheckedChange = { draft = draft.copy(phase4 = draft.phase4.copy(groupNightmareEnabled = it)) },
            )
            IntSettingRow(
                label = "单群 RP 冷却（秒）",
                desc = "0–120 秒，默认 8，防刷屏",
                value = draft.phase4.groupRpCooldownSec,
                range = 0..120,
                onChange = { draft = draft.copy(phase4 = draft.phase4.copy(groupRpCooldownSec = it)) },
            )
            IntSettingRow(
                label = "单人 /wa2 考据冷却（秒）",
                desc = "0–120 秒，默认 15",
                value = draft.phase4.groupQaCooldownSec,
                range = 0..120,
                onChange = { draft = draft.copy(phase4 = draft.phase4.copy(groupQaCooldownSec = it)) },
            )
            IntSettingRow(
                label = "群聊读取前情条数",
                desc = "5–40 条，默认 20，参考本群最近普通聊天",
                value = draft.phase4.groupContextMessages,
                range = 5..40,
                onChange = { draft = draft.copy(phase4 = draft.phase4.copy(groupContextMessages = it)) },
            )
            TextSettingRow(
                label = "群聊人设附加微调指令（≤300字）",
                desc = "仅注入群聊人设，与私聊完全隔离",
                value = draft.persona.groupExtraPrompt,
                maxLen = 300,
                multiline = true,
                placeholder = "例如：在群里保持轻松幽默的公共雪菜口吻。",
                onChange = { draft = draft.copy(persona = draft.persona.copy(groupExtraPrompt = it)) },
                showDivider = false,
            )
        }

        // ========== 分组 7 · 副手与识图自定义 API（默认折叠，OpenAI 兼容） ==========
        AccordionGroupCard(
            title = "分组 7 · 副手与识图自定义 API",
            countLabel = "OpenAI",
            scopeBadge = "热切换",
            badgeBg = colors.surface2,
            badgeFg = colors.primary,
            expanded = openG7,
            onToggle = { openG7 = !openG7 },
        ) {
            Text(
                text = "支持将副手（意图路由/记忆压缩/网页阅读/群考据/agy 兜底）与识图热切换为任意 OpenAI 兼容服务。API Key 仅单向写入，服务端绝不回传明文，留空保存维持不变。",
                fontSize = 11.sp,
                lineHeight = 16.sp,
                color = colors.textMuted,
                modifier = Modifier.padding(top = 8.dp, bottom = 6.dp),
            )

            // --- 子区 1：副手模型 (Router) ---
            Text(
                text = "副手模型（Router / 记忆 / 兜底）",
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Bold,
                color = colors.primary,
                modifier = Modifier.padding(top = 4.dp),
            )
            TextSettingRow(
                label = "副手 Base URL",
                desc = "OpenAI 兼容地址，如 https://api.deepseek.com/v1",
                value = draft.router.baseUrl,
                maxLen = 240,
                multiline = false,
                placeholder = "https://api.deepseek.com/v1",
                onChange = { draft = draft.copy(router = draft.router.copy(baseUrl = it)) },
            )
            TextSettingRow(
                label = "副手 Model",
                desc = "如 deepseek-chat / gpt-4o-mini / qwen-plus",
                value = draft.router.model,
                maxLen = 120,
                multiline = false,
                placeholder = "deepseek-chat",
                onChange = { draft = draft.copy(router = draft.router.copy(model = it)) },
            )
            IntSettingRow(
                label = "副手超时（ms）",
                desc = "3000–60000 毫秒，默认 12000",
                value = draft.router.timeoutMs,
                range = 3000..60000,
                onChange = { draft = draft.copy(router = draft.router.copy(timeoutMs = it)) },
            )
            WriteOnlyApiKeyRow(
                label = "副手 API Key（单向写入）",
                configured = draft.router.apiKeyConfigured,
                masked = draft.router.apiKeyMasked,
                envName = draft.router.apiKeyEnv,
                value = routerApiKey,
                onChange = { routerApiKey = it },
                showDivider = false,
            )
            CustomApiTestBar(
                buttonLabel = "测试副手 API",
                testing = testingApiTarget == "router",
                enabled = testingApiTarget == null,
                result = routerTestResult,
                onClick = {
                    onTestCustomApi(
                        "router",
                        draft.router.baseUrl.trim(),
                        draft.router.model.trim(),
                        routerApiKey.trim(),
                    )
                },
            )

            Spacer(modifier = Modifier.height(6.dp))
            HorizontalDivider(color = colors.divider)
            Spacer(modifier = Modifier.height(8.dp))

            // --- 子区 2：识图模型 (Vision) ---
            Text(
                text = "识图模型（Vision）",
                fontSize = 12.5.sp,
                fontWeight = FontWeight.Bold,
                color = colors.primary,
            )
            TextSettingRow(
                label = "识图 Base URL",
                desc = "OpenAI 兼容地址，如 https://api.siliconflow.cn/v1",
                value = draft.vision.baseUrl,
                maxLen = 240,
                multiline = false,
                placeholder = "https://api.siliconflow.cn/v1",
                onChange = { draft = draft.copy(vision = draft.vision.copy(baseUrl = it)) },
            )
            TextSettingRow(
                label = "识图 Model",
                desc = "如 Qwen/Qwen3-VL-8B-Instruct / gpt-4o-mini",
                value = draft.vision.model,
                maxLen = 120,
                multiline = false,
                placeholder = "Qwen/Qwen3-VL-8B-Instruct",
                onChange = { draft = draft.copy(vision = draft.vision.copy(model = it)) },
            )
            IntSettingRow(
                label = "识图超时（ms）",
                desc = "3000–60000 毫秒，默认 15000",
                value = draft.vision.timeoutMs,
                range = 3000..60000,
                onChange = { draft = draft.copy(vision = draft.vision.copy(timeoutMs = it)) },
            )
            WriteOnlyApiKeyRow(
                label = "识图 API Key（单向写入）",
                configured = draft.vision.apiKeyConfigured,
                masked = draft.vision.apiKeyMasked,
                envName = draft.vision.apiKeyEnv,
                value = visionApiKey,
                onChange = { visionApiKey = it },
                showDivider = false,
            )
            CustomApiTestBar(
                buttonLabel = "测试识图 API",
                testing = testingApiTarget == "vision",
                enabled = testingApiTarget == null,
                result = visionTestResult,
                onClick = {
                    onTestCustomApi(
                        "vision",
                        draft.vision.baseUrl.trim(),
                        draft.vision.model.trim(),
                        visionApiKey.trim(),
                    )
                },
            )
        }

        Button(
            onClick = {
                onSave(buildFinalDto(), primaryApiKey, routerApiKey, visionApiKey) {
                    primaryApiKey = ""
                    routerApiKey = ""
                    visionApiKey = ""
                }
            },
            enabled = !isSaving,
            modifier = Modifier
                .fillMaxWidth()
                .height(44.dp),
            shape = RoundedCornerShape(13.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = colors.primary,
                contentColor = colors.onPrimary,
            ),
        ) {
            if (isSaving) {
                CircularProgressIndicator(
                    modifier = Modifier.size(18.dp),
                    strokeWidth = 2.dp,
                    color = colors.onPrimary,
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text("正在热更新到 VPS…", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
            } else {
                Icon(Icons.Rounded.Save, contentDescription = null, modifier = Modifier.size(18.dp))
                Spacer(modifier = Modifier.width(6.dp))
                Text("保存全部设置并热生效", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun AccordionGroupCard(
    title: String,
    countLabel: String,
    scopeBadge: String,
    badgeBg: Color,
    badgeFg: Color,
    expanded: Boolean,
    onToggle: () -> Unit,
    content: @Composable () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(15.dp))
            .background(colors.surface)
            .border(1.dp, colors.border, RoundedCornerShape(15.dp)),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable { onToggle() }
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f),
            ) {
                Text(
                    text = title,
                    fontSize = 13.5.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                )
                Spacer(modifier = Modifier.width(6.dp))
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(colors.surface2)
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                ) {
                    Text(countLabel, fontSize = 10.sp, color = colors.textMuted)
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(badgeBg)
                        .padding(horizontal = 7.dp, vertical = 2.dp),
                ) {
                    Text(scopeBadge, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = badgeFg)
                }
                Icon(
                    imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                    contentDescription = null,
                    tint = colors.textMuted,
                    modifier = Modifier.size(18.dp),
                )
            }
        }

        AnimatedVisibility(visible = expanded) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 14.dp, end = 14.dp, bottom = 10.dp),
            ) {
                HorizontalDivider(color = colors.divider)
                content()
            }
        }
    }
}

@Composable
private fun BoolSettingRow(
    label: String,
    desc: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    showDivider: Boolean = true,
) {
    val colors = YukisaiTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
            Text(label, fontSize = 12.8.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
            Text(desc, fontSize = 11.sp, lineHeight = 15.sp, color = colors.textMuted)
        }
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            colors = SwitchDefaults.colors(checkedTrackColor = colors.primary),
        )
    }
    if (showDivider) HorizontalDivider(color = colors.divider)
}

@Composable
private fun IntSettingRow(
    label: String,
    desc: String,
    value: Int,
    range: IntRange,
    onChange: (Int) -> Unit,
    showDivider: Boolean = true,
) {
    val colors = YukisaiTheme.colors
    var raw by remember(value) { mutableStateOf(value.toString()) }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
            Text(label, fontSize = 12.8.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
            Text(desc, fontSize = 11.sp, lineHeight = 15.sp, color = colors.textMuted)
        }
        OutlinedTextField(
            value = raw,
            onValueChange = { txt ->
                raw = txt.filter { it.isDigit() }
                raw.toIntOrNull()?.let { n -> onChange(n.coerceIn(range.first, range.last)) }
            },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            shape = RoundedCornerShape(9.dp),
            modifier = Modifier.width(88.dp),
        )
    }
    if (showDivider) HorizontalDivider(color = colors.divider)
}

@Composable
private fun DoubleSettingRow(
    label: String,
    desc: String,
    value: Double,
    min: Double,
    max: Double,
    onChange: (Double) -> Unit,
    showDivider: Boolean = true,
) {
    val colors = YukisaiTheme.colors
    var raw by remember(value) { mutableStateOf(value.toString()) }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
            Text(label, fontSize = 12.8.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
            Text(desc, fontSize = 11.sp, lineHeight = 15.sp, color = colors.textMuted)
        }
        OutlinedTextField(
            value = raw,
            onValueChange = { txt ->
                raw = txt.filter { it.isDigit() || it == '.' }
                raw.toDoubleOrNull()?.let { d -> onChange(d.coerceIn(min, max)) }
            },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            shape = RoundedCornerShape(9.dp),
            modifier = Modifier.width(88.dp),
        )
    }
    if (showDivider) HorizontalDivider(color = colors.divider)
}

@Composable
private fun EditableModelComboRow(
    label: String,
    desc: String,
    value: String,
    options: List<AgyModelItemDto>,
    onSelect: (String) -> Unit,
) {
    val colors = YukisaiTheme.colors
    var expanded by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
    ) {
        Text(label, fontSize = 12.8.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
        Text(desc, fontSize = 11.sp, color = colors.textMuted)
        Spacer(modifier = Modifier.height(6.dp))
        Box {
            OutlinedTextField(
                value = value,
                onValueChange = { if (it.length <= 80) onSelect(it) },
                placeholder = { Text("输入模型 ID 或点右侧下拉选择", fontSize = 12.sp) },
                singleLine = true,
                shape = RoundedCornerShape(10.dp),
                trailingIcon = {
                    IconButton(onClick = { expanded = !expanded }) {
                        Icon(
                            imageVector = if (expanded) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore,
                            contentDescription = "展开可用模型列表",
                            tint = colors.textSub,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
            DropdownMenu(
                expanded = expanded,
                onDismissRequest = { expanded = false },
                modifier = Modifier
                    .background(colors.surface)
                    .heightIn(max = 320.dp),
            ) {
                options.forEach { item ->
                    val isCurrent = item.id == value.trim()
                    DropdownMenuItem(
                        text = {
                            Column {
                                Text(
                                    text = item.displayTitle,
                                    fontSize = 12.5.sp,
                                    fontWeight = if (isCurrent) FontWeight.Bold else FontWeight.Medium,
                                    color = if (isCurrent) colors.primary else colors.text,
                                )
                                if (item.displayTitle != item.id) {
                                    Text(
                                        text = item.id,
                                        fontSize = 10.5.sp,
                                        color = colors.textMuted,
                                    )
                                }
                            }
                        },
                        onClick = {
                            onSelect(item.id)
                            expanded = false
                        },
                    )
                }
            }
        }
    }
    HorizontalDivider(color = colors.divider)
}

@Composable
private fun WriteOnlyApiKeyRow(
    label: String,
    configured: Boolean,
    masked: String,
    envName: String,
    value: String,
    onChange: (String) -> Unit,
    showDivider: Boolean = true,
) {
    val colors = YukisaiTheme.colors
    var visible by remember { mutableStateOf(false) }
    val statusDesc = if (configured) {
        "当前已配置（${masked.ifBlank { "***" }} · $envName），留空保存将保持不变"
    } else {
        "当前未配置（环境变量 $envName），输入后将单向写入并热生效"
    }
    val placeholderTxt = if (configured) {
        "已配置 ${masked.ifBlank { "***" }}，留空保持不变"
    } else {
        "未配置，输入 API Key 单向写入"
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
    ) {
        Text(label, fontSize = 12.8.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
        Text(statusDesc, fontSize = 11.sp, lineHeight = 15.sp, color = colors.textMuted)
        Spacer(modifier = Modifier.height(6.dp))
        OutlinedTextField(
            value = value,
            onValueChange = { if (it.length <= 256) onChange(it) },
            placeholder = { Text(placeholderTxt, fontSize = 12.sp) },
            singleLine = true,
            visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
            trailingIcon = {
                IconButton(onClick = { visible = !visible }) {
                    Icon(
                        imageVector = if (visible) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                        contentDescription = "切换显示",
                        tint = colors.textSub,
                        modifier = Modifier.size(18.dp),
                    )
                }
            },
            shape = RoundedCornerShape(10.dp),
            modifier = Modifier.fillMaxWidth(),
        )
    }
    if (showDivider) HorizontalDivider(color = colors.divider)
}

@Composable
private fun CustomApiTestBar(
    buttonLabel: String,
    testing: Boolean,
    enabled: Boolean,
    result: CustomApiTestResponse?,
    onClick: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 2.dp, bottom = 6.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        OutlinedButton(
            onClick = onClick,
            enabled = enabled && !testing,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(10.dp),
        ) {
            if (testing) {
                CircularProgressIndicator(
                    modifier = Modifier.size(15.dp),
                    strokeWidth = 2.dp,
                    color = colors.primary,
                )
                Spacer(modifier = Modifier.width(6.dp))
                Text("正在测试连通性…", fontSize = 12.sp)
            } else {
                Icon(Icons.Rounded.NetworkCheck, contentDescription = null, modifier = Modifier.size(15.dp))
                Spacer(modifier = Modifier.width(5.dp))
                Text(buttonLabel, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        result?.let { res ->
            val bg = if (res.ok) colors.greenBg else colors.redBg
            val fg = if (res.ok) colors.green else colors.red
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(9.dp))
                    .background(bg)
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (res.ok) {
                    Icon(Icons.Rounded.CheckCircle, contentDescription = null, tint = fg, modifier = Modifier.size(15.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                }
                Text(
                    text = if (res.ok) {
                        "连通成功 · HTTP ${res.status} · ${res.latencyMs}ms · ${res.replyPreview.ifBlank { "OK" }}"
                    } else {
                        "连通失败 · ${res.error ?: "HTTP ${res.status}"}（${res.latencyMs}ms）"
                    },
                    fontSize = 11.5.sp,
                    color = fg,
                    fontWeight = FontWeight.Medium,
                )
            }
        }
    }
}

@Composable
private fun TextSettingRow(
    label: String,
    desc: String,
    value: String,
    maxLen: Int,
    multiline: Boolean,
    placeholder: String,
    onChange: (String) -> Unit,
    showDivider: Boolean = true,
) {
    val colors = YukisaiTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
    ) {
        Text(label, fontSize = 12.8.sp, fontWeight = FontWeight.SemiBold, color = colors.text)
        Text(desc, fontSize = 11.sp, color = colors.textMuted)
        Spacer(modifier = Modifier.height(6.dp))
        OutlinedTextField(
            value = value,
            onValueChange = { if (it.length <= maxLen) onChange(it) },
            placeholder = { Text(placeholder, fontSize = 12.sp) },
            singleLine = !multiline,
            minLines = if (multiline) 3 else 1,
            maxLines = if (multiline) 6 else 1,
            shape = RoundedCornerShape(10.dp),
            modifier = Modifier.fillMaxWidth(),
        )
    }
    if (showDivider) HorizontalDivider(color = colors.divider)
}

@Composable
private fun EvolutionModeSettingRow(
    mode: String,
    onChange: (String) -> Unit,
    showDivider: Boolean = false,
) {
    val colors = YukisaiTheme.colors
    val isReview = mode.equals("review", ignoreCase = true)
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
    ) {
        Text(
            text = "自进化生效模式",
            fontSize = 12.8.sp,
            fontWeight = FontWeight.SemiBold,
            color = colors.text,
        )
        Text(
            text = "自动生效：每周复盘直接更新默契；先审后用：先进入「记忆 → 默契」待审区由你确认",
            fontSize = 11.sp,
            color = colors.textMuted,
        )
        Spacer(modifier = Modifier.height(7.dp))
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(10.dp))
                .background(colors.surface2)
                .border(1.dp, colors.border, RoundedCornerShape(10.dp))
                .padding(3.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            listOf("auto" to "自动生效", "review" to "先审后用").forEach { (value, label) ->
                val selected = (value == "review") == isReview
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .height(34.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (selected) colors.surface else Color.Transparent)
                        .border(
                            width = if (selected) 1.dp else 0.dp,
                            color = if (selected) colors.primary.copy(alpha = 0.5f) else Color.Transparent,
                            shape = RoundedCornerShape(8.dp),
                        )
                        .clickable { onChange(value) },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = label,
                        fontSize = 12.sp,
                        fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                        color = if (selected) colors.primary else colors.textSub,
                    )
                }
            }
        }
    }
    if (showDivider) HorizontalDivider(color = colors.divider)
}
