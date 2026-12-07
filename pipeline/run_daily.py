#!/usr/bin/env python3
"""
End-to-end daily orchestrator for Bot Remotion 3D Diorama (cross-platform: Linux VPS + Windows local).

Steps:
  1. generate_episode.py  -> pick pending topic from data/topics.json -> episode.json + SCRIPT.md + sources.md + meta.json
  2. tts_voice.py         -> generate voice.wav (Piper offline default / edge-tts / tone_test)
  3. align_words.py       -> align voice to SCRIPT.md via faster-whisper -> words.json + synced episode.json
  4. mix_audio.py         -> voice + procedural/CC0 music + SFX -> -15 LUFS mix.wav + stems/
  5. render_episode.mjs   -> Remotion + three.js (gl=swangle on Linux) -> <Upload Title>.mp4 + contact_sheet.png + qa_report.json
  6. export_captions.py   -> separate captions.srt + captions_green.mp4 (+ optional alpha .mov)
  7. send_telegram.py     -> send video (or <48 MB preview) + upload metadata + SRT
  8. Mark topic status in data/topics.json + prune old runs older than RETENTION_DAYS
"""
from __future__ import annotations

import argparse
import collections
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        os.environ.setdefault(k, v)


TOKEN_RE = re.compile(r"\b\d{8,}:[A-Za-z0-9_-]{20,}\b")


def redact_secrets(text: str) -> str:
    return TOKEN_RE.sub("<REDACTED>", text)


def run_step(name: str, cmd: list[str]) -> None:
    print(f"\n========== [{name}] ==========", flush=True)
    print("$ " + " ".join(cmd), flush=True)
    t0 = time.time()
    tail: collections.deque[str] = collections.deque(maxlen=25)
    proc = subprocess.Popen(
        cmd,
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )
    assert proc.stdout is not None
    for line in proc.stdout:
        sys.stdout.write(line)
        sys.stdout.flush()
        tail.append(line.rstrip())
    rc = proc.wait()
    if rc != 0:
        snippet = redact_secrets("\n".join(tail))
        detail = f"\n\n{snippet}" if snippet else ""
        raise RuntimeError(f"Step '{name}' failed with exit code {rc}{detail}")
    print(f"---------- [{name}] OK in {time.time() - t0:.1f}s ----------", flush=True)


def set_topic_status(topics_path: Path, topic_id: str, status: str, run_name: str = "") -> None:
    data = json.loads(topics_path.read_text(encoding="utf-8"))
    for it in data.get("items", []):
        if it.get("id") == topic_id:
            it["status"] = status
            it["last_run"] = dt.datetime.now().isoformat(timespec="seconds")
            if run_name:
                it["last_output_dir"] = run_name
            break
    topics_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def prune_old_outputs(out_root: Path, retention_days: int) -> None:
    if retention_days <= 0 or not out_root.exists():
        return
    cutoff = time.time() - retention_days * 86400
    for child in out_root.iterdir():
        if not child.is_dir():
            continue
        if child.stat().st_mtime < cutoff:
            print(f"[cleanup] Removing expired run dir: {child.name}")
            shutil.rmtree(child, ignore_errors=True)


def main() -> int:
    load_dotenv(ROOT / ".env")

    ap = argparse.ArgumentParser()
    ap.add_argument("--topics", default="data/topics.json")
    ap.add_argument("--topic-id", default="", help="Render a specific topic id")
    ap.add_argument("--topic", default="", help="Custom topic text (requires GEMINI_API_KEY / LLM_API_KEY)")
    ap.add_argument("--lang", default="", help="Override language (id or en) for custom/auto topics")
    ap.add_argument("--auto-topic", action="store_true", help="Let LLM invent a fresh topic when queue is empty")
    ap.add_argument("--force-llm", action="store_true", help="Force LLM script generation even for prebuilt topics")
    ap.add_argument("--profile", default=os.environ.get("RENDER_PROFILE", "cpu_hd"))
    ap.add_argument("--tts", default=os.environ.get("TTS_ENGINE", "piper"))
    ap.add_argument("--range", default="", help="Optional frame range for quick test (e.g. 0-119)")
    ap.add_argument("--stills", action="store_true", help="Also export per-scene stills + contact sheet")
    ap.add_argument("--only-stills", action="store_true", help="Stop after rendering stills")
    ap.add_argument("--no-whisper", action="store_true")
    ap.add_argument("--skip-green", action="store_true")
    ap.add_argument("--skip-telegram", action="store_true")
    ap.add_argument("--dry-mark", action="store_true", help="Do not update status inside topics.json")
    ap.add_argument("--drain", action="store_true", help="Process all pending topics back-to-back until queue is empty")
    ap.add_argument("--max-videos", type=int, default=0, help="Max videos to render in --drain mode (0 = unlimited)")
    args = ap.parse_args()

    py = sys.executable
    out_root = ROOT / "out"
    topics_path = ROOT / args.topics

    if not args.drain:
        rc = run_once(args, py, topics_path, out_root, notify_empty=True)
        return 0 if rc in (0, 2) else rc

    if args.dry_mark:
        print("[run_daily] WARN: --drain with --dry-mark caps execution to 1 video to avoid an infinite loop.")
        rc = run_once(args, py, topics_path, out_root, notify_empty=True)
        return 0 if rc in (0, 2) else rc

    auto_active = args.auto_topic or os.environ.get("AUTO_TOPIC", "0") == "1"
    max_videos = args.max_videos if args.max_videos > 0 else (3 if auto_active else 0)
    rendered = 0
    while True:
        if max_videos > 0 and rendered >= max_videos:
            print(f"[run_daily] Reached max_videos={max_videos}. Stopping cleanly.")
            return 0
        rc = run_once(args, py, topics_path, out_root, notify_empty=(rendered == 0))
        if rc == 2:
            print(f"[run_daily] Queue drained cleanly ({rendered} video(s) rendered).")
            return 0
        if rc != 0:
            return rc
        rendered += 1
        if args.topic_id or args.topic:
            return 0


def run_once(args: argparse.Namespace, py: str, topics_path: Path, out_root: Path, notify_empty: bool = True) -> int:
    stamp = dt.datetime.now().strftime("%Y%m%d_%H%M%S")
    run_dir = out_root / f"run_{stamp}"
    run_dir.mkdir(parents=True, exist_ok=True)
    topic_id = ""

    try:
        # 1. Pick & validate episode
        gen_cmd = [py, "pipeline/generate_episode.py", "--topics", str(topics_path), "--run-dir", str(run_dir)]
        if args.topic_id:
            gen_cmd += ["--topic-id", args.topic_id]
        if args.topic:
            gen_cmd += ["--topic", args.topic]
        if args.lang:
            gen_cmd += ["--lang", args.lang]
        if args.auto_topic:
            gen_cmd.append("--auto-topic")
        if args.force_llm:
            gen_cmd.append("--force-llm")
        if args.dry_mark:
            gen_cmd.append("--dry-mark")
        proc = subprocess.run(gen_cmd, cwd=str(ROOT))
        if proc.returncode == 2:
            print("[run_daily] Queue empty (no pending topics). Exiting cleanly.")
            shutil.rmtree(run_dir, ignore_errors=True)
            if notify_empty and not args.skip_telegram:
                subprocess.run([
                    py, "pipeline/send_telegram.py",
                    "--info", "ℹ️ <b>Bot Remotion:</b> Antrean topik di <code>data/topics.json</code> kosong. Tambahkan topik baru atau aktifkan <code>RECYCLE_TOPICS=1</code>.",
                ], cwd=str(ROOT))
            return 2
        if proc.returncode != 0:
            raise RuntimeError(f"generate_episode.py exited with {proc.returncode}")

        meta = json.loads((run_dir / "meta.json").read_text(encoding="utf-8"))
        topic_id = meta["topic_id"]

        # 2. Voiceover TTS (Rp0)
        voice_wav = run_dir / "voice.wav"
        run_step("TTS Voiceover", [
            py, "pipeline/tts_voice.py",
            "--episode", str(run_dir / "episode.json"),
            "--out", str(voice_wav),
            "--engine", args.tts,
        ])

        # 3. Word alignment + lock beat timestamps in episode.json
        words_json = run_dir / "words.json"
        align_cmd = [
            py, "pipeline/align_words.py",
            "--wav", str(voice_wav),
            "--script", str(run_dir / "SCRIPT.md"),
            "--episode", str(run_dir / "episode.json"),
            "--out", str(words_json),
            "--lang", meta["language"],
        ]
        if args.no_whisper:
            align_cmd.append("--no-whisper")
        run_step("Align Words", align_cmd)

        # 4. Audio mix (-15 LUFS, voice + procedural/CC0 music + SFX)
        mix_wav = run_dir / "mix.wav"
        run_step("Audio Mix", [
            py, "pipeline/mix_audio.py",
            "--voice", str(voice_wav),
            "--episode", str(run_dir / "episode.json"),
            "--out", str(mix_wav),
            "--stems-dir", str(run_dir / "stems"),
            "--music-dir", str(ROOT / "assets" / "music"),
        ])

        # 5. Render 3D Diorama video with Remotion + three.js
        final_mp4 = run_dir / meta["filename"]
        render_cmd = [
            "node", "pipeline/render_episode.mjs",
            "--episode", str(run_dir / "episode.json"),
            "--mix", str(mix_wav),
            "--out", str(final_mp4),
            "--profile", args.profile,
        ]
        if args.range:
            render_cmd += ["--range", args.range]
        if args.stills or args.only_stills or os.environ.get("EXPORT_STILLS", "1") == "1":
            render_cmd += ["--stills", str(run_dir / "stills")]
        if args.only_stills:
            render_cmd.append("--only-stills")
        run_step("Remotion 3D Render", render_cmd)

        if args.only_stills:
            if topic_id and not args.dry_mark:
                set_topic_status(topics_path, topic_id, "pending")
            print(f"\n[run_daily] Stills ready in: {run_dir / 'stills'}")
            return 0

        # 6. Export SEPARATE captions (SRT + green screen clip; never burned into main video)
        qa = json.loads((run_dir / "qa_report.json").read_text(encoding="utf-8"))
        cap_cmd = [
            py, "pipeline/export_captions.py",
            "--words", str(words_json),
            "--out-dir", str(run_dir / "captions"),
            "--duration", str(qa["duration_sec"]),
            "--width", str(qa["width"]),
            "--height", str(qa["height"]),
            "--fps", "30",
        ]
        if args.skip_green:
            cap_cmd.append("--skip-green")
        run_step("Export Captions", cap_cmd)

        # 7. Deliver to Telegram Bot
        if not args.skip_telegram:
            run_step("Telegram Delivery", [
                py, "pipeline/send_telegram.py",
                "--run-dir", str(run_dir),
                "--video", str(final_mp4),
            ])

        # 8. Mark done & prune expired runs
        if topic_id and not args.dry_mark:
            set_topic_status(topics_path, topic_id, "done", run_dir.name)
        prune_old_outputs(out_root, int(os.environ.get("RETENTION_DAYS", "7")))

        print(f"\n✅ [run_daily] Completed: {final_mp4}")
        return 0

    except Exception as exc:
        print(f"\n❌ [run_daily] FAILED: {exc}", file=sys.stderr)
        if topic_id and not args.dry_mark:
            try:
                set_topic_status(topics_path, topic_id, "failed", run_dir.name)
            except Exception:
                pass
        if not args.skip_telegram:
            subprocess.run([py, "pipeline/send_telegram.py", "--error", str(exc)], cwd=str(ROOT))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
