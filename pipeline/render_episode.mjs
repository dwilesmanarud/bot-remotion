#!/usr/bin/env node
/**
 * Render DioramaEpisode via @remotion/bundler + @remotion/renderer with:
 *   - Linux CPU VPS WebGL fallback (REMOTION_GL=swangle by default on Linux, angle on Windows)
 *   - Three tuned render profiles: cpu_preview (540x960), cpu_hd (1080x1920), final_2k (1440x2560)
 *   - Optional --stills contact sheet generation (1 frame per scene + grid)
 *   - Optional --range a-b partial test render
 *   - Automatic muxing with mix.wav (-map 0:v:0 -map 1:a:0, AAC 256k, +faststart)
 *   - Automatic ffprobe QA report (qa_report.json)
 *   - Guaranteed cleanup of Remotion's webpack temp bundle directory in finally {}
 *
 * Usage:
 *   node pipeline/render_episode.mjs --episode out/run/episode.json --mix out/run/mix.wav \
 *     --out "out/run/Video Title.mp4" [--profile cpu_hd] [--range 0-149] [--concurrency 1] \
 *     [--stills out/run/stills]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const argv = process.argv.slice(2);
const opt = (flag, def = null) => {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
};
const hasFlag = (flag) => argv.includes(flag);

const episodePath = opt("--episode");
const mixPath = opt("--mix");
const outPath = opt("--out");
const stillsDir = opt("--stills");
const profileName = (opt("--profile", process.env.RENDER_PROFILE || "cpu_hd") || "cpu_hd").trim();
const rangeArg = opt("--range", null);
const onlyStills = hasFlag("--only-stills");

if (!episodePath || (!outPath && !onlyStills)) {
  console.error(
    "Usage: node pipeline/render_episode.mjs --episode <episode.json> [--mix <mix.wav>] " +
      "--out <final.mp4> [--profile cpu_preview|cpu_hd|final_2k] [--range a-b] [--concurrency n] [--stills <dir>] [--only-stills]"
  );
  process.exit(2);
}

const PROFILES = {
  cpu_preview: {
    scale: 0.5, // 540x960
    crf: 22,
    concurrency: 1,
    post: { quality: "fast", lens: false, fastLens: true, ao: false, bloom: false, grade: true, msaa: 0 },
  },
  cpu_hd: {
    scale: 1.0, // 1080x1920
    crf: 19,
    concurrency: 1,
    post: { quality: "balanced", lens: true, fastLens: true, ao: false, bloom: true, grade: true, msaa: 0 },
  },
  final_2k: {
    scale: 1.3333333333333333, // exact 1440x2560 (per lessons-summary.md)
    crf: 16,
    concurrency: 1,
    post: { quality: "high", lens: true, fastLens: false, ao: true, bloom: true, grade: true, msaa: 4 },
  },
};

const baseProfile = PROFILES[profileName];
if (!baseProfile) {
  console.error(`Unknown profile "${profileName}". Valid: ${Object.keys(PROFILES).join(", ")}`);
  process.exit(2);
}

// Allow .env overrides for fine-tuning VPS CPU speed vs look
const envBool = (name, def) => {
  const v = process.env[name];
  if (v === undefined || v === "") return def;
  return v === "1" || v.toLowerCase() === "true";
};
const post = {
  ...baseProfile.post,
  lens: envBool("RENDER_LENS", baseProfile.post.lens),
  fastLens: envBool("RENDER_FAST_LENS", baseProfile.post.fastLens),
  ao: envBool("RENDER_AO", baseProfile.post.ao),
  bloom: envBool("RENDER_BLOOM", baseProfile.post.bloom),
  grade: envBool("RENDER_GRADE", baseProfile.post.grade),
};
const scale = Number(opt("--scale", process.env.RENDER_SCALE || String(baseProfile.scale)));
const crf = Number(opt("--crf", process.env.RENDER_CRF || String(baseProfile.crf)));
const concurrency = Number(opt("--concurrency", process.env.RENDER_CONCURRENCY || String(baseProfile.concurrency)));
const timeoutMs = Number(process.env.RENDER_TIMEOUT_MS || "600000");

// Isolate Remotion temp files inside dedicated directory so cleanup never leaves GBs behind
const rootTmp = path.resolve(process.env.REMOTION_TMP || path.join(process.cwd(), "tmp"));
const runTmp = path.join(rootTmp, `run-${Date.now()}-${process.pid}`);
fs.mkdirSync(runTmp, { recursive: true });
process.env.TEMP = runTmp;
process.env.TMP = runTmp;
process.env.TMPDIR = runTmp;

// Verify no nested duplicate postprocessing (silent-kill bug documented in lessons-summary.md)
const nestedPost = path.resolve("node_modules/@react-three/postprocessing/node_modules/postprocessing");
if (fs.existsSync(nestedPost)) {
  console.error(`FATAL: Nested duplicate postprocessing found at ${nestedPost}. Run npm ci with overrides.`);
  process.exit(1);
}

const CHROME_CANDIDATES =
  process.platform === "win32"
    ? [
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
      ]
    : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];

const browserExecutable =
  process.env.CHROME_PATH ||
  (process.platform === "win32" ? CHROME_CANDIDATES.find((p) => fs.existsSync(p)) : null) ||
  null;

const defaultGl = process.platform === "linux" ? "swangle" : "angle";
const gl = process.env.REMOTION_GL || defaultGl;
const chromiumOptions = { gl };

const episode = JSON.parse(fs.readFileSync(path.resolve(episodePath), "utf8"));
const inputProps = { episode, post };

const { bundle } = await import("@remotion/bundler");
const { renderMedia, renderStill, selectComposition } = await import("@remotion/renderer");

const tStart = Date.now();
let serveUrl = null;
const fxLogs = new Set();

try {
  console.log(
    `[render_episode] profile=${profileName} gl=${gl} scale=${scale} crf=${crf} concurrency=${concurrency} ` +
      `browser=${browserExecutable || "remotion-managed"} post=${JSON.stringify(post)}`
  );

  serveUrl = await bundle({
    entryPoint: path.resolve("src/index.ts"),
    publicDir: path.resolve("public"),
    outDir: path.join(runTmp, "bundle"),
  });

  const composition = await selectComposition({
    serveUrl,
    id: "DioramaEpisode",
    inputProps,
    browserExecutable,
    chromiumOptions,
    timeoutInMilliseconds: timeoutMs,
  });

  console.log(
    `[render_episode] Composition ready: ${composition.id} ${composition.width}x${composition.height} ` +
      `@ ${composition.fps} fps, ${composition.durationInFrames} frames (${(composition.durationInFrames / composition.fps).toFixed(2)}s)`
  );

  // Render 1 representative still per scene if requested
  if (stillsDir) {
    fs.mkdirSync(stillsDir, { recursive: true });
    const scenes = episode.scenes || [];
    const stillFiles = [];
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      const s0 = typeof sc.startSec === "number" ? sc.startSec : (i / Math.max(1, scenes.length)) * (composition.durationInFrames / composition.fps);
      const s1 = typeof sc.endSec === "number" ? sc.endSec : ((i + 1) / Math.max(1, scenes.length)) * (composition.durationInFrames / composition.fps);
      const midF = Math.max(
        1,
        Math.min(composition.durationInFrames - 2, Math.round(((s0 + s1) * 0.5) * composition.fps))
      );
      const outPng = path.join(stillsDir, `scene_${String(i + 1).padStart(2, "0")}_f${midF}.png`);
      await renderStill({
        composition,
        serveUrl,
        frame: midF,
        output: outPng,
        imageFormat: "png",
        scale: Math.min(scale, 0.5),
        inputProps,
        browserExecutable,
        chromiumOptions,
        timeoutInMilliseconds: timeoutMs,
      });
      stillFiles.push(outPng);
      console.log(`[render_episode] Still ${i + 1}/${scenes.length}: ${path.basename(outPng)}`);
    }
    if (stillFiles.length >= 2) {
      const sheet = path.join(stillsDir, "contact_sheet.png");
      try {
        const inputs = stillFiles.flatMap((f) => ["-i", f]);
        const n = stillFiles.length;
        const cols = Math.min(3, n);
        const rows = Math.ceil(n / cols);
        const filter = `${stillFiles.map((_, idx) => `[${idx}:v]scale=360:640[v${idx}]`).join(";")};${stillFiles
          .map((_, idx) => `[v${idx}]`)
          .join("")}xstack=inputs=${n}:layout=${Array.from({ length: n }, (_, idx) => `${(idx % cols) * 360}_${Math.floor(idx / cols) * 640}`).join("|")}:fill=black`;
        execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...inputs, "-filter_complex", filter, "-frames:v", "1", sheet]);
        console.log(`[render_episode] Contact sheet (${cols}x${rows}): ${sheet}`);
      } catch (err) {
        console.warn(`[render_episode] WARN: contact sheet creation failed: ${err.message}`);
      }
    }
  }

  if (onlyStills) {
    console.log(`[render_episode] Stills-only completed in ${((Date.now() - tStart) / 1000).toFixed(1)}s`);
  } else {
    const absOut = path.resolve(outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    const silentOut = path.join(runTmp, "video_silent.mp4");

    const frameRange = rangeArg ? rangeArg.split("-").map(Number) : undefined;
    let lastBucket = -1;

    await renderMedia({
      composition,
      serveUrl,
      codec: "h264",
      crf,
      pixelFormat: "yuv420p",
      scale,
      inputProps,
      outputLocation: silentOut,
      browserExecutable,
      chromiumOptions,
      concurrency,
      timeoutInMilliseconds: timeoutMs,
      ...(frameRange ? { frameRange } : {}),
      onBrowserLog: (l) => {
        if (l.text.includes("[FX]")) {
          fxLogs.add(l.text.trim().replace(/ \(.*\)$/, ""));
        }
      },
      onProgress: ({ progress, renderedFrames, encodedFrames }) => {
        const bucket = Math.floor(progress * 20);
        if (bucket !== lastBucket) {
          lastBucket = bucket;
          const elapsed = ((Date.now() - tStart) / 1000).toFixed(0);
          console.log(
            `[render_episode] ${Math.round(progress * 100)}% (rendered=${renderedFrames}, encoded=${encodedFrames}, elapsed=${elapsed}s)`
          );
        }
      },
    });

    // Mux silent 3D render + audio mix.wav
    if (mixPath && fs.existsSync(path.resolve(mixPath))) {
      const startSec = frameRange ? (frameRange[0] / composition.fps).toFixed(4) : "0";
      execFileSync("ffmpeg", [
        "-y",
        "-loglevel", "error",
        "-i", silentOut,
        "-ss", startSec,
        "-i", path.resolve(mixPath),
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", "256k",
        "-shortest",
        "-movflags", "+faststart",
        absOut,
      ]);
    } else {
      fs.copyFileSync(silentOut, absOut);
    }

    // ffprobe QA verification
    const probeRaw = execFileSync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", absOut],
      { encoding: "utf8" }
    );
    const probe = JSON.parse(probeRaw);
    const vStream = (probe.streams || []).find((s) => s.codec_type === "video") || {};
    const aStream = (probe.streams || []).find((s) => s.codec_type === "audio") || null;
    const sizeBytes = fs.statSync(absOut).size;
    const elapsedSec = Number(((Date.now() - tStart) / 1000).toFixed(1));

    const expectedW = Math.round(composition.width * scale);
    const expectedH = Math.round(composition.height * scale);
    const qa = {
      ok: Boolean(vStream.width === expectedW && vStream.height === expectedH && (!mixPath || aStream)),
      profile: profileName,
      gl,
      output: absOut,
      width: vStream.width,
      height: vStream.height,
      expected_width: expectedW,
      expected_height: expectedH,
      fps: vStream.r_frame_rate,
      codec_video: vStream.codec_name,
      codec_audio: aStream?.codec_name || null,
      duration_sec: Number(Number(probe.format?.duration || 0).toFixed(3)),
      size_mb: Number((sizeBytes / (1024 * 1024)).toFixed(2)),
      render_elapsed_sec: elapsedSec,
      fx_logs: [...fxLogs],
      host_cpus: os.cpus().length,
    };

    const qaPath = path.join(path.dirname(absOut), "qa_report.json");
    fs.writeFileSync(qaPath, JSON.stringify(qa, null, 2) + "\n", "utf8");
    console.log(
      `[render_episode] DONE: ${path.basename(absOut)} (${qa.width}x${qa.height} @ ${qa.fps}, ` +
        `${qa.duration_sec}s, ${qa.size_mb} MB, elapsed=${elapsedSec}s, ok=${qa.ok})`
    );
    if (!qa.ok) {
      console.error("[render_episode] QA FAILED:", JSON.stringify(qa));
      process.exitCode = 1;
    }
  }
} finally {
  // Always delete temporary webpack bundle & silent video so VPS disk never fills up
  try {
    fs.rmSync(runTmp, { recursive: true, force: true });
    console.log(`[render_episode] Cleaned temp dir: ${runTmp}`);
  } catch (err) {
    console.warn(`[render_episode] WARN: failed to clean ${runTmp}: ${err.message}`);
  }
}
