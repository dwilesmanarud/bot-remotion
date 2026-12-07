// Data-driven 3D Diorama cartoon short player (cartoon-3d-short house style).
// Rules enforced:
//   - ZERO burned-in captions, labels, or title cards (captions exported separately via scripts/captions.py).
//   - Nobody is ever frozen (continuous breathing sway, head nod on words, natural blinking, breeze on grass).
//   - Paper-cutout 2D characters standing in a warm procedural 3D miniature world casting shadows.
//   - LensBlur runs BEFORE N8AO when AO is enabled (prevents alpha-tested card halo blur).
//   - Characters framed inside YouTube Shorts safe zone (top 8%, right 16%, bottom 25%, left 4%).
import React, { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { ThreeCanvas } from "@remotion/three";
import { useThree } from "@react-three/fiber";
import { EffectComposer, N8AO } from "@react-three/postprocessing";
import {
  BlendFunction,
  BloomEffect,
  BrightnessContrastEffect,
  HueSaturationEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import { LensBlur, LensBlurEffect } from "./lensblur";
import { CHAR } from "./shade";
import { PaperCard } from "./episodeCard";
import { ProceduralDioramaWorld } from "./proceduralWorld";
import type { Expr } from "./toon";
import {
  DEFAULT_POST,
  type CameraMove,
  type EpisodeData,
  type EpisodeInputProps,
  type PostConfig,
  type SceneDef,
  type SetKind,
  type WordTiming,
} from "../../episode/types";
import { SAMPLE_EPISODE } from "../../episode/defaultEpisode";

const XF = 8; // 8-frame cross dissolve on location/set changes
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const ease = (t: number) => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
};
const easeOut3 = (t: number) => 1 - (1 - clamp01(t)) ** 3;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export interface ResolvedScene {
  index: number;
  scene: SceneDef;
  startFrame: number;
  endFrame: number;
}

export function resolveTimeline(episode: EpisodeData, fps: number): {
  scenes: ResolvedScene[];
  totalFrames: number;
} {
  const scenes = episode.scenes;
  if (!scenes.length) {
    return { scenes: [], totalFrames: fps * 5 };
  }

  const words = episode.words ?? [];
  const totalSecFromWords = words.length ? Math.max(...words.map((w) => w.e)) + 0.4 : 0;
  const totalSec =
    episode.renderDurationSec && episode.renderDurationSec > 0
      ? episode.renderDurationSec
      : totalSecFromWords > 0
        ? totalSecFromWords
        : scenes.reduce((acc, s) => acc + Math.max(2.5, (s.narration.split(/\s+/).length || 10) / 3.4), 0.4);

  const totalFrames = Math.max(30, Math.round(totalSec * fps));
  const resolved: ResolvedScene[] = [];

  // Check if scenes already carry aligned startSec/endSec
  const hasExplicit = scenes.every((s) => typeof s.startSec === "number" && typeof s.endSec === "number");
  if (hasExplicit) {
    for (let i = 0; i < scenes.length; i++) {
      const s = scenes[i];
      const sf = i === 0 ? 0 : Math.round((s.startSec ?? 0) * fps);
      const ef = i === scenes.length - 1 ? totalFrames : Math.round((s.endSec ?? totalSec) * fps);
      resolved.push({ index: i, scene: s, startFrame: sf, endFrame: Math.max(sf + 12, ef) });
    }
    return { scenes: resolved, totalFrames };
  }

  // Otherwise derive spans from words grouped by beat, or proportional word count
  const counts = scenes.map((s) => Math.max(4, s.narration.trim().split(/\s+/).filter(Boolean).length));
  const sumCounts = counts.reduce((a, b) => a + b, 0);
  let cursor = 0;
  for (let i = 0; i < scenes.length; i++) {
    const s = scenes[i];
    const bw = words.filter((w) => w.beat === s.beat);
    const sf = i === 0 ? 0 : bw.length ? Math.max(cursor, Math.round(bw[0].s * fps) - 2) : cursor;
    const fallbackEnd = Math.round(((counts.slice(0, i + 1).reduce((a, b) => a + b, 0)) / sumCounts) * totalFrames);
    const ef = i === scenes.length - 1 ? totalFrames : Math.max(sf + 15, fallbackEnd);
    resolved.push({ index: i, scene: s, startFrame: sf, endFrame: ef });
    cursor = ef;
  }
  // Stitch seams cleanly
  for (let i = 0; i < resolved.length - 1; i++) {
    resolved[i].endFrame = resolved[i + 1].startFrame;
  }
  return { scenes: resolved, totalFrames };
}

function talkFlapAt(words: WordTiming[], beat: number, frame: number, fps: number): number {
  const t = frame / fps;
  for (const w of words) {
    if (w.beat === beat && t >= w.s && t <= w.e) {
      const dur = Math.max(0.08, w.e - w.s);
      const syllables = Math.max(1, Math.round(dur / 0.17));
      return Math.abs(Math.sin(Math.PI * ((t - w.s) / dur) * syllables));
    }
  }
  // Fallback gentle lip movement if words array empty
  if (!words.length) {
    return Math.max(0, Math.sin(frame * 0.85)) * (Math.sin(frame * 0.19) > -0.25 ? 0.75 : 0.1);
  }
  return 0;
}

function computeCamera(
  move: CameraMove,
  u: number,
  focusPt: THREE.Vector3,
  isSingle: boolean,
  spanX: number
): { pos: THREE.Vector3; look: THREE.Vector3; fov: number } {
  const k = ease(u);
  // Subtle +0.16 X look bias keeps subjects clear of the 16% right YouTube Shorts buttons
  // while vertical 9:16 distance scales with actor horizontal span so nobody clips at frame edges!
  const cx = focusPt.x + (isSingle ? 0.14 : 0.16);
  const cz = focusPt.z;
  const baseLookY = 0.72;
  const dist = isSingle ? 4.85 : Math.max(6.4, spanX * 2.55 + 2.95);
  const panAmp = isSingle ? 0.45 : 0.28;

  switch (move) {
    case "push_in":
      return {
        pos: V(cx - 0.35 + 0.2 * k, 2.75 - 0.25 * k, cz + dist + 0.55 - 0.95 * k),
        look: V(cx, baseLookY + 0.06 * k, cz - 0.35),
        fov: 46,
      };
    case "pull_back":
      return {
        pos: V(cx - 0.12 - 0.22 * k, 2.45 + 0.45 * k, cz + dist - 0.4 + 0.95 * k),
        look: V(cx, baseLookY - 0.06 * k, cz - 0.25),
        fov: 46,
      };
    case "pan_right":
      return {
        pos: V(cx - panAmp + panAmp * 2 * k, 2.72, cz + dist + 0.2),
        look: V(cx - panAmp * 0.35 + panAmp * 0.7 * k, baseLookY, cz - 0.35),
        fov: 46,
      };
    case "pan_left":
      return {
        pos: V(cx + panAmp - panAmp * 2 * k, 2.72, cz + dist + 0.2),
        look: V(cx + panAmp * 0.35 - panAmp * 0.7 * k, baseLookY, cz - 0.35),
        fov: 46,
      };
    case "rise_reveal":
      return {
        pos: V(cx - 0.22 + 0.22 * k, 2.15 + 0.95 * k, cz + dist + 0.05 + 0.65 * k),
        look: V(cx, 0.88 - 0.22 * k, cz - 0.35),
        fov: 46,
      };
    case "macro_close":
      return {
        pos: V(cx - 0.2 + 0.14 * k, 1.88 - 0.08 * k, cz + 3.65 - 0.35 * k),
        look: V(cx - 0.04, 1.08, cz),
        fov: 43,
      };
    case "arc_right": {
      const ang = -0.17 + 0.34 * k;
      return {
        pos: V(cx + Math.sin(ang) * (dist + 0.2), 2.72, cz + Math.cos(ang) * (dist + 0.2)),
        look: V(cx, baseLookY, cz - 0.25),
        fov: 46,
      };
    }
    case "arc_left": {
      const ang = 0.17 - 0.34 * k;
      return {
        pos: V(cx + Math.sin(ang) * (dist + 0.2), 2.72, cz + Math.cos(ang) * (dist + 0.2)),
        look: V(cx, baseLookY, cz - 0.25),
        fov: 46,
      };
    }
  }
}

const makeBloom = (quality: PostConfig["quality"]) => {
  const levels = quality === "high" ? 6 : 4;
  const b = new BloomEffect({
    blendFunction: BlendFunction.ADD,
    intensity: 0.65,
    luminanceThreshold: 1.0,
    luminanceSmoothing: 0.28,
    mipmapBlur: true,
    levels,
    radius: 0.65,
  });
  const mip = b.mipmapBlurPass;
  const setSize = mip.setSize.bind(mip);
  const capH = quality === "high" ? 1920 : quality === "balanced" ? 960 : 480;
  mip.setSize = (w: number, h: number) => setSize(Math.round((capH * w) / Math.max(h, 1)), capH);
  return b;
};

const fwd = new THREE.Vector3();

const StageLayer: React.FC<{
  episode: EpisodeData;
  resolved: ResolvedScene;
  postCfg: PostConfig;
  setKind: SetKind;
}> = ({ episode, resolved, postCfg, setKind }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { camera, scene, gl } = useThree();
  const loggedRef = useRef(false);

  const world = useMemo(
    () => new ProceduralDioramaWorld(setKind, gl, scene, postCfg.quality),
    [setKind, gl, scene, postCfg.quality]
  );

  const cards = useMemo(() => {
    const map = new Map<string, PaperCard>();
    for (const m of episode.cast) {
      map.set(m.id, new PaperCard(world.root, m.outfit, m.fabric ?? "plain", postCfg.quality));
    }
    return map;
  }, [world, episode.cast, postCfg.quality]);

  useEffect(() => {
    return () => {
      for (const c of cards.values()) c.dispose();
      world.dispose();
    };
  }, [cards, world]);

  const fx = useMemo(() => {
    const fullLens = postCfg.lens && !postCfg.fastLens ? new LensBlur({ maxCoC: 26, nearScale: 1.3 }) : null;
    const liteLens =
      postCfg.lens && postCfg.fastLens
        ? new LensBlurEffect({
            maxCoC: 18,
            nearScale: 1.1,
            stage: { taps: 14, spread: 0.72, nearTaps: 0, rot: 0.42 },
          })
        : null;
    return {
      fullLens,
      liteLens,
      bloom: makeBloom(postCfg.quality),
      tone: new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }),
      sat: new HueSaturationEffect({ saturation: 0.18 }),
      con: new BrightnessContrastEffect({ brightness: 0.01, contrast: 0.03 }),
      vig: new VignetteEffect({ offset: 0.34, darkness: 0.36 }),
    };
  }, [postCfg.lens, postCfg.fastLens, postCfg.quality]);

  useEffect(() => {
    if (!loggedRef.current) {
      loggedRef.current = true;
      if (postCfg.lens) console.log("[FX] lens active");
      if (postCfg.ao) console.log("[FX] ao active");
      if (postCfg.bloom) console.log("[FX] bloom active");
      if (postCfg.grade) console.log("[FX] grade active");
    }
  }, [postCfg.lens, postCfg.ao, postCfg.bloom, postCfg.grade]);

  const sc = resolved.scene;
  const dur = Math.max(1, resolved.endFrame - resolved.startFrame);
  const localF = Math.max(0, Math.min(dur, frame - resolved.startFrame));
  const u = localF / dur;

  // Apply lighting mood & world animation
  const lightSpec = world.applyMood(sc.light);
  CHAR.uCharTint.value.set(...lightSpec.charTint);
  CHAR.uCharShade.value = lightSpec.charShade;
  world.setHeroProp(sc.heroProp);
  world.animate(frame);

  // Compute horizontal actor span & framing center (never clip co-stars in 9:16 vertical shots!)
  const xs = sc.actors.map((a) => a.x);
  const zs = sc.actors.map((a) => a.z);
  const spanX = xs.length > 1 ? Math.max(...xs) - Math.min(...xs) : 0;
  const groupMidX = xs.length ? (Math.min(...xs) + Math.max(...xs)) * 0.5 : 0;
  const groupMidZ = zs.length ? zs.reduce((a, b) => a + b, 0) / zs.length : 0.2;

  let focusPt = V(groupMidX, 1.05, groupMidZ);
  let framePt = V(groupMidX, 1.05, groupMidZ);
  if (sc.focusTarget === "prop" && sc.heroProp) {
    focusPt = V(sc.heroProp.x, 0.9, sc.heroProp.z);
    if (sc.camera === "macro_close" || sc.actors.length === 0) framePt = focusPt;
  } else if (sc.focusTarget && sc.focusTarget !== "center") {
    const targetActor = sc.actors.find((a) => a.id === sc.focusTarget);
    if (targetActor) {
      focusPt = V(targetActor.x, 1.1, targetActor.z);
      // Only isolate camera on a single actor during macro_close or solo scenes
      if (sc.camera === "macro_close" || sc.actors.length <= 1) framePt = focusPt;
    }
  }

  // Camera placement (diorama high angle looking gently down)
  const cam = camera as THREE.PerspectiveCamera;
  const cSpec = computeCamera(sc.camera, u, framePt, sc.actors.length <= 1, spanX);
  cam.position.copy(cSpec.pos);
  cam.lookAt(cSpec.look);
  if (cam.fov !== cSpec.fov) {
    cam.fov = cSpec.fov;
    cam.updateProjectionMatrix();
  }
  // Ensure near >= 0.15 to prevent ground layer z-fighting (lessons-summary.md)
  if (cam.near !== 0.15) {
    cam.near = 0.15;
    cam.updateProjectionMatrix();
  }

  // Hide unused cast cards, pose & place active ones
  const activeIds = new Set(sc.actors.map((a) => a.id));
  for (const [id, card] of cards.entries()) {
    card.setVisible(activeIds.has(id));
  }

  const beatTalk = talkFlapAt(episode.words, sc.beat, frame, fps);
  for (let i = 0; i < sc.actors.length; i++) {
    const cue = sc.actors[i];
    const card = cards.get(cue.id);
    const member = episode.cast.find((m) => m.id === cue.id);
    if (!card || !member) continue;

    // Walk-in interpolation
    const enterEnd = cue.enterEnd ?? 0.28;
    const walking = Boolean(cue.enterFrom) && u < enterEnd;
    const wk = walking ? easeOut3(u / Math.max(0.05, enterEnd)) : 1;
    const px = cue.enterFrom ? cue.enterFrom[0] + (cue.x - cue.enterFrom[0]) * wk : cue.x;
    const pz = cue.enterFrom ? cue.enterFrom[1] + (cue.z - cue.enterFrom[1]) * wk : cue.z;

    // Expression keyframes within scene
    let expr: Expr = cue.expr ?? "neutral";
    if (cue.exprSeq && cue.exprSeq.length > 0) {
      expr = cue.exprSeq[0].expr;
      for (const kf of cue.exprSeq) {
        if (u >= kf.at) expr = kf.expr;
      }
    }

    // Continuous lively acting (never frozen!)
    const seed = member.seed ?? i * 7 + 3;
    const blinkPeriod = 64 + (seed % 23);
    const blinkPhase = (frame + seed * 11) % blinkPeriod;
    const blink = blinkPhase >= blinkPeriod - 3 ? 1 : 0;
    const talk = cue.speaking ? beatTalk : 0;
    const nod = cue.speaking ? Math.sin(frame * 0.42 + seed) * 2.2 * (0.4 + talk * 0.6) : Math.sin(frame * 0.12 + seed) * 1.4;
    const sway = Math.sin(frame * 0.08 + seed * 1.7) * 1.6;
    const armK = walking ? 0 : easeOut3(Math.min(1, localF / 12));
    const arm = !walking && cue.arm && cue.arm !== "none" ? cue.arm : undefined;
    const mode = walking ? "stroll" : cue.mode ?? "stand";
    const scale = cue.scale ?? member.scale ?? 0.96;

    card.draw({
      mode,
      phase: walking ? localF / 14 : (frame + seed * 5) / 48,
      expr,
      arm,
      armK,
      prop: cue.prop ?? null,
      reach: cue.prop ? 0.25 + 0.15 * Math.sin(frame * 0.15 + seed) : 0,
      talk,
      facing: cue.facing ?? (cue.x < 0 ? 1 : -1),
      turn: cue.turn ?? 0.65,
      lean: (cue.lean ?? 0) + sway,
      crouch: cue.crouch ?? 0,
      headTilt: nod,
      drag: Math.sin(frame * 0.11 + seed - 0.5) * 2.1,
      blink,
      seed,
    });
    card.place(px, pz, cam, scale, 0.02);
  }

  // Thin-lens focus update (LensBlur BEFORE N8AO!)
  cam.getWorldDirection(fwd);
  const focusDist = Math.max(0.4, focusPt.clone().sub(cam.position).dot(fwd));
  const cInf = sc.dof ?? 12.5;
  if (fx.fullLens) {
    fx.fullLens.focus = focusDist;
    fx.fullLens.cInf = cInf;
  }
  if (fx.liteLens) {
    fx.liteLens.focus = focusDist;
    fx.liteLens.cInf = cInf;
  }

  // Per-mood saturation tuning (warm tactile miniature look without neon reds)
  fx.sat.saturation = sc.light === "night" ? 0.04 : sc.light === "golden" ? 0.11 : sc.light === "sunset" ? 0.09 : 0.08;

  const composer = useMemo(() => {
    const tail: object[] = [];
    if (postCfg.bloom) tail.push(fx.bloom);
    tail.push(fx.tone);
    if (postCfg.grade) {
      tail.push(fx.sat, fx.con, fx.vig);
    }
    return (
      <EffectComposer multisampling={postCfg.msaa}>
        <>
          {fx.fullLens && <primitive object={fx.fullLens.pre} dispose={null} />}
          {fx.fullLens && <primitive object={fx.fullLens.main} dispose={null} />}
          {fx.liteLens && <primitive object={fx.liteLens} dispose={null} />}
          {postCfg.ao && (
            <N8AO
              aoRadius={0.85}
              distanceFalloff={0.6}
              intensity={2.0}
              aoSamples={12}
              denoiseSamples={6}
              denoiseRadius={6}
              halfRes={postCfg.quality !== "high"}
            />
          )}
          {tail.map((obj, idx) => (
            <primitive key={idx} object={obj} dispose={null} />
          ))}
        </>
      </EffectComposer>
    );
  }, [fx, postCfg.ao, postCfg.bloom, postCfg.grade, postCfg.msaa, postCfg.quality]);

  return (
    <>
      <primitive object={world.root} dispose={null} />
      {composer}
    </>
  );
};

export const DioramaEpisode: React.FC<EpisodeInputProps> = (props) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const episode = props.episode ?? SAMPLE_EPISODE;
  const postCfg: PostConfig = useMemo(
    () => ({ ...DEFAULT_POST, ...(props.post ?? {}) }),
    [props.post]
  );

  const timeline = useMemo(() => resolveTimeline(episode, fps), [episode, fps]);
  const scenes = timeline.scenes;

  if (!scenes.length) {
    return <AbsoluteFill style={{ background: "#1b2848" }} />;
  }

  // Determine active scene and cross-dissolve layers when transitioning between sets
  let activeIdx = scenes.findIndex((s) => frame >= s.startFrame && frame < s.endFrame);
  if (activeIdx < 0) activeIdx = scenes.length - 1;

  const layers: { resolved: ResolvedScene; alpha: number }[] = [];
  const half = Math.floor(XF / 2);

  if (activeIdx > 0 && frame < scenes[activeIdx].startFrame + half) {
    const prev = scenes[activeIdx - 1];
    const curr = scenes[activeIdx];
    const alpha = (frame - (curr.startFrame - half) + 1) / (XF + 1);
    layers.push({ resolved: prev, alpha: 1 });
    layers.push({ resolved: curr, alpha: clamp01(alpha) });
  } else if (activeIdx < scenes.length - 1 && frame >= scenes[activeIdx].endFrame - half) {
    const curr = scenes[activeIdx];
    const next = scenes[activeIdx + 1];
    const alpha = (frame - (next.startFrame - half) + 1) / (XF + 1);
    layers.push({ resolved: curr, alpha: 1 });
    layers.push({ resolved: next, alpha: clamp01(alpha) });
  } else {
    layers.push({ resolved: scenes[activeIdx], alpha: 1 });
  }

  return (
    <AbsoluteFill style={{ background: "#8cc2f0" }}>
      {layers.map((layer) => (
        <AbsoluteFill key={layer.resolved.scene.set + "_" + layer.resolved.index} style={{ opacity: layer.alpha }}>
          <ThreeCanvas
            width={width}
            height={height}
            {...(postCfg.dpr ? { dpr: postCfg.dpr } : {})}
            shadows={postCfg.quality === "fast" ? "percentage" : "soft"}
            gl={{
              antialias: postCfg.quality === "fast",
              stencil: false,
              powerPreference: "high-performance",
              toneMappingExposure: 1.0,
            }}
            camera={{ fov: 45, near: 0.15, far: 160 }}
          >
            <StageLayer
              episode={episode}
              resolved={layer.resolved}
              postCfg={postCfg}
              setKind={layer.resolved.scene.set}
            />
          </ThreeCanvas>
        </AbsoluteFill>
      ))}
    </AbsoluteFill>
  );
};
