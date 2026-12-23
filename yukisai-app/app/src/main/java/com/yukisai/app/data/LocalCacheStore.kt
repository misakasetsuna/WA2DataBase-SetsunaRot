package com.yukisai.app.data

import android.content.Context
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import java.io.File

/**
 * 轻量级本地磁盘 SWR 缓存管理器：
 * - 存储路径：`context.filesDir/yukisai_cache/<key>.json`；
 * - 写入采用 `.tmp -> rename` 原子替换，绝不产生半截损坏 JSON；
 * - 切换服务器地址时调用 `clearAll()` 一键清空，彻底杜绝跨服务器串数据。
 */
class LocalCacheStore(
    private val cacheDir: File,
) {
    constructor(context: Context) : this(File(context.filesDir, "yukisai_cache"))

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        coerceInputValues = true
        encodeDefaults = true
    }

    private fun fileFor(key: String): File {
        val safeKey = key.replace(Regex("[^A-Za-z0-9._-]"), "_")
        return File(cacheDir, "$safeKey.json")
    }

    @Synchronized
    fun <T> read(key: String, serializer: KSerializer<T>): T? {
        val target = fileFor(key)
        if (!target.isFile) return null
        return runCatching {
            val raw = target.readText(Charsets.UTF_8)
            if (raw.isBlank()) null else json.decodeFromString(serializer, raw)
        }.getOrNull()
    }

    @Synchronized
    fun <T> write(key: String, value: T, serializer: KSerializer<T>): Boolean {
        return runCatching {
            if (!cacheDir.exists()) cacheDir.mkdirs()
            val target = fileFor(key)
            val tmp = File(cacheDir, "${target.name}.tmp")
            val encoded = json.encodeToString(serializer, value)
            tmp.writeText(encoded, Charsets.UTF_8)
            if (!tmp.renameTo(target)) {
                tmp.copyTo(target, overwrite = true)
                tmp.delete()
            }
            true
        }.getOrDefault(false)
    }

    @Synchronized
    fun remove(key: String) {
        runCatching {
            val target = fileFor(key)
            if (target.exists()) target.delete()
        }
    }

    @Synchronized
    fun clearAll() {
        runCatching {
            if (!cacheDir.exists()) return
            cacheDir.listFiles()?.forEach { child ->
                runCatching { child.deleteRecursively() }
            }
        }
    }

    companion object {
        const val KEY_CHAT_HISTORY = "chat_history"
        const val KEY_MEMORY = "memory"
        const val KEY_REMINDERS = "reminders"
        const val KEY_BANGUMI_WATCHING = "bangumi_watching"
        const val KEY_STICKERS = "stickers"
        const val KEY_CLOUD_SETTINGS = "cloud_settings"
        const val KEY_PRIMARY_MODELS = "primary_models"
        const val KEY_HEALTH = "health"
        const val KEY_AUDIT = "audit"
        const val KEY_PROMPT_TRACES = "prompt_traces"
        const val KEY_PROMPT_TEMPLATES = "prompt_templates"
        const val KEY_PERSONA_EVOLUTION = "persona_evolution"
    }
}
