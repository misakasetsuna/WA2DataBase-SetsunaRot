package com.yukisai.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

/**
 * 纯 JVM 增量同步 Diff 计算引擎（可独立单元测试）。
 */
object SyncDiffCalculator {

    /**
     * 计算本地与 VPS 中转区的增量同步计划：
     * - 本地新增或 SHA-256 变化的文件 -> toUpload（上传至 VPS 中转）
     * - 远端独有且路径合法的文件（如云端新生成的今日初稿 .md）-> toPullFromRemote（安全拉回本地，不覆盖本地已有文件）
     * - 哈希一致的文件 -> unchangedPaths
     */
    fun computeDiff(
        localFiles: List<LocalSyncFile>,
        remoteFiles: List<SyncFileEntry>,
    ): SyncDiffPlan {
        val remoteByPath = remoteFiles
            .filter { DiaryMarkdownCodec.isValidSyncRelPath(it.path) }
            .associateBy { it.path }
        val localByPath = localFiles
            .filter { DiaryMarkdownCodec.isValidSyncRelPath(it.relativePath) }
            .associateBy { it.relativePath }

        val toUpload = mutableListOf<LocalSyncFile>()
        val unchanged = mutableSetOf<String>()

        for ((path, local) in localByPath) {
            val remote = remoteByPath[path]
            if (remote != null && remote.sha256.equals(local.sha256, ignoreCase = true)) {
                unchanged += path
            } else {
                toUpload += local
            }
        }

        val toPull = mutableListOf<SyncFileEntry>()
        for ((path, remote) in remoteByPath) {
            if (path !in localByPath) {
                toPull += remote
            }
        }

        return SyncDiffPlan(
            toUpload = toUpload.sortedBy { it.relativePath },
            toPullFromRemote = toPull.sortedBy { it.path },
            unchangedPaths = unchanged,
        )
    }
}

class SyncRepository(
    private val diaryRepository: DiaryRepository,
    private val networkClient: NetworkClient,
) {
    /**
     * 执行一键增量同步（方案 A：手机 <-> VPS sync_relay）：
     * 1. 拉取 GET /api/v1/sync/manifest；
     * 2. 扫描本地 YukisaiDiary/ 计算 SHA-256；
     * 3. 逐个 PUT 上传本地新增/变化文件（带单文件自动重试 1 次）；
     * 4. 将 VPS 中转区本地缺失的新文件安全拉回本地，绝不覆盖本地较新修改。
     */
    suspend fun runIncrementalSync(
        onProgress: (SyncProgress) -> Unit,
    ): Result<SyncProgress> = withContext(Dispatchers.IO) {
        runCatching {
            onProgress(SyncProgress(inProgress = true, currentStep = "正在拉取云端同步清单…"))
            val remoteManifest = networkClient.fetchSyncManifest().getOrThrow()

            onProgress(SyncProgress(inProgress = true, currentStep = "正在扫描本地日记与附件…"))
            val localFiles = diaryRepository.scanAllLocalSyncFiles()

            val plan = SyncDiffCalculator.computeDiff(localFiles, remoteManifest)
            val totalOps = plan.toUpload.size + plan.toPullFromRemote.size

            if (totalOps == 0) {
                val done = SyncProgress(
                    inProgress = false,
                    currentStep = "已是最新（${plan.unchangedPaths.size} 个文件一致）",
                    completed = 0,
                    total = 0,
                )
                onProgress(done)
                return@runCatching done
            }

            var completed = 0
            var uploaded = 0
            var pulled = 0
            var failed = 0
            var lastErr: String? = null

            for (item in plan.toUpload) {
                onProgress(
                    SyncProgress(
                        inProgress = true,
                        currentStep = "上传 ${item.relativePath}",
                        completed = completed,
                        total = totalOps,
                        uploadedCount = uploaded,
                        pulledCount = pulled,
                        failedCount = failed,
                    ),
                )
                val file = File(item.absolutePath)
                var res = networkClient.uploadSyncFile(item.relativePath, file)
                if (res.isFailure) {
                    // 单文件失败自动重试一次
                    res = networkClient.uploadSyncFile(item.relativePath, file)
                }
                if (res.isSuccess) {
                    uploaded += 1
                } else {
                    failed += 1
                    lastErr = res.exceptionOrNull()?.message
                }
                completed += 1
            }

            for (remote in plan.toPullFromRemote) {
                onProgress(
                    SyncProgress(
                        inProgress = true,
                        currentStep = "拉取 ${remote.path}",
                        completed = completed,
                        total = totalOps,
                        uploadedCount = uploaded,
                        pulledCount = pulled,
                        failedCount = failed,
                    ),
                )
                var dl = networkClient.downloadSyncFile(remote.path)
                if (dl.isFailure) {
                    dl = networkClient.downloadSyncFile(remote.path)
                }
                val bytes = dl.getOrNull()
                if (bytes != null && diaryRepository.writeSyncFileSafely(remote.path, bytes)) {
                    pulled += 1
                } else if (dl.isFailure) {
                    failed += 1
                    lastErr = dl.exceptionOrNull()?.message
                }
                completed += 1
            }

            val finalState = SyncProgress(
                inProgress = false,
                currentStep = if (failed == 0) {
                    "同步完成：上传 $uploaded、拉取 $pulled"
                } else {
                    "同步结束：上传 $uploaded、拉取 $pulled、失败 $failed"
                },
                completed = completed,
                total = totalOps,
                uploadedCount = uploaded,
                pulledCount = pulled,
                failedCount = failed,
                lastError = lastErr,
            )
            onProgress(finalState)
            finalState
        }
    }
}
