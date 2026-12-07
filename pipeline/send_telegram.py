#!/usr/bin/env python3
"""
Send finished video summary, video (or auto-compressed <45 MB preview if master exceeds
Telegram's 50 MB Bot API limit), and captions.srt to a Telegram chat via pure stdlib HTTP.

Supports custom TELEGRAM_API_BASE (for self-hosted local Telegram Bot API up to 2 GB).
Also supports --error "message" to send instant failure alerts when a morning cron job fails.
"""
from __future__ import annotations

import argparse
import html
import json
import mimetypes
import os
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path


def api_base() -> str:
    return os.environ.get("TELEGRAM_API_BASE", "https://api.telegram.org").rstrip("/")


def post_json(token: str, method: str, payload: dict) -> dict:
    url = f"{api_base()}/bot{token}/{method}"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.loads(resp.read().decode("utf-8"))


def post_multipart(token: str, method: str, fields: dict[str, str], file_field: str, file_path: Path) -> dict:
    boundary = f"----RemotionBot{uuid.uuid4().hex}"
    body = bytearray()
    for k, v in fields.items():
        body += f"--{boundary}\r\n".encode()
        body += f'Content-Disposition: form-data; name="{k}"\r\n\r\n'.encode()
        body += f"{v}\r\n".encode("utf-8")

    ctype = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    body += f"--{boundary}\r\n".encode()
    body += f'Content-Disposition: form-data; name="{file_field}"; filename="{file_path.name}"\r\n'.encode("utf-8")
    body += f"Content-Type: {ctype}\r\n\r\n".encode()
    body += file_path.read_bytes()
    body += f"\r\n--{boundary}--\r\n".encode()

    url = f"{api_base()}/bot{token}/{method}"
    req = urllib.request.Request(
        url,
        data=bytes(body),
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=300) as resp:
        return json.loads(resp.read().decode("utf-8"))


def make_telegram_preview(master: Path, duration: float, target_mb: float = 42.0) -> Path:
    preview = master.with_name(master.stem + "_tg_preview.mp4")
    dur = max(1.0, duration)
    audio_kbps = 128
    total_kbps = int((target_mb * 8192) / dur)
    video_kbps = max(450, min(4200, total_kbps - audio_kbps))
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", str(master),
        "-vf", "scale=720:-2:flags=lanczos",
        "-c:v", "libx264", "-preset", "medium",
        "-b:v", f"{video_kbps}k", "-maxrate", f"{int(video_kbps * 1.25)}k", "-bufsize", f"{video_kbps * 2}k",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", f"{audio_kbps}k",
        "-movflags", "+faststart",
        str(preview),
    ]
    subprocess.run(cmd, check=True)
    return preview


def disk_free_gb(path: Path) -> float:
    usage = shutil.disk_usage(path)
    return round(usage.free / (1024**3), 1)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run-dir", default="")
    ap.add_argument("--video", default="")
    ap.add_argument("--error", default="", help="Send an error alert message instead of a video")
    ap.add_argument("--info", default="", help="Send a plain status message")
    args = ap.parse_args()

    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        print("[send_telegram] SKIPPED: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not configured.")
        return 0

    if args.error:
        msg = f"❌ <b>Bot Remotion Gagal</b>\n<pre>{html.escape(args.error[:3200])}</pre>"
        post_json(token, "sendMessage", {"chat_id": chat_id, "text": msg, "parse_mode": "HTML"})
        print("[send_telegram] Error alert sent.")
        return 0

    if args.info:
        post_json(token, "sendMessage", {"chat_id": chat_id, "text": args.info, "parse_mode": "HTML"})
        print("[send_telegram] Info message sent.")
        return 0

    run_dir = Path(args.run_dir)
    meta = json.loads((run_dir / "meta.json").read_text(encoding="utf-8"))
    qa = json.loads((run_dir / "qa_report.json").read_text(encoding="utf-8"))
    audio_rep_path = run_dir / "audio_report.json"
    audio_rep = json.loads(audio_rep_path.read_text(encoding="utf-8")) if audio_rep_path.exists() else {}

    master = Path(args.video) if args.video else Path(qa["output"])
    max_mb = float(os.environ.get("TELEGRAM_MAX_MB", "48"))
    size_mb = master.stat().st_size / (1024 * 1024)
    duration = float(qa.get("duration_sec", 0))

    vps_host = os.environ.get("VPS_SSH_HOST", "").strip()
    free_gb = disk_free_gb(run_dir)
    green_cap = run_dir / "captions" / "captions_green.mp4"
    srt_cap = run_dir / "captions" / "captions.srt"

    to_send = master
    is_preview = False
    tmp_preview = None
    if size_mb > max_mb:
        print(f"[send_telegram] Master is {size_mb:.1f} MB (> {max_mb} MB limit). Encoding Telegram preview...")
        tmp_preview = make_telegram_preview(master, duration, target_mb=max(10.0, max_mb - 6.0))
        to_send = tmp_preview
        is_preview = True

    caption_lines = [
        f"🎬 <b>{html.escape(meta['title'])}</b>",
        f"• Status: {'PREVIEW (master di VPS)' if is_preview else 'MASTER'} | QA: {'OK' if qa.get('ok') else 'WARN'}",
        f"• Resolusi: <code>{qa.get('width')}x{qa.get('height')}</code> @ <code>{qa.get('fps')}</code> | {duration:.1f}s",
        f"• Profil: <code>{qa.get('profile')}</code> | Render: {qa.get('render_elapsed_sec')}s | Ukuran master: {size_mb:.1f} MB",
    ]
    if audio_rep:
        caption_lines.append(
            f"• Audio: {audio_rep.get('integrated_lufs')} LUFS / {audio_rep.get('true_peak_dbtp')} dBTP "
            f"({html.escape(str(audio_rep.get('music_source', '')))})"
        )
    caption_lines.append(f"• Disk kosong VPS: {free_gb} GB")
    if green_cap.exists():
        caption_lines.append(f"• Caption green-screen: <code>{html.escape(green_cap.name)}</code> (terpisah, tidak di-burn)")

    try:
        post_multipart(
            token,
            "sendVideo",
            {
                "chat_id": chat_id,
                "caption": "\n".join(caption_lines)[:1000],
                "parse_mode": "HTML",
                "supports_streaming": "true",
                "duration": str(int(round(duration))),
            },
            "video",
            to_send,
        )
        print(f"[send_telegram] Video sent: {to_send.name} ({to_send.stat().st_size / (1024 * 1024):.1f} MB)")

        # Send upload-ready description + download hint (GitHub Actions Artifact or VPS scp)
        desc_parts = [
            f"📝 <b>Judul & Deskripsi Siap Upload</b>\n<code>{html.escape(meta['title'])}</code>\n\n{html.escape(meta.get('description', ''))}",
        ]
        gh_repo = os.environ.get("GITHUB_REPOSITORY", "").strip()
        gh_run = os.environ.get("GITHUB_RUN_ID", "").strip()
        if gh_repo and gh_run:
            run_url = f"https://github.com/{gh_repo}/actions/runs/{gh_run}"
            desc_parts.append(
                f'\n⬇️ <b>Master MP4 + Caption Green-Screen (7 hari):</b>\n<a href="{html.escape(run_url)}">Unduh dari GitHub Actions Artifacts</a>'
            )
        else:
            desc_parts.append(f"\n📁 <b>Folder di VPS:</b> <code>{html.escape(str(run_dir))}</code>")
            if vps_host:
                desc_parts.append(
                    f"⬇️ <b>Ambil master:</b>\n<code>scp -r {html.escape(vps_host)}:\"{html.escape(str(run_dir))}\" ./</code>"
                )
        post_json(token, "sendMessage", {"chat_id": chat_id, "text": "\n".join(desc_parts), "parse_mode": "HTML"})

        if srt_cap.exists():
            post_multipart(
                token,
                "sendDocument",
                {"chat_id": chat_id, "caption": f"SRT — {meta['title']}"},
                "document",
                srt_cap,
            )
    finally:
        if tmp_preview and tmp_preview.exists():
            tmp_preview.unlink(missing_ok=True)

    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")
        print(f"[send_telegram] HTTP {err.code}: {detail}", file=sys.stderr)
        raise SystemExit(1)
