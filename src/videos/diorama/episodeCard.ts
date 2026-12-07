// Paper-cutout 2D cartoon character card standing in the 3D diorama world.
// Wraps toon.ts (bodyFront) + cardshade.ts + signature white sticker margin & warm-grey cut edge.
// Uses quantized cache keys and configurable canvas scale (K) for fast CPU VPS renders.
import * as THREE from "three";
import { Pen, bodyFront, type Outfit, type FrontOpts } from "./toon";
import { cardShade, CARD_K } from "./cardshade";
import type { FabricKind } from "../../episode/types";

export const SU = 0.00216; // metres per design unit (1000 units = 2.16 m)
const TOP = 160;           // headroom above the design canvas (tall crests, raised hands)
const BODY = (() => {
  const g = new THREE.PlaneGeometry(600 * SU, (1000 + TOP) * SU);
  g.translate(0, (975 + TOP - (1000 + TOP) / 2) * SU, 0);
  return g;
})();

const PAPER = 7;
const EDGE = 1.6;

const hsv = (r: number, g: number, b: number): [number, number, number] => {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  if (d > 0) {
    h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  }
  return [(h * 60 + 360) % 360, mx ? d / mx : 0, mx / 255];
};

const hexRGB = (h: string): [number, number, number] => {
  const clean = /^#[0-9a-fA-F]{6}$/.test(h) ? h : "#357650";
  return [
    parseInt(clean.slice(1, 3), 16),
    parseInt(clean.slice(3, 5), 16),
    parseInt(clean.slice(5, 7), 16),
  ];
};

const applyCostume = (cv: HTMLCanvasElement, jacket: string, kind: FabricKind, K: number) => {
  if (kind === "plain") return;
  const g = cv.getContext("2d", { willReadFrequently: true })!;
  const W = cv.width;
  const H = cv.height;
  const im = g.getImageData(0, 0, W, H);
  const d = im.data;
  const [jr, jg, jb] = hexRGB(jacket);
  const [jh, js, jv] = hsv(jr, jg, jb);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = 4 * (y * W + x);
      if (d[i + 3] < 200) continue;
      const [h, s, v] = hsv(d[i], d[i + 1], d[i + 2]);
      const dh = Math.min(Math.abs(h - jh), 360 - Math.abs(h - jh));
      if (dh > 16 || s < 0.45 * js || v < 0.6 * jv) continue;
      const X = x / K;
      const Y = y / K;
      let k = 1;
      let add: [number, number, number] | null = null;
      if (kind === "quilt") {
        const S = 26;
        const a = (X + Y) / S;
        const b = (X - Y) / S;
        const fa = a - Math.floor(a);
        const fb = b - Math.floor(b);
        const ea = Math.min(fa, 1 - fa);
        const eb = Math.min(fb, 1 - fb);
        const e = Math.min(ea, eb);
        k = e < 0.05 ? 0.62 : 0.86 + 0.32 * Math.min(1, (ea + eb) * 1.4) * 0.5;
        if (e > 0.07 && e < 0.1 && Math.floor(((ea < eb ? b : a) * S) / 4) % 2 === 0) {
          add = [255, 224, 206];
        }
      } else if (kind === "studs") {
        const S = 20;
        const row = Math.floor(Y / S);
        const ox = row % 2 ? S / 2 : 0;
        const cx = Math.round((X - ox) / S) * S + ox;
        const cy = row * S + S / 2;
        const r = Math.hypot(X - cx, Y - cy);
        if (r < 3.6) {
          const hl = Math.max(0, 1 - Math.hypot(X - cx + 1.2, Y - cy + 1.2) / 2.2);
          add = [
            Math.min(255, 232 + 23 * hl),
            Math.min(255, 192 + 50 * hl),
            Math.min(255, 70 + 140 * hl),
          ];
        } else if (r < 4.8) {
          k = 0.45;
        } else {
          k = 0.94 + 0.06 * Math.sin(Y * 0.5);
        }
      }
      if (add) {
        d[i] = add[0];
        d[i + 1] = add[1];
        d[i + 2] = add[2];
      } else {
        d[i] = Math.min(255, d[i] * k);
        d[i + 1] = Math.min(255, d[i + 1] * k);
        d[i + 2] = Math.min(255, d[i + 2] * k);
      }
    }
  }
  g.putImageData(im, 0, 0);
};

const makeTint = (dst: HTMLCanvasElement, src: HTMLCanvasElement, col: string) => {
  const g = dst.getContext("2d")!;
  g.globalCompositeOperation = "source-over";
  g.clearRect(0, 0, dst.width, dst.height);
  g.drawImage(src, 0, 0);
  g.globalCompositeOperation = "source-in";
  g.fillStyle = col;
  g.fillRect(0, 0, dst.width, dst.height);
  g.globalCompositeOperation = "source-over";
};

const q = (v: number | undefined, step: number) =>
  v === undefined ? undefined : Math.round(v / step) * step;

export class PaperCard {
  mesh: THREE.Mesh;
  blob: THREE.Mesh;
  mat: THREE.MeshLambertMaterial;
  cv: HTMLCanvasElement;
  whiteCv: HTMLCanvasElement;
  greyCv: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
  key = "";
  private readonly K: number;
  private readonly ringSteps: number;

  constructor(
    parent: THREE.Object3D,
    public readonly outfit: Outfit,
    public readonly fabric: FabricKind = "plain",
    quality: "fast" | "balanced" | "high" = "balanced"
  ) {
    this.K = quality === "high" ? 1.5 : quality === "balanced" ? 1.15 : 0.85;
    this.ringSteps = quality === "high" ? 32 : quality === "balanced" ? 20 : 14;
    const cw = Math.round(600 * this.K);
    const ch = Math.round((1000 + TOP) * this.K);

    this.cv = document.createElement("canvas");
    this.cv.width = cw;
    this.cv.height = ch;
    this.whiteCv = document.createElement("canvas");
    this.whiteCv.width = cw;
    this.whiteCv.height = ch;
    this.greyCv = document.createElement("canvas");
    this.greyCv.width = cw;
    this.greyCv.height = ch;

    this.tex = new THREE.CanvasTexture(this.cv);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = quality === "fast" ? 2 : 8;

    this.mat = cardShade(
      new THREE.MeshLambertMaterial({
        map: this.tex,
        alphaTest: 0.45,
        side: THREE.DoubleSide,
      })
    );
    this.mesh = new THREE.Mesh(BODY, this.mat);
    this.mesh.onBeforeRender = (r) => {
      const rt = r.getRenderTarget();
      CARD_K.uPx.value = (rt ? rt.height : r.domElement.height) / 1920;
    };
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = true;
    this.mesh.renderOrder = 1;
    parent.add(this.mesh);

    // Subtle grounded contact blob slightly above ground layers (prevents z-fighting per lessons-summary)
    const blobGeo = new THREE.CircleGeometry(0.46, 24);
    blobGeo.rotateX(-Math.PI / 2);
    const blobCv = document.createElement("canvas");
    blobCv.width = 64;
    blobCv.height = 64;
    const bg = blobCv.getContext("2d")!;
    const grad = bg.createRadialGradient(32, 32, 4, 32, 32, 30);
    grad.addColorStop(0, "rgba(28, 20, 18, 0.42)");
    grad.addColorStop(0.6, "rgba(28, 20, 18, 0.16)");
    grad.addColorStop(1, "rgba(28, 20, 18, 0)");
    bg.fillStyle = grad;
    bg.fillRect(0, 0, 64, 64);
    const blobTex = new THREE.CanvasTexture(blobCv);
    const blobMat = new THREE.MeshBasicMaterial({
      map: blobTex,
      transparent: true,
      depthWrite: false,
    });
    this.blob = new THREE.Mesh(blobGeo, blobMat);
    this.blob.position.y = 0.045;
    parent.add(this.blob);
  }

  private drawPaperEdge() {
    const g = this.cv.getContext("2d", { willReadFrequently: true })!;
    makeTint(this.whiteCv, this.cv, "#fffaf0");
    makeTint(this.greyCv, this.cv, "#8c7f70");
    g.save();
    g.globalCompositeOperation = "destination-over";
    const ring = (src: HTMLCanvasElement, r: number) => {
      const steps = this.ringSteps;
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        g.drawImage(src, Math.cos(a) * r * this.K, Math.sin(a) * r * this.K);
      }
    };
    ring(this.whiteCv, PAPER * 0.5);
    ring(this.whiteCv, PAPER);
    ring(this.greyCv, PAPER + EDGE);
    g.restore();
  }

  draw(opts: FrontOpts) {
    // Quantize fast-varying floats gently to maximize canvas cache hits on CPU VPS
    const qOpts: FrontOpts = {
      ...opts,
      phase: q(opts.phase, 0.04),
      talk: q(opts.talk, 0.15),
      lean: q(opts.lean, 0.4),
      headTilt: q(opts.headTilt, 0.4),
      drag: q(opts.drag, 0.5),
      crouch: q(opts.crouch, 0.05),
      armK: q(opts.armK, 0.08),
      reach: q(opts.reach, 0.1),
      turn: q(opts.turn, 0.08),
    };
    const key = JSON.stringify(qOpts);
    if (key === this.key) return;
    this.key = key;

    const g = this.cv.getContext("2d", { willReadFrequently: true })!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.cv.width, this.cv.height);
    g.setTransform(this.K, 0, 0, this.K, 0, TOP * this.K);
    bodyFront(new Pen(g), this.outfit, qOpts);
    g.setTransform(1, 0, 0, 1, 0, 0);
    applyCostume(this.cv, this.outfit.jacket, this.fabric, this.K);
    this.drawPaperEdge();
    this.tex.needsUpdate = true;
  }

  place(x: number, z: number, cam: THREE.Camera, scale = 1, yBase = 0.02) {
    this.mesh.position.set(x, yBase, z);
    this.mesh.rotation.set(0, Math.atan2(cam.position.x - x, cam.position.z - z), 0);
    this.mesh.scale.setScalar(scale);
    this.blob.position.set(x, yBase + 0.025, z);
    this.blob.scale.setScalar(scale);
  }

  setVisible(v: boolean) {
    this.mesh.visible = v;
    this.blob.visible = v;
  }

  dispose() {
    this.tex.dispose();
    this.mat.dispose();
    this.blob.geometry.dispose();
    (this.blob.material as THREE.MeshBasicMaterial).map?.dispose();
    (this.blob.material as THREE.MeshBasicMaterial).dispose();
  }
}
