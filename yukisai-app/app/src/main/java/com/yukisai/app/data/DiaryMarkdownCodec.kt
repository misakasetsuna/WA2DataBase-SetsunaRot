package com.yukisai.app.data

import java.security.MessageDigest
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * 日记正文双向块级模型（100% 保持纯 `.md` 明文兼容）：
 * 正文始终拆分为交替的 `[TextBlock, MediaBlock, TextBlock, ...]`，确保任意附件前后都可自由打字。
 */
sealed class DiaryContentBlock {
    abstract val id: String

    data class TextBlock(
        override val id: String,
        val text: String,
    ) : DiaryContentBlock()

    data class MediaBlock(
        override val id: String,
        val markdownLine: String,
        val relPath: String,
        val type: AttachmentKind,
        val label: String,
    ) : DiaryContentBlock()
}

object DiaryMarkdownCodec {

    private val SAFE_CHARS_REGEX = Regex("[^A-Za-z0-9._\\-\\u4e00-\\u9fa5]+")
    private val MULTI_UNDERSCORE_REGEX = Regex("_+")
    private val VALID_EXT_REGEX = Regex("^\\.[a-z0-9]+$")
    val SYNC_REL_PATH_REGEX = Regex(
        "^\\d{4}/\\d{2}/(?:\\d{4}-\\d{2}-\\d{2}\\.md|assets/\\d{4}-\\d{2}-\\d{2}/[A-Za-z0-9._\\-\\u4e00-\\u9fa5]+)$",
    )

    private val SETSUNA_SECTION_REGEX = Regex(
        "(?:\\n|^)---[ \\t]*\\n+\\s*#{1,6}\\s*雪菜小记[ \\t]*(?:\\n+|$)",
    )
    private val MD_LINK_REGEX = Regex("(!?)\\[([^\\]]*)\\]\\((assets/\\d{4}-\\d{2}-\\d{2}/[^)\\s]+)\\)")

    private val IMAGE_EXTS = setOf("jpg", "jpeg", "png", "gif", "webp", "heic", "bmp")
    private val VIDEO_EXTS = setOf("mp4", "mov", "webm", "mkv", "avi", "3gp")

    fun isValidSyncRelPath(relPath: String): Boolean {
        val trimmed = relPath.trim()
        if (trimmed.isEmpty() || trimmed.length > 240) return false
        if (trimmed.contains("..") || trimmed.contains("\\") || trimmed.startsWith("/")) return false
        if (!SYNC_REL_PATH_REGEX.matches(trimmed)) return false
        return trimmed.split("/").none { it.isEmpty() || it == "." || it == ".." }
    }

    /**
     * 清洗附件文件名，确保 100% 匹配 Phase 1 同步白名单正则 `[A-Za-z0-9._-\u4e00-\u9fa5]+`。
     */
    fun sanitizeAttachmentFileName(
        rawName: String,
        existingLowerNames: Set<String> = emptySet(),
        fallbackStem: String = "attachment",
    ): String {
        val base = rawName.trim().substringAfterLast('/').substringAfterLast('\\')
        val dotIdx = base.lastIndexOf('.')
        val rawStem = if (dotIdx > 0) base.substring(0, dotIdx) else base
        val rawExt = if (dotIdx > 0) base.substring(dotIdx).lowercase() else ""

        val cleanExt = if (rawExt.isEmpty()) {
            ""
        } else if (VALID_EXT_REGEX.matches(rawExt)) {
            rawExt
        } else {
            val letters = rawExt.replace(Regex("[^a-z0-9]"), "")
            if (letters.isEmpty()) "" else ".$letters"
        }

        var cleanStem = SAFE_CHARS_REGEX.replace(rawStem, "_")
        cleanStem = MULTI_UNDERSCORE_REGEX.replace(cleanStem, "_")
        cleanStem = cleanStem.trim('.', '_', '-')
        // 严禁出现连续 ".."
        while (cleanStem.contains("..")) {
            cleanStem = cleanStem.replace("..", "_")
        }
        if (cleanStem.isEmpty()) cleanStem = fallbackStem
        if (cleanStem.length > 88) {
            cleanStem = cleanStem.take(88).trimEnd('.', '_', '-').ifEmpty { fallbackStem }
        }

        val initial = "$cleanStem$cleanExt"
        if (initial.lowercase() !in existingLowerNames) return initial

        var seq = 2
        while (true) {
            val candidate = "${cleanStem}_$seq$cleanExt"
            if (candidate.lowercase() !in existingLowerNames) return candidate
            seq += 1
        }
    }

    fun classifyAttachment(fileName: String): AttachmentKind {
        val ext = fileName.substringAfterLast('.', "").lowercase()
        return when {
            ext in IMAGE_EXTS -> AttachmentKind.IMAGE
            ext in VIDEO_EXTS -> AttachmentKind.VIDEO
            else -> AttachmentKind.FILE
        }
    }

    fun formatAttachmentMarkdownLink(date: String, safeFileName: String, alt: String = ""): String {
        val rel = "assets/$date/$safeFileName"
        return when (classifyAttachment(safeFileName)) {
            AttachmentKind.IMAGE -> {
                val cleanAlt = alt.ifBlank { safeFileName.substringBeforeLast('.') }
                    .replace("[", "")
                    .replace("]", "")
                "![$cleanAlt]($rel)"
            }
            AttachmentKind.VIDEO -> "[视频: $safeFileName]($rel)"
            AttachmentKind.FILE -> "[$safeFileName]($rel)"
        }
    }

    /**
     * 解析标准明文日记 `.md`（兼容 YAML Frontmatter、Diarium 迁入样本、以及无 Frontmatter 的云端旧格式）。
     */
    fun parse(rawMarkdown: String, fallbackDate: String): DiaryDocument {
        val normalized = rawMarkdown.replace("\r\n", "\n").replace("\r", "\n")
        val fmMap = linkedMapOf<String, String>()
        var tags = emptyList<String>()
        var contentAfterFm = normalized

        if (normalized.startsWith("---\n") || normalized.startsWith("--- \n")) {
            val lines = normalized.lines()
            var endIdx = -1
            for (i in 1 until lines.size) {
                if (lines[i].trim() == "---") {
                    endIdx = i
                    break
                }
            }
            if (endIdx > 0) {
                val fmLines = lines.subList(1, endIdx)
                val parsedTags = mutableListOf<String>()
                var inTagsBlock = false
                for (line in fmLines) {
                    val trimmed = line.trim()
                    if (trimmed.isEmpty() || trimmed.startsWith("#")) continue
                    if (inTagsBlock && trimmed.startsWith("- ")) {
                        parsedTags += unquoteYaml(trimmed.removePrefix("- ").trim())
                        continue
                    }
                    inTagsBlock = false
                    val colon = line.indexOf(':')
                    if (colon <= 0) continue
                    val key = line.substring(0, colon).trim()
                    val rawVal = line.substring(colon + 1).trim()
                    if (key == "tags") {
                        if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
                            val inner = rawVal.substring(1, rawVal.length - 1).trim()
                            if (inner.isNotEmpty()) {
                                parsedTags += inner.split(",")
                                    .map { unquoteYaml(it.trim()) }
                                    .filter { it.isNotEmpty() }
                            }
                        } else if (rawVal.isEmpty()) {
                            inTagsBlock = true
                        }
                    } else {
                        fmMap[key] = unquoteYaml(rawVal)
                    }
                }
                tags = parsedTags
                contentAfterFm = lines.drop(endIdx + 1).joinToString("\n").trimStart('\n')
            }
        } else {
            // 兼容无 Frontmatter 的云端旧版 `# YYYY-MM-DD 雪菜的日记`
            contentAfterFm = contentAfterFm.replace(Regex("^\\s*#[^\\n]*\\n+"), "")
        }

        // 拆分正文与雪菜小记区块（仅在 `---` 紧跟 `### 雪菜小记` 时拆分，避免误伤正文里的普通分割线）
        val noteMatch = SETSUNA_SECTION_REGEX.find(contentAfterFm)
        val userBody: String
        val setsunaNote: String
        if (noteMatch != null) {
            userBody = contentAfterFm.substring(0, noteMatch.range.first).trim()
            setsunaNote = contentAfterFm.substring(noteMatch.range.last + 1).trim()
        } else {
            userBody = contentAfterFm.trim()
            setsunaNote = ""
        }

        val resolvedDate = fmMap["date"]?.takeIf { Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(it) }
            ?: fallbackDate
        val hasNote = setsunaNote.isNotEmpty() || fmMap["has_setsuna_note"].equals("true", ignoreCase = true)
        val stage = when {
            fmMap.containsKey("stage") -> DiaryStage.fromWire(fmMap["stage"])
            setsunaNote.isNotEmpty() -> DiaryStage.FINALIZED
            else -> DiaryStage.FINALIZED
        }

        val fm = DiaryFrontmatter(
            date = resolvedDate,
            time = fmMap["time"].orEmpty(),
            mood = fmMap["mood"].orEmpty(),
            stage = stage,
            hasSetsunaNote = hasNote,
            source = fmMap["source"].orEmpty(),
            updatedAt = fmMap["updated_at"].orEmpty(),
            tags = tags,
        )
        return DiaryDocument(
            frontmatter = fm,
            userBody = userBody,
            setsunaNote = setsunaNote,
        )
    }

    /**
     * 按 Phase 1 冻结规范序列化为纯明文 `.md`（兼容 Obsidian / Typora / 记事本 / Yukisai App）。
     */
    fun serialize(doc: DiaryDocument): String {
        val fm = doc.frontmatter
        val cleanNote = doc.setsunaNote.trim()
        val hasNote = cleanNote.isNotEmpty()
        val effectiveStage = if (hasNote) DiaryStage.FINALIZED else fm.stage

        val sb = StringBuilder()
        sb.append("---\n")
        sb.append("date: ${fm.date}\n")
        if (fm.time.isNotBlank()) {
            sb.append("time: ${quoteYaml(fm.time)}\n")
        }
        if (fm.mood.isNotBlank()) {
            sb.append("mood: ${fm.mood.trim()}\n")
        }
        sb.append("stage: ${effectiveStage.wireValue}\n")
        sb.append("has_setsuna_note: $hasNote\n")
        if (fm.source.isNotBlank()) {
            sb.append("source: ${fm.source.trim()}\n")
        }
        if (fm.updatedAt.isNotBlank()) {
            sb.append("updated_at: ${quoteYaml(fm.updatedAt)}\n")
        }
        if (fm.tags.isNotEmpty()) {
            val joined = fm.tags.joinToString(", ") { quoteYaml(it) }
            sb.append("tags: [$joined]\n")
        }
        sb.append("---\n\n")

        val bodyClean = doc.userBody.replace("\r\n", "\n").trimEnd()
        sb.append(bodyClean)
        if (hasNote) {
            if (bodyClean.isNotEmpty()) {
                sb.append("\n\n")
            }
            sb.append("---\n\n### 雪菜小记\n\n")
            sb.append(cleanNote.replace("\r\n", "\n"))
        }
        sb.append("\n")
        return sb.toString()
    }

    /**
     * 将纯 `.md` 正文解析为交替的 `TextBlock` 与 `MediaBlock` 序列：
     * - 精准识别 `![alt](assets/YYYY-MM-DD/...)` 图片与 `[label](assets/YYYY-MM-DD/...)` 视频/文件；
     * - 保证相邻两个 `MediaBlock` 之间以及首尾都有可输入的 `TextBlock`。
     */
    fun parseBodyToBlocks(body: String): List<DiaryContentBlock> {
        val normalized = body.replace("\r\n", "\n").replace("\r", "\n")
        val matches = MD_LINK_REGEX.findAll(normalized).toList()
        if (matches.isEmpty()) {
            return listOf(DiaryContentBlock.TextBlock(id = "txt_0", text = normalized))
        }

        val blocks = mutableListOf<DiaryContentBlock>()
        var cursor = 0
        var txtIdx = 0
        var mediaIdx = 0

        for (m in matches) {
            val beforeRaw = normalized.substring(cursor, m.range.first)
            val beforeText = if (cursor == 0) beforeRaw.trimEnd('\n') else beforeRaw.trim('\n')
            blocks += DiaryContentBlock.TextBlock(id = "txt_${txtIdx++}", text = beforeText)

            val fullMatch = m.value
            val altRaw = m.groupValues[2].trim()
            val relPath = m.groupValues[3].trim()
            val fileName = relPath.substringAfterLast('/')
            val kind = classifyAttachment(fileName)
            val label = altRaw.ifBlank { fileName }
            blocks += DiaryContentBlock.MediaBlock(
                id = "media_${mediaIdx++}",
                markdownLine = fullMatch,
                relPath = relPath,
                type = kind,
                label = label,
            )
            cursor = m.range.last + 1
        }

        val tailRaw = normalized.substring(cursor)
        val tailText = tailRaw.trimStart('\n')
        blocks += DiaryContentBlock.TextBlock(id = "txt_${txtIdx}", text = tailText)
        return blocks
    }

    /**
     * 将块级列表无损序列化回标准纯 `.md` 正文（100% 兼容 Obsidian 与历史 Diarium 日记）。
     */
    fun serializeBlocksToBody(blocks: List<DiaryContentBlock>): String {
        if (blocks.isEmpty()) return ""
        val hasMedia = blocks.any { it is DiaryContentBlock.MediaBlock }
        if (!hasMedia) {
            return blocks.filterIsInstance<DiaryContentBlock.TextBlock>()
                .joinToString("\n") { it.text.replace("\r\n", "\n") }
        }

        val parts = mutableListOf<String>()
        for (block in blocks) {
            when (block) {
                is DiaryContentBlock.TextBlock -> {
                    val cleaned = block.text.replace("\r\n", "\n").trim('\n')
                    if (cleaned.isNotEmpty()) {
                        parts += cleaned
                    }
                }
                is DiaryContentBlock.MediaBlock -> {
                    val line = block.markdownLine.trim()
                    if (line.isNotEmpty()) {
                        parts += line
                    }
                }
            }
        }
        return parts.joinToString("\n\n")
    }

    /**
     * 在指定 `TextBlock` 的光标位置切分文本，将新 `MediaBlock` 直接插入两段文字正中间，
     * 并确保紧接着下方生成新的可输入 `TextBlock`。
     */
    fun insertMediaAtCursor(
        blocks: List<DiaryContentBlock>,
        targetTextBlockId: String,
        cursorStart: Int,
        cursorEnd: Int,
        mediaBlock: DiaryContentBlock.MediaBlock,
        nextTextBlockId: String,
    ): List<DiaryContentBlock> {
        val targetIdx = blocks.indexOfFirst { it is DiaryContentBlock.TextBlock && it.id == targetTextBlockId }
            .takeIf { it >= 0 }
            ?: blocks.indexOfLast { it is DiaryContentBlock.TextBlock }

        if (targetIdx < 0) {
            return listOf(
                DiaryContentBlock.TextBlock(id = "txt_0", text = ""),
                mediaBlock,
                DiaryContentBlock.TextBlock(id = nextTextBlockId, text = ""),
            )
        }

        val target = blocks[targetIdx] as DiaryContentBlock.TextBlock
        val text = target.text
        val start = cursorStart.coerceIn(0, text.length)
        val end = cursorEnd.coerceIn(start, text.length)
        val before = text.substring(0, start).trimEnd('\n')
        val after = text.substring(end).trimStart('\n')

        val out = mutableListOf<DiaryContentBlock>()
        out.addAll(blocks.subList(0, targetIdx))
        out += target.copy(text = before)
        out += mediaBlock
        out += DiaryContentBlock.TextBlock(id = nextTextBlockId, text = after)
        if (targetIdx + 1 < blocks.size) {
            out.addAll(blocks.subList(targetIdx + 1, blocks.size))
        }
        return out
    }

    /**
     * 删除指定 `MediaBlock` 并自动合并相邻的两个 `TextBlock`，保持正文块列表整洁无冗余空块。
     */
    fun removeMediaBlock(
        blocks: List<DiaryContentBlock>,
        mediaBlockId: String,
    ): List<DiaryContentBlock> {
        val filtered = blocks.filterNot { it is DiaryContentBlock.MediaBlock && it.id == mediaBlockId }
        if (filtered.isEmpty()) {
            return listOf(DiaryContentBlock.TextBlock(id = "txt_0", text = ""))
        }

        val merged = mutableListOf<DiaryContentBlock>()
        for (block in filtered) {
            val prev = merged.lastOrNull()
            if (prev is DiaryContentBlock.TextBlock && block is DiaryContentBlock.TextBlock) {
                val combinedText = when {
                    prev.text.isEmpty() -> block.text
                    block.text.isEmpty() -> prev.text
                    else -> "${prev.text.trimEnd('\n')}\n\n${block.text.trimStart('\n')}"
                }
                merged[merged.lastIndex] = prev.copy(text = combinedText)
            } else {
                merged += block
            }
        }
        return merged
    }

    /**
     * 提取正文中的所有本地相对路径附件引用（`assets/YYYY-MM-DD/...`）。
     */
    fun extractReferencedAssets(body: String): List<Pair<String, String>> {
        return MD_LINK_REGEX.findAll(body).map { m ->
            val alt = m.groupValues[2].trim()
            val relPath = m.groupValues[3].trim()
            relPath to alt
        }.toList()
    }

    /**
     * 生成紧凑卡片 2 行摘要（剥离 Markdown 标题/图片/链接语法，保留干净可读文字）。
     */
    fun buildExcerpt(userBody: String, maxChars: Int = 120): String {
        val cleaned = userBody
            .replace(MD_LINK_REGEX, " ")
            .replace(Regex("^#{1,6}\\s+", RegexOption.MULTILINE), "")
            .replace(Regex("\\s+"), " ")
            .trim()
        return if (cleaned.length > maxChars) cleaned.take(maxChars) + "…" else cleaned
    }

    fun sha256Hex(bytes: ByteArray): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
        return digest.joinToString("") { "%02x".format(it) }
    }

    /**
     * 判断某篇日记是否允许触发阶段二「生成雪菜小记」：
     * 仅当 entryDate 距 todayDate 在 [0, 2] 天内（今天、昨天、前天，且不在未来）且尚未生成雪菜小记时返回 true。
     */
    fun canGenerateSetsunaNote(
        entryDate: String,
        todayDate: String,
        setsunaNote: String,
    ): Boolean {
        if (setsunaNote.isNotBlank()) return false
        val entry = runCatching { LocalDate.parse(entryDate.trim()) }.getOrNull() ?: return false
        val today = runCatching { LocalDate.parse(todayDate.trim()) }.getOrNull() ?: return false
        val daysAgo = ChronoUnit.DAYS.between(entry, today)
        return daysAgo in 0L..2L
    }

    /**
     * 判断某篇已有雪菜小记的日记是否允许「重新生成雪菜小记」：
     * 仅当 entryDate 距 todayDate 在 [0, 2] 天内且当前已存在雪菜小记时返回 true；超过 2 天的历史日记严格禁止。
     */
    fun canRegenerateSetsunaNote(
        entryDate: String,
        todayDate: String,
        setsunaNote: String,
    ): Boolean {
        if (setsunaNote.isBlank()) return false
        val entry = runCatching { LocalDate.parse(entryDate.trim()) }.getOrNull() ?: return false
        val today = runCatching { LocalDate.parse(todayDate.trim()) }.getOrNull() ?: return false
        val daysAgo = ChronoUnit.DAYS.between(entry, today)
        return daysAgo in 0L..2L
    }

    private fun quoteYaml(value: String): String {
        val escaped = value.replace("\\", "\\\\").replace("\"", "\\\"")
        return "\"$escaped\""
    }

    private fun unquoteYaml(raw: String): String {
        if (raw.length >= 2 &&
            ((raw.startsWith("\"") && raw.endsWith("\"")) ||
                (raw.startsWith("'") && raw.endsWith("'")))
        ) {
            return raw.substring(1, raw.length - 1)
                .replace("\\\"", "\"")
                .replace("\\\\", "\\")
        }
        return raw
    }
}
