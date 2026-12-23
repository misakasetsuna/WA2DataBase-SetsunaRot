package com.yukisai.app

import com.yukisai.app.data.AttachmentKind
import com.yukisai.app.data.DiaryDocument
import com.yukisai.app.data.DiaryFrontmatter
import com.yukisai.app.data.DiaryMarkdownCodec
import com.yukisai.app.data.DiaryStage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DiaryMarkdownCodecTest {

    @Test
    fun parseAndRoundTrip_diariumMigratedSample_lossless() {
        val sample = """
            ---
            date: 2025-09-08
            time: "18:46"
            stage: finalized
            has_setsuna_note: false
            source: diarium
            updated_at: "2025-09-08T18:46:30+08:00"
            tags: ["Diarium", "日记本"]
            ---

            ## 我的第一篇日记

            今天，我安装了 Diarium 日记本。

            ![diarium](assets/2025-09-08/00_diarium.jpg)
        """.trimIndent() + "\n"

        val parsed = DiaryMarkdownCodec.parse(sample, fallbackDate = "2025-09-08")
        assertEquals("2025-09-08", parsed.frontmatter.date)
        assertEquals("18:46", parsed.frontmatter.time)
        assertEquals(DiaryStage.FINALIZED, parsed.frontmatter.stage)
        assertFalse(parsed.frontmatter.hasSetsunaNote)
        assertEquals("diarium", parsed.frontmatter.source)
        assertEquals(listOf("Diarium", "日记本"), parsed.frontmatter.tags)
        assertEquals("", parsed.setsunaNote)
        assertTrue(parsed.userBody.contains("我的第一篇日记"))

        val refs = DiaryMarkdownCodec.extractReferencedAssets(parsed.userBody)
        assertEquals(1, refs.size)
        assertEquals("assets/2025-09-08/00_diarium.jpg", refs[0].first)

        val serialized = DiaryMarkdownCodec.serialize(parsed)
        val reparsed = DiaryMarkdownCodec.parse(serialized, fallbackDate = "2025-09-08")
        assertEquals(parsed.frontmatter, reparsed.frontmatter)
        assertEquals(parsed.userBody, reparsed.userBody)
        assertEquals(parsed.setsunaNote, reparsed.setsunaNote)
    }

    @Test
    fun parseAndRoundTrip_draftAndFinalizedWithSetsunaNote_preservesInnerHorizontalRule() {
        // 1. Draft stage (no Setsuna note)
        val draftDoc = DiaryDocument(
            frontmatter = DiaryFrontmatter(
                date = "2026-12-19",
                time = "22:30",
                mood = "平静",
                stage = DiaryStage.DRAFT,
                hasSetsunaNote = false,
                updatedAt = "2026-12-19T22:30:00+08:00",
            ),
            userBody = "上午写了实验报告。\n\n---\n\n下午去操场跑了五公里。",
            setsunaNote = "",
        )
        val draftMd = DiaryMarkdownCodec.serialize(draftDoc)
        assertTrue(draftMd.contains("stage: draft"))
        assertTrue(draftMd.contains("has_setsuna_note: false"))
        assertFalse(draftMd.contains("### 雪菜小记"))

        val reparsedDraft = DiaryMarkdownCodec.parse(draftMd, fallbackDate = "2026-12-19")
        assertEquals(DiaryStage.DRAFT, reparsedDraft.frontmatter.stage)
        assertFalse(reparsedDraft.frontmatter.hasSetsunaNote)
        assertEquals(draftDoc.userBody, reparsedDraft.userBody)
        assertEquals("", reparsedDraft.setsunaNote)

        // 2. Finalized stage with Setsuna note + user body containing its own `---`
        val finalizedDoc = draftDoc.copy(
            frontmatter = draftDoc.frontmatter.copy(
                stage = DiaryStage.FINALIZED,
                hasSetsunaNote = true,
                updatedAt = "2026-12-19T22:35:00+08:00",
            ),
            setsunaNote = "晚上居然还悄悄去操场跑了五公里呀，白天聊天的时候可一句都没提。今晚早点休息吧。",
        )
        val finalizedMd = DiaryMarkdownCodec.serialize(finalizedDoc)
        assertTrue(finalizedMd.contains("stage: finalized"))
        assertTrue(finalizedMd.contains("has_setsuna_note: true"))
        assertTrue(finalizedMd.contains("\n\n---\n\n### 雪菜小记\n\n"))

        val reparsedFinal = DiaryMarkdownCodec.parse(finalizedMd, fallbackDate = "2026-12-19")
        assertEquals(DiaryStage.FINALIZED, reparsedFinal.frontmatter.stage)
        assertTrue(reparsedFinal.frontmatter.hasSetsunaNote)
        assertEquals(finalizedDoc.userBody, reparsedFinal.userBody)
        assertEquals(finalizedDoc.setsunaNote, reparsedFinal.setsunaNote)
    }

    @Test
    fun sanitizeAttachmentFileName_matchesPhase1SyncWhitelistRegex() {
        val trickyNames = listOf(
            "00_Image 34.jpg",
            "00_Image 15(1).jpg",
            "我的 照片 (副本) #2!.PNG",
            "../evil..path/clip (final) [HD].mp4",
            "   ...   .pdf",
            "屏幕截图 2026-12-19 22.30.00.webp",
        )
        val used = mutableSetOf<String>()
        for (raw in trickyNames) {
            val cleaned = DiaryMarkdownCodec.sanitizeAttachmentFileName(raw, used)
            used += cleaned.lowercase()
            val fullRel = "2026/12/assets/2026-12-19/$cleaned"
            assertTrue("Should match Phase 1 sync regex: $fullRel", DiaryMarkdownCodec.isValidSyncRelPath(fullRel))
            assertFalse("Should not contain ..: $cleaned", cleaned.contains(".."))
        }

        // Duplicate collision numbering
        val dup1 = DiaryMarkdownCodec.sanitizeAttachmentFileName("photo 1.jpg", setOf("photo_1.jpg"))
        assertEquals("photo_1_2.jpg", dup1)
        val dup2 = DiaryMarkdownCodec.sanitizeAttachmentFileName("photo 1.jpg", setOf("photo_1.jpg", "photo_1_2.jpg"))
        assertEquals("photo_1_3.jpg", dup2)

        assertEquals(AttachmentKind.IMAGE, DiaryMarkdownCodec.classifyAttachment("a.JPG"))
        assertEquals(AttachmentKind.VIDEO, DiaryMarkdownCodec.classifyAttachment("clip.mp4"))
        assertEquals(AttachmentKind.FILE, DiaryMarkdownCodec.classifyAttachment("notes.pdf"))
    }
}
