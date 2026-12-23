package com.yukisai.app.data

import android.annotation.SuppressLint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.asRequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.net.URLEncoder
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

data class HealthCheckResult(
    val ok: Boolean,
    val health: HealthResponse? = null,
    val serverCertSha256: String? = null,
    val httpStatus: Int? = null,
    val errorMessage: String? = null,
)

class NetworkClient(
    private val settingsRepository: SettingsRepository,
) {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
    }

    private val jsonMediaType = "application/json; charset=utf-8".toMediaType()
    private val octetMediaType = "application/octet-stream".toMediaType()
    private val latestSettingsRef = AtomicReference(AppSettings())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val systemTrustManager: X509TrustManager? = runCatching {
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        tmf.init(null as KeyStore?)
        tmf.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()
    }.getOrNull()

    init {
        scope.launch {
            settingsRepository.settingsFlow.collect { s ->
                latestSettingsRef.set(s)
            }
        }
    }

    /**
     * 将相对路径（如 `/api/v1/stickers/file/foo.png`）补全为当前私人服务器的绝对 URL；
     * 若原本就是公网 http(s) URL（如 Bangumi 封面），直接原样返回。
     */
    fun resolveMediaUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed
        val base = latestSettingsRef.get().serverUrl.trim().trimEnd('/')
        if (base.isEmpty()) return trimmed
        return if (trimmed.startsWith("/")) "$base$trimmed" else "$base/$trimmed"
    }

    /**
     * 供全局 Coil ImageLoader 复用的动态鉴权 OkHttpClient：
     * - 仅对当前私人服务器域名+端口自动附加 `Authorization: Bearer <token>`（绝不向第三方公网泄露密钥）；
     * - 公网 HTTPS（如 Bangumi 封面）先走系统默认信任链，私人服务器自签证书走 TOFU/信任开关放行；
     * - 设置页修改地址或密钥后即时生效，无需重建 ImageLoader。
     */
    fun createCoilOkHttpClient(): OkHttpClient {
        @SuppressLint("CustomX509TrustManager")
        val dynamicTrustManager = object : X509TrustManager {
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = Unit

            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                // 优先走系统默认 CA 校验（公网 HTTPS 如 Bangumi 封面直接通过）
                val sysErr = try {
                    systemTrustManager?.checkServerTrusted(chain, authType)
                    return
                } catch (e: CertificateException) {
                    e
                }
                val settings = latestSettingsRef.get()
                val leaf = chain?.firstOrNull() ?: throw sysErr
                val fp = sha256Fingerprint(leaf)
                val pinned = normalizeFingerprint(settings.certFingerprintSha256)
                if (settings.trustSelfSigned || (pinned.isNotEmpty() && fp.equals(pinned, ignoreCase = true))) {
                    return
                }
                throw sysErr
            }

            override fun getAcceptedIssuers(): Array<X509Certificate> =
                systemTrustManager?.acceptedIssuers ?: emptyArray()
        }

        val sslContext = SSLContext.getInstance("TLS")
        sslContext.init(null, arrayOf<TrustManager>(dynamicTrustManager), SecureRandom())

        return OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .writeTimeout(25, TimeUnit.SECONDS)
            .sslSocketFactory(sslContext.socketFactory, dynamicTrustManager)
            .hostnameVerifier { hostname, session ->
                val serverHost = latestSettingsRef.get().serverUrl.trim().toHttpUrlOrNull()?.host
                if (serverHost != null && hostname.equals(serverHost, ignoreCase = true)) {
                    true
                } else {
                    javax.net.ssl.HttpsURLConnection.getDefaultHostnameVerifier().verify(hostname, session)
                }
            }
            .addInterceptor { chain ->
                val req = chain.request()
                val settings = latestSettingsRef.get()
                val serverHttpUrl = settings.serverUrl.trim().toHttpUrlOrNull()
                val token = settings.authToken.trim()
                val isPrivateServer = serverHttpUrl != null &&
                    req.url.host.equals(serverHttpUrl.host, ignoreCase = true) &&
                    req.url.port == serverHttpUrl.port
                val nextReq = if (isPrivateServer && token.isNotEmpty()) {
                    req.newBuilder().header("Authorization", "Bearer $token").build()
                } else {
                    req
                }
                chain.proceed(nextReq)
            }
            .build()
    }

    private fun buildClient(
        settings: AppSettings,
        lastSeenCertRef: AtomicReference<String>? = null,
        callTimeoutSec: Long = 60L,
    ): OkHttpClient {
        val builder = OkHttpClient.Builder()
            .connectTimeout(12, TimeUnit.SECONDS)
            .readTimeout(callTimeoutSec, TimeUnit.SECONDS)
            .writeTimeout(callTimeoutSec, TimeUnit.SECONDS)
            .addInterceptor { chain ->
                val token = settings.authToken.trim()
                val req = if (token.isNotEmpty()) {
                    chain.request().newBuilder()
                        .header("Authorization", "Bearer $token")
                        .build()
                } else {
                    chain.request()
                }
                chain.proceed(req)
            }

        val pinnedFp = normalizeFingerprint(settings.certFingerprintSha256)
        if (settings.trustSelfSigned || pinnedFp.isNotEmpty()) {
            @SuppressLint("CustomX509TrustManager")
            val trustManager = object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = Unit

                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                    val leaf = chain?.firstOrNull()
                        ?: throw CertificateException("Empty server certificate chain")
                    val sha256 = sha256Fingerprint(leaf)
                    lastSeenCertRef?.set(sha256)

                    if (pinnedFp.isNotEmpty() && !settings.trustSelfSigned) {
                        if (!sha256.equals(pinnedFp, ignoreCase = true)) {
                            throw CertificateException(
                                "证书指纹不匹配（服务器：$sha256，本地保存：$pinnedFp）",
                            )
                        }
                    }
                    // 若开启 trustSelfSigned 或 TOFU 首次信任，允许当前私人服务器证书通过
                }

                override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
            }

            val sslContext = SSLContext.getInstance("TLS")
            sslContext.init(null, arrayOf<TrustManager>(trustManager), SecureRandom())
            builder.sslSocketFactory(sslContext.socketFactory, trustManager)
            builder.hostnameVerifier { _, _ -> true }
        }

        return builder.build()
    }

    suspend fun testHealth(overrideSettings: AppSettings? = null): HealthCheckResult =
        withContext(Dispatchers.IO) {
            val settings = overrideSettings ?: settingsRepository.getCurrent()
            val baseUrl = settings.serverUrl.trim().trimEnd('/')
            if (!baseUrl.startsWith("http://") && !baseUrl.startsWith("https://")) {
                return@withContext HealthCheckResult(
                    ok = false,
                    errorMessage = "服务器地址必须以 https:// 或 http:// 开头",
                )
            }
            val certRef = AtomicReference<String>()
            try {
                val client = buildClient(settings, lastSeenCertRef = certRef, callTimeoutSec = 15L)
                val req = Request.Builder()
                    .url("$baseUrl/api/v1/health")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    val seenFp = certRef.get()
                    if (!resp.isSuccessful) {
                        val msg = when (resp.code) {
                            401 -> "认证失败（HTTP 401）：请检查访问密钥是否正确"
                            429 -> "认证失败次数过多，IP 已临时锁定（HTTP 429）"
                            else -> "服务器返回 HTTP ${resp.code}"
                        }
                        return@withContext HealthCheckResult(
                            ok = false,
                            serverCertSha256 = seenFp,
                            httpStatus = resp.code,
                            errorMessage = msg,
                        )
                    }
                    val parsed = json.decodeFromString<HealthResponse>(bodyStr)
                    if (!seenFp.isNullOrBlank() && settings.certFingerprintSha256.isBlank()) {
                        settingsRepository.saveCertFingerprint(seenFp)
                    }
                    HealthCheckResult(
                        ok = parsed.ok,
                        health = parsed,
                        serverCertSha256 = seenFp,
                        httpStatus = resp.code,
                    )
                }
            } catch (e: Exception) {
                HealthCheckResult(
                    ok = false,
                    serverCertSha256 = certRef.get(),
                    errorMessage = e.message ?: e.javaClass.simpleName,
                )
            }
        }

    suspend fun getCloudDiary(logicDate: String): Result<CloudDiaryDetailDto?> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/diaries/$logicDate")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (resp.code == 404) return@runCatching null
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException("获取云端日记失败（HTTP ${resp.code}）")
                    }
                    json.decodeFromString<CloudDiaryDetailResponse>(bodyStr).diary
                }
            }
        }

    suspend fun triggerDiaryNow(
        logicDate: String? = null,
        forceRegenerate: Boolean = false,
    ): Result<TriggerDiaryNowResultDto> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 95L)
                val cleanDate = logicDate?.trim()?.takeIf { it.isNotEmpty() }
                val payload = CloudSettingsUpdateRequest.patchJson.encodeToString(
                    TriggerDiaryNowRequest(
                        logicDate = cleanDate,
                        forceRegenerate = forceRegenerate,
                    ),
                )
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/actions/diary-now")
                    .post(payload.toRequestBody(jsonMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException("触发云端初稿失败（HTTP ${resp.code}）")
                    }
                    val parsed = json.decodeFromString<TriggerDiaryNowResponse>(bodyStr)
                    parsed.result ?: throw IllegalStateException(parsed.error ?: "云端返回结果为空")
                }
            }
        }

    suspend fun deleteCloudDiary(logicDate: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/diaries/$logicDate")
                    .delete()
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful && resp.code != 404) {
                        throw IllegalStateException(httpErrorHint("删除云端日记失败", resp.code))
                    }
                }
            }
        }

    suspend fun generateSetsunaNote(
        logicDate: String,
        finalUserText: String,
    ): Result<CloudDiaryDetailDto> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 100L)
            val payload = json.encodeToString(GenerateNoteRequest(userText = finalUserText))
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/diaries/$logicDate/generate-note")
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    val hint = if (resp.code == 401) "鉴权失败，请检查设置中的访问密钥" else "HTTP ${resp.code}"
                    throw IllegalStateException("生成雪菜小记失败（$hint）")
                }
                val parsed = json.decodeFromString<GenerateNoteResponse>(bodyStr)
                if (!parsed.ok || parsed.diary == null) {
                    throw IllegalStateException(parsed.error ?: "服务端未返回雪菜小记")
                }
                parsed.diary
            }
        }
    }

    suspend fun fetchSyncManifest(): Result<List<SyncFileEntry>> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 30L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/sync/manifest")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException("拉取同步清单失败（HTTP ${resp.code}）")
                }
                json.decodeFromString<SyncManifestResponse>(bodyStr).files
            }
        }
    }

    suspend fun uploadSyncFile(relativePath: String, file: File): Result<SyncPutResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 120L)
                val encodedPath = URLEncoder.encode(relativePath, "UTF-8")
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/sync/file?path=$encodedPath")
                    .put(file.asRequestBody(octetMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException("上传 $relativePath 失败（HTTP ${resp.code}）")
                    }
                    json.decodeFromString<SyncPutResponse>(bodyStr)
                }
            }
        }

    suspend fun downloadSyncFile(relativePath: String): Result<ByteArray> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 60L)
                val encodedPath = URLEncoder.encode(relativePath, "UTF-8")
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/sync/file?path=$encodedPath")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        throw IllegalStateException("下载 $relativePath 失败（HTTP ${resp.code}）")
                    }
                    resp.body?.bytes() ?: ByteArray(0)
                }
            }
        }

    suspend fun deleteSyncFile(relativePath: String): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val encodedPath = URLEncoder.encode(relativePath, "UTF-8")
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/sync/file?path=$encodedPath")
                    .delete()
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        throw IllegalStateException("清理云端同步文件 $relativePath 失败（HTTP ${resp.code}）")
                    }
                }
            }
        }

    // ========== Phase 3: Tab 2 备用聊天 API ==========

    suspend fun getChatHistory(limit: Int = 40, beforeId: Long? = null): Result<ChatHistoryResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 30L)
                val query = buildString {
                    append("limit=$limit")
                    if (beforeId != null && beforeId > 0L) append("&before_id=$beforeId")
                }
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/chat/history?$query")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException(httpErrorHint("拉取聊天记录失败", resp.code))
                    }
                    json.decodeFromString<ChatHistoryResponse>(bodyStr)
                }
            }
        }

    /**
     * 发送聊天消息（支持文字、图片、图文同发与 `/wa2 ...` 考据）：
     * readTimeout 强制设为 120s，避免 agy 长思考被误杀。
     */
    suspend fun sendChatMessage(
        text: String? = null,
        imageBase64: String? = null,
        imageMime: String? = null,
    ): Result<ChatSendResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 120L)
            val payload = json.encodeToString(
                ChatSendRequest(
                    text = text?.trim()?.takeIf { it.isNotEmpty() },
                    imageBase64 = imageBase64?.takeIf { it.isNotBlank() },
                    imageMime = imageMime?.takeIf { it.isNotBlank() },
                ),
            )
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/chat/send")
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("发送消息失败", resp.code))
                }
                val parsed = json.decodeFromString<ChatSendResponse>(bodyStr)
                if (!parsed.ok) {
                    throw IllegalStateException(parsed.error ?: "雪菜暂时没有回应，请稍后重试")
                }
                parsed
            }
        }
    }

    // ========== Phase 3: Tab 3 记忆 / 提醒 / Bangumi / 表情包库 API ==========

    suspend fun getMemoryOverview(): Result<MemoryOverviewResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 25L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/memory")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("读取记忆数据失败", resp.code))
                }
                json.decodeFromString<MemoryOverviewResponse>(bodyStr)
            }
        }
    }

    suspend fun updateProfileFact(
        factId: Long,
        category: String,
        factText: String,
        weight: Int,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val payload = json.encodeToString(UpdateFactRequest(category, factText, weight))
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/memory/facts/$factId")
                .put(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("更新画像失败", resp.code))
                }
            }
        }
    }

    suspend fun deleteProfileFact(factId: Long): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/memory/facts/$factId")
                .delete()
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("删除画像失败", resp.code))
                }
            }
        }
    }

    suspend fun deleteMemoryCard(cardId: Long): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/memory/cards/$cardId")
                .delete()
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("删除记忆卡失败", resp.code))
                }
            }
        }
    }

    suspend fun getReminders(): Result<List<ReminderDto>> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/reminders")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("获取提醒列表失败", resp.code))
                }
                json.decodeFromString<RemindersListResponse>(bodyStr).items
            }
        }
    }

    suspend fun createReminder(content: String, timeExpr: String): Result<Long> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val payload = json.encodeToString(CreateReminderRequest(content, timeExpr))
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/reminders")
                    .post(payload.toRequestBody(jsonMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    val parsed = runCatching { json.decodeFromString<CreateReminderResponse>(bodyStr) }.getOrNull()
                    if (!resp.isSuccessful || parsed?.ok != true) {
                        throw IllegalStateException(parsed?.error ?: httpErrorHint("创建提醒失败", resp.code))
                    }
                    parsed.reminderId
                }
            }
        }

    suspend fun cancelReminder(reminderId: Long): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/reminders/$reminderId")
                .delete()
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("取消提醒失败", resp.code))
                }
            }
        }
    }

    suspend fun getBangumiWatching(): Result<BangumiWatchingResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 30L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/bangumi/watching")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("获取 Bangumi 在看列表失败", resp.code))
                }
                json.decodeFromString<BangumiWatchingResponse>(bodyStr)
            }
        }
    }

    suspend fun getStickers(): Result<List<StickerItemDto>> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 25L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/stickers")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("读取表情包库失败", resp.code))
                }
                json.decodeFromString<StickersListResponse>(bodyStr).items
            }
        }
    }

    suspend fun uploadSticker(filename: String, contentBase64: String): Result<UploadStickerResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 45L)
                val payload = json.encodeToString(UploadStickerRequest(filename, contentBase64))
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/stickers")
                    .post(payload.toRequestBody(jsonMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    val parsed = runCatching { json.decodeFromString<UploadStickerResponse>(bodyStr) }.getOrNull()
                    if (!resp.isSuccessful || parsed?.ok != true) {
                        throw IllegalStateException(parsed?.error ?: httpErrorHint("上传表情包失败", resp.code))
                    }
                    parsed
                }
            }
        }

    suspend fun deleteSticker(filename: String): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val encoded = URLEncoder.encode(filename, "UTF-8").replace("+", "%20")
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/stickers/$encoded")
                .delete()
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("删除表情包失败", resp.code))
                }
            }
        }
    }

    // ========== Phase 4: Tab 4 云端 49 项设置、快捷运维与审计 API ==========

    suspend fun getCloudSettings(): Result<CloudSettingsDto> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/settings")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("拉取云端运行设置失败", resp.code))
                }
                json.decodeFromString<CloudSettingsResponse>(bodyStr).settings
            }
        }
    }

    suspend fun getAgyModels(forceRefresh: Boolean = false): Result<AgyModelsResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 25L)
                val suffix = if (forceRefresh) "?refresh=1" else ""
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/models/primary$suffix")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException(httpErrorHint("拉取主大脑可用模型列表失败", resp.code))
                    }
                    json.decodeFromString<AgyModelsResponse>(bodyStr)
                }
            }
        }

    suspend fun updateCloudSettings(
        cloudSettings: CloudSettingsDto,
        primaryApiKey: String? = null,
        routerApiKey: String? = null,
        visionApiKey: String? = null,
    ): Result<CloudSettingsResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val payload = CloudSettingsUpdateRequest.fromDraft(
                    draft = cloudSettings,
                    routerApiKey = routerApiKey,
                    visionApiKey = visionApiKey,
                    primaryApiKey = primaryApiKey,
                ).encodeToPatchJson()
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/settings")
                    .put(payload.toRequestBody(jsonMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException(httpErrorHint("保存云端设置失败", resp.code))
                    }
                    json.decodeFromString<CloudSettingsResponse>(bodyStr)
                }
            }
        }

    suspend fun testCustomApi(
        target: String,
        baseUrl: String? = null,
        model: String? = null,
        apiKey: String? = null,
    ): Result<CustomApiTestResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 25L)
            val payload = CustomApiTestRequest(
                target = target,
                baseUrl = baseUrl?.trim()?.takeIf { it.isNotEmpty() },
                model = model?.trim()?.takeIf { it.isNotEmpty() },
                apiKey = apiKey?.trim()?.takeIf { it.isNotEmpty() },
            ).encodeToJson()
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/actions/test-custom-api")
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                val parsed = runCatching { json.decodeFromString<CustomApiTestResponse>(bodyStr) }.getOrNull()
                if (parsed != null) return@runCatching parsed
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("自定义 API 测试失败", resp.code))
                }
                throw IllegalStateException("服务端返回格式无法解析")
            }
        }
    }

    suspend fun queryAgyUsage(): Result<AgyUsageResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 35L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/actions/agy-usage")
                .post("{}".toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("查询 agy 额度失败", resp.code))
                }
                json.decodeFromString<AgyUsageResponse>(bodyStr)
            }
        }
    }

    suspend fun resetSession(): Result<ResetSessionResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 45L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/actions/reset-session")
                .post("{}".toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("压缩并刷新会话失败", resp.code))
                }
                json.decodeFromString<ResetSessionResponse>(bodyStr)
            }
        }
    }

    suspend fun triggerBackupNow(): Result<BackupNowResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 70L)
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/actions/backup-now")
                .post("{}".toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("执行在线热备失败", resp.code))
                }
                json.decodeFromString<BackupNowResponse>(bodyStr)
            }
        }
    }

    suspend fun getAuditLogs(limit: Int = 20): Result<List<AuditLogItemDto>> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/audit?limit=$limit")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException(httpErrorHint("拉取审计账单失败", resp.code))
                    }
                    json.decodeFromString<AuditLogsResponse>(bodyStr).items
                }
            }
        }

    // ========== v1.0.3: 全链路提示词透视（Prompt Inspector）API ==========

    suspend fun getPromptTraces(
        channel: String = "all",
        limit: Int = 40,
        beforeId: Long? = null,
    ): Result<PromptTracesListResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val query = buildString {
                append("channel=${URLEncoder.encode(channel, "UTF-8")}&limit=$limit")
                if (beforeId != null && beforeId > 0L) append("&before_id=$beforeId")
            }
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/prompts/traces?$query")
                .get()
                .build()
            client.newCall(req).execute().use { resp ->
                val bodyStr = resp.body?.string().orEmpty()
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("拉取提示词调用记录失败", resp.code))
                }
                json.decodeFromString<PromptTracesListResponse>(bodyStr)
            }
        }
    }

    suspend fun getPromptTraceDetail(traceId: Long): Result<PromptTraceDetailDto> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/prompts/traces/$traceId")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException(httpErrorHint("拉取提示词全文失败", resp.code))
                    }
                    val parsed = json.decodeFromString<PromptTraceDetailResponse>(bodyStr)
                    parsed.trace ?: throw IllegalStateException(parsed.error ?: "提示词记录不存在")
                }
            }
        }

    suspend fun getPromptTemplates(): Result<List<PromptTemplateDto>> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/prompts/templates")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException(httpErrorHint("拉取静态提示词模板失败", resp.code))
                    }
                    json.decodeFromString<PromptTemplatesResponse>(bodyStr).items
                }
            }
        }

    // ========== v1.0.4: 相处默契自进化（Persona Evolution）API ==========

    suspend fun getPersonaEvolution(): Result<PersonaEvolutionResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/persona/evolution")
                    .get()
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException(httpErrorHint("拉取相处默契列表失败", resp.code))
                    }
                    json.decodeFromString<PersonaEvolutionResponse>(bodyStr)
                }
            }
        }

    suspend fun runPersonaEvolution(): Result<PersonaEvolutionRunResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 45L)
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/persona/evolution/run")
                    .post("{}".toRequestBody(jsonMediaType))
                    .build()
                client.newCall(req).execute().use { resp ->
                    val bodyStr = resp.body?.string().orEmpty()
                    if (!resp.isSuccessful) {
                        throw IllegalStateException(httpErrorHint("触发相处默契复盘失败", resp.code))
                    }
                    json.decodeFromString<PersonaEvolutionRunResponse>(bodyStr)
                }
            }
        }

    suspend fun createPersonaEvolutionNote(
        category: String,
        content: String,
        pinned: Boolean,
        status: String = "active",
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val payload = CloudSettingsUpdateRequest.patchJson.encodeToString(
                CreatePersonaEvolutionRequest(
                    category = category.trim(),
                    content = content.trim(),
                    pinned = if (pinned) 1 else 0,
                    status = status,
                ),
            )
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/persona/evolution")
                .post(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("新增相处默契失败", resp.code))
                }
            }
        }
    }

    suspend fun updatePersonaEvolutionNote(
        noteId: Long,
        category: String? = null,
        content: String? = null,
        pinned: Boolean? = null,
        status: String? = null,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val settings = requireConfiguredSettings()
            val client = buildClient(settings, callTimeoutSec = 20L)
            val payload = CloudSettingsUpdateRequest.patchJson.encodeToString(
                UpdatePersonaEvolutionRequest(
                    category = category?.trim(),
                    content = content?.trim(),
                    pinned = pinned?.let { if (it) 1 else 0 },
                    status = status,
                ),
            )
            val req = Request.Builder()
                .url("${settings.serverUrl.trimEnd('/')}/api/v1/persona/evolution/$noteId")
                .put(payload.toRequestBody(jsonMediaType))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    throw IllegalStateException(httpErrorHint("更新相处默契失败", resp.code))
                }
            }
        }
    }

    suspend fun deletePersonaEvolutionNote(noteId: Long): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                val settings = requireConfiguredSettings()
                val client = buildClient(settings, callTimeoutSec = 20L)
                val req = Request.Builder()
                    .url("${settings.serverUrl.trimEnd('/')}/api/v1/persona/evolution/$noteId")
                    .delete()
                    .build()
                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful && resp.code != 404) {
                        throw IllegalStateException(httpErrorHint("删除相处默契失败", resp.code))
                    }
                }
            }
        }

    private fun httpErrorHint(prefix: String, code: Int): String = when (code) {
        401 -> "$prefix（HTTP 401，请检查访问密钥）"
        429 -> "$prefix（HTTP 429，请求过于频繁）"
        else -> "$prefix（HTTP $code）"
    }

    private suspend fun requireConfiguredSettings(): AppSettings {
        val settings = settingsRepository.getCurrent()
        if (settings.serverUrl.isBlank() || settings.authToken.isBlank()) {
            throw IllegalStateException("请先在「设置」中配置服务器地址与访问密钥")
        }
        return settings
    }

    companion object {
        fun sha256Fingerprint(cert: X509Certificate): String {
            val digest = MessageDigest.getInstance("SHA-256").digest(cert.encoded)
            return digest.joinToString(":") { "%02X".format(it) }
        }

        fun normalizeFingerprint(raw: String): String =
            raw.trim().uppercase().replace(" ", "")
    }
}
