import type { Expr, Outfit, Prop } from "../videos/diorama/toon";

export type SetKind = "courtyard" | "workshop" | "street" | "bridge" | "hall";
export type LightMood = "day" | "golden" | "sunset" | "night";
export type CameraMove =
  | "push_in"
  | "pull_back"
  | "pan_right"
  | "pan_left"
  | "rise_reveal"
  | "macro_close"
  | "arc_right"
  | "arc_left";

export type HeroPropKind =
  | "none"
  | "board"
  | "crate"
  | "workbench"
  | "bell"
  | "chest"
  | "blueprint_table"
  | "signpost"
  | "barrel_stack"
  | "scale_stand"
  | "bridge_model"
  | "lectern";

export type ArmPose =
  | "none"
  | "hug"
  | "point"
  | "chest"
  | "hips"
  | "fold"
  | "up"
  | "fist"
  | "reach"
  | "shrug";

export type FabricKind = "plain" | "quilt" | "studs";

export interface WordTiming {
  w: string;
  s: number;
  e: number;
  beat: number;
  guess?: boolean;
}

export interface CastMember {
  id: string;
  name: string;
  seed: number;
  fabric?: FabricKind;
  scale?: number;
  outfit: Outfit;
}

export interface ExprKeyframe {
  /** Normalized progress within the scene (0..1) */
  at: number;
  expr: Expr;
}

export interface ActorCue {
  id: string;
  /** Target world X (metres). Keep within [-2.4, 2.0] for Shorts safe zone. */
  x: number;
  /** Target world Z (metres). Positive is closer to camera. */
  z: number;
  /** Optional walk-in starting X, Z (arrives by walkEnd normalized 0..1). */
  enterFrom?: [number, number];
  enterEnd?: number;
  facing?: -1 | 0 | 1;
  turn?: number;
  mode?: "stand" | "stroll" | "march" | "sit";
  expr?: Expr;
  exprSeq?: ExprKeyframe[];
  arm?: ArmPose;
  prop?: Prop;
  lean?: number;
  crouch?: number;
  speaking?: boolean;
  scale?: number;
}

export interface SceneDef {
  beat: number;
  label: string;
  narration: string;
  visualNote?: string;
  set: SetKind;
  light: LightMood;
  camera: CameraMove;
  /** Which actor id or "center" / "prop" the camera focuses on */
  focusTarget?: string;
  /** Optional thin-lens DOF strength (0..22, default ~13 for diorama macro feel) */
  dof?: number;
  heroProp?: {
    kind: HeroPropKind;
    x: number;
    z: number;
    yaw?: number;
    scale?: number;
    accentColor?: string;
  };
  actors: ActorCue[];
  /** Start/end time in seconds (populated by align_words.py; estimated if absent) */
  startSec?: number;
  endSec?: number;
  /** Trigger an SFX cue at the scene start */
  sfx?: "none" | "pop" | "whoosh" | "chime" | "thud" | "ding" | "footsteps";
}

export interface EpisodeData {
  slug: string;
  title: string;
  language: "id" | "en";
  fps?: number;
  mood?: "curious" | "playful" | "tense" | "warm";
  summary?: string;
  tags?: string[];
  sources?: { label: string; url?: string; note?: string }[];
  renderDurationSec?: number;
  cast: CastMember[];
  scenes: SceneDef[];
  words: WordTiming[];
}

export interface PostConfig {
  quality: "fast" | "balanced" | "high";
  lens: boolean;
  /** Lightweight 1-pass 12-tap bokeh instead of 112-tap full lens blur (CPU VPS friendly) */
  fastLens: boolean;
  ao: boolean;
  bloom: boolean;
  grade: boolean;
  msaa: number;
  dpr?: number;
}

export interface EpisodeInputProps {
  episode?: EpisodeData;
  post?: Partial<PostConfig>;
  [key: string]: unknown;
}

export const DEFAULT_POST: PostConfig = {
  quality: "balanced",
  lens: true,
  fastLens: true,
  ao: false,
  bloom: true,
  grade: true,
  msaa: 0,
};
