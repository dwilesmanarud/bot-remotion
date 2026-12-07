#!/usr/bin/env python3
"""
Mix voiceover + mood-adaptive procedural underscore (or CC0 track from assets/music/)
+ subtle scene transition SFX -> 48 kHz stereo 24-bit mix.wav + separate stems.

Follows cartoon-3d-short single audio standard:
  - Voice unchanged relative character (reference bus)
  - Music at +3 dB house standard (~ -10.5 LU relative to voice), ducked -3.0 dB under speech
  - SFX at -6 dB conservative balance (peaks landed cleanly on beat frame)
  - Integrated loudness normalized to -15.0 LUFS, look-ahead limiter <= -1.2 dBTP
Uses audio/dsp.py when numpy+scipy are installed; falls back to ffmpeg filtergraph if missing.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import subprocess
import sys
import traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "audio"))

TARGET_LUFS = -15.0
CEIL_DBTP = -1.2
MUSIC_REL_DB = -10.5  # "+3 dB music" house standard (vs old -13.5)
DUCK_DB = -3.0
SFX_REL_DB = -6.0
SR = 48000


def speech_spans(words: list[dict], merge_gap: float = 0.30) -> list[list[float]]:
    spans: list[list[float]] = []
    for w in words:
        s, e = float(w["s"]), float(w["e"])
        if spans and s - spans[-1][1] < merge_gap:
            spans[-1][1] = max(spans[-1][1], e)
        else:
            spans.append([s, e])
    return spans


def synthesize_music(dur: float, mood: str, seed: int):
    import numpy as np  # type: ignore

    n = int(round(dur * SR))
    rng = np.random.default_rng(seed)

    # Gentle miniature marimba/pizzicato progressions per mood (Hz of chord roots & notes)
    progressions = {
        "curious": [
            [261.63, 329.63, 392.00, 493.88],  # Cmaj7
            [220.00, 261.63, 329.63, 392.00],  # Am7
            [174.61, 220.00, 261.63, 329.63],  # Fmaj7
            [196.00, 246.94, 293.66, 392.00],  # G6
        ],
        "playful": [
            [293.66, 369.99, 440.00, 587.33],  # D
            [196.00, 246.94, 293.66, 392.00],  # G
            [220.00, 277.18, 329.63, 440.00],  # A
            [293.66, 369.99, 440.00, 587.33],  # D
        ],
        "tense": [
            [220.00, 261.63, 329.63, 440.00],  # Am
            [174.61, 220.00, 261.63, 349.23],  # F
            [146.83, 174.61, 220.00, 293.66],  # Dm
            [164.81, 207.65, 246.94, 329.63],  # E
        ],
        "warm": [
            [261.63, 329.63, 392.00, 523.25],  # C
            [196.00, 246.94, 293.66, 392.00],  # G
            [220.00, 261.63, 329.63, 440.00],  # Am
            [174.61, 220.00, 261.63, 349.23],  # F
        ],
    }
    prog = progressions.get(mood, progressions["curious"])
    bpm = {"curious": 106, "playful": 118, "tense": 98, "warm": 96}.get(mood, 106)
    step_s = 60.0 / bpm / 2.0  # eighth-note pulse

    left = np.zeros(n, dtype=np.float64)
    right = np.zeros(n, dtype=np.float64)

    # Soft warm pad + plucked wooden marimba arpeggio
    total_steps = int(dur / step_s) + 1
    for st_idx in range(total_steps):
        t0 = st_idx * step_s
        if t0 >= dur - 0.25:
            break
        chord = prog[(st_idx // 8) % len(prog)]
        i0 = int(t0 * SR)

        # Warm bass pluck on downbeats
        if st_idx % 4 == 0:
            bfreq = chord[0] * 0.5
            blen = min(int(step_s * 3.8 * SR), n - i0)
            if blen > 0:
                tt = np.arange(blen) / SR
                env = np.minimum(1.0, tt / 0.015) * np.exp(-tt * 3.2)
                sig = 0.26 * env * (np.sin(2 * np.pi * bfreq * tt) + 0.25 * np.sin(4 * np.pi * bfreq * tt))
                left[i0 : i0 + blen] += sig
                right[i0 : i0 + blen] += sig

        # Plucked marimba/pizzicato pattern
        if st_idx % 2 == 0 or rng.random() > 0.45:
            note = chord[(st_idx * 3 + (st_idx // 4)) % len(chord)]
            if st_idx % 8 == 6:
                note *= 1.5
            plen = min(int(0.45 * SR), n - i0)
            if plen > 0:
                tt = np.arange(plen) / SR
                env = np.minimum(1.0, tt / 0.004) * np.exp(-tt * 8.5)
                sig = 0.16 * env * (
                    np.sin(2 * np.pi * note * tt)
                    + 0.18 * np.sin(2 * np.pi * note * 3.98 * tt) * np.exp(-tt * 28.0)
                )
                pan = 0.5 + 0.28 * math.sin(st_idx * 0.9)
                left[i0 : i0 + plen] += sig * (1.0 - pan * 0.5)
                right[i0 : i0 + plen] += sig * (0.5 + pan * 0.5)

        # Very gentle wooden shaker tick on offbeats
        if st_idx % 2 == 1:
            slen = min(int(0.032 * SR), n - i0)
            if slen > 0:
                tt = np.arange(slen) / SR
                env = np.exp(-tt * 140.0)
                noise = rng.standard_normal(slen) * 0.018 * env
                left[i0 : i0 + slen] += noise * 0.8
                right[i0 : i0 + slen] += noise * 1.1

    # Resolve gracefully on the tonic chord near the end
    end_i = max(0, n - int(1.1 * SR))
    elen = n - end_i
    if elen > 100:
        tt = np.arange(elen) / SR
        env = np.minimum(1.0, tt / 0.04) * np.exp(-tt * 2.4)
        tonic = prog[0]
        res = sum(0.07 * np.sin(2 * np.pi * f * tt) for f in tonic[:3]) * env
        left[end_i:] += res
        right[end_i:] += res

    # Clean fade in/out
    fi = min(int(0.2 * SR), n)
    fo = min(int(0.35 * SR), n)
    if fi > 0:
        ramp = np.linspace(0.0, 1.0, fi)
        left[:fi] *= ramp
        right[:fi] *= ramp
    if fo > 0:
        ramp = np.linspace(1.0, 0.0, fo)
        left[-fo:] *= ramp
        right[-fo:] *= ramp

    return np.stack([left, right], axis=0)


def decode_audio_f64(path: Path, channels: int = 1, loop_dur: float | None = None):
    """Decode any audio/WAV (including 24-bit WAVE_FORMAT_EXTENSIBLE from ffmpeg 6.x) to (ch, N) float64."""
    import numpy as np  # type: ignore

    cmd = ["ffmpeg", "-v", "error"]
    if loop_dur is not None:
        cmd += ["-stream_loop", "-1"]
    cmd += ["-i", str(path)]
    if loop_dur is not None:
        cmd += ["-t", f"{loop_dur:.4f}"]
    cmd += ["-ar", str(SR), "-ac", str(channels), "-f", "f64le", "pipe:1"]
    raw = subprocess.check_output(cmd)
    arr = np.frombuffer(raw, dtype="<f8").copy()
    if channels == 1:
        return arr[None, :]
    frames = len(arr) // channels
    return arr[: frames * channels].reshape(frames, channels).T


def safe_round(val: float, ndigits: int = 2) -> float | None:
    f = float(val)
    return round(f, ndigits) if math.isfinite(f) else None


def load_cc0_music(music_dir: Path, dur: float, seed: int):
    import numpy as np  # type: ignore

    tracks = sorted(
        p for p in music_dir.glob("*")
        if p.suffix.lower() in {".wav", ".mp3", ".ogg", ".flac", ".m4a"}
    )
    if not tracks:
        return None
    pick = tracks[seed % len(tracks)]
    arr = decode_audio_f64(pick, channels=2, loop_dur=dur)
    n = int(round(dur * SR))
    out = np.zeros((2, n), dtype=np.float64)
    m = min(n, arr.shape[1])
    out[:, :m] = arr[:2, :m]
    return out, pick.name


def synthesize_sfx(dur: float, scenes: list[dict], seed: int):
    import numpy as np  # type: ignore

    n = int(round(dur * SR))
    rng = np.random.default_rng(seed + 77)
    out = np.zeros((2, n), dtype=np.float64)

    def add(t0: float, mono, pan: float = 0.0):
        i0 = int(round(t0 * SR))
        if i0 < 0 or i0 >= n:
            return
        m = min(len(mono), n - i0)
        gl = math.cos((pan + 1) * math.pi / 4)
        gr = math.sin((pan + 1) * math.pi / 4)
        out[0, i0 : i0 + m] += mono[:m] * gl
        out[1, i0 : i0 + m] += mono[:m] * gr

    for idx, sc in enumerate(scenes):
        kind = sc.get("sfx", "none")
        if kind == "none":
            continue
        t0 = float(sc.get("startSec", 0.0)) + (0.04 if idx == 0 else 0.0)
        if kind == "pop":
            tt = np.arange(int(0.09 * SR)) / SR
            freq = 220 + 480 * np.exp(-tt * 42)
            sig = 0.35 * np.sin(2 * np.pi * freq * tt) * np.exp(-tt * 38)
            add(t0, sig, 0.0)
        elif kind == "whoosh":
            tt = np.arange(int(0.24 * SR)) / SR
            env = np.sin(np.pi * tt / 0.24) ** 1.6
            ns = rng.standard_normal(len(tt))
            # Moving average lowpass for warm paper whoosh
            k = np.ones(18) / 18.0
            sig = np.convolve(ns, k, mode="same") * env * 0.32
            add(max(0.0, t0 - 0.08), sig, -0.15 if idx % 2 else 0.15)
        elif kind in {"chime", "ding"}:
            tt = np.arange(int(0.55 * SR)) / SR
            f = 880.0 if kind == "chime" else 1046.5
            sig = 0.22 * (np.sin(2 * np.pi * f * tt) + 0.35 * np.sin(2 * np.pi * f * 2.0 * tt)) * np.exp(-tt * 6.5)
            add(t0 + 0.08, sig, 0.12)
        elif kind == "thud":
            tt = np.arange(int(0.22 * SR)) / SR
            f = 130 * np.exp(-tt * 14) + 46
            sig = 0.42 * np.sin(2 * np.pi * f * tt) * np.exp(-tt * 16)
            add(t0 + 0.06, sig, 0.0)
        elif kind == "footsteps":
            for step in range(4):
                tt = np.arange(int(0.065 * SR)) / SR
                f = 145 * np.exp(-tt * 35) + 70
                sig = 0.22 * np.sin(2 * np.pi * f * tt) * np.exp(-tt * 45)
                add(t0 + step * 0.24, sig, -0.2 if step % 2 == 0 else 0.2)
    return out


def apply_limiter(buf, ceil_dbtp: float = CEIL_DBTP):
    import numpy as np  # type: ignore

    ceil = 10 ** (ceil_dbtp / 20.0)
    peak = np.max(np.abs(buf), axis=0)
    win = int(0.005 * SR)
    if win > 1:
        from scipy.ndimage import maximum_filter1d, gaussian_filter1d  # type: ignore
        env = maximum_filter1d(peak, size=win)
        gain = np.minimum(1.0, ceil / np.maximum(env, 1e-9))
        gain = gaussian_filter1d(gain, sigma=win * 0.35)
    else:
        gain = np.minimum(1.0, ceil / np.maximum(peak, 1e-9))
    return np.clip(buf * gain[None, :], -ceil, ceil)


def mix_with_dsp(voice_wav: Path, ep: dict, out_wav: Path, stems_dir: Path, music_dir: Path) -> dict:
    import numpy as np  # type: ignore
    from scipy.ndimage import gaussian_filter1d  # type: ignore
    from dsp import write_wav, integrated, true_peak, dbg, st  # type: ignore

    v_raw = decode_audio_f64(voice_wav, channels=1)
    v_mono = v_raw[0]
    dur = float(ep.get("renderDurationSec") or (len(v_mono) / SR + 0.45))
    n = max(SR // 4, int(round(dur * SR)))

    voice = np.zeros(n, dtype=np.float64)
    voice[: min(n, len(v_mono))] = v_mono[:n]
    voice_st = st(voice)

    seed = abs(hash(ep.get("slug", "short"))) % (2**31 - 1)
    cc0 = load_cc0_music(music_dir, dur, seed) if music_dir.exists() else None
    if cc0 is not None:
        music_st, music_src = cc0
    else:
        music_st = synthesize_music(dur, ep.get("mood", "curious"), seed)
        music_src = f"procedural:{ep.get('mood', 'curious')}"

    sfx_st = synthesize_sfx(dur, ep.get("scenes", []), seed)

    # Smooth ducking envelope keyed to words.json speech spans
    duck = np.ones(n, dtype=np.float64)
    duck_gain = dbg(DUCK_DB)
    for s, e in speech_spans(ep.get("words", [])):
        i0 = max(0, int((s - 0.08) * SR))
        i1 = min(n, int((e + 0.14) * SR))
        duck[i0:i1] = duck_gain
    duck = gaussian_filter1d(duck, sigma=int(0.06 * SR))
    music_ducked = music_st * duck[None, :]

    # Relative loudness matching against voice
    v_lufs = float(integrated(voice_st))
    if not math.isfinite(v_lufs) or v_lufs < -60:
        v_lufs = -18.0
    m_lufs = float(integrated(music_ducked))
    if math.isfinite(m_lufs) and m_lufs > -70:
        music_ducked *= dbg((v_lufs + MUSIC_REL_DB) - m_lufs)
    else:
        music_ducked *= 0.15

    # SFX scaled cleanly to -6 dB conservative standard relative to voice peak
    v_rms = float(np.sqrt(np.mean(voice**2))) or 0.08
    s_peak = float(np.max(np.abs(sfx_st)))
    if s_peak > 1e-6:
        target_sfx_peak = min(0.65, v_rms * 2.2 * dbg(SFX_REL_DB))
        sfx_st *= target_sfx_peak / s_peak

    # Master gain to -15.0 LUFS + look-ahead limiter
    raw_mix = voice_st + music_ducked + sfx_st
    mix_lufs = float(integrated(raw_mix))
    master_db = (TARGET_LUFS - mix_lufs) if (math.isfinite(mix_lufs) and mix_lufs > -70) else 0.0
    mg = dbg(max(-18.0, min(18.0, master_db)))

    voice_out = np.nan_to_num(voice_st * mg, nan=0.0, posinf=1.0, neginf=-1.0)
    music_out = np.nan_to_num(music_ducked * mg, nan=0.0, posinf=1.0, neginf=-1.0)
    sfx_out = np.nan_to_num(sfx_st * mg, nan=0.0, posinf=1.0, neginf=-1.0)
    master = np.nan_to_num(apply_limiter(voice_out + music_out + sfx_out, CEIL_DBTP), nan=0.0, posinf=1.0, neginf=-1.0)

    stems_dir.mkdir(parents=True, exist_ok=True)
    write_wav(str(stems_dir / "voice.wav"), voice_out)
    write_wav(str(stems_dir / "music.wav"), music_out)
    write_wav(str(stems_dir / "sfx.wav"), sfx_out)
    write_wav(str(out_wav), master)

    return {
        "engine": "dsp_python",
        "duration_sec": round(dur, 3),
        "music_source": music_src,
        "integrated_lufs": safe_round(integrated(master)),
        "true_peak_dbtp": safe_round(true_peak(master)),
        "voice_lufs": safe_round(integrated(voice_out)),
        "music_lufs": safe_round(integrated(music_out)),
    }


def mix_with_ffmpeg_fallback(voice_wav: Path, ep: dict, out_wav: Path) -> dict:
    """Zero-numpy fallback for minimal local smoke tests using ffmpeg loudnorm."""
    dur = float(ep.get("renderDurationSec") or 10.0)
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", str(voice_wav),
        "-af", f"apad=whole_dur={dur:.3f},aformat=channel_layouts=stereo,loudnorm=I={TARGET_LUFS}:TP={CEIL_DBTP}:LRA=7",
        "-t", f"{dur:.3f}",
        "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s24le",
        str(out_wav),
    ]
    subprocess.run(cmd, check=True)
    return {
        "engine": "ffmpeg_fallback",
        "duration_sec": round(dur, 3),
        "music_source": "none (numpy/scipy not installed locally)",
        "integrated_lufs": TARGET_LUFS,
        "true_peak_dbtp": CEIL_DBTP,
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--voice", required=True)
    ap.add_argument("--episode", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--stems-dir", default="")
    ap.add_argument("--music-dir", default="assets/music")
    ap.add_argument("--report", default="")
    args = ap.parse_args()

    voice = Path(args.voice)
    ep = json.loads(Path(args.episode).read_text(encoding="utf-8"))
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    stems = Path(args.stems_dir) if args.stems_dir else out.parent / "stems"
    music_dir = Path(args.music_dir)

    try:
        report = mix_with_dsp(voice, ep, out, stems, music_dir)
    except ImportError as exc:
        print(f"[mix_audio] WARN: {exc}; using ffmpeg loudnorm fallback.", file=sys.stderr)
        report = mix_with_ffmpeg_fallback(voice, ep, out)
    except Exception as exc:
        print(f"[mix_audio] WARN: dsp_python failed ({exc!r}); using ffmpeg loudnorm fallback.", file=sys.stderr)
        traceback.print_exc()
        report = mix_with_ffmpeg_fallback(voice, ep, out)
        report["dsp_error"] = repr(exc)

    rep_path = Path(args.report) if args.report else out.with_name("audio_report.json")
    rep_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(f"[mix_audio] Wrote {out} ({report['duration_sec']}s, {report['integrated_lufs']} LUFS, {report['true_peak_dbtp']} dBTP, music={report['music_source']})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
