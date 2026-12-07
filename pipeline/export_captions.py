#!/usr/bin/env python3
"""
Export SEPARATE word-synced captions (NEVER burned into the main video!).
Outputs into <out_dir>:
  - captions.srt          (always produced — lightweight, attached to Telegram)
  - captions_green.mp4    (pure #00FF00 green screen via bundled scripts/captions.py when Pillow is available)
  - captions_alpha.mov    (optional ProRes 4444 alpha when EXPORT_ALPHA=1)
  - captions.json         (chunk timings & safe-zone metadata)
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GLUE_WORDS = {
    "the", "a", "an", "of", "in", "on", "to", "for", "with", "at", "by", "from", "and", "or", "but",
    "yang", "di", "ke", "dari", "dan", "atau", "dengan", "untuk", "pada", "dalam", "agar", "karena",
}


def fmt_srt_time(sec: float) -> str:
    ms = max(0, int(round(sec * 1000)))
    h, rem = divmod(ms, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, rem = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{rem:03d}"


def chunk_words(words: list[dict], max_words: int = 3, pause_gap: float = 0.30) -> list[dict]:
    chunks: list[dict] = []
    cur: list[dict] = []

    def flush():
        nonlocal cur
        if not cur:
            return
        chunks.append({
            "text": " ".join(w["w"] for w in cur).upper(),
            "start": float(cur[0]["s"]),
            "end": float(cur[-1]["e"]),
        })
        cur = []

    for i, w in enumerate(words):
        if cur and (float(w["s"]) - float(cur[-1]["e"]) >= pause_gap):
            flush()
        cur.append(w)
        ends_punct = bool(re.search(r"[.,;:!?]$", w["w"]))
        core = re.sub(r"[^a-zA-Z0-9]", "", w["w"]).lower()
        if ends_punct:
            flush()
        elif len(cur) >= max_words:
            # Avoid ending chunk on a glue word if we can move it to the next chunk
            if len(cur) > 1 and core in GLUE_WORDS and i + 1 < len(words):
                carry = cur.pop()
                flush()
                cur = [carry]
            else:
                flush()
    flush()
    return chunks


def write_srt(chunks: list[dict], path: Path) -> None:
    lines = []
    for idx, ch in enumerate(chunks, 1):
        end = max(ch["start"] + 0.12, ch["end"] + 0.08)
        if idx < len(chunks):
            end = min(end, chunks[idx]["start"])
        lines.append(f"{idx}\n{fmt_srt_time(ch['start'])} --> {fmt_srt_time(end)}\n{ch['text']}\n")
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--words", required=True)
    ap.add_argument("--out-dir", required=True)
    ap.add_argument("--duration", type=float, required=True)
    ap.add_argument("--width", type=int, default=1080)
    ap.add_argument("--height", type=int, default=1920)
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--skip-green", action="store_true")
    args = ap.parse_args()

    words_path = Path(args.words)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    words = json.loads(words_path.read_text(encoding="utf-8"))
    chunks = chunk_words(words, max_words=3, pause_gap=0.30)
    srt_path = out_dir / "captions.srt"
    write_srt(chunks, srt_path)
    print(f"[export_captions] Wrote {srt_path} ({len(chunks)} chunks)")

    captions_script = ROOT / "scripts" / "captions.py"
    if args.skip_green or os.environ.get("EXPORT_GREEN_CAPTIONS", "1") != "1":
        print("[export_captions] Skipping green-screen clip (disabled).")
        return 0

    if not captions_script.exists():
        print("[export_captions] WARN: scripts/captions.py not found; SRT only.", file=sys.stderr)
        return 0

    cmd = [
        sys.executable,
        str(captions_script),
        str(words_path),
        str(out_dir),
        "--start", "0",
        "--dur", f"{args.duration:.4f}",
        "--fps", str(args.fps),
        "--w", str(args.width),
        "--h", str(args.height),
    ]
    if os.environ.get("EXPORT_ALPHA", "0") == "1":
        cmd.append("--alpha")
    font_path = os.environ.get("CAPTION_FONT", "").strip()
    if font_path and Path(font_path).exists():
        cmd += ["--font", font_path]

    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        print(
            f"[export_captions] WARN: green-screen caption render failed (exit {proc.returncode}); keeping SRT.\n"
            f"{proc.stderr[-600:]}",
            file=sys.stderr,
        )
        return 0

    for line in proc.stdout.splitlines():
        if "WARNING" in line or "wrote" in line.lower() or "reach" in line.lower():
            print(f"[export_captions] {line}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
