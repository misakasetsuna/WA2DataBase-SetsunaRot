package com.yukisai.app.ui.settings

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.yukisai.app.data.LocalCacheStore
import com.yukisai.app.data.NetworkClient
import com.yukisai.app.data.PromptTemplateDto
import com.yukisai.app.data.PromptTemplatesResponse
import com.yukisai.app.data.PromptTraceDetailDto
import com.yukisai.app.data.PromptTraceSummaryDto
import com.yukisai.app.data.PromptTracesListResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class PromptInspectorTab(val label: String) {
    TRACES("实时调用记录"),
    TEMPLATES("静态模板总览"),
}

data class PromptInspectorUiState(
    val activeTab: PromptInspectorTab = PromptInspectorTab.TRACES,
    val selectedChannel: String = "all", // all | primary | router | vision
    val traces: List<PromptTraceSummaryDto> = emptyList(),
    val hasMoreTraces: Boolean = false,
    val templates: List<PromptTemplateDto> = emptyList(),
    val isLoadingTraces: Boolean = false,
    val isLoadingMoreTraces: Boolean = false,
    val isLoadingTemplates: Boolean = false,
    val isLoadingDetail: Boolean = false,
    val activeTraceDetail: PromptTraceDetailDto? = null,
    val activeTemplateDetail: PromptTemplateDto? = null,
    val errorMessage: String? = null,
)

class PromptInspectorViewModel(
    private val networkClient: NetworkClient,
    private val cacheStore: LocalCacheStore? = null,
) : ViewModel() {

    private val _uiState = MutableStateFlow(PromptInspectorUiState())
    val uiState: StateFlow<PromptInspectorUiState> = _uiState.asStateFlow()

    private var hasLoadedOnce = false

    init {
        hydrateFromCache()
    }

    private fun hydrateFromCache() {
        val store = cacheStore ?: return
        val cachedTraces = store.read(LocalCacheStore.KEY_PROMPT_TRACES, PromptTracesListResponse.serializer())
        val cachedTemplates = store.read(LocalCacheStore.KEY_PROMPT_TEMPLATES, PromptTemplatesResponse.serializer())
        if (cachedTraces != null || cachedTemplates != null) {
            _uiState.update { cur ->
                cur.copy(
                    traces = cachedTraces?.items ?: cur.traces,
                    hasMoreTraces = cachedTraces?.hasMore ?: cur.hasMoreTraces,
                    templates = cachedTemplates?.items ?: cur.templates,
                )
            }
        }
    }

    fun ensureLoaded() {
        if (!hasLoadedOnce) {
            hasLoadedOnce = true
            refreshAll()
        }
    }

    fun selectTab(tab: PromptInspectorTab) {
        _uiState.update { it.copy(activeTab = tab, errorMessage = null) }
        if (tab == PromptInspectorTab.TEMPLATES && _uiState.value.templates.isEmpty()) {
            refreshTemplates()
        } else if (tab == PromptInspectorTab.TRACES && _uiState.value.traces.isEmpty()) {
            refreshTraces()
        }
    }

    fun selectChannel(channel: String) {
        if (_uiState.value.selectedChannel == channel) return
        _uiState.update { it.copy(selectedChannel = channel, errorMessage = null) }
        refreshTraces(channelOverride = channel)
    }

    fun refreshAll() {
        refreshTraces()
        refreshTemplates()
    }

    fun refreshTraces(channelOverride: String? = null) {
        val channel = channelOverride ?: _uiState.value.selectedChannel
        viewModelScope.launch {
            val hasData = _uiState.value.traces.isNotEmpty()
            _uiState.update { it.copy(isLoadingTraces = !hasData || channelOverride != null, errorMessage = null) }
            val res = networkClient.getPromptTraces(channel = channel, limit = 40)
            res.onSuccess { resp ->
                if (channel == "all") {
                    withContext(Dispatchers.IO) {
                        cacheStore?.write(
                            LocalCacheStore.KEY_PROMPT_TRACES,
                            resp,
                            PromptTracesListResponse.serializer(),
                        )
                    }
                }
                _uiState.update { cur ->
                    if (cur.selectedChannel != channel) cur
                    else cur.copy(
                        traces = resp.items,
                        hasMoreTraces = resp.hasMore,
                        isLoadingTraces = false,
                        errorMessage = null,
                    )
                }
            }.onFailure { err ->
                _uiState.update { cur ->
                    cur.copy(
                        isLoadingTraces = false,
                        errorMessage = if (cur.traces.isNotEmpty()) {
                            "网络暂时不可用，已展示本地缓存（${err.message ?: "请检查网络"}）"
                        } else {
                            err.message ?: "拉取调用记录失败"
                        },
                    )
                }
            }
        }
    }

    fun loadOlderTraces() {
        val st = _uiState.value
        if (st.isLoadingMoreTraces || !st.hasMoreTraces) return
        val oldestId = st.traces.lastOrNull()?.traceId ?: return
        val channel = st.selectedChannel

        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingMoreTraces = true, errorMessage = null) }
            val res = networkClient.getPromptTraces(channel = channel, limit = 40, beforeId = oldestId)
            res.onSuccess { page ->
                _uiState.update { cur ->
                    if (cur.selectedChannel != channel) cur.copy(isLoadingMoreTraces = false)
                    else {
                        val existingIds = cur.traces.map { it.traceId }.toSet()
                        val appended = page.items.filter { it.traceId !in existingIds }
                        cur.copy(
                            traces = cur.traces + appended,
                            hasMoreTraces = page.hasMore,
                            isLoadingMoreTraces = false,
                        )
                    }
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoadingMoreTraces = false,
                        errorMessage = err.message ?: "加载更早记录失败",
                    )
                }
            }
        }
    }

    fun refreshTemplates() {
        viewModelScope.launch {
            val hasData = _uiState.value.templates.isNotEmpty()
            _uiState.update { it.copy(isLoadingTemplates = !hasData, errorMessage = null) }
            val res = networkClient.getPromptTemplates()
            res.onSuccess { list ->
                withContext(Dispatchers.IO) {
                    cacheStore?.write(
                        LocalCacheStore.KEY_PROMPT_TEMPLATES,
                        PromptTemplatesResponse(ok = true, items = list),
                        PromptTemplatesResponse.serializer(),
                    )
                }
                _uiState.update {
                    it.copy(
                        templates = list,
                        isLoadingTemplates = false,
                    )
                }
            }.onFailure { err ->
                _uiState.update { cur ->
                    cur.copy(
                        isLoadingTemplates = false,
                        errorMessage = if (cur.templates.isNotEmpty()) {
                            "网络暂时不可用，已展示本地缓存模板"
                        } else {
                            err.message ?: "拉取静态模板失败"
                        },
                    )
                }
            }
        }
    }

    fun openTraceDetail(traceId: Long) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingDetail = true, errorMessage = null) }
            val res = networkClient.getPromptTraceDetail(traceId)
            res.onSuccess { detail ->
                _uiState.update {
                    it.copy(
                        activeTraceDetail = detail,
                        isLoadingDetail = false,
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoadingDetail = false,
                        errorMessage = err.message ?: "加载提示词全文失败",
                    )
                }
            }
        }
    }

    fun closeTraceDetail() {
        _uiState.update { it.copy(activeTraceDetail = null) }
    }

    fun openTemplateDetail(template: PromptTemplateDto) {
        _uiState.update { it.copy(activeTemplateDetail = template) }
    }

    fun closeTemplateDetail() {
        _uiState.update { it.copy(activeTemplateDetail = null) }
    }

    fun clearError() {
        _uiState.update { it.copy(errorMessage = null) }
    }

    class Factory(
        private val networkClient: NetworkClient,
        private val cacheStore: LocalCacheStore? = null,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return PromptInspectorViewModel(networkClient, cacheStore) as T
        }
    }
}
