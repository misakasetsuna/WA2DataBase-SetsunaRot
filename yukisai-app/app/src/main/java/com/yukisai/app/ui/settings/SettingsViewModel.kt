package com.yukisai.app.ui.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.yukisai.app.data.AgyModelItemDto
import com.yukisai.app.data.AgyModelsResponse
import com.yukisai.app.data.AgyUsageResponse
import com.yukisai.app.data.AuditLogItemDto
import com.yukisai.app.data.AuditLogsResponse
import com.yukisai.app.data.CloudSettingsDto
import com.yukisai.app.data.CustomApiTestResponse
import com.yukisai.app.data.HealthResponse
import com.yukisai.app.data.LocalCacheStore
import com.yukisai.app.data.NetworkClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class Tab4CloudUiState(
    val health: HealthResponse? = null,
    val agyUsage: AgyUsageResponse? = null,
    val agyModels: List<AgyModelItemDto> = emptyList(),
    val modelsProvider: String = "agy_cli",
    val isLoadingModels: Boolean = false,
    val modelsFallback: Boolean = false,
    val auditLogs: List<AuditLogItemDto> = emptyList(),
    val cloudSettings: CloudSettingsDto? = null,
    val isLoadingCloud: Boolean = false,
    val isSavingCloud: Boolean = false,
    val testingApiTarget: String? = null,
    val primaryTestResult: CustomApiTestResponse? = null,
    val routerTestResult: CustomApiTestResponse? = null,
    val visionTestResult: CustomApiTestResponse? = null,
    val runningAction: String? = null,
    val actionOutput: String? = null,
    val toastMessage: String? = null,
    val errorMessage: String? = null,
)

class SettingsViewModel(
    private val networkClient: NetworkClient,
    private val cacheStore: LocalCacheStore? = null,
) : ViewModel() {

    private val _uiState = MutableStateFlow(Tab4CloudUiState())
    val uiState: StateFlow<Tab4CloudUiState> = _uiState.asStateFlow()

    private var hasLoadedOnce = false

    init {
        hydrateFromCache()
    }

    private fun hydrateFromCache() {
        val store = cacheStore ?: return
        val cachedHealth = store.read(LocalCacheStore.KEY_HEALTH, HealthResponse.serializer())
        val cachedSettings = store.read(LocalCacheStore.KEY_CLOUD_SETTINGS, CloudSettingsDto.serializer())
        val cachedModels = store.read(LocalCacheStore.KEY_PRIMARY_MODELS, AgyModelsResponse.serializer())
        val cachedAudit = store.read(LocalCacheStore.KEY_AUDIT, AuditLogsResponse.serializer())
        if (cachedHealth != null || cachedSettings != null || cachedModels != null || cachedAudit != null) {
            _uiState.update { cur ->
                cur.copy(
                    health = cachedHealth ?: cur.health,
                    cloudSettings = cachedSettings ?: cur.cloudSettings,
                    agyModels = cachedModels?.models ?: cur.agyModels,
                    modelsProvider = cachedModels?.provider ?: cachedSettings?.agy?.provider ?: cur.modelsProvider,
                    modelsFallback = cachedModels?.fallback ?: cur.modelsFallback,
                    auditLogs = cachedAudit?.items ?: cur.auditLogs,
                )
            }
        }
    }

    fun ensureLoaded() {
        if (!hasLoadedOnce) {
            hasLoadedOnce = true
            refreshAllCloudData()
        }
    }

    fun refreshAllCloudData() {
        viewModelScope.launch {
            val hasCachedSettings = _uiState.value.cloudSettings != null
            _uiState.update {
                it.copy(
                    isLoadingCloud = !hasCachedSettings,
                    isLoadingModels = _uiState.value.agyModels.isEmpty(),
                    errorMessage = null,
                )
            }
            val hRes = networkClient.testHealth()
            val sRes = networkClient.getCloudSettings()
            val aRes = networkClient.getAuditLogs(20)
            val mRes = networkClient.getAgyModels(forceRefresh = false)

            withContext(Dispatchers.IO) {
                hRes.health?.let { cacheStore?.write(LocalCacheStore.KEY_HEALTH, it, HealthResponse.serializer()) }
                sRes.getOrNull()?.let { cacheStore?.write(LocalCacheStore.KEY_CLOUD_SETTINGS, it, CloudSettingsDto.serializer()) }
                mRes.getOrNull()?.let { cacheStore?.write(LocalCacheStore.KEY_PRIMARY_MODELS, it, AgyModelsResponse.serializer()) }
                aRes.getOrNull()?.let {
                    cacheStore?.write(LocalCacheStore.KEY_AUDIT, AuditLogsResponse(items = it), AuditLogsResponse.serializer())
                }
            }

            _uiState.update { cur ->
                val mBody = mRes.getOrNull()
                val nextSettings = sRes.getOrNull() ?: cur.cloudSettings
                cur.copy(
                    health = hRes.health ?: cur.health,
                    cloudSettings = nextSettings,
                    auditLogs = aRes.getOrNull() ?: cur.auditLogs,
                    agyModels = mBody?.models ?: cur.agyModels,
                    modelsProvider = mBody?.provider ?: nextSettings?.agy?.provider ?: cur.modelsProvider,
                    modelsFallback = mBody?.fallback ?: cur.modelsFallback,
                    isLoadingModels = false,
                    isLoadingCloud = false,
                    errorMessage = when {
                        sRes.isSuccess -> null
                        hasCachedSettings -> "网络暂时不可用，已展示本地缓存配置"
                        else -> sRes.exceptionOrNull()?.message ?: hRes.errorMessage
                    },
                )
            }
        }
    }

    fun refreshAgyModels(forceRefresh: Boolean = true) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingModels = true, errorMessage = null) }
            val res = networkClient.getAgyModels(forceRefresh = forceRefresh)
            res.onSuccess { body ->
                withContext(Dispatchers.IO) {
                    cacheStore?.write(LocalCacheStore.KEY_PRIMARY_MODELS, body, AgyModelsResponse.serializer())
                }
                val eng = if (body.provider == "openai_compat") "OpenAI 兼容 API" else "订阅 CLI"
                val suffix = if (body.fallback) "（兜底/空清单）" else "（实时拉取）"
                _uiState.update { cur ->
                    cur.copy(
                        agyModels = body.models,
                        modelsProvider = body.provider,
                        modelsFallback = body.fallback,
                        isLoadingModels = false,
                        toastMessage = "[$eng] 已刷新 ${body.models.size} 个模型$suffix",
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoadingModels = false,
                        errorMessage = err.message ?: "刷新主大脑模型列表失败",
                    )
                }
            }
        }
    }

    fun testCustomApi(target: String, baseUrl: String, model: String, apiKey: String) {
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    testingApiTarget = target,
                    errorMessage = null,
                    primaryTestResult = if (target == "primary") null else it.primaryTestResult,
                    routerTestResult = if (target == "router") null else it.routerTestResult,
                    visionTestResult = if (target == "vision") null else it.visionTestResult,
                )
            }
            val res = networkClient.testCustomApi(
                target = target,
                baseUrl = baseUrl,
                model = model,
                apiKey = apiKey,
            )
            res.onSuccess { result ->
                val label = when (target) {
                    "primary" -> "主大脑 API"
                    "router" -> "副手 API"
                    else -> "识图 API"
                }
                _uiState.update { cur ->
                    cur.copy(
                        testingApiTarget = null,
                        primaryTestResult = if (target == "primary") result else cur.primaryTestResult,
                        routerTestResult = if (target == "router") result else cur.routerTestResult,
                        visionTestResult = if (target == "vision") result else cur.visionTestResult,
                        toastMessage = if (result.ok) "$label 连通成功（${result.latencyMs}ms）" else null,
                        errorMessage = if (!result.ok) "$label 测试失败：${result.error ?: "HTTP ${result.status}"}" else null,
                    )
                }
            }.onFailure { err ->
                val failResp = CustomApiTestResponse(ok = false, error = err.message ?: "请求失败")
                _uiState.update { cur ->
                    cur.copy(
                        testingApiTarget = null,
                        primaryTestResult = if (target == "primary") failResp else cur.primaryTestResult,
                        routerTestResult = if (target == "router") failResp else cur.routerTestResult,
                        visionTestResult = if (target == "vision") failResp else cur.visionTestResult,
                        errorMessage = err.message ?: "自定义 API 连通测试失败",
                    )
                }
            }
        }
    }

    fun refreshAuditOnly() {
        viewModelScope.launch {
            val res = networkClient.getAuditLogs(20)
            res.onSuccess { list ->
                withContext(Dispatchers.IO) {
                    cacheStore?.write(
                        LocalCacheStore.KEY_AUDIT,
                        AuditLogsResponse(items = list),
                        AuditLogsResponse.serializer(),
                    )
                }
                _uiState.update { it.copy(auditLogs = list, toastMessage = "审计账单已刷新（${list.size} 条）") }
            }.onFailure { err ->
                _uiState.update { it.copy(errorMessage = err.message ?: "刷新审计失败") }
            }
        }
    }

    fun saveCloudSettings(
        draft: CloudSettingsDto,
        primaryApiKey: String = "",
        routerApiKey: String = "",
        visionApiKey: String = "",
        onSaved: () -> Unit = {},
    ) {
        val prevProvider = _uiState.value.cloudSettings?.agy?.provider
        val prevBaseUrl = _uiState.value.cloudSettings?.agy?.apiBaseUrl
        viewModelScope.launch {
            _uiState.update { it.copy(isSavingCloud = true, errorMessage = null) }
            val res = networkClient.updateCloudSettings(
                cloudSettings = draft,
                primaryApiKey = primaryApiKey,
                routerApiKey = routerApiKey,
                visionApiKey = visionApiKey,
            )
            res.onSuccess { resp ->
                withContext(Dispatchers.IO) {
                    cacheStore?.write(
                        LocalCacheStore.KEY_CLOUD_SETTINGS,
                        resp.settings,
                        CloudSettingsDto.serializer(),
                    )
                }
                onSaved()
                _uiState.update {
                    it.copy(
                        cloudSettings = resp.settings,
                        modelsProvider = resp.settings.agy.provider,
                        isSavingCloud = false,
                        toastMessage = "云端运行设置已热生效（不断开 QQ）",
                    )
                }
                if (prevProvider != resp.settings.agy.provider || prevBaseUrl != resp.settings.agy.apiBaseUrl) {
                    refreshAgyModels(forceRefresh = true)
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isSavingCloud = false,
                        errorMessage = err.message ?: "保存云端设置失败",
                    )
                }
            }
        }
    }

    fun queryAgyUsage() {
        viewModelScope.launch {
            _uiState.update { it.copy(runningAction = "agy-usage", errorMessage = null) }
            val res = networkClient.queryAgyUsage()
            res.onSuccess { usage ->
                val summary = if (usage.remainingPercent != null) {
                    "agy 最低剩余额度 ${usage.remainingPercent}%"
                } else {
                    "agy 额度查询完成"
                }
                _uiState.update {
                    it.copy(
                        agyUsage = usage,
                        runningAction = null,
                        toastMessage = summary,
                        actionOutput = usage.lowQuotaWarning ?: summary,
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        runningAction = null,
                        errorMessage = err.message ?: "查询 agy 额度失败",
                    )
                }
            }
        }
    }

    fun triggerDiaryNow() {
        viewModelScope.launch {
            _uiState.update { it.copy(runningAction = "diary-now", errorMessage = null) }
            val res = networkClient.triggerDiaryNow()
            res.onSuccess { d ->
                val msg = when (d.action) {
                    "created" -> "已生成 ${d.logicDate} 今日初稿（V1）"
                    "appended" -> "已为 ${d.logicDate} 追加【深夜补记】"
                    else -> "跳过生成（${d.reason ?: d.action}）"
                }
                _uiState.update {
                    it.copy(runningAction = null, toastMessage = msg, actionOutput = msg)
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(runningAction = null, errorMessage = err.message ?: "触发写日记失败")
                }
            }
        }
    }

    fun resetSession() {
        viewModelScope.launch {
            _uiState.update { it.copy(runningAction = "reset-session", errorMessage = null) }
            val res = networkClient.resetSession()
            res.onSuccess { r ->
                val msg = "会话已刷新（压缩=${if (r.compressed) "是" else "否"}，归档 ${r.archivedCount} 条对话）"
                _uiState.update {
                    it.copy(runningAction = null, toastMessage = msg, actionOutput = msg)
                }
                val hRes = networkClient.testHealth()
                if (hRes.health != null) {
                    _uiState.update { it.copy(health = hRes.health) }
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(runningAction = null, errorMessage = err.message ?: "刷新会话失败")
                }
            }
        }
    }

    fun triggerBackupNow() {
        viewModelScope.launch {
            _uiState.update { it.copy(runningAction = "backup-now", errorMessage = null) }
            val res = networkClient.triggerBackupNow()
            res.onSuccess { b ->
                val msg = if (b.ok) {
                    "在线热备成功：${b.stdout.ifBlank { "已完成 SQLite 打包" }}"
                } else {
                    "热备失败：${b.stderr.ifBlank { b.error ?: "未知错误" }}"
                }
                _uiState.update {
                    it.copy(
                        runningAction = null,
                        toastMessage = if (b.ok) "在线热备执行完成" else null,
                        errorMessage = if (!b.ok) msg else null,
                        actionOutput = msg,
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(runningAction = null, errorMessage = err.message ?: "执行热备失败")
                }
            }
        }
    }

    fun clearFeedback() {
        _uiState.update { it.copy(toastMessage = null, errorMessage = null) }
    }

    class Factory(
        private val networkClient: NetworkClient,
        private val cacheStore: LocalCacheStore? = null,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return SettingsViewModel(networkClient, cacheStore) as T
        }
    }
}
