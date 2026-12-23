#!/usr/bin/env bash
set -euo pipefail

# 15 分钟一键迁机：加密打包脚本
# 要求通过环境变量 WA2_MIGRATION_PASSPHRASE 提供强口令

BOT_ROOT="/opt/wa2-bot"
DATA_DIR="${BOT_ROOT}/data"
STATE_DB="${DATA_DIR}/wa2_state.sqlite"
OAUTH_TOKEN="/root/.gemini/antigravity-cli/antigravity-oauth-token"
OUT_ENC="${1:-/opt/wa2-bot/wa2-mig.tar.gz.enc}"
OUT_SHA="${OUT_ENC}.sha256"

if [[ -z "${WA2_MIGRATION_PASSPHRASE:-}" ]]; then
  echo "[pack_migration] ERROR: please set WA2_MIGRATION_PASSPHRASE" >&2
  exit 1
fi

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

STAGE="${TMP_DIR}/mig"
mkdir -p "${STAGE}/data" "${STAGE}/tls" "${STAGE}/systemd" "${STAGE}/oauth"

# 1. 在线一致性热备 wa2_state.sqlite + integrity_check
if [[ -f "${STATE_DB}" ]]; then
  sqlite3 "${STATE_DB}" ".backup '${STAGE}/data/wa2_state.sqlite'"
  INTEGRITY="$(sqlite3 "${STAGE}/data/wa2_state.sqlite" "PRAGMA integrity_check;")"
  if [[ "${INTEGRITY}" != "ok" ]]; then
    echo "[pack_migration] ERROR: integrity_check failed: ${INTEGRITY}" >&2
    exit 1
  fi
fi

# 2. 收集日记、表情包、config.yaml、TLS 证书、systemd 单元、OAuth 凭据
if [[ -d "${DATA_DIR}/diaries" ]]; then
  cp -a "${DATA_DIR}/diaries" "${STAGE}/data/diaries"
fi
if [[ -d "${DATA_DIR}/stickers" ]]; then
  cp -a "${DATA_DIR}/stickers" "${STAGE}/data/stickers"
fi
if [[ -f "${BOT_ROOT}/plugin/config.yaml" ]]; then
  cp -a "${BOT_ROOT}/plugin/config.yaml" "${STAGE}/config.yaml"
fi
if [[ -d "${BOT_ROOT}/tls" ]]; then
  cp -a "${BOT_ROOT}/tls/." "${STAGE}/tls/"
fi
if [[ -f "/etc/systemd/system/wa2-dsh-bot.service" ]]; then
  cp -a "/etc/systemd/system/wa2-dsh-bot.service" "${STAGE}/systemd/wa2-dsh-bot.service"
elif [[ -f "${BOT_ROOT}/plugin/deploy/wa2-dsh-bot.service" ]]; then
  cp -a "${BOT_ROOT}/plugin/deploy/wa2-dsh-bot.service" "${STAGE}/systemd/wa2-dsh-bot.service"
fi
if [[ -f "${OAUTH_TOKEN}" ]]; then
  cp -a "${OAUTH_TOKEN}" "${STAGE}/oauth/antigravity-oauth-token"
fi

# 3. 打包并使用 OpenSSL AES-256-CBC + PBKDF2 加密 + 生成 SHA256
RAW_TAR="${TMP_DIR}/wa2-mig.tar.gz"
tar -czf "${RAW_TAR}" -C "${STAGE}" .
openssl enc -aes-256-cbc -pbkdf2 -salt \
  -in "${RAW_TAR}" \
  -out "${OUT_ENC}" \
  -pass env:WA2_MIGRATION_PASSPHRASE
chmod 0600 "${OUT_ENC}"
sha256sum "${OUT_ENC}" > "${OUT_SHA}"

echo "[pack_migration] OK: ${OUT_ENC} (+ ${OUT_SHA})"
