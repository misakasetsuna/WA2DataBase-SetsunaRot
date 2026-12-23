#!/usr/bin/env bash
set -euo pipefail

# 每日 04:30 北京时间（20:30 UTC）SQLite 在线一致性热备脚本
# 严格禁止直接 cp 活跃数据库；统一使用 sqlite3 .backup + PRAGMA integrity_check

BOT_ROOT="/opt/wa2-bot"
DATA_DIR="${BOT_ROOT}/data"
BACKUP_DIR="${BOT_ROOT}/backups"
STATE_DB="${DATA_DIR}/wa2_state.sqlite"
CONFIG_FILE="${BOT_ROOT}/plugin/config.yaml"
RETENTION_DAYS=14
STAMP="$(date -u +%Y%m%d_%H%M%S)"
TMP_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

mkdir -p "${BACKUP_DIR}"

if [[ ! -f "${STATE_DB}" ]]; then
  echo "[backup] ERROR: state db not found at ${STATE_DB}" >&2
  exit 1
fi

SNAPSHOT_DB="${TMP_DIR}/wa2_state.sqlite"

# 1. 在线一致性热备
sqlite3 "${STATE_DB}" ".backup '${SNAPSHOT_DB}'"

# 2. 完整性校验
INTEGRITY="$(sqlite3 "${SNAPSHOT_DB}" "PRAGMA integrity_check;")"
if [[ "${INTEGRITY}" != "ok" ]]; then
  echo "[backup] ERROR: integrity_check failed: ${INTEGRITY}" >&2
  exit 1
fi

# 3. 汇总日记与配置文件（不含超大只读 wa2_kb.sqlite）
STAGE_DIR="${TMP_DIR}/payload"
mkdir -p "${STAGE_DIR}"
mv "${SNAPSHOT_DB}" "${STAGE_DIR}/wa2_state.sqlite"
if [[ -d "${DATA_DIR}/diaries" ]]; then
  cp -a "${DATA_DIR}/diaries" "${STAGE_DIR}/diaries"
fi
if [[ -f "${CONFIG_FILE}" ]]; then
  cp -a "${CONFIG_FILE}" "${STAGE_DIR}/config.yaml"
fi

ARCHIVE_FILE="${BACKUP_DIR}/wa2_memory_${STAMP}.tar.gz"
tar -czf "${ARCHIVE_FILE}" -C "${STAGE_DIR}" .
chmod 0600 "${ARCHIVE_FILE}"

# 可选 OpenSSL 对称加密（若设置了 WA2_BACKUP_PASSPHRASE）
if [[ -n "${WA2_BACKUP_PASSPHRASE:-}" ]]; then
  openssl enc -aes-256-cbc -pbkdf2 -salt \
    -in "${ARCHIVE_FILE}" \
    -out "${ARCHIVE_FILE}.enc" \
    -pass env:WA2_BACKUP_PASSPHRASE
  chmod 0600 "${ARCHIVE_FILE}.enc"
  cp -f "${ARCHIVE_FILE}.enc" "${BACKUP_DIR}/wa2_memory_latest.tar.gz.enc"
  chmod 0600 "${BACKUP_DIR}/wa2_memory_latest.tar.gz.enc"
fi

# 4. 更新最新热备副本供手机网页与 Windows 拉取
cp -f "${ARCHIVE_FILE}" "${BACKUP_DIR}/wa2_memory_latest.tar.gz"
chmod 0600 "${BACKUP_DIR}/wa2_memory_latest.tar.gz"

# 5. 滚动保留 14 天
find "${BACKUP_DIR}" -maxdepth 1 -type f -name "wa2_memory_*.tar.gz*" -mtime +"${RETENTION_DAYS}" -delete

echo "[backup] OK: ${ARCHIVE_FILE} (integrity_check=ok)"
