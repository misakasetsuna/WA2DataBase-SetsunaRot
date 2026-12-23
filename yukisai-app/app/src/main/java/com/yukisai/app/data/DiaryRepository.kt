package com.yukisai.app.data

import android.content.Context
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.OpenableColumns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

class DiaryRepository(
    private val context: Context,
    private val settingsRepository: SettingsRepository,
) {
    private val beijingZone = ZoneId.of("Asia/Shanghai")
    private val isoFormatter = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ssXXX")
    private val timeFormatter = DateTimeFormatter.ofPattern("HH:mm")

    fun hasAllFilesAccess(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Environment.isExternalStorageManager()
        } else {
            true
        }
    }

    suspend fun getDiaryRootDir(): File {
        val configured = settingsRepository.getCurrent().diaryRootPath.trim()
        val preferred = File(configured.ifEmpty { AppSettings.DEFAULT_DIARY_ROOT })
        return if (hasAllFilesAccess()) {
            preferred
        } else {
            // 若用户暂未授全盘管理权限，回退到 App 外部专属目录以保证随时可写，不崩溃
            val fallback = File(context.getExternalFilesDir(Environment.DIRECTORY_DOCUMENTS), "YukisaiDiary")
            if (preferred.exists() && preferred.canRead()) preferred else fallback
        }
    }

    fun todayDateString(): String = LogicalDateUtils.logicalTodayString()

    fun currentTimeString(): String = LogicalDateUtils.format30HourTimestamp()

    fun currentIsoString(): String = OffsetDateTime.now(beijingZone).format(isoFormatter)

    fun diaryFileForDate(rootDir: File, date: String): File {
        val parts = date.split("-")
        return File(File(File(rootDir, parts[0]), parts[1]), "$date.md")
    }

    fun assetsDirForDate(rootDir: File, date: String): File {
        val parts = date.split("-")
        return File(File(File(File(rootDir, parts[0]), parts[1]), "assets"), date)
    }

    fun relativePathForDate(date: String): String {
        val parts = date.split("-")
        return "${parts[0]}/${parts[1]}/$date.md"
    }

    private fun ensureNoMediaFile(rootDir: File) {
        runCatching {
            if (!rootDir.exists()) rootDir.mkdirs()
            val nomedia = File(rootDir, ".nomedia")
            if (!nomedia.exists()) {
                nomedia.writeText("", Charsets.UTF_8)
                MediaScannerConnection.scanFile(
                    context,
                    arrayOf(nomedia.absolutePath),
                    null,
                    null,
                )
            }
        }
    }

    /**
     * 毫秒级异步索引加载根目录下的全部 YYYY/MM/YYYY-MM-DD.md 日记与附件（兼容 455+ 篇 Diarium 迁入目录）。
     */
    suspend fun loadAllEntries(syncedPaths: Set<String> = emptySet()): List<DiaryEntryItem> =
        withContext(Dispatchers.IO) {
            val rootDir = getDiaryRootDir()
            if (!rootDir.exists() || !rootDir.isDirectory) return@withContext emptyList()
            ensureNoMediaFile(rootDir)

            val results = mutableListOf<DiaryEntryItem>()
            val yearDirs = rootDir.listFiles { f -> f.isDirectory && Regex("^\\d{4}$").matches(f.name) }
                ?: return@withContext emptyList()

            for (yearDir in yearDirs) {
                val monthDirs = yearDir.listFiles { f -> f.isDirectory && Regex("^\\d{2}$").matches(f.name) }
                    ?: continue
                for (monthDir in monthDirs) {
                    val mdFiles = monthDir.listFiles { f ->
                        f.isFile && Regex("^\\d{4}-\\d{2}-\\d{2}\\.md$").matches(f.name)
                    } ?: continue
                    for (mdFile in mdFiles) {
                        val date = mdFile.name.removeSuffix(".md")
                        runCatching {
                            loadSingleEntryFromFile(rootDir, mdFile, date, syncedPaths)
                        }.getOrNull()?.let { results += it }
                    }
                }
            }
            results.sortedByDescending { it.date }
        }

    suspend fun loadEntry(date: String, syncedPaths: Set<String> = emptySet()): DiaryEntryItem? =
        withContext(Dispatchers.IO) {
            val rootDir = getDiaryRootDir()
            val file = diaryFileForDate(rootDir, date)
            if (!file.isFile) return@withContext null
            loadSingleEntryFromFile(rootDir, file, date, syncedPaths)
        }

    private fun loadSingleEntryFromFile(
        rootDir: File,
        mdFile: File,
        date: String,
        syncedPaths: Set<String>,
    ): DiaryEntryItem {
        val raw = mdFile.readText(Charsets.UTF_8)
        val doc = DiaryMarkdownCodec.parse(raw, fallbackDate = date)
        val assetsDir = assetsDirForDate(rootDir, date)

        val referenced = DiaryMarkdownCodec.extractReferencedAssets(doc.userBody)
        val altByRel = referenced.associate { it.first to it.second }

        val attachments = mutableListOf<DiaryAttachment>()
        val seenRel = mutableSetOf<String>()

        // 1. 先按正文引用顺序收集存在的附件
        for ((rel, alt) in referenced) {
            if (!seenRel.add(rel)) continue
            val fileName = rel.substringAfterLast('/')
            val diskFile = File(mdFile.parentFile, rel)
            if (diskFile.isFile) {
                attachments += DiaryAttachment(
                    fileName = fileName,
                    relativePath = rel,
                    absolutePath = diskFile.absolutePath,
                    kind = DiaryMarkdownCodec.classifyAttachment(fileName),
                    sizeBytes = diskFile.length(),
                    altText = alt,
                )
            }
        }

        // 2. 再补充磁盘 assets/YYYY-MM-DD/ 中未被正文显式链接的附件，确保 0 遗漏
        if (assetsDir.isDirectory) {
            assetsDir.listFiles { f -> f.isFile && !f.name.endsWith(".tmp") }
                ?.sortedBy { it.name.lowercase() }
                ?.forEach { diskFile ->
                    val rel = "assets/$date/${diskFile.name}"
                    if (seenRel.add(rel)) {
                        attachments += DiaryAttachment(
                            fileName = diskFile.name,
                            relativePath = rel,
                            absolutePath = diskFile.absolutePath,
                            kind = DiaryMarkdownCodec.classifyAttachment(diskFile.name),
                            sizeBytes = diskFile.length(),
                            altText = altByRel[rel].orEmpty(),
                        )
                    }
                }
        }

        val firstImg = attachments.firstOrNull { it.kind == AttachmentKind.IMAGE }?.absolutePath
        val relMdPath = relativePathForDate(date)

        return DiaryEntryItem(
            date = doc.frontmatter.date,
            time = doc.frontmatter.time,
            mood = doc.frontmatter.mood,
            stage = doc.frontmatter.stage,
            hasSetsunaNote = doc.setsunaNote.isNotBlank() || doc.frontmatter.hasSetsunaNote,
            source = doc.frontmatter.source,
            updatedAt = doc.frontmatter.updatedAt,
            tags = doc.frontmatter.tags,
            userBody = doc.userBody,
            setsunaNote = doc.setsunaNote,
            excerpt = DiaryMarkdownCodec.buildExcerpt(doc.userBody),
            filePath = mdFile.absolutePath,
            relativePath = relMdPath,
            attachments = attachments,
            firstImagePath = firstImg,
            syncedToCloud = relMdPath in syncedPaths,
        )
    }

    /**
     * 原子保存单篇日记（写 .tmp 后 rename，绝不损坏原文件或误删雪菜小记）。
     */
    suspend fun saveEntry(
        date: String,
        time: String,
        mood: String,
        stage: DiaryStage,
        userBody: String,
        setsunaNote: String,
        source: String = "",
        tags: List<String> = emptyList(),
    ): DiaryEntryItem = withContext(Dispatchers.IO) {
        val rootDir = getDiaryRootDir()
        ensureNoMediaFile(rootDir)
        val targetFile = diaryFileForDate(rootDir, date)
        targetFile.parentFile?.mkdirs()

        val nowIso = currentIsoString()
        val effectiveTime = time.ifBlank { currentTimeString() }
        val doc = DiaryDocument(
            frontmatter = DiaryFrontmatter(
                date = date,
                time = effectiveTime,
                mood = mood,
                stage = if (setsunaNote.isNotBlank()) DiaryStage.FINALIZED else stage,
                hasSetsunaNote = setsunaNote.isNotBlank(),
                source = source,
                updatedAt = nowIso,
                tags = tags,
            ),
            userBody = userBody,
            setsunaNote = setsunaNote,
        )
        val serialized = DiaryMarkdownCodec.serialize(doc)
        atomicWriteText(targetFile, serialized)
        loadSingleEntryFromFile(rootDir, targetFile, date, emptySet())
    }

    /**
     * 修改日记日期：安全迁移 `.md` 与对应 `assets/oldDate/` 到新 `YYYY/MM/` 目录并重写正文相对路径与 Frontmatter。
     * 目标日期已存在时返回错误防覆盖。
     */
    suspend fun moveEntryDate(
        oldDate: String,
        newDate: String,
        newTime: String,
        mood: String,
        stage: DiaryStage,
        userBody: String,
        setsunaNote: String,
        source: String,
        tags: List<String>,
    ): Result<DiaryEntryItem> = withContext(Dispatchers.IO) {
        runCatching {
            val rootDir = getDiaryRootDir()
            if (oldDate == newDate) {
                return@runCatching saveEntry(
                    date = newDate,
                    time = newTime,
                    mood = mood,
                    stage = stage,
                    userBody = userBody,
                    setsunaNote = setsunaNote,
                    source = source,
                    tags = tags,
                )
            }
            val newMdFile = diaryFileForDate(rootDir, newDate)
            if (newMdFile.exists()) {
                throw IllegalStateException("目标日期 $newDate 已存在日记，为防止覆盖已取消迁移")
            }

            val oldMdFile = diaryFileForDate(rootDir, oldDate)
            val oldAssetsDir = assetsDirForDate(rootDir, oldDate)
            val newAssetsDir = assetsDirForDate(rootDir, newDate)

            if (oldAssetsDir.isDirectory) {
                newAssetsDir.mkdirs()
                oldAssetsDir.listFiles { f -> f.isFile }?.forEach { srcFile ->
                    val dest = File(newAssetsDir, srcFile.name)
                    srcFile.copyTo(dest, overwrite = false)
                }
            }

            val rewrittenBody = userBody.replace("assets/$oldDate/", "assets/$newDate/")
            val saved = saveEntry(
                date = newDate,
                time = newTime,
                mood = mood,
                stage = stage,
                userBody = rewrittenBody,
                setsunaNote = setsunaNote,
                source = source,
                tags = tags,
            )

            // 迁移成功后清理旧文件与旧资源目录
            if (oldMdFile.exists()) oldMdFile.delete()
            if (oldAssetsDir.isDirectory) oldAssetsDir.deleteRecursively()
            saved
        }
    }

    /**
     * 从系统选择器 Uri 导入图片/视频/任意文件到 `YYYY/MM/assets/YYYY-MM-DD/`，
     * 自动清洗文件名并返回对应的 Markdown 相对路径链接。
     */
    suspend fun importAttachmentFromUri(
        date: String,
        uri: Uri,
    ): Result<Pair<DiaryAttachment, String>> = withContext(Dispatchers.IO) {
        runCatching {
            val rootDir = getDiaryRootDir()
            ensureNoMediaFile(rootDir)
            val assetsDir = assetsDirForDate(rootDir, date)
            assetsDir.mkdirs()

            val originalName = queryDisplayName(uri) ?: "file_${System.currentTimeMillis()}"
            val existingLower = assetsDir.listFiles()?.map { it.name.lowercase() }?.toSet().orEmpty()
            val safeName = DiaryMarkdownCodec.sanitizeAttachmentFileName(
                rawName = originalName,
                existingLowerNames = existingLower,
            )
            val destFile = File(assetsDir, safeName)
            val tmpFile = File(assetsDir, "$safeName.tmp")

            context.contentResolver.openInputStream(uri)?.use { input ->
                tmpFile.outputStream().use { output ->
                    input.copyTo(output)
                }
            } ?: throw IllegalStateException("无法读取所选文件内容")

            if (!tmpFile.renameTo(destFile)) {
                tmpFile.copyTo(destFile, overwrite = true)
                tmpFile.delete()
            }

            val relPath = "assets/$date/$safeName"
            val attachment = DiaryAttachment(
                fileName = safeName,
                relativePath = relPath,
                absolutePath = destFile.absolutePath,
                kind = DiaryMarkdownCodec.classifyAttachment(safeName),
                sizeBytes = destFile.length(),
                altText = safeName.substringBeforeLast('.'),
            )
            val mdLink = DiaryMarkdownCodec.formatAttachmentMarkdownLink(date, safeName)
            attachment to mdLink
        }
    }

    /**
     * 安全物理删除单篇日记下的某个本地附件文件（严禁路径穿越）；若当日 `assets/YYYY-MM-DD/` 目录变空则一并清理。
     */
    suspend fun deleteAttachmentFile(
        date: String,
        relativePath: String,
    ): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val rootDir = getDiaryRootDir()
            val assetsDir = assetsDirForDate(rootDir, date)
            val mdParent = diaryFileForDate(rootDir, date).parentFile ?: return@runCatching false
            val targetFile = File(mdParent, relativePath).canonicalFile
            val expectedDir = assetsDir.canonicalFile
            if (!targetFile.path.startsWith(expectedDir.path + File.separator)) {
                return@runCatching false
            }
            val deleted = if (targetFile.isFile) targetFile.delete() else false
            if (expectedDir.isDirectory && expectedDir.listFiles().isNullOrEmpty()) {
                expectedDir.delete()
            }
            deleted
        }.getOrDefault(false)
    }

    /**
     * 单篇日记彻底删除（本地层）：删除 `YYYY/MM/YYYY-MM-DD.md` 及 `YYYY/MM/assets/YYYY-MM-DD/` 目录，
     * 返回 `(是否删除了任何文件, 被删除的相对同步路径列表)` 供上层异步清理云端同步副本。
     */
    suspend fun deleteEntry(date: String): Pair<Boolean, List<String>> = withContext(Dispatchers.IO) {
        deleteEntryInRoot(getDiaryRootDir(), date)
    }

    /**
     * 查找「历史今日（On This Day）」：往年同月同日的全部日记。
     */
    fun findOnThisDay(allEntries: List<DiaryEntryItem>, todayDate: String = todayDateString()): List<DiaryEntryItem> {
        val mmdd = todayDate.substring(5) // MM-DD
        return allEntries.filter { it.date != todayDate && it.date.endsWith("-$mmdd") }
            .sortedByDescending { it.date }
    }

    suspend fun scanAllLocalSyncFiles(): List<LocalSyncFile> = withContext(Dispatchers.IO) {
        val rootDir = getDiaryRootDir()
        if (!rootDir.exists() || !rootDir.isDirectory) return@withContext emptyList()
        val out = mutableListOf<LocalSyncFile>()

        fun walk(dir: File, prefix: String) {
            val children = dir.listFiles() ?: return
            for (child in children) {
                val rel = if (prefix.isEmpty()) child.name else "$prefix/${child.name}"
                if (child.isDirectory) {
                    walk(child, rel)
                } else if (child.isFile && !child.name.endsWith(".tmp")) {
                    if (!DiaryMarkdownCodec.isValidSyncRelPath(rel)) continue
                    val bytes = child.readBytes()
                    out += LocalSyncFile(
                        relativePath = rel,
                        absolutePath = child.absolutePath,
                        size = bytes.size.toLong(),
                        sha256 = DiaryMarkdownCodec.sha256Hex(bytes),
                        mtimeMs = child.lastModified(),
                    )
                }
            }
        }
        walk(rootDir, "")
        out.sortedBy { it.relativePath }
    }

    suspend fun writeSyncFileSafely(relativePath: String, bytes: ByteArray): Boolean =
        withContext(Dispatchers.IO) {
            if (!DiaryMarkdownCodec.isValidSyncRelPath(relativePath)) return@withContext false
            val rootDir = getDiaryRootDir()
            val target = File(rootDir, relativePath)
            // 绝不盲目覆盖本地已有文件
            if (target.exists()) return@withContext false
            target.parentFile?.mkdirs()
            val tmp = File(target.parentFile, "${target.name}.tmp")
            tmp.writeBytes(bytes)
            if (!tmp.renameTo(target)) {
                tmp.copyTo(target, overwrite = true)
                tmp.delete()
            }
            true
        }

    private fun queryDisplayName(uri: Uri): String? {
        return runCatching {
            context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { cursor ->
                    if (cursor.moveToFirst()) cursor.getString(0) else null
                }
        }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/')
    }

    private fun atomicWriteText(target: File, text: String) {
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(text, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            tmp.copyTo(target, overwrite = true)
            tmp.delete()
        }
    }

    companion object {
        private val DATE_REGEX = Regex("^\\d{4}-\\d{2}-\\d{2}$")

        /**
         * 纯文件系统单篇删除实现（便于 JVM 单元测试直接验证目录隔离性）：
         * - 仅删除目标日期的 `YYYY/MM/YYYY-MM-DD.md` 和 `YYYY/MM/assets/YYYY-MM-DD/`；
         * - 校验 canonicalPath 严禁越出 `rootDir`，绝不触碰其他任何日期的日记或附件。
         */
        fun deleteEntryInRoot(rootDir: File, date: String): Pair<Boolean, List<String>> {
            val cleanDate = date.trim()
            if (!DATE_REGEX.matches(cleanDate)) return false to emptyList()
            val parts = cleanDate.split("-")
            val year = parts[0]
            val month = parts[1]
            val canonicalRoot = runCatching { rootDir.canonicalFile }.getOrElse { return false to emptyList() }
            val rootPrefix = canonicalRoot.path + File.separator

            val deletedSyncRelPaths = mutableListOf<String>()
            var deletedAny = false

            val mdFile = File(File(File(rootDir, year), month), "$cleanDate.md")
            val canonicalMd = runCatching { mdFile.canonicalFile }.getOrNull()
            if (canonicalMd != null && canonicalMd.path.startsWith(rootPrefix) && canonicalMd.isFile) {
                if (canonicalMd.delete()) {
                    deletedAny = true
                    deletedSyncRelPaths += "$year/$month/$cleanDate.md"
                }
            }

            val assetsDir = File(File(File(File(rootDir, year), month), "assets"), cleanDate)
            val canonicalAssets = runCatching { assetsDir.canonicalFile }.getOrNull()
            if (canonicalAssets != null && canonicalAssets.path.startsWith(rootPrefix) && canonicalAssets.isDirectory) {
                canonicalAssets.listFiles()?.forEach { child ->
                    if (child.isFile) {
                        val rel = "$year/$month/assets/$cleanDate/${child.name}"
                        if (child.delete()) {
                            deletedAny = true
                            deletedSyncRelPaths += rel
                        }
                    } else if (child.isDirectory) {
                        if (child.deleteRecursively()) {
                            deletedAny = true
                        }
                    }
                }
                if (canonicalAssets.listFiles().isNullOrEmpty()) {
                    canonicalAssets.delete()
                }
            }

            return deletedAny to deletedSyncRelPaths
        }
    }
}
