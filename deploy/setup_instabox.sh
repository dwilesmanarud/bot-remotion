#!/usr/bin/env bash
# Native (no-Docker) disk-saving installer for InstaBox (instabox.sh) Debian x86_64 microVMs.
# Keeps project, Python venv, models, temp bundles, and outputs inside persistent /data
# so the 16 GiB root disk stays free.
#
# Usage inside InstaBox terminal (place repo at /data/bot-remotion):
#   bash /data/bot-remotion/deploy/setup_instabox.sh
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${APP_DIR}"

echo "=== 1. Check InstaBox Environment ==="
echo "Dir  : ${APP_DIR}"
echo "Arch : $(uname -m)"
df -h / /data 2>/dev/null || df -h /
free -h

if [[ "${APP_DIR}" != /data/* ]] && [ -d /data ]; then
  echo "WARN: Disarankan menaruh proyek di /data/bot-remotion agar persisten & hemat root disk 16 GiB."
fi

echo "=== 2. Install System Libraries (Chromium Headless, Swangle, FFmpeg, Fonts, Python) ==="
sudo apt-get update
sudo apt-get install -y --no-install-recommends \
  ca-certificates \
  curl \
  ffmpeg \
  git \
  nano \
  tzdata \
  util-linux \
  python3 \
  python3-pip \
  python3-venv \
  libnss3 \
  libnspr4 \
  libdbus-1-3 \
  libatk1.0-0 \
  libatk-bridge2.0-0 \
  libcups2 \
  libdrm2 \
  libxkbcommon0 \
  libxcomposite1 \
  libxdamage1 \
  libxfixes3 \
  libxrandr2 \
  libgbm1 \
  libasound2t64 \
  libpango-1.0-0 \
  libcairo2 \
  libxshmfence1 \
  libx11-xcb1 \
  libgl1 \
  libgl1-mesa-dri \
  libegl1 \
  fonts-dejavu-core \
  fonts-liberation \
  fonts-noto-core || \
sudo apt-get install -y --no-install-recommends \
  ca-certificates curl ffmpeg git nano tzdata util-linux python3 python3-pip python3-venv \
  libnss3 libnspr4 libdbus-1-3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 \
  libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 \
  libpango-1.0-0 libcairo2 libxshmfence1 libx11-xcb1 libgl1 libgl1-mesa-dri libegl1 \
  fonts-dejavu-core fonts-liberation fonts-noto-core
sudo apt-get clean
sudo rm -rf /var/lib/apt/lists/*

echo "=== 3. Ensure Node.js 20 LTS ==="
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
  if [ "${NODE_MAJOR}" -ge 20 ] && [ "${NODE_MAJOR}" -le 22 ]; then
    echo "Node $(node -v) already installed."
    NEED_NODE=0
  else
    echo "Found Node $(node -v); installing Node 20 LTS for Remotion stability..."
  fi
fi
if [ "${NEED_NODE}" = "1" ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
  sudo rm -rf /var/lib/apt/lists/*
fi
node -v
npm -v

echo "=== 4. Create Persistent Python Venv in ${APP_DIR}/.venv ==="
mkdir -p "${APP_DIR}/data" "${APP_DIR}/out" "${APP_DIR}/tmp" "${APP_DIR}/logs" \
  "${APP_DIR}/models/piper" "${APP_DIR}/models/hf" "${APP_DIR}/assets/music" "${APP_DIR}/assets/sfx"

if [ ! -x "${APP_DIR}/.venv/bin/python" ]; then
  python3 -m venv "${APP_DIR}/.venv"
fi
"${APP_DIR}/.venv/bin/pip" install --no-cache-dir --upgrade pip
"${APP_DIR}/.venv/bin/pip" install --no-cache-dir -r "${APP_DIR}/requirements.txt"

echo "=== 5. Install Node Dependencies & Verify Pinned Versions ==="
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund
else
  npm install --no-audit --no-fund
fi
if [ -d node_modules/@react-three/postprocessing/node_modules/postprocessing ]; then
  echo "FATAL: Nested duplicate postprocessing detected!" >&2
  exit 1
fi
npm ls postprocessing three @react-three/postprocessing
npx remotion browser ensure

echo "=== 6. Download Indonesian Piper TTS Voice (Offline, Rp0) ==="
PIPER_DIR="${APP_DIR}/models/piper"
if [ ! -f "${PIPER_DIR}/id_ID-news_tts-medium.onnx" ]; then
  curl -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/id/id_ID/news_tts/medium/id_ID-news_tts-medium.onnx?download=true" \
    -o "${PIPER_DIR}/id_ID-news_tts-medium.onnx"
fi
if [ ! -f "${PIPER_DIR}/id_ID-news_tts-medium.onnx.json" ]; then
  curl -fsSL "https://huggingface.co/rhasspy/piper-voices/resolve/main/id/id_ID/news_tts/medium/id_ID-news_tts-medium.onnx.json?download=true" \
    -o "${PIPER_DIR}/id_ID-news_tts-medium.onnx.json"
fi

echo "=== 7. Configure .env Tuned for InstaBox (4 vCPU / 8 GiB / 20 GiB /data) ==="
if [ ! -f "${APP_DIR}/.env" ]; then
  cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
  sed -i \
    -e 's|^RENDER_PROFILE=.*|RENDER_PROFILE=cpu_hd|' \
    -e 's|^REMOTION_GL=.*|REMOTION_GL=swangle|' \
    -e 's|^# RENDER_LENS=.*|RENDER_LENS=0|' \
    -e 's|^WHISPER_MODEL=.*|WHISPER_MODEL=base|' \
    -e 's|^WHISPER_THREADS=.*|WHISPER_THREADS=3|' \
    -e 's|^RETENTION_DAYS=.*|RETENTION_DAYS=2|' \
    "${APP_DIR}/.env"
  {
    echo ""
    echo "# --- Path persisten khusus InstaBox (/data) ---"
    echo "REMOTION_TMP=${APP_DIR}/tmp"
    echo "PIPER_MODELS_DIR=${APP_DIR}/models/piper"
    echo "HF_HOME=${APP_DIR}/models/hf"
  } >> "${APP_DIR}/.env"
  echo "Created ${APP_DIR}/.env — EDIT TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID!"
fi

chmod +x "${APP_DIR}/deploy/run_instabox.sh" "${APP_DIR}/pipeline/run_daily.sh"

echo ""
echo "=== Setup Selesai ==="
echo "1. Edit .env:  nano ${APP_DIR}/.env"
echo "2. Tes cepat 4 detik (langsung jalan, tanpa tunggu jam 5):"
echo "     bash ${APP_DIR}/deploy/run_instabox.sh --profile cpu_preview --range 0-119 --dry-mark"
echo "3. Render 1 video penuh sekarang:"
echo "     bash ${APP_DIR}/deploy/run_instabox.sh"
echo "4. Render SEMUA topik pending berurutan sekarang (maks 2 per sesi agar aman batas free tier):"
echo "     bash ${APP_DIR}/deploy/run_instabox.sh --drain --max-videos 2"
