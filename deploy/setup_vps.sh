#!/usr/bin/env bash
# Idempotent setup script for Ubuntu/Debian Linux x86_64 VPS.
# Usage (from project root on VPS, e.g. /opt/bot-remotion):
#   sudo bash deploy/setup_vps.sh
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${APP_DIR}"

echo "=== 1. Check Architecture & RAM ==="
ARCH="$(uname -m)"
RAM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
SWAP_MB="$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)"
echo "Arch: ${ARCH} | RAM: ${RAM_MB} MB | Swap: ${SWAP_MB} MB | Dir: ${APP_DIR}"

if [ "${RAM_MB}" -le 6144 ] && [ "${SWAP_MB}" -lt 2048 ]; then
  echo "Creating 4 GB swapfile to protect headless Chromium from OOM on ${RAM_MB} MB RAM VPS..."
  fallocate -l 4G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=4096
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "=== 2. Check Timezone (Asia/Jakarta) ==="
if command -v timedatectl >/dev/null 2>&1; then
  timedatectl set-timezone Asia/Jakarta || true
fi

echo "=== 3. Check Docker & Compose ==="
if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker via official convenience script..."
  curl -fsSL https://get.docker.com | sh
fi
docker compose version

echo "=== 4. Prepare writable folders for container UID 1001 (botuser) ==="
mkdir -p data out assets/music assets/sfx models/piper models/hf logs tmp
chown -R 1001:1001 data out assets models logs tmp

if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example — PLEASE EDIT .env (TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID)!"
fi

echo "=== 5. Build Docker image (Node 20 LTS + Chrome Headless + Swangle + Piper TTS + faster-whisper) ==="
docker compose build

echo "=== 6. Smoke test command (run manually after editing .env) ==="
echo "  Quick 4-second test (540x960):"
echo "    docker compose run --rm remotion-bot --profile cpu_preview --range 0-119 --dry-mark"
echo ""
echo "  Install daily 05:00 WIB cron job:"
echo "    crontab -l 2>/dev/null; sed 's|/opt/bot-remotion|${APP_DIR}|g' deploy/crontab.example"
echo "    (paste with: crontab -e)"
echo ""
echo "  Or install systemd timer:"
echo "    sed 's|/opt/bot-remotion|${APP_DIR}|g' deploy/remotion-bot.service > /etc/systemd/system/remotion-bot.service"
echo "    cp deploy/remotion-bot.timer /etc/systemd/system/remotion-bot.timer"
echo "    systemctl daemon-reload && systemctl enable --now remotion-bot.timer"
