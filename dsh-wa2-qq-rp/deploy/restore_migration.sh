#!/usr/bin/env bash
set -euo pipefail

# 15 分钟一键迁机：校验、解密还原与严格文件权限设定脚本

IN_ENC="${1:-/opt/wa2-bot/wa2-mig.tar.gz.enc}"
IN_SHA="${IN_ENC}.sha256"
BOT_ROOT="/opt/wa2-bot"
OAUTH_DIR="/root/.gemini/antigravity-cli"

if [[ -z "${WA2_MIGRATION_PASSPHRASE:-}" ]]; then
  echo "[restore_migration] ERROR: please set WA2_MIGRATION_PASSPHRASE" >&2
  exit 1
fi

if [[ ! -f "${IN_ENC}" || ! -f "${IN_SHA}" ]]; then
  echo "[restore_migration] ERROR: missing ${IN_ENC} or ${IN_SHA}" >&2
  exit 1
fi

# 1. SHA256 完整性校验
sha256sum -c "${IN_SHA}"

TMP_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${TMP_DIR}"
}
trap cleanup EXIT

# 2. 解密并解包
RAW_TAR="${TMP_DIR}/wa2-mig.tar.gz"
openssl enc -d -aes-256-cbc -pbkdf2 \
  -in "${IN_ENC}" \
  -out "${RAW_TAR}" \
  -pass env:WA2_MIGRATION_PASSPHRASE

STAGE="${TMP_DIR}/mig"
mkdir -p "${STAGE}"
tar -xzf "${RAW_TAR}" -C "${STAGE}"

# 3. 还原到目标路径
mkdir -p "${BOT_ROOT}/data" "${BOT_ROOT}/tls" "${BOT_ROOT}/plugin" "${OAUTH_DIR}"

if [[ -d "${STAGE}/data" ]]; then
  cp -a "${STAGE}/data/." "${BOT_ROOT}/data/"
fi
if [[ -f "${STAGE}/config.yaml" ]]; then
  cp -a "${STAGE}/config.yaml" "${BOT_ROOT}/plugin/config.yaml"
fi
if [[ -d "${STAGE}/tls" ]]; then
  cp -a "${STAGE}/tls/." "${BOT_ROOT}/tls/"
fi
if [[ -f "${STAGE}/oauth/antigravity-oauth-token" ]]; then
  cp -a "${STAGE}/oauth/antigravity-oauth-token" "${OAUTH_DIR}/antigravity-oauth-token"
fi
if [[ -f "${STAGE}/systemd/wa2-dsh-bot.service" ]]; then
  cp -a "${STAGE}/systemd/wa2-dsh-bot.service" "/etc/systemd/system/wa2-dsh-bot.service"
fi

# 4. 强制权限加固（凭据 / tls / config.yaml / wa2_state.sqlite -> 0600；wa2_kb.sqlite -> 0444）
[[ -f "${OAUTH_DIR}/antigravity-oauth-token" ]] && chmod 0600 "${OAUTH_DIR}/antigravity-oauth-token"
[[ -f "${BOT_ROOT}/plugin/config.yaml" ]] && chmod 0600 "${BOT_ROOT}/plugin/config.yaml"
[[ -f "${BOT_ROOT}/data/wa2_state.sqlite" ]] && chmod 0600 "${BOT_ROOT}/data/wa2_state.sqlite"
if [[ -d "${BOT_ROOT}/tls" ]]; then
  find "${BOT_ROOT}/tls" -type f -exec chmod 0600 {} +
fi
if [[ -f "${BOT_ROOT}/kb/wa2_kb.sqlite" ]]; then
  chmod 0444 "${BOT_ROOT}/kb/wa2_kb.sqlite"
fi

echo "[restore_migration] OK: restored and hardened permissions."
