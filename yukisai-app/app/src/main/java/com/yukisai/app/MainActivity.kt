package com.yukisai.app

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Book
import androidx.compose.material.icons.rounded.ChatBubbleOutline
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.yukisai.app.data.AppSettings
import com.yukisai.app.ui.chat.ChatTabScreen
import com.yukisai.app.ui.chat.ChatViewModel
import com.yukisai.app.ui.components.LockOverlay
import com.yukisai.app.ui.diary.DiaryDetailScreen
import com.yukisai.app.ui.diary.DiaryTabScreen
import com.yukisai.app.ui.diary.DiaryViewModel
import com.yukisai.app.ui.memory.MemoryTabScreen
import com.yukisai.app.ui.memory.MemoryViewModel
import com.yukisai.app.ui.settings.PromptInspectorScreen
import com.yukisai.app.ui.settings.PromptInspectorViewModel
import com.yukisai.app.ui.settings.SettingsTabScreen
import com.yukisai.app.ui.settings.SettingsViewModel
import com.yukisai.app.ui.theme.YukisaiTheme
import kotlinx.coroutines.launch

private enum class MainTab(
    val route: String,
    val label: String,
    val icon: ImageVector,
) {
    DIARY("diary", "日记", Icons.Rounded.Book),
    CHAT("chat", "聊天", Icons.Rounded.ChatBubbleOutline),
    MEMORY("memory", "记忆", Icons.Rounded.AutoAwesome),
    SETTINGS("settings", "设置", Icons.Rounded.Tune),
}

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as YukisaiApp

        setContent {
            YukisaiRootScreen(app = app)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun YukisaiRootScreen(app: YukisaiApp) {
    val settings by app.settingsRepository.settingsFlow.collectAsStateWithLifecycle(
        initialValue = AppSettings(),
    )
    var settingsLoaded by remember { mutableStateOf(false) }
    var isLocked by remember { mutableStateOf(false) }
    var lastStoppedAtMs by remember { mutableLongStateOf(0L) }
    var hasAllFilesAccess by remember { mutableStateOf(app.diaryRepository.hasAllFilesAccess()) }

    val scope = rememberCoroutineScope()
    val diaryViewModel: DiaryViewModel = viewModel(
        factory = DiaryViewModel.Factory(
            diaryRepository = app.diaryRepository,
            networkClient = app.networkClient,
            syncRepository = app.syncRepository,
        ),
    )
    val diaryState by diaryViewModel.uiState.collectAsStateWithLifecycle()

    val chatViewModel: ChatViewModel = viewModel(
        factory = ChatViewModel.Factory(
            context = app,
            networkClient = app.networkClient,
            cacheStore = app.localCacheStore,
        ),
    )
    val chatState by chatViewModel.uiState.collectAsStateWithLifecycle()

    val memoryViewModel: MemoryViewModel = viewModel(
        factory = MemoryViewModel.Factory(
            context = app,
            networkClient = app.networkClient,
            cacheStore = app.localCacheStore,
        ),
    )
    val memoryState by memoryViewModel.uiState.collectAsStateWithLifecycle()

    val settingsViewModel: SettingsViewModel = viewModel(
        factory = SettingsViewModel.Factory(
            networkClient = app.networkClient,
            cacheStore = app.localCacheStore,
        ),
    )
    val cloudSettingsState by settingsViewModel.uiState.collectAsStateWithLifecycle()

    val promptInspectorViewModel: PromptInspectorViewModel = viewModel(
        factory = PromptInspectorViewModel.Factory(
            networkClient = app.networkClient,
            cacheStore = app.localCacheStore,
        ),
    )
    val promptInspectorState by promptInspectorViewModel.uiState.collectAsStateWithLifecycle()
    var showPromptInspector by remember { mutableStateOf(false) }

    // 冷启动检查生物识别锁状态
    LaunchedEffect(Unit) {
        val current = app.settingsRepository.getCurrent()
        if (current.biometricEnabled) {
            isLocked = true
        }
        settingsLoaded = true
    }

    // 切后台超时重锁 & 回到前台刷新外部存储权限状态
    val lifecycleOwner = LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner, settings.biometricEnabled, settings.relockTimeoutMinutes) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> {
                    lastStoppedAtMs = System.currentTimeMillis()
                }
                Lifecycle.Event.ON_START -> {
                    val grantedNow = app.diaryRepository.hasAllFilesAccess()
                    if (grantedNow != hasAllFilesAccess) {
                        hasAllFilesAccess = grantedNow
                        diaryViewModel.reloadEntries()
                    }
                    if (settings.biometricEnabled &&
                        settings.relockTimeoutMinutes > 0 &&
                        lastStoppedAtMs > 0L
                    ) {
                        val elapsedMs = System.currentTimeMillis() - lastStoppedAtMs
                        if (elapsedMs >= settings.relockTimeoutMinutes * 60_000L) {
                            isLocked = true
                        }
                    }
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    YukisaiTheme(themeMode = settings.themeMode) {
        val colors = YukisaiTheme.colors
        val navController = rememberNavController()
        val navBackStackEntry by navController.currentBackStackEntryAsState()
        val currentRoute = navBackStackEntry?.destination?.route ?: MainTab.DIARY.route
        val imeVisible = WindowInsets.isImeVisible
        val hideBottomBarForIme = imeVisible && currentRoute == MainTab.CHAT.route

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(colors.bg),
        ) {
            Scaffold(
                containerColor = colors.bg,
                bottomBar = {
                    if (!hideBottomBarForIme) {
                        NavigationBar(
                            containerColor = colors.surface,
                            tonalElevation = 0.dp,
                        ) {
                            MainTab.entries.forEach { tab ->
                                val selected = currentRoute == tab.route
                                NavigationBarItem(
                                    selected = selected,
                                    onClick = {
                                        if (!selected) {
                                            navController.navigate(tab.route) {
                                                popUpTo(MainTab.DIARY.route) { saveState = true }
                                                launchSingleTop = true
                                                restoreState = true
                                            }
                                        }
                                    },
                                    icon = { Icon(tab.icon, contentDescription = tab.label) },
                                    label = {
                                        Text(
                                            text = tab.label,
                                            fontSize = 11.sp,
                                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                                        )
                                    },
                                    colors = NavigationBarItemDefaults.colors(
                                        selectedIconColor = colors.onPrimaryContainer,
                                        selectedTextColor = colors.text,
                                        indicatorColor = colors.primaryContainer,
                                        unselectedIconColor = colors.textSub,
                                        unselectedTextColor = colors.textSub,
                                    ),
                                )
                            }
                        }
                    }
                },
            ) { innerPadding ->
                NavHost(
                    navController = navController,
                    startDestination = MainTab.DIARY.route,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(innerPadding)
                        .consumeWindowInsets(innerPadding),
                ) {
                    composable(MainTab.DIARY.route) {
                        DiaryTabScreen(
                            uiState = diaryState,
                            hasAllFilesAccess = hasAllFilesAccess,
                            todayDate = diaryViewModel.todayDate(),
                            onSearchChange = diaryViewModel::setSearchQuery,
                            onViewModeChange = diaryViewModel::setViewMode,
                            onShiftMonth = diaryViewModel::shiftCalendarMonth,
                            onSelectCalendarDate = diaryViewModel::selectCalendarDate,
                            onOpenEntry = diaryViewModel::openEntry,
                            onOpenOrCreateDate = diaryViewModel::openOrCreateDate,
                            onPullCloudDraft = { diaryViewModel.pullTodayCloudDraft() },
                            onTriggerSync = diaryViewModel::runIncrementalSync,
                            onShowNotice = diaryViewModel::showBanner,
                            onDismissBanner = diaryViewModel::clearBanner,
                        )
                    }
                    composable(MainTab.CHAT.route) {
                        ChatTabScreen(
                            uiState = chatState,
                            isServerConfigured = settings.isServerConfigured,
                            onEnsureLoaded = chatViewModel::ensureLoaded,
                            onRefresh = chatViewModel::refreshAll,
                            onLoadOlder = chatViewModel::loadOlderMessages,
                            onAttachImage = chatViewModel::attachImage,
                            onClearPendingImage = chatViewModel::clearPendingImage,
                            onSend = chatViewModel::sendMessage,
                            onDismissError = chatViewModel::dismissError,
                            onJumpSettings = {
                                navController.navigate(MainTab.SETTINGS.route) {
                                    popUpTo(MainTab.DIARY.route) { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                        )
                    }
                    composable(MainTab.MEMORY.route) {
                        MemoryTabScreen(
                            uiState = memoryState,
                            isServerConfigured = settings.isServerConfigured,
                            resolveMediaUrl = memoryViewModel::resolveMediaUrl,
                            onEnsureLoaded = memoryViewModel::ensureCurrentLoaded,
                            onSelectSubTab = memoryViewModel::selectSubTab,
                            onRefresh = memoryViewModel::refreshCurrentTab,
                            onUpdateFact = memoryViewModel::updateFact,
                            onDeleteFact = memoryViewModel::deleteFact,
                            onDeleteCard = memoryViewModel::deleteCard,
                            onCreateReminder = memoryViewModel::createReminder,
                            onCancelReminder = memoryViewModel::cancelReminder,
                            onUploadSticker = memoryViewModel::uploadSticker,
                            onDeleteSticker = memoryViewModel::deleteSticker,
                            onRunEvolutionNow = memoryViewModel::runEvolutionNow,
                            onCreateEvolutionNote = memoryViewModel::createEvolutionNote,
                            onApproveEvolutionNote = memoryViewModel::approveEvolutionNote,
                            onIgnoreEvolutionNote = memoryViewModel::ignoreEvolutionNote,
                            onToggleEvolutionPin = memoryViewModel::toggleEvolutionPin,
                            onUpdateEvolutionNote = memoryViewModel::updateEvolutionNote,
                            onDeleteEvolutionNote = memoryViewModel::deleteEvolutionNote,
                            onClearBanner = memoryViewModel::clearBanner,
                            onJumpSettings = {
                                navController.navigate(MainTab.SETTINGS.route) {
                                    popUpTo(MainTab.DIARY.route) { saveState = true }
                                    launchSingleTop = true
                                    restoreState = true
                                }
                            },
                        )
                    }
                    composable(MainTab.SETTINGS.route) {
                        SettingsTabScreen(
                            settings = settings,
                            cloudState = cloudSettingsState,
                            settingsRepository = app.settingsRepository,
                            networkClient = app.networkClient,
                            hasAllFilesAccess = hasAllFilesAccess,
                            localDiaryCount = diaryState.entries.size,
                            syncInProgress = diaryState.syncProgress.inProgress,
                            onEnsureCloudLoaded = settingsViewModel::ensureLoaded,
                            onRefreshCloudAll = settingsViewModel::refreshAllCloudData,
                            onRefreshAgyModels = { settingsViewModel.refreshAgyModels(forceRefresh = true) },
                            onTestCustomApi = settingsViewModel::testCustomApi,
                            onSaveCloudSettings = settingsViewModel::saveCloudSettings,
                            onQueryAgyUsage = settingsViewModel::queryAgyUsage,
                            onTriggerDiaryNow = settingsViewModel::triggerDiaryNow,
                            onResetSession = settingsViewModel::resetSession,
                            onTriggerBackupNow = settingsViewModel::triggerBackupNow,
                            onRefreshAudit = settingsViewModel::refreshAuditOnly,
                            onOpenPromptInspector = {
                                showPromptInspector = true
                                promptInspectorViewModel.ensureLoaded()
                            },
                            onClearCloudFeedback = settingsViewModel::clearFeedback,
                            onTriggerSync = diaryViewModel::runIncrementalSync,
                            onRefreshDiaries = diaryViewModel::reloadEntries,
                            onRequestManualLock = { isLocked = true },
                        )
                    }
                }
            }

            // 单篇日记详情与编辑全屏子页
            diaryState.activeDetailEntry?.let { activeEntry ->
                DiaryDetailScreen(
                    entry = activeEntry,
                    todayDate = diaryViewModel.todayDate(),
                    fontSizeSp = settings.diaryFontSizeSp,
                    isPullingCloudDraft = diaryState.isPullingCloudDraft,
                    isGeneratingNote = diaryState.isGeneratingNote,
                    currentTimeProvider = diaryViewModel::currentTime,
                    onFontSizeChange = { sp ->
                        scope.launch { app.settingsRepository.setDiaryFontSizeSp(sp) }
                    },
                    onBack = diaryViewModel::closeDetail,
                    onSave = { date, time, mood, stage, body, note, source, tags, silentAutoSave, onDone ->
                        diaryViewModel.saveDiary(date, time, mood, stage, body, note, source, tags, silentAutoSave, onDone)
                    },
                    onChangeDateTime = { oldDate, newDate, newTime, mood, stage, body, note, source, tags, onRes ->
                        diaryViewModel.changeDiaryDateTime(
                            oldDate, newDate, newTime, mood, stage, body, note, source, tags, onRes,
                        )
                    },
                    onImportAttachment = diaryViewModel::importAttachment,
                    onDeleteAttachment = diaryViewModel::deleteAttachment,
                    onRepullCloudDraft = { date, clearOldNote, onPulled ->
                        diaryViewModel.pullTodayCloudDraft(
                            targetDate = date,
                            forceRegenerate = true,
                            clearOldNote = clearOldNote,
                            onPulled = onPulled,
                        )
                    },
                    onDeleteDiary = diaryViewModel::deleteDiary,
                    onGenerateSetsunaNote = diaryViewModel::generateSetsunaNote,
                )
            }

            // 独立全屏子页：全链路「提示词透视（Prompt Inspector）」
            if (showPromptInspector) {
                PromptInspectorScreen(
                    uiState = promptInspectorState,
                    onEnsureLoaded = promptInspectorViewModel::ensureLoaded,
                    onSelectTab = promptInspectorViewModel::selectTab,
                    onSelectChannel = promptInspectorViewModel::selectChannel,
                    onRefresh = promptInspectorViewModel::refreshAll,
                    onLoadOlder = promptInspectorViewModel::loadOlderTraces,
                    onOpenTraceDetail = promptInspectorViewModel::openTraceDetail,
                    onCloseTraceDetail = promptInspectorViewModel::closeTraceDetail,
                    onOpenTemplateDetail = promptInspectorViewModel::openTemplateDetail,
                    onCloseTemplateDetail = promptInspectorViewModel::closeTemplateDetail,
                    onClearError = promptInspectorViewModel::clearError,
                    onBack = { showPromptInspector = false },
                )
            }

            // 首次启动服务器连接引导弹窗（仅当未配置且未关闭过引导时显示）
            if (settingsLoaded && !isLocked && !settings.onboardingDismissed && !settings.isServerConfigured) {
                FirstLaunchConnectDialog(
                    defaultUrl = settings.serverUrl,
                    onSave = { url, token ->
                        scope.launch {
                            app.settingsRepository.updateServerConfig(
                                serverUrl = url,
                                authToken = token,
                                trustSelfSigned = true,
                            )
                        }
                    },
                    onSkip = {
                        scope.launch { app.settingsRepository.dismissOnboarding() }
                    },
                )
            }

            // 生物识别锁全屏遮罩
            if (isLocked) {
                LockOverlay(onUnlocked = { isLocked = false })
            }
        }
    }
}

@Composable
private fun FirstLaunchConnectDialog(
    defaultUrl: String,
    onSave: (String, String) -> Unit,
    onSkip: () -> Unit,
) {
    val colors = YukisaiTheme.colors
    var url by remember { mutableStateOf(defaultUrl) }
    var token by remember { mutableStateOf("") }

    AlertDialog(
        onDismissRequest = onSkip,
        containerColor = colors.surface,
        title = {
            Text(
                text = "欢迎使用 Yukisai",
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold,
                color = colors.text,
            )
        },
        text = {
            Column {
                Text(
                    text = "可现在填写私人 VPS 地址与访问密钥（也可先跳过直接离线写日记，稍后随时在「设置」修改）。",
                    fontSize = 12.5.sp,
                    color = colors.textSub,
                )
                Spacer(modifier = Modifier.height(12.dp))
                OutlinedTextField(
                    value = url,
                    onValueChange = { url = it },
                    label = { Text("服务器地址", fontSize = 12.sp) },
                    singleLine = true,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(modifier = Modifier.height(8.dp))
                OutlinedTextField(
                    value = token,
                    onValueChange = { token = it },
                    label = { Text("访问密钥（Bearer Token）", fontSize = 12.sp) },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(url, token) }) {
                Text("保存连接", color = colors.primary, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onSkip) {
                Text("先离线使用", color = colors.textSub)
            }
        },
    )
}
