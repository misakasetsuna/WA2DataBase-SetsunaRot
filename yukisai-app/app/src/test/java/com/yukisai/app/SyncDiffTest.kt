package com.yukisai.app

import com.yukisai.app.data.LocalSyncFile
import com.yukisai.app.data.SyncDiffCalculator
import com.yukisai.app.data.SyncFileEntry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class SyncDiffTest {

    @Test
    fun computeDiff_detectsNewChangedUnchangedAndRemoteOnlyFiles() {
        val localFiles = listOf(
            // Unchanged
            LocalSyncFile(
                relativePath = "2025/09/2025-09-08.md",
                absolutePath = "/storage/2025/09/2025-09-08.md",
                size = 512,
                sha256 = "aaaa1111",
                mtimeMs = 1000L,
            ),
            // Changed hash -> must upload (local wins, never overwrite local edits)
            LocalSyncFile(
                relativePath = "2026/12/2026-12-18.md",
                absolutePath = "/storage/2026/12/2026-12-18.md",
                size = 700,
                sha256 = "bbbb2222_new",
                mtimeMs = 2000L,
            ),
            // Brand new local asset -> must upload
            LocalSyncFile(
                relativePath = "2026/12/assets/2026-12-18/photo_01.jpg",
                absolutePath = "/storage/2026/12/assets/2026-12-18/photo_01.jpg",
                size = 24000,
                sha256 = "cccc3333",
                mtimeMs = 2000L,
            ),
            // Invalid path should be ignored safely
            LocalSyncFile(
                relativePath = "../escape.md",
                absolutePath = "/escape.md",
                size = 10,
                sha256 = "deadbeef",
                mtimeMs = 1000L,
            ),
        )

        val remoteFiles = listOf(
            // Matches local
            SyncFileEntry(
                path = "2025/09/2025-09-08.md",
                size = 512,
                sha256 = "AAAA1111",
                mtimeMs = 1000L,
            ),
            // Outdated remote version
            SyncFileEntry(
                path = "2026/12/2026-12-18.md",
                size = 600,
                sha256 = "bbbb2222_old",
                mtimeMs = 1500L,
            ),
            // Remote-only new cloud draft -> safe to pull
            SyncFileEntry(
                path = "2026/12/2026-12-19.md",
                size = 420,
                sha256 = "dddd4444",
                mtimeMs = 3000L,
            ),
        )

        val plan = SyncDiffCalculator.computeDiff(localFiles, remoteFiles)

        assertEquals(
            listOf("2026/12/2026-12-18.md", "2026/12/assets/2026-12-18/photo_01.jpg"),
            plan.toUpload.map { it.relativePath },
        )
        assertEquals(
            listOf("2026/12/2026-12-19.md"),
            plan.toPullFromRemote.map { it.path },
        )
        assertEquals(setOf("2025/09/2025-09-08.md"), plan.unchangedPaths)
        assertTrue(plan.toUpload.none { it.relativePath.contains("..") })
    }
}
