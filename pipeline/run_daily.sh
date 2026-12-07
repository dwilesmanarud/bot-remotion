#!/usr/bin/env bash
set -euo pipefail

cd /app

LOCK_FILE="/app/logs/daily.lock"
mkdir -p /app/logs /app/tmp /app/out /app/models/piper /app/models/hf

# Seed mounted /app/models/piper from image cache on first run without overwriting user models
if [ -d /opt/models-cache/piper ]; then
  for f in /opt/models-cache/piper/*; do
    [ -e "$f" ] || continue
    base="$(basename "$f")"
    [ -e "/app/models/piper/$base" ] || cp "$f" "/app/models/piper/$base"
  done
fi

cleanup() {
  rm -rf /app/tmp/run-* /tmp/remotion-webpack-bundle-* 2>/dev/null || true
}
trap cleanup EXIT

exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "[run_daily.sh] Another render job is still running (lock: ${LOCK_FILE}). Exiting."
  exit 0
fi

echo "[run_daily.sh] Starting daily job at $(date '+%Y-%m-%d %H:%M:%S %Z')"
python3 /app/pipeline/run_daily.py "$@"
echo "[run_daily.sh] Finished at $(date '+%Y-%m-%d %H:%M:%S %Z')"
