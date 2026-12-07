#!/usr/bin/env python3
"""
Align spoken narration in voice.wav with SCRIPT.md -> words.json, and update
episode.json beat startSec/endSec + renderDurationSec so camera & acting lock to real speech.

Follows cartoon-3d-short lessons-summary.md:
  - faster-whisper (small/base), device="cpu", compute_type="int8"
  - vad_filter=True, explicit language, NO initial_prompt (prevents skipped opening!)
  - difflib alignment onto SCRIPT.md spelling with interpolated gaps
Falls back cleanly to syllable-weighted proportional timing if faster-whisper is unavailable.
"""
from __future__ import annotations

import argparse
import difflib
import json
import os
import re
import subprocess
import sys
from pathlib import Path


def probe_duration(wav: Path) -> float:
    out = subprocess.check_output([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(wav),
    ], text=True).strip()
    return float(out)


def norm(w: str) -> str:
    return re.sub(r"[^0-9a-z]", "", w.lower())


def parse_script_words(script_path: Path) -> list[dict]:
    words: list[dict] = []
    for line in script_path.read_text(encoding="utf-8").splitlines():
        m = re.match(r"^\|\s*(\d+)\s*\|[^|]*\|([^|]*)\|", line)
        if m:
            beat = int(m.group(1))
            for tok in m.group(2).strip().split():
                words.append({"w": tok, "beat": beat})
    return words


def align_with_whisper(wav: Path, words: list[dict], lang: str, out_raw: Path) -> tuple[list[dict], int, int]:
    if os.environ.get("HF_CACHE_DIR"):
        os.environ.setdefault("HF_HOME", os.environ["HF_CACHE_DIR"])
    from faster_whisper import WhisperModel  # type: ignore

    model_size = os.environ.get("WHISPER_MODEL", "small").strip()
    threads = int(os.environ.get("WHISPER_THREADS", "2"))
    model = WhisperModel(model_size, device="cpu", compute_type="int8", cpu_threads=threads)
    segs, _ = model.transcribe(
        str(wav),
        language=lang,
        word_timestamps=True,
        vad_filter=True,
        condition_on_previous_text=False,
    )
    rec = [
        {"w": x.word.strip(), "s": round(float(x.start), 3), "e": round(float(x.end), 3)}
        for s in segs
        for x in (s.words or [])
        if x.word.strip()
    ]
    out_raw.write_text(json.dumps(rec, ensure_ascii=False, indent=1), encoding="utf-8")
    if not rec:
        raise RuntimeError("faster-whisper returned 0 words")

    sm = difflib.SequenceMatcher(a=[norm(w["w"]) for w in words], b=[norm(r["w"]) for r in rec], autojunk=False)
    for i, j, n in sm.get_matching_blocks():
        for k in range(n):
            words[i + k]["s"] = rec[j + k]["s"]
            words[i + k]["e"] = rec[j + k]["e"]

    hit = sum("s" in w for w in words)
    if hit < max(2, int(len(words) * 0.25)):
        raise RuntimeError(f"Low alignment ratio ({hit}/{len(words)}); falling back to proportional timing")

    # Interpolate unaligned spans evenly between aligned neighbours
    dur = probe_duration(wav)
    i = 0
    while i < len(words):
        if "s" in words[i]:
            i += 1
            continue
        j = i
        while j < len(words) and "s" not in words[j]:
            j += 1
        t0 = words[i - 1]["e"] if i > 0 else 0.0
        t1 = words[j]["s"] if j < len(words) else max(rec[-1]["e"], dur - 0.05)
        span = max(0.05 * (j - i), t1 - t0)
        step = span / (j - i)
        for k in range(i, j):
            words[k]["s"] = round(t0 + (k - i) * step, 3)
            words[k]["e"] = round(t0 + (k - i + 1) * step, 3)
            words[k]["guess"] = True
        i = j

    return words, hit, len(rec)


def proportional_timings(words: list[dict], total_dur: float) -> list[dict]:
    weights = []
    for w in words:
        core = re.sub(r"[^a-zA-Z0-9]", "", w["w"])
        wt = max(2.0, float(len(core)))
        if w["w"].endswith((".", "!", "?")):
            wt += 3.2
        elif w["w"].endswith((",", ";", ":")):
            wt += 1.6
        weights.append(wt)
    usable = max(0.5, total_dur - 0.16)
    s_wt = sum(weights) or 1.0
    cur = 0.06
    for w, wt in zip(words, weights):
        seg = usable * (wt / s_wt)
        pause = 0.09 if w["w"].endswith((".", "!", "?")) else (0.04 if w["w"].endswith(",") else 0.015)
        end = cur + max(0.06, seg - pause)
        w["s"] = round(cur, 3)
        w["e"] = round(min(total_dur - 0.02, end), 3)
        w["guess"] = True
        cur += seg
    return words


def sync_episode(episode_path: Path, words: list[dict], voice_dur: float) -> None:
    ep = json.loads(episode_path.read_text(encoding="utf-8"))
    tail_pad = 0.45
    total_dur = round(max(voice_dur, words[-1]["e"] if words else voice_dur) + tail_pad, 3)
    ep["words"] = words
    ep["renderDurationSec"] = total_dur

    scenes = ep.get("scenes", [])
    by_beat: dict[int, list[dict]] = {}
    for w in words:
        by_beat.setdefault(int(w["beat"]), []).append(w)

    for idx, sc in enumerate(scenes):
        bw = by_beat.get(int(sc["beat"]), [])
        if idx == 0:
            sc["startSec"] = 0.0
        elif bw:
            sc["startSec"] = round(max(0.0, bw[0]["s"] - 0.06), 3)
        else:
            sc["startSec"] = round((idx / max(1, len(scenes))) * total_dur, 3)

    for idx, sc in enumerate(scenes):
        if idx < len(scenes) - 1:
            nxt = scenes[idx + 1]["startSec"]
            sc["endSec"] = round(max(sc["startSec"] + 0.5, nxt), 3)
            scenes[idx + 1]["startSec"] = sc["endSec"]
        else:
            sc["endSec"] = total_dur

    episode_path.write_text(json.dumps(ep, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--wav", required=True)
    ap.add_argument("--script", required=True)
    ap.add_argument("--episode", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--lang", default="id")
    ap.add_argument("--no-whisper", action="store_true")
    args = ap.parse_args()

    wav = Path(args.wav)
    script = Path(args.script)
    episode = Path(args.episode)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)

    words = parse_script_words(script)
    if not words:
        raise RuntimeError(f"No narration words parsed from {script}")

    dur = probe_duration(wav)
    mode = "estimated"
    if not args.no_whisper and os.environ.get("SKIP_WHISPER", "0") != "1":
        try:
            words, hit, rec_n = align_with_whisper(wav, [dict(w) for w in words], args.lang, out.with_name("words_raw.json"))
            mode = f"faster-whisper ({hit}/{len(words)} aligned, {rec_n} rec)"
        except Exception as exc:
            print(f"[align_words] WARN: whisper alignment skipped ({exc}); using proportional timing.", file=sys.stderr)
            words = proportional_timings([dict(w) for w in words], dur)
    else:
        words = proportional_timings([dict(w) for w in words], dur)

    out.write_text(json.dumps(words, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    sync_episode(episode, words, dur)
    print(f"[align_words] Wrote {out} ({len(words)} words, voice={dur:.2f}s, mode={mode})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
