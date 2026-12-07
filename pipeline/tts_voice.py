#!/usr/bin/env python3
"""
Generate steady-flow narration voiceover (48 kHz mono 16/24-bit WAV) at Rp0 cost.

Engines (TTS_ENGINE env or --engine flag):
  - piper     : 100% offline/local ONNX TTS (recommended for VPS — immune to datacenter IP blocks).
                Auto-downloads official rhasspy/piper-voices ONNX model into models/piper/ if missing.
  - edge      : Microsoft Edge neural TTS via edge-tts (requires internet; free unofficial endpoint).
  - tone_test : Zero-download synthetic speech-cadence WAV for local smoke tests / CI.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import struct
import subprocess
import sys
import urllib.request
import wave
from pathlib import Path

HF_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main"
DEFAULT_PIPER_MODELS = {
    "id": ("id_ID-news_tts-medium", f"{HF_BASE}/id/id_ID/news_tts/medium"),
    "en": ("en_US-lessac-medium", f"{HF_BASE}/en/en_US/lessac/medium"),
}
DEFAULT_EDGE_VOICES = {
    "id": "id-ID-ArdiNeural",
    "en": "en-US-AndrewNeural",
}


def download_file(url: str, dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.with_suffix(dst.suffix + ".part")
    print(f"[tts_voice] Downloading {url} -> {dst.name} ...")
    req = urllib.request.Request(url, headers={"User-Agent": "bot-remotion-diorama/1.0"})
    with urllib.request.urlopen(req, timeout=180) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f)
    tmp.replace(dst)


def ensure_piper_model(lang: str, models_dir: Path) -> Path:
    custom = os.environ.get("PIPER_MODEL_PATH", "").strip()
    if custom and Path(custom).exists():
        return Path(custom)
    model_name, base_url = DEFAULT_PIPER_MODELS.get(lang, DEFAULT_PIPER_MODELS["id"])
    onnx = models_dir / f"{model_name}.onnx"
    cfg = models_dir / f"{model_name}.onnx.json"
    if not onnx.exists():
        download_file(f"{base_url}/{model_name}.onnx?download=true", onnx)
    if not cfg.exists():
        download_file(f"{base_url}/{model_name}.onnx.json?download=true", cfg)
    return onnx


def normalize_to_48k_wav(src: Path, dst: Path, tighten: bool = True) -> None:
    af = []
    if tighten:
        # Remove leading dead air and gently trim excessively long inter-sentence gaps (>0.38s)
        af.append("silenceremove=start_periods=1:start_duration=0.02:start_threshold=-45dB")
        af.append("silenceremove=stop_periods=-1:stop_duration=0.32:stop_threshold=-42dB")
    # Mild vocal high-pass + steady broadcast presence
    af.append("highpass=f=85")
    af.append("alimiter=limit=0.92")
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", str(src),
        "-af", ",".join(af),
        "-ar", "48000", "-ac", "1", "-c:a", "pcm_s24le",
        str(dst),
    ]
    subprocess.run(cmd, check=True)


def run_piper(text: str, lang: str, raw_wav: Path, models_dir: Path) -> None:
    model_path = ensure_piper_model(lang, models_dir)
    length_scale = str(os.environ.get("PIPER_LENGTH_SCALE", "0.95"))
    sentence_silence = str(os.environ.get("PIPER_SENTENCE_SILENCE", "0.14"))

    # Use `python -m piper` with universal -m / -f flags (avoids clash with Ubuntu's GNOME `piper` mouse app
    # and handles flag style changes between piper-tts 1.2 underscore flags and 1.3+ hyphen flags).
    base = [sys.executable, "-m", "piper", "-m", str(model_path), "-f", str(raw_wav)]
    candidates = [
        base + ["--length-scale", length_scale, "--sentence-silence", sentence_silence],
        base + ["--length_scale", length_scale, "--sentence_silence", sentence_silence],
        base,
    ]
    last_err = ""
    for cmd in candidates:
        proc = subprocess.run(cmd, input=text.encode("utf-8"), capture_output=True)
        if proc.returncode == 0 and raw_wav.exists() and raw_wav.stat().st_size > 44:
            return
        last_err = proc.stderr.decode("utf-8", "replace").strip()
        # Only retry alternate flag styles when CLI rejected an option name
        if "unrecognized arguments" not in last_err and "no such option" not in last_err.lower() and "unknown option" not in last_err.lower():
            break
    raise RuntimeError(f"Piper failed: {last_err or 'empty wav output'}")


def run_edge(text: str, lang: str, raw_mp3: Path, sub_json: Path) -> None:
    voice = os.environ.get("EDGE_TTS_VOICE", "").strip() or DEFAULT_EDGE_VOICES.get(lang, DEFAULT_EDGE_VOICES["id"])
    rate = os.environ.get("EDGE_TTS_RATE", "+4%")
    code = f"""
import asyncio, json, edge_tts
async def go():
    comm = edge_tts.Communicate({text!r}, voice={voice!r}, rate={rate!r}, boundary="WordBoundary")
    events = []
    with open({str(raw_mp3)!r}, "wb") as f:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] in ("WordBoundary", "SentenceBoundary"):
                events.append(chunk)
    with open({str(sub_json)!r}, "w", encoding="utf-8") as sf:
        json.dump(events, sf, ensure_ascii=False, indent=1)
asyncio.run(go())
"""
    subprocess.run([sys.executable, "-c", code], check=True)


def run_tone_test(scenes: list[dict], raw_wav: Path) -> None:
    """Fast synthetic cadence track (no downloads) for local smoke tests."""
    sr = 48000
    word_count = sum(max(1, len(s["narration"].split())) for s in scenes)
    dur = max(3.5, word_count / 3.4)
    total = int(dur * sr)
    frames = bytearray()
    for i in range(total):
        t = i / sr
        syll = math.sin(2 * math.pi * 4.2 * t)
        env = max(0.0, syll) ** 0.7 * 0.22
        if t < 0.05:
            env *= t / 0.05
        if t > dur - 0.12:
            env *= max(0.0, (dur - t) / 0.12)
        f0 = 165.0 + 24.0 * math.sin(2 * math.pi * 0.55 * t)
        val = env * (0.65 * math.sin(2 * math.pi * f0 * t) + 0.35 * math.sin(2 * math.pi * f0 * 2.0 * t))
        sample = max(-32767, min(32767, int(val * 32767)))
        frames += struct.pack("<h", sample)
    with wave.open(str(raw_wav), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(bytes(frames))


def probe_duration(path: Path) -> float:
    out = subprocess.check_output([
        "ffprobe", "-v", "error",
        "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1",
        str(path),
    ], text=True).strip()
    return float(out)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--episode", required=True)
    ap.add_argument("--out", required=True, help="Output 48kHz voice.wav")
    ap.add_argument("--engine", default=os.environ.get("TTS_ENGINE", "piper"))
    ap.add_argument("--models-dir", default=os.environ.get("PIPER_MODELS_DIR", "models/piper"))
    args = ap.parse_args()

    ep = json.loads(Path(args.episode).read_text(encoding="utf-8"))
    lang = ep.get("language", "id")
    scenes = ep.get("scenes", [])
    full_text = " ".join(s["narration"].strip() for s in scenes if s.get("narration"))

    out_wav = Path(args.out)
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    models_dir = Path(args.models_dir)
    engine = args.engine.strip().lower()

    if engine == "piper":
        raw = out_wav.with_name("voice_raw_piper.wav")
        try:
            run_piper(full_text, lang, raw, models_dir)
            normalize_to_48k_wav(raw, out_wav, tighten=True)
        except Exception as exc:
            if os.environ.get("TTS_FALLBACK_EDGE", "1") == "1":
                print(f"[tts_voice] WARN: Piper failed ({exc}); falling back to edge-tts...", file=sys.stderr)
                engine = "edge"
            else:
                raise
        finally:
            raw.unlink(missing_ok=True)

    if engine == "edge":
        raw_mp3 = out_wav.with_name("voice_raw_edge.mp3")
        sub_json = out_wav.with_name("edge_boundaries.json")
        run_edge(full_text, lang, raw_mp3, sub_json)
        normalize_to_48k_wav(raw_mp3, out_wav, tighten=True)
        raw_mp3.unlink(missing_ok=True)

    elif engine == "tone_test":
        raw = out_wav.with_name("voice_raw_tone.wav")
        run_tone_test(scenes, raw)
        normalize_to_48k_wav(raw, out_wav, tighten=False)
        raw.unlink(missing_ok=True)

    elif engine != "piper":
        raise ValueError(f"Unknown TTS engine '{engine}'. Choose: piper, edge, tone_test")

    dur = probe_duration(out_wav)
    print(f"[tts_voice] Wrote {out_wav} ({dur:.2f}s, engine={engine}, lang={lang})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
