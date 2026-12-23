package com.yukisai.app.ui.chat

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.util.Base64
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.yukisai.app.data.ChatHistoryItemDto
import com.yukisai.app.data.ChatHistoryResponse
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
import java.io.ByteArrayOutputStream
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

data class ChatBubbleItem(
    val id: String,
    val turnId: Long?,
    val isUser: Boolean,
    val text: String = "",
    val localImageUri: Uri? = null,
    val remoteImageUrl: String? = null,
    val stickerUrl: String? = null,
    val stickerFilename: String? = null,
    val createdAtIso: String = "",
)

data class PendingChatImage(
    val uri: Uri,
    val base64: String,
    val mime: String,
    val sizeBytes: Int,
)

data class ChatUiState(
    val messages: List<ChatBubbleItem> = emptyList(),
    val hasMore: Boolean = false,
    val isInitialLoading: Boolean = false,
    val isLoadingOlder: Boolean = false,
    val isSending: Boolean = false,
    val serverOnline: Boolean? = null,
    val serverStatusText: String = "连接检测中…",
    val pendingImage: PendingChatImage? = null,
    val errorBanner: String? = null,
)

class ChatViewModel(
    private val context: Context,
    private val networkClient: NetworkClient,
    private val cacheStore: LocalCacheStore? = null,
) : ViewModel() {

    private val _uiState = MutableStateFlow(ChatUiState())
    val uiState: StateFlow<ChatUiState> = _uiState.asStateFlow()

    private var hasLoadedOnce = false
    private var localSeq = 0L

    init {
        hydrateFromCache()
    }

    private fun hydrateFromCache() {
        val store = cacheStore ?: return
        val cachedHist = store.read(LocalCacheStore.KEY_CHAT_HISTORY, ChatHistoryResponse.serializer())
        val cachedHealth = store.read(LocalCacheStore.KEY_HEALTH, HealthResponse.serializer())
        if (cachedHist != null || cachedHealth != null) {
            _uiState.update { cur ->
                val qqSuffix = when {
                    cachedHealth?.transport?.qqOnline == true -> " · QQ 在线"
                    cachedHealth?.transport?.qqOnline == false -> " · QQ 离线"
                    else -> ""
                }
                cur.copy(
                    messages = cachedHist?.items?.map { it.toBubble() } ?: cur.messages,
                    hasMore = cachedHist?.hasMore ?: cur.hasMore,
                    serverOnline = cachedHealth?.ok ?: cur.serverOnline,
                    serverStatusText = if (cachedHealth?.ok == true) "已连接雪菜大脑$qqSuffix" else cur.serverStatusText,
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

    fun refreshAll() {
        viewModelScope.launch {
            val hasCachedMessages = _uiState.value.messages.isNotEmpty()
            _uiState.update { it.copy(isInitialLoading = !hasCachedMessages, errorBanner = null) }
            val healthJob = launch {
                val h = networkClient.testHealth()
                if (h.ok && h.health != null) {
                    withContext(Dispatchers.IO) {
                        cacheStore?.write(LocalCacheStore.KEY_HEALTH, h.health, HealthResponse.serializer())
                    }
                }
                _uiState.update {
                    if (h.ok) {
                        val qqSuffix = when {
                            h.health?.transport?.qqOnline == true -> " · QQ 在线"
                            h.health?.transport?.qqOnline == false -> " · QQ 离线"
                            else -> ""
                        }
                        it.copy(serverOnline = true, serverStatusText = "已连接雪菜大脑$qqSuffix")
                    } else {
                        it.copy(serverOnline = false, serverStatusText = "未连接 VPS（离线缓存）")
                    }
                }
            }
            val hist = networkClient.getChatHistory(limit = 40)
            healthJob.join()
            hist.onSuccess { res ->
                withContext(Dispatchers.IO) {
                    cacheStore?.write(LocalCacheStore.KEY_CHAT_HISTORY, res, ChatHistoryResponse.serializer())
                }
                val mapped = res.items.map { it.toBubble() }
                _uiState.update {
                    it.copy(
                        messages = mapped,
                        hasMore = res.hasMore,
                        isInitialLoading = false,
                        errorBanner = null,
                    )
                }
            }.onFailure { err ->
                _uiState.update { cur ->
                    cur.copy(
                        isInitialLoading = false,
                        errorBanner = if (cur.messages.isNotEmpty()) {
                            "网络暂时不可用，已展示本地缓存（${err.message ?: "请检查网络"}）"
                        } else {
                            err.message ?: "拉取聊天记录失败"
                        },
                    )
                }
            }
        }
    }

    fun loadOlderMessages() {
        val state = _uiState.value
        if (state.isLoadingOlder || !state.hasMore) return
        val oldestTurnId = state.messages.firstOrNull { (it.turnId ?: 0L) > 0L }?.turnId ?: return

        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingOlder = true, errorBanner = null) }
            val res = networkClient.getChatHistory(limit = 40, beforeId = oldestTurnId)
            res.onSuccess { page ->
                val olderBubbles = page.items.map { it.toBubble() }
                _uiState.update { cur ->
                    val existingIds = cur.messages.map { it.id }.toSet()
                    val deduped = olderBubbles.filter { it.id !in existingIds }
                    cur.copy(
                        messages = deduped + cur.messages,
                        hasMore = page.hasMore,
                        isLoadingOlder = false,
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoadingOlder = false,
                        errorBanner = err.message ?: "加载更早消息失败",
                    )
                }
            }
        }
    }

    fun attachImage(uri: Uri) {
        viewModelScope.launch {
            val encoded = encodeImageUnder5Mb(context, uri)
            encoded.onSuccess { pending ->
                _uiState.update { it.copy(pendingImage = pending, errorBanner = null) }
            }.onFailure { err ->
                _uiState.update { it.copy(errorBanner = err.message ?: "图片处理失败") }
            }
        }
    }

    fun clearPendingImage() {
        _uiState.update { it.copy(pendingImage = null) }
    }

    fun dismissError() {
        _uiState.update { it.copy(errorBanner = null) }
    }

    fun sendMessage(rawText: String) {
        val trimmed = rawText.trim()
        val img = _uiState.value.pendingImage
        if ((trimmed.isEmpty() && img == null) || _uiState.value.isSending) return

        val nowIso = Instant.now().toString()
        localSeq += 1
        val optimisticId = "local_user_$localSeq"
        val optimisticBubble = ChatBubbleItem(
            id = optimisticId,
            turnId = null,
            isUser = true,
            text = trimmed,
            localImageUri = img?.uri,
            createdAtIso = nowIso,
        )

        _uiState.update {
            it.copy(
                messages = it.messages + optimisticBubble,
                pendingImage = null,
                isSending = true,
                errorBanner = null,
            )
        }

        viewModelScope.launch {
            val res = networkClient.sendChatMessage(
                text = trimmed.ifEmpty { null },
                imageBase64 = img?.base64,
                imageMime = img?.mime,
            )
            res.onSuccess { resp ->
                val newBubbles = mutableListOf<ChatBubbleItem>()
                val assistantIds = resp.assistantTurnIds
                val replyTs = resp.createdAt.ifBlank { Instant.now().toString() }
                resp.replies.forEachIndexed { idx, replyText ->
                    if (replyText.isNotBlank()) {
                        localSeq += 1
                        val tId = assistantIds.getOrNull(idx)
                        newBubbles += ChatBubbleItem(
                            id = if (tId != null && idx == 0) "turn_$tId" else "reply_${tId ?: 0}_$localSeq",
                            turnId = tId,
                            isUser = false,
                            text = replyText,
                            createdAtIso = replyTs,
                        )
                    }
                }
                resp.sticker?.let { st ->
                    if (st.url.isNotBlank()) {
                        localSeq += 1
                        newBubbles += ChatBubbleItem(
                            id = "sticker_$localSeq",
                            turnId = null,
                            isUser = false,
                            stickerUrl = networkClient.resolveMediaUrl(st.url),
                            stickerFilename = st.filename,
                            createdAtIso = replyTs,
                        )
                    }
                }
                _uiState.update { cur ->
                    val resolvedUserMedia = (resp.userMediaUrl ?: resp.mediaUrl)
                        ?.takeIf { it.isNotBlank() }
                        ?.let { networkClient.resolveMediaUrl(it) }
                    val updatedMsgs = cur.messages.map { b ->
                        if (b.id == optimisticId) {
                            b.copy(
                                id = if (resp.userTurnId > 0L) "turn_${resp.userTurnId}" else b.id,
                                turnId = resp.userTurnId.takeIf { it > 0L } ?: b.turnId,
                                remoteImageUrl = resolvedUserMedia ?: b.remoteImageUrl,
                            )
                        } else {
                            b
                        }
                    } + newBubbles
                    cur.copy(
                        messages = updatedMsgs,
                        isSending = false,
                        serverOnline = true,
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isSending = false,
                        errorBanner = err.message ?: "发送失败，请检查网络连接",
                    )
                }
            }
        }
    }

    private fun ChatHistoryItemDto.toBubble(): ChatBubbleItem = ChatBubbleItem(
        id = "turn_$turnId",
        turnId = turnId,
        isUser = role != "assistant",
        text = content,
        remoteImageUrl = mediaUrl?.takeIf { it.isNotBlank() }?.let { networkClient.resolveMediaUrl(it) },
        createdAtIso = createdAt,
    )

    companion object {
        private const val MAX_IMAGE_BYTES = 5 * 1024 * 1024
        private val BEIJING_ZONE = ZoneId.of("Asia/Shanghai")
        private val TIME_LABEL_FMT = DateTimeFormatter.ofPattern("MM-dd HH:mm")

        fun formatChatTimeLabel(iso: String): String {
            return runCatching {
                Instant.parse(iso).atZone(BEIJING_ZONE).format(TIME_LABEL_FMT)
            }.getOrDefault("")
        }

        fun shouldShowTimeSeparator(prevIso: String?, currentIso: String): Boolean {
            if (prevIso.isNullOrBlank()) return currentIso.isNotBlank()
            val prev = runCatching { Instant.parse(prevIso) }.getOrNull() ?: return false
            val curr = runCatching { Instant.parse(currentIso) }.getOrNull() ?: return false
            return kotlin.math.abs(curr.epochSecond - prev.epochSecond) >= 15 * 60L
        }

        suspend fun encodeImageUnder5Mb(context: Context, uri: Uri): Result<PendingChatImage> =
            withContext(Dispatchers.IO) {
                runCatching {
                    val mime = context.contentResolver.getType(uri) ?: "image/jpeg"
                    val rawBytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                        ?: throw IllegalStateException("无法读取所选图片")
                    if (rawBytes.isEmpty()) throw IllegalStateException("图片内容为空")

                    val finalBytes: ByteArray
                    val finalMime: String
                    if (rawBytes.size <= MAX_IMAGE_BYTES) {
                        finalBytes = rawBytes
                        finalMime = mime
                    } else {
                        // 超出 5MB 自动缩放压缩为 JPEG
                        val bmp = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size)
                            ?: throw IllegalStateException("图片过大（>5MB）且无法解码压缩")
                        var quality = 85
                        var outBytes: ByteArray
                        val maxDim = 2048
                        val scaled = if (bmp.width > maxDim || bmp.height > maxDim) {
                            val ratio = minOf(maxDim.toFloat() / bmp.width, maxDim.toFloat() / bmp.height)
                            Bitmap.createScaledBitmap(
                                bmp,
                                (bmp.width * ratio).toInt().coerceAtLeast(1),
                                (bmp.height * ratio).toInt().coerceAtLeast(1),
                                true,
                            )
                        } else {
                            bmp
                        }
                        do {
                            val baos = ByteArrayOutputStream()
                            scaled.compress(Bitmap.CompressFormat.JPEG, quality, baos)
                            outBytes = baos.toByteArray()
                            quality -= 15
                        } while (outBytes.size > MAX_IMAGE_BYTES && quality >= 25)
                        if (scaled !== bmp) scaled.recycle()
                        bmp.recycle()
                        if (outBytes.size > MAX_IMAGE_BYTES) {
                            throw IllegalStateException("压缩后图片仍超过 5 MB 限制")
                        }
                        finalBytes = outBytes
                        finalMime = "image/jpeg"
                    }

                    val b64 = Base64.encodeToString(finalBytes, Base64.NO_WRAP)
                    PendingChatImage(
                        uri = uri,
                        base64 = b64,
                        mime = finalMime,
                        sizeBytes = finalBytes.size,
                    )
                }
            }
    }

    class Factory(
        private val context: Context,
        private val networkClient: NetworkClient,
        private val cacheStore: LocalCacheStore? = null,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return ChatViewModel(context.applicationContext, networkClient, cacheStore) as T
        }
    }
}
