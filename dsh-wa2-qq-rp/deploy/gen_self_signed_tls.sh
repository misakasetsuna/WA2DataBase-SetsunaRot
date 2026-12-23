#!/usr/bin/env bash
set -euo pipefail

# 一键生成独立高位端口（33180 / 33181）使用的自签 TLS 证书（不触碰 443 端口）

TLS_DIR="${1:-/opt/wa2-bot/tls}"
CN="${2:-wa2-bot.local}"
DAYS="${3:-3650}"

mkdir -p "${TLS_DIR}"
openssl req -x509 -newkey rsa:2048 -nodes \
  -keyout "${TLS_DIR}/server.key" \
  -out "${TLS_DIR}/server.crt" \
  -days "${DAYS}" \
  -subj "/CN=${CN}"

chmod 0600 "${TLS_DIR}/server.key" "${TLS_DIR}/server.crt"
echo "[tls] OK: generated ${TLS_DIR}/server.crt and ${TLS_DIR}/server.key (0600)"
