<#
.SYNOPSIS
  Windows 计划任务自动拉取脚本（走既有 SSH 端口）：
  1. 拉取远程服务器 每日 SQLite 记忆热备包到 ./wa2-backup\ 并滚动保留 30 天；
  2. 增量同步远程服务器 日记中转区 /opt/wa2-bot/data/sync_relay/ 到电脑本地 ./YukisaiDiary\
     （仅新增或哈希变更时拉取，自动跳过 .tmp，绝不删除电脑已有历史日记）。
#>
param(
    [string]$RemoteHost = "user@YOUR_SERVER_IP",
    [int]$SshPort = 22,
    [string]$RemoteBackupPath = "/opt/wa2-bot/backups/wa2_memory_latest.tar.gz",
    [string]$LocalBackupDir = "./wa2-backup",
    [string]$RemoteRelayDir = "/opt/wa2-bot/data/sync_relay",
    [string]$LocalDiaryDir = "./YukisaiDiary",
    [int]$RetentionDays = 30
)

$ErrorActionPreference = "Stop"

# ---------- 1. 拉取 SQLite 记忆热备包 ----------
if (-not (Test-Path -LiteralPath $LocalBackupDir)) {
    New-Item -ItemType Directory -Path $LocalBackupDir -Force | Out-Null
}

$stamp = (Get-Date).ToString("yyyyMMdd_HHmmss")
$destFile = Join-Path $LocalBackupDir "wa2_memory_${stamp}.tar.gz"

scp -P $SshPort -o BatchMode=yes "${RemoteHost}:${RemoteBackupPath}" $destFile
if ($LASTEXITCODE -ne 0) {
    throw "scp backup failed with exit code $LASTEXITCODE"
}

$cutoff = (Get-Date).AddDays(-$RetentionDays)
Get-ChildItem -LiteralPath $LocalBackupDir -Filter "wa2_memory_*.tar.gz" |
    Where-Object { $_.LastWriteTime -lt $cutoff } |
    Remove-Item -Force

Write-Output "[pull_backup] Step 1 OK: saved $destFile (retention=${RetentionDays}d)"

# ---------- 2. 增量同步 VPS 日记中转区 -> ./YukisaiDiary ----------
if (-not (Test-Path -LiteralPath $LocalDiaryDir)) {
    New-Item -ItemType Directory -Path $LocalDiaryDir -Force | Out-Null
}

$nomediaPath = Join-Path $LocalDiaryDir ".nomedia"
if (-not (Test-Path -LiteralPath $nomediaPath)) {
    New-Item -ItemType File -Path $nomediaPath -Force | Out-Null
}

$remoteCmd = "if [ -d '$RemoteRelayDir' ]; then cd '$RemoteRelayDir' && find . -type f ! -name '*.tmp' ! -name '.nomedia' -print0 | xargs -0 -r sha256sum; fi"
$manifestLines = @(ssh -p $SshPort -o BatchMode=yes $RemoteHost $remoteCmd)
if ($LASTEXITCODE -ne 0) {
    throw "ssh manifest scan failed with exit code $LASTEXITCODE"
}

$downloadedCount = 0
$skippedCount = 0

foreach ($line in $manifestLines) {
    $trimmed = $line.Trim()
    if (-not $trimmed) { continue }
    if ($trimmed -notmatch '^([0-9a-fA-F]{64})\s+\./(.+)$') { continue }

    $remoteSha = $Matches[1].ToLowerInvariant()
    $relUnix = $Matches[2].Trim()

    # 严格白名单校验：仅放行 YYYY/MM/YYYY-MM-DD.md 或 YYYY/MM/assets/YYYY-MM-DD/<safe>
    if ($relUnix -match '\.\.' -or $relUnix.StartsWith('/')) { continue }
    if ($relUnix -notmatch '^\d{4}/\d{2}/(?:\d{4}-\d{2}-\d{2}\.md|assets/\d{4}-\d{2}-\d{2}/[A-Za-z0-9._\-\u4e00-\u9fa5]+)$') {
        continue
    }

    $localTarget = Join-Path $LocalDiaryDir ($relUnix -replace '/', '\')
    $needsDownload = $true
    if (Test-Path -LiteralPath $localTarget) {
        $localSha = (Get-FileHash -LiteralPath $localTarget -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($localSha -eq $remoteSha) {
            $needsDownload = $false
        }
    }

    if (-not $needsDownload) {
        $skippedCount += 1
        continue
    }

    $parentDir = Split-Path -Path $localTarget -Parent
    if (-not (Test-Path -LiteralPath $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
    }

    $tmpLocal = "${localTarget}.sync.tmp"
    $remoteFile = "${RemoteRelayDir}/${relUnix}"
    scp -P $SshPort -o BatchMode=yes "${RemoteHost}:${remoteFile}" $tmpLocal
    if ($LASTEXITCODE -ne 0) {
        if (Test-Path -LiteralPath $tmpLocal) { Remove-Item -LiteralPath $tmpLocal -Force }
        throw "scp relay file failed: $relUnix (exit=$LASTEXITCODE)"
    }
    Move-Item -LiteralPath $tmpLocal -Destination $localTarget -Force
    $downloadedCount += 1
}

Write-Output "[pull_backup] Step 2 OK: relay sync -> $LocalDiaryDir (downloaded=$downloadedCount, unchanged=$skippedCount)"
