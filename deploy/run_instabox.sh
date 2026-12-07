#!/usr/bin/env bash
# Native InstaBox runner with flock anti-overlap & guaranteed temp cleanup.
# Examples:
#   bash /data/bot-remotion/deploy/run_instabox.sh
#   bash /data/bot-remotion/deploy/run_instabox.sh --drain --max-videos 2
#   bash /data/bot-remotion/deploy/run_instabox.sh --profile cpu_preview --range 0-119 --dry-mark
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${APP_DIR}"

export TZ="${TZ:-Asia/Jakarta}"
export REMOTION_GL="${REMOTION_GL:-swangle}"
export REMOTION_TMP="${REMOTION_TMP:-${APP_DIR}/tmp}"
export PIPER_MODELS_DIR="${PIPER_MODELS_DIR:-${APP_DIR}/models/piper}"
export HF_HOME="${HF_HOME:-${APP_DIR}/models/hf}"
export PYTHONUNBUFFERED=1

if [ -d "${APP_DIR}/.venv/bin" ]; then
  export VIRTUAL_ENV="${APP_DIR}/.venv"
  export PATH="${APP_DIR}/.venv/bin:${PATH}"
fi

mkdir -p "${APP_DIR}/logs" "${APP_DIR}/tmp" "${APP_DIR}/out"
LOCK_FILE="${APP_DIR}/logs/instabox.lock"

cleanup() {
  rm -rf "${APP_DIR}/tmp"/run-* /tmp/remotion-webpack-bundle-* 2>/dev/null || true
}
trap cleanup EXIT

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "[run_instabox.sh] Render lain masih berjalan (lock: ${LOCK_FILE}). Keluar rapi."
  exit 0
fi

echo "[run_instabox.sh] Mulai $(date '+%Y-%m-%d %H:%M:%S %Z') args=($*)"
python3 "${APP_DIR}/pipeline/run_daily.py" "$@"
echo "[run_instabox.sh] Selesai $(date '+%Y-%m-%d %H:%M:%S %Z')"
