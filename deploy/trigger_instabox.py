#!/usr/bin/env python3
"""
Official on-demand trigger for InstaBox (instabox.sh) REST API (stdlib only).
Follows InstaBox's sanctioned wake -> exec -> auto-pause lifecycle:
  1. Checks machine status (GET /v1/machines/{id})
  2. Resumes machine if paused/stopped (POST /v1/machines/{id}/resume + poll /v1/operations/{op})
  3. Runs deploy/run_instabox.sh immediately (no waiting for 05:00 WIB!)
     - Default starts detached so long 3D CPU renders never hit HTTP exec timeout,
       and Telegram notifies you once done (or on error).
     - Use --status to inspect the latest log lines from an active machine.

Required environment variables (or flags):
  INSTABOX_API_KEY     : ibk_... (Profile -> API Keys on instabox.sh)
  INSTABOX_MACHINE_ID  : m_...
Optional:
  INSTABOX_APP_DIR     : default /data/bot-remotion
  INSTABOX_API_BASE    : default https://api.instabox.sh
"""
from __future__ import annotations

import argparse
import json
import os
import shlex
import sys
import time
import urllib.error
import urllib.request
import uuid


def api_request(base: str, api_key: str, method: str, path: str, body: dict | None = None, idempotent: bool = False, timeout: int = 120) -> tuple[int, dict]:
    url = f"{base.rstrip('/')}{path}"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Accept": "application/json",
    }
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if idempotent:
        headers["Idempotency-Key"] = str(uuid.uuid4())
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", "replace").strip()
        return resp.status, (json.loads(raw) if raw else {})


def extract_state(obj: dict) -> str:
    m = obj.get("machine") if isinstance(obj.get("machine"), dict) else obj
    return str(m.get("state") or m.get("status") or "").lower()


def wait_operation(base: str, api_key: str, op_id: str, max_wait: int = 180) -> None:
    deadline = time.time() + max_wait
    while time.time() < deadline:
        _, op = api_request(base, api_key, "GET", f"/v1/operations/{op_id}")
        inner = op.get("operation") if isinstance(op.get("operation"), dict) else op
        st = str(inner.get("status") or inner.get("state") or "").lower()
        print(f"[trigger_instabox] operation {op_id}: {st or 'pending'}", flush=True)
        if st in {"succeeded", "completed", "done", "ok"}:
            return
        if st in {"failed", "error", "cancelled"}:
            raise RuntimeError(f"InstaBox operation {op_id} failed: {json.dumps(inner)}")
        time.sleep(3)
    raise TimeoutError(f"Timed out waiting for InstaBox operation {op_id}")


def ensure_running(base: str, api_key: str, machine_id: str) -> None:
    _, info = api_request(base, api_key, "GET", f"/v1/machines/{machine_id}")
    state = extract_state(info)
    print(f"[trigger_instabox] machine {machine_id} current state: {state or 'unknown'}", flush=True)
    if state in {"running", "started", "ready", "active"}:
        return

    print(f"[trigger_instabox] Resuming machine {machine_id}...", flush=True)
    code, res = api_request(base, api_key, "POST", f"/v1/machines/{machine_id}/resume", body={}, idempotent=True)
    op = res.get("operation") if isinstance(res.get("operation"), dict) else res
    op_id = op.get("id") or res.get("operationId")
    if code == 202 and op_id:
        wait_operation(base, api_key, str(op_id))

    # Double check machine reports running
    for _ in range(30):
        _, chk = api_request(base, api_key, "GET", f"/v1/machines/{machine_id}")
        st = extract_state(chk)
        if st in {"running", "started", "ready", "active"}:
            print(f"[trigger_instabox] Machine is now {st}.", flush=True)
            return
        time.sleep(2)
    print("[trigger_instabox] WARN: Proceeded after resume poll; verify exec response.", file=sys.stderr)


def run_exec(base: str, api_key: str, machine_id: str, cmd: str, cwd: str, timeout_s: int = 120) -> dict:
    _, res = api_request(
        base,
        api_key,
        "POST",
        f"/v1/machines/{machine_id}/exec",
        body={"cmd": cmd, "cwd": cwd, "timeoutSeconds": timeout_s, "noHistory": True},
        idempotent=True,
        timeout=timeout_s + 30,
    )
    return res


def main() -> int:
    ap = argparse.ArgumentParser(description="Wake & trigger Bot Remotion on InstaBox via official REST API.")
    ap.add_argument("--api-key", default=os.environ.get("INSTABOX_API_KEY", "").strip())
    ap.add_argument("--machine-id", default=os.environ.get("INSTABOX_MACHINE_ID", "").strip())
    ap.add_argument("--api-base", default=os.environ.get("INSTABOX_API_BASE", "https://api.instabox.sh").strip())
    ap.add_argument("--app-dir", default=os.environ.get("INSTABOX_APP_DIR", "/data/bot-remotion").strip())
    ap.add_argument("--profile", default="", help="Override profile: cpu_preview | cpu_hd | final_2k")
    ap.add_argument("--drain", action="store_true", help="Render all pending topics back-to-back")
    ap.add_argument("--max-videos", type=int, default=0, help="Limit videos when using --drain")
    ap.add_argument("--topic-id", default="", help="Render a specific topic id")
    ap.add_argument("--range", default="", help="Optional frame range (e.g. 0-119)")
    ap.add_argument("--dry-mark", action="store_true", help="Do not update topics.json status")
    ap.add_argument("--sync", action="store_true", help="Wait for command completion inline (only for short tests)")
    ap.add_argument("--status", action="store_true", help="Show last 50 lines of instabox.log and running lock state")
    ap.add_argument("--tail-lines", type=int, default=50)
    args = ap.parse_args()

    if not args.api_key or not args.machine_id:
        print("ERROR: Set INSTABOX_API_KEY and INSTABOX_MACHINE_ID (via env or flags).", file=sys.stderr)
        return 2

    ensure_running(args.api_base, args.api_key, args.machine_id)

    log_file = f"{args.app_dir}/logs/instabox.log"
    if args.status:
        cmd = (
            f"pgrep -af 'run_daily.py|render_episode.mjs' || echo 'NO_ACTIVE_RENDER'; "
            f"echo '--- LOG TAIL ---'; "
            f"tail -n {int(args.tail_lines)} {shlex.quote(log_file)} 2>/dev/null || echo '(log belum ada)'"
        )
        res = run_exec(args.api_base, args.api_key, args.machine_id, cmd, args.app_dir, timeout_s=45)
        print(res.get("stdout") or json.dumps(res, indent=2))
        if res.get("stderr"):
            print(res["stderr"], file=sys.stderr)
        return int(res.get("exitCode", 0) or 0)

    runner_args = []
    if args.profile:
        runner_args += ["--profile", args.profile]
    if args.drain:
        runner_args.append("--drain")
    if args.max_videos > 0:
        runner_args += ["--max-videos", str(args.max_videos)]
    if args.topic_id:
        runner_args += ["--topic-id", args.topic_id]
    if args.range:
        runner_args += ["--range", args.range]
    if args.dry_mark:
        runner_args.append("--dry-mark")

    joined = " ".join(shlex.quote(a) for a in runner_args)
    run_cmd = f"bash {shlex.quote(args.app_dir + '/deploy/run_instabox.sh')} {joined}".strip()

    if args.sync:
        print(f"[trigger_instabox] Running inline: {run_cmd}", flush=True)
        res = run_exec(args.api_base, args.api_key, args.machine_id, run_cmd, args.app_dir, timeout_s=300)
        print(res.get("stdout") or "")
        if res.get("stderr"):
            print(res["stderr"], file=sys.stderr)
        return int(res.get("exitCode", 0) or 0)

    launch_cmd = (
        f"mkdir -p {shlex.quote(args.app_dir + '/logs')} && "
        f"nohup {run_cmd} >> {shlex.quote(log_file)} 2>&1 < /dev/null & "
        f"PID=$!; sleep 1; echo \"STARTED_PID=$PID\""
    )
    print(f"[trigger_instabox] Launching detached job: {run_cmd}", flush=True)
    res = run_exec(args.api_base, args.api_key, args.machine_id, launch_cmd, args.app_dir, timeout_s=45)
    print(res.get("stdout") or json.dumps(res, indent=2))
    if res.get("stderr"):
        print(res["stderr"], file=sys.stderr)
    print("[trigger_instabox] Triggered! Hasil & notifikasi akan dikirim ke Telegram saat render selesai.")
    print("[trigger_instabox] Cek progres kapan saja: python deploy/trigger_instabox.py --status")
    return int(res.get("exitCode", 0) or 0)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except urllib.error.HTTPError as err:
        print(f"[trigger_instabox] HTTP {err.code}: {err.read().decode('utf-8', 'replace')}", file=sys.stderr)
        raise SystemExit(1)
