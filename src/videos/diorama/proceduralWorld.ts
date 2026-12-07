// Self-contained procedural 3D Diorama miniature world builder (zero external HDRI files required).
// Supports 5 modular miniature sets (courtyard, workshop, street, bridge, hall),
// 4 lighting moods (day, golden, sunset, night), 3D miniature hero props, wind-blown instanced grass,
// and CPU-VPS quality scaling ("fast" | "balanced" | "high").
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { rng, stoneTex, stoneBump, woodTex, groundTex, boardTex } from "./tex";
import type { HeroPropKind, LightMood, SetKind } from "../../episode/types";

type LightSpec = {
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  cloudTint: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  sunColor: string;
  sunIntensity: number;
  sunPos: [number, number, number];
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fillColor: string;
  fillIntensity: number;
  charTint: [number, number, number];
  charShade: number;
  lampGlow: number;
  stars: boolean;
};

export const LIGHT_PRESETS: Record<LightMood, LightSpec> = {
  day: {
    skyTop: "#4f8ed8",
    skyMid: "#8cc2f0",
    skyHorizon: "#e9f1f7",
    cloudTint: "rgba(255, 253, 246, 0.78)",
    fogColor: "#d6e6f2",
    fogNear: 18,
    fogFar: 58,
    sunColor: "#fff0d1",
    sunIntensity: 3.1,
    sunPos: [9, 13, 8],
    hemiSky: "#a8d2ff",
    hemiGround: "#8d7252",
    hemiIntensity: 1.05,
    fillColor: "#ffe7c2",
    fillIntensity: 0.55,
    charTint: [1.0, 0.99, 0.96],
    charShade: 0.89,
    lampGlow: 0.15,
    stars: false,
  },
  golden: {
    skyTop: "#4d6fb3",
    skyMid: "#d99b66",
    skyHorizon: "#ffe0a8",
    cloudTint: "rgba(255, 224, 176, 0.75)",
    fogColor: "#f0cfa0",
    fogNear: 16,
    fogFar: 52,
    sunColor: "#ffcf87",
    sunIntensity: 3.45,
    sunPos: [12, 8.5, 6.5],
    hemiSky: "#ffd5a6",
    hemiGround: "#7d5536",
    hemiIntensity: 0.95,
    fillColor: "#ffbe7a",
    fillIntensity: 0.72,
    charTint: [1.04, 0.96, 0.88],
    charShade: 0.85,
    lampGlow: 0.9,
    stars: false,
  },
  sunset: {
    skyTop: "#363c78",
    skyMid: "#b55d6d",
    skyHorizon: "#ffad70",
    cloudTint: "rgba(255, 180, 140, 0.65)",
    fogColor: "#d69480",
    fogNear: 15,
    fogFar: 48,
    sunColor: "#ff9b5e",
    sunIntensity: 3.0,
    sunPos: [-11, 6.5, 5],
    hemiSky: "#e09cb0",
    hemiGround: "#5e3e38",
    hemiIntensity: 0.88,
    fillColor: "#ffb88a",
    fillIntensity: 0.65,
    charTint: [1.04, 0.93, 0.89],
    charShade: 0.82,
    lampGlow: 1.5,
    stars: false,
  },
  night: {
    skyTop: "#0c142e",
    skyMid: "#192852",
    skyHorizon: "#2d3f6b",
    cloudTint: "rgba(112, 138, 190, 0.28)",
    fogColor: "#1b2848",
    fogNear: 13,
    fogFar: 44,
    sunColor: "#9ec0ff",
    sunIntensity: 1.45,
    sunPos: [-8, 12, 7],
    hemiSky: "#4f6ca8",
    hemiGround: "#262336",
    hemiIntensity: 0.72,
    fillColor: "#ffcf8a",
    fillIntensity: 0.6,
    charTint: [0.9, 0.94, 1.04],
    charShade: 0.78,
    lampGlow: 2.8,
    stars: true,
  },
};

const makeSkyTexture = (spec: LightSpec, seed: number): THREE.CanvasTexture => {
  const W = 512;
  const H = 256;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const g = cv.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, spec.skyTop);
  grad.addColorStop(0.36, spec.skyMid);
  grad.addColorStop(0.54, spec.skyHorizon);
  grad.addColorStop(1.0, spec.hemiGround);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);

  const r = rng(seed);
  if (spec.stars) {
    g.fillStyle = "rgba(255, 250, 232, 0.85)";
    for (let i = 0; i < 110; i++) {
      const sx = r() * W;
      const sy = r() * H * 0.44;
      const sr = 0.6 + r() * 1.3;
      g.beginPath();
      g.arc(sx, sy, sr, 0, Math.PI * 2);
      g.fill();
    }
    // Soft moon disc
    const mg = g.createRadialGradient(W * 0.28, H * 0.22, 3, W * 0.28, H * 0.22, 26);
    mg.addColorStop(0, "rgba(255, 249, 224, 0.98)");
    mg.addColorStop(0.32, "rgba(235, 240, 255, 0.5)");
    mg.addColorStop(1, "rgba(180, 200, 255, 0)");
    g.fillStyle = mg;
    g.fillRect(0, 0, W, H * 0.5);
  }

  // Painted miniature clouds
  g.fillStyle = spec.cloudTint;
  for (let i = 0; i < 14; i++) {
    const cx = r() * W;
    const cy = H * (0.16 + r() * 0.27);
    const bw = 26 + r() * 48;
    const bh = 7 + r() * 10;
    for (let p = 0; p < 4; p++) {
      g.beginPath();
      g.ellipse(
        cx + (p - 1.5) * bw * 0.26,
        cy + (r() - 0.5) * bh * 0.6,
        bw * (0.28 + r() * 0.2),
        bh * (0.6 + r() * 0.5),
        0,
        0,
        Math.PI * 2
      );
      g.fill();
    }
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
};

interface SharedMats {
  stone: THREE.MeshStandardMaterial;
  stoneDark: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  woodDark: THREE.MeshStandardMaterial;
  woodLight: THREE.MeshStandardMaterial;
  roofRed: THREE.MeshStandardMaterial;
  roofTeal: THREE.MeshStandardMaterial;
  roofAmber: THREE.MeshStandardMaterial;
  plasterCream: THREE.MeshStandardMaterial;
  plasterWarm: THREE.MeshStandardMaterial;
  plasterSage: THREE.MeshStandardMaterial;
  iron: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  lampEmissive: THREE.MeshStandardMaterial;
  foliage: THREE.MeshStandardMaterial;
  foliageLight: THREE.MeshStandardMaterial;
  board: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  marbleA: THREE.MeshStandardMaterial;
  marbleB: THREE.MeshStandardMaterial;
  paper: THREE.MeshStandardMaterial;
  rug: THREE.MeshStandardMaterial;
}

const makeMats = (quality: "fast" | "balanced" | "high"): SharedMats => {
  const st = stoneTex();
  const sb = stoneBump();
  const wd = woodTex([168, 122, 82], 5, 11);
  const wdk = woodTex([112, 78, 52], 4, 29);
  const wlt = woodTex([214, 178, 126], 6, 47);
  const bd = boardTex();
  const bumpScale = quality === "fast" ? 0.015 : 0.035;

  return {
    stone: new THREE.MeshStandardMaterial({ map: st, bumpMap: sb, bumpScale, roughness: 0.88, metalness: 0.02, color: "#d8cfc0" }),
    stoneDark: new THREE.MeshStandardMaterial({ map: st, bumpMap: sb, bumpScale, roughness: 0.92, metalness: 0.03, color: "#998f80" }),
    wood: new THREE.MeshStandardMaterial({ map: wd, roughness: 0.82, metalness: 0.02 }),
    woodDark: new THREE.MeshStandardMaterial({ map: wdk, roughness: 0.85, metalness: 0.04 }),
    woodLight: new THREE.MeshStandardMaterial({ map: wlt, roughness: 0.78, metalness: 0.02 }),
    roofRed: new THREE.MeshStandardMaterial({ color: "#b94a3e", roughness: 0.78, metalness: 0.04 }),
    roofTeal: new THREE.MeshStandardMaterial({ color: "#3d7a7c", roughness: 0.76, metalness: 0.05 }),
    roofAmber: new THREE.MeshStandardMaterial({ color: "#c9853b", roughness: 0.78, metalness: 0.04 }),
    plasterCream: new THREE.MeshStandardMaterial({ color: "#efe3ca", roughness: 0.9, metalness: 0.0 }),
    plasterWarm: new THREE.MeshStandardMaterial({ color: "#e8c499", roughness: 0.88, metalness: 0.0 }),
    plasterSage: new THREE.MeshStandardMaterial({ color: "#bdd0b4", roughness: 0.88, metalness: 0.0 }),
    iron: new THREE.MeshStandardMaterial({ color: "#3a3f4a", roughness: 0.55, metalness: 0.45 }),
    gold: new THREE.MeshStandardMaterial({ color: "#e3b74c", roughness: 0.35, metalness: 0.65 }),
    lampEmissive: new THREE.MeshStandardMaterial({
      color: "#fff1c2",
      emissive: new THREE.Color("#ffb647"),
      emissiveIntensity: 0.8,
      roughness: 0.2,
    }),
    foliage: new THREE.MeshStandardMaterial({ color: "#528a3f", roughness: 0.86, metalness: 0.0 }),
    foliageLight: new THREE.MeshStandardMaterial({ color: "#76ad47", roughness: 0.84, metalness: 0.0 }),
    board: new THREE.MeshStandardMaterial({ map: bd, roughness: 0.8 }),
    water: new THREE.MeshStandardMaterial({ color: "#3e8aa8", roughness: 0.22, metalness: 0.12 }),
    marbleA: new THREE.MeshStandardMaterial({ color: "#ede6d6", roughness: 0.48, metalness: 0.05 }),
    marbleB: new THREE.MeshStandardMaterial({ color: "#b6aa96", roughness: 0.55, metalness: 0.05 }),
    paper: new THREE.MeshStandardMaterial({ color: "#faf3df", roughness: 0.92 }),
    rug: new THREE.MeshStandardMaterial({ color: "#8c423e", roughness: 0.94, metalness: 0.0 }),
  };
};

const shadowify = <T extends THREE.Object3D>(o: T, cast = true, receive = true): T => {
  o.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = cast;
      c.receiveShadow = receive;
    }
  });
  return o;
};

const makeTree = (mats: SharedMats, seed: number, h = 2.8): THREE.Group => {
  const r = rng(seed);
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.19, h * 0.52, 7), mats.woodDark);
  trunk.position.y = h * 0.26;
  trunk.rotation.z = (r() - 0.5) * 0.08;
  g.add(trunk);

  const puffs = [
    [0, h * 0.68, 0, h * 0.32, mats.foliage],
    [-h * 0.18, h * 0.58, h * 0.08, h * 0.24, mats.foliageLight],
    [h * 0.19, h * 0.61, -h * 0.06, h * 0.25, mats.foliage],
    [0.02, h * 0.86, 0.04, h * 0.22, mats.foliageLight],
  ] as const;
  for (const [x, y, z, rad, mat] of puffs) {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(rad, 1), mat);
    m.position.set(x, y, z);
    m.scale.set(1.08, 0.88, 1.0);
    g.add(m);
  }
  return shadowify(g);
};

const makeLampPost = (mats: SharedMats, height = 2.7): THREE.Group => {
  const g = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.35, 8), mats.iron);
  base.position.y = 0.175;
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.08, height, 8), mats.iron);
  pole.position.y = height / 2 + 0.15;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.06, 0.06), mats.iron);
  arm.position.set(0.18, height + 0.05, 0);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.18, 6), mats.iron);
  cap.position.set(0.34, height - 0.04, 0);
  const bulb = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.24, 6), mats.lampEmissive);
  bulb.position.set(0.34, height - 0.22, 0);
  bulb.castShadow = false;
  g.add(base, pole, arm, cap, bulb);
  return shadowify(g, true, true);
};

const addDioramaGrass = (
  parent: THREE.Group,
  count: number,
  seed: number,
  excludeFn: (x: number, z: number) => boolean
): THREE.InstancedMesh => {
  const r = rng(seed);
  const blade = new THREE.ConeGeometry(0.048, 0.24, 3);
  blade.translate(0, 0.12, 0);
  const mat = new THREE.MeshStandardMaterial({
    color: "#ffffff",
    roughness: 0.88,
    metalness: 0.0,
  });
  const mesh = new THREE.InstancedMesh(blade, mat, count);
  mesh.receiveShadow = true;
  mesh.castShadow = false;

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let placed = 0;
  let guard = 0;
  while (placed < count && guard < count * 8) {
    guard++;
    const x = (r() - 0.5) * 16;
    const z = -9.5 + r() * 14.5;
    if (excludeFn(x, z)) continue;
    dummy.position.set(x, 0.018, z);
    dummy.rotation.set((r() - 0.5) * 0.22, r() * Math.PI * 2, (r() - 0.5) * 0.22);
    const sc = 0.72 + r() * 0.95;
    dummy.scale.set(sc, sc * (0.8 + r() * 0.65), sc);
    dummy.updateMatrix();
    mesh.setMatrixAt(placed, dummy.matrix);
    col.setHSL(0.24 + (r() - 0.5) * 0.05, 0.52 + r() * 0.18, 0.34 + r() * 0.16);
    mesh.setColorAt(placed, col);
    placed++;
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  parent.add(mesh);
  return mesh;
};

const makeMiniatureBase = (mats: SharedMats, groundMat: THREE.Material): THREE.Group => {
  const g = new THREE.Group();
  // Ground deck top at y = 0.0
  const deck = new THREE.Mesh(new THREE.BoxGeometry(24, 0.8, 22), groundMat);
  deck.position.set(0, -0.4, -2.5);
  deck.receiveShadow = true;
  g.add(deck);
  // Subtle wooden maquette rim at the far horizon edge
  const rim = new THREE.Mesh(new THREE.BoxGeometry(24.4, 0.5, 22.4), mats.woodDark);
  rim.position.set(0, -0.58, -2.5);
  g.add(rim);
  return g;
};

const buildCourtyard = (mats: SharedMats, quality: "fast" | "balanced" | "high"): { group: THREE.Group; grass?: THREE.InstancedMesh } => {
  const g = new THREE.Group();
  const grassAt = (x: number, z: number) => {
    const onPath = Math.abs(x) < 1.9 && z > -7.5 && z < 4.5;
    const onPad = Math.hypot(x + 0.3, z - 0.5) < 2.2;
    return onPath || onPad ? 0.0 : 0.85;
  };
  const gTex = groundTex(24, quality === "fast" ? 256 : 512, 0, -2.5, grassAt);
  const gMat = new THREE.MeshStandardMaterial({ map: gTex, roughness: 0.94 });
  g.add(makeMiniatureBase(mats, gMat));

  // Bevelled stone gate wall with arched opening
  const leftWall = new THREE.Mesh(new RoundedBoxGeometry(6.2, 4.8, 1.4, 2, 0.08), mats.stone);
  leftWall.position.set(-4.6, 2.4, -6.4);
  const rightWall = new THREE.Mesh(new RoundedBoxGeometry(6.2, 4.8, 1.4, 2, 0.08), mats.stone);
  rightWall.position.set(4.6, 2.4, -6.4);
  const lintel = new THREE.Mesh(new RoundedBoxGeometry(3.6, 1.6, 1.5, 2, 0.08), mats.stone);
  lintel.position.set(0, 4.1, -6.4);
  g.add(shadowify(leftWall), shadowify(rightWall), shadowify(lintel));

  // Instanced protruding bevelled stones for miniature tactile relief
  const blockGeo = new RoundedBoxGeometry(0.92, 0.44, 0.22, 2, 0.05);
  const r = rng(101);
  const blocks = new THREE.InstancedMesh(blockGeo, mats.stone, 48);
  const dm = new THREE.Object3D();
  const c = new THREE.Color();
  let bi = 0;
  for (const side of [-1, 1]) {
    for (let row = 0; row < 6; row++) {
      for (let colIdx = 0; colIdx < 4; colIdx++) {
        dm.position.set(side * (2.2 + colIdx * 1.15 + (row % 2) * 0.25), 0.35 + row * 0.68, -5.68 + (r() - 0.5) * 0.06);
        dm.scale.set(0.85 + r() * 0.3, 0.9 + r() * 0.18, 0.8 + r() * 0.45);
        dm.updateMatrix();
        blocks.setMatrixAt(bi, dm.matrix);
        const shade = 0.84 + r() * 0.24;
        c.setRGB(shade, shade * 0.97, shade * 0.91);
        blocks.setColorAt(bi, c);
        bi++;
      }
    }
  }
  blocks.instanceMatrix.needsUpdate = true;
  if (blocks.instanceColor) blocks.instanceColor.needsUpdate = true;
  shadowify(blocks);
  g.add(blocks);

  // Red pavilion roof perched above the gate
  const pavBase = new THREE.Mesh(new RoundedBoxGeometry(5.6, 0.45, 2.8, 2, 0.06), mats.woodDark);
  pavBase.position.set(0, 5.05, -6.4);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(4.3, 1.75, 4), mats.roofRed);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1.15, 1, 0.66);
  roof.position.set(0, 6.2, -6.4);
  g.add(shadowify(pavBase), shadowify(roof));

  // Warm wooden shed on left & wooden fence on right
  const shed = new THREE.Mesh(new RoundedBoxGeometry(2.6, 2.2, 2.2, 2, 0.06), mats.wood);
  shed.position.set(-4.3, 1.1, -2.5);
  shed.rotation.y = 0.22;
  const shedRoof = new THREE.Mesh(new RoundedBoxGeometry(3.0, 0.22, 2.6, 2, 0.04), mats.roofAmber);
  shedRoof.position.set(-4.3, 2.32, -2.5);
  shedRoof.rotation.set(0.18, 0.22, 0);
  g.add(shadowify(shed), shadowify(shedRoof));

  for (let i = 0; i < 5; i++) {
    const post = new THREE.Mesh(new RoundedBoxGeometry(0.16, 1.05, 0.16, 1, 0.03), mats.woodDark);
    post.position.set(2.4 + i * 0.95, 0.52, -3.2 + i * 0.15);
    g.add(shadowify(post));
  }
  const rail = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.1, 0.08), mats.wood);
  rail.position.set(4.3, 0.72, -2.9);
  rail.rotation.y = -0.15;
  g.add(shadowify(rail));

  // Cobblestone stepping stones along path (y = 0.02 = 2cm step above deck!)
  for (let i = 0; i < 7; i++) {
    const pad = new THREE.Mesh(new RoundedBoxGeometry(1.1 + (i % 2) * 0.3, 0.04, 0.75, 2, 0.02), mats.stoneDark);
    pad.position.set((i % 2 ? 0.28 : -0.25), 0.02, -5.2 + i * 1.25);
    pad.rotation.y = (r() - 0.5) * 0.25;
    pad.receiveShadow = true;
    g.add(pad);
  }

  // Trees & lantern post
  const t1 = makeTree(mats, 12, 3.4);
  t1.position.set(-5.6, 0, -4.6);
  const t2 = makeTree(mats, 34, 3.1);
  t2.position.set(5.2, 0, -4.4);
  const t3 = makeTree(mats, 56, 2.6);
  t3.position.set(1.8, 0, -8.8);
  const lp = makeLampPost(mats, 2.8);
  lp.position.set(2.15, 0, -4.6);
  lp.rotation.y = Math.PI;
  g.add(t1, t2, t3, lp);

  const grassCount = quality === "high" ? 950 : quality === "balanced" ? 420 : 180;
  const grass = addDioramaGrass(g, grassCount, 202, (x, z) => grassAt(x, z) < 0.2 || z < -5.4);
  return { group: g, grass };
};

const buildWorkshop = (mats: SharedMats, _quality: "fast" | "balanced" | "high") => {
  const g = new THREE.Group();
  g.add(makeMiniatureBase(mats, mats.wood));

  // Cozy miniature studio floor rug (2cm step!)
  const rug = new THREE.Mesh(new RoundedBoxGeometry(5.6, 0.04, 4.2, 1, 0.02), mats.rug);
  rug.position.set(0, 0.02, -0.2);
  rug.receiveShadow = true;
  g.add(rug);

  // Back plaster wall + wooden wainscoting + side wall
  const back = new THREE.Mesh(new RoundedBoxGeometry(11.5, 5.6, 0.5, 2, 0.06), mats.plasterWarm);
  back.position.set(0, 2.8, -4.6);
  const wainscot = new THREE.Mesh(new RoundedBoxGeometry(11.55, 1.5, 0.58, 1, 0.03), mats.woodDark);
  wainscot.position.set(0, 0.75, -4.58);
  const leftW = new THREE.Mesh(new RoundedBoxGeometry(0.5, 5.6, 9.6, 2, 0.06), mats.plasterCream);
  leftW.position.set(-5.5, 2.8, -0.1);
  g.add(shadowify(back), shadowify(wainscot), shadowify(leftW));

  // Warm arched window pane with sunlit glow
  const frame = new THREE.Mesh(new RoundedBoxGeometry(2.3, 2.4, 0.22, 2, 0.04), mats.woodDark);
  frame.position.set(-2.3, 3.0, -4.28);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(1.9, 2.0, 0.08), mats.lampEmissive);
  glass.position.set(-2.3, 3.0, -4.2);
  const barV = new THREE.Mesh(new THREE.BoxGeometry(0.09, 2.05, 0.16), mats.woodDark);
  barV.position.set(-2.3, 3.0, -4.16);
  const barH = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.09, 0.16), mats.woodDark);
  barH.position.set(-2.3, 3.0, -4.16);
  g.add(frame, glass, barV, barH);

  // Hanging pegboard + shelves full of miniature jars/boxes
  const peg = new THREE.Mesh(new RoundedBoxGeometry(2.5, 1.6, 0.12, 1, 0.03), mats.board);
  peg.position.set(1.7, 3.0, -4.28);
  const shelf = new THREE.Mesh(new RoundedBoxGeometry(3.2, 0.16, 0.65, 1, 0.03), mats.woodLight);
  shelf.position.set(1.7, 1.9, -4.0);
  g.add(shadowify(peg), shadowify(shelf));

  const colors = [mats.roofTeal, mats.roofAmber, mats.roofRed, mats.gold, mats.plasterSage];
  for (let i = 0; i < 6; i++) {
    const box = new THREE.Mesh(
      i % 2 === 0 ? new RoundedBoxGeometry(0.36, 0.34, 0.32, 1, 0.04) : new THREE.CylinderGeometry(0.14, 0.16, 0.38, 8),
      colors[i % colors.length]
    );
    box.position.set(0.45 + i * 0.48, 2.16, -3.96);
    g.add(shadowify(box));
  }

  // Background heavy workbench + lamp + stack of crates
  const bench = new THREE.Mesh(new RoundedBoxGeometry(4.2, 1.05, 1.15, 2, 0.06), mats.woodLight);
  bench.position.set(1.7, 0.525, -3.7);
  const paper = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.03, 0.78), mats.paper);
  paper.position.set(1.4, 1.07, -3.65);
  paper.rotation.y = 0.08;
  const crateA = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.85, 0.95, 2, 0.04), mats.wood);
  crateA.position.set(-4.1, 0.425, -3.1);
  crateA.rotation.y = 0.25;
  const crateB = new THREE.Mesh(new RoundedBoxGeometry(0.7, 0.65, 0.7, 2, 0.04), mats.woodLight);
  crateB.position.set(-4.0, 1.175, -3.15);
  crateB.rotation.y = -0.18;
  const lamp = makeLampPost(mats, 2.2);
  lamp.position.set(-3.3, 0, -3.6);
  g.add(shadowify(bench), paper, shadowify(crateA), shadowify(crateB), lamp);

  return { group: g };
};

const buildStreet = (mats: SharedMats, quality: "fast" | "balanced" | "high") => {
  const g = new THREE.Group();
  const grassAt = (x: number, z: number) => (Math.abs(x) < 2.6 || z < -5.8 ? 0 : 0.75);
  const gTex = groundTex(24, quality === "fast" ? 256 : 512, 0, -2.5, grassAt);
  g.add(makeMiniatureBase(mats, new THREE.MeshStandardMaterial({ map: gTex, roughness: 0.94 })));

  // Cobblestone road strip (2cm above deck)
  const road = new THREE.Mesh(new RoundedBoxGeometry(4.6, 0.04, 17, 1, 0.02), mats.stoneDark);
  road.position.set(0, 0.02, -2.2);
  road.receiveShadow = true;
  g.add(road);

  // Two sidewalks (4cm above deck — strict 2cm step!)
  for (const s of [-1, 1]) {
    const walk = new THREE.Mesh(new RoundedBoxGeometry(1.4, 0.08, 17, 1, 0.02), mats.stone);
    walk.position.set(s * 2.9, 0.04, -2.2);
    walk.receiveShadow = true;
    g.add(walk);
  }

  // Row of colourful miniature houses in background
  const houses: [number, number, number, number, THREE.Material, THREE.Material, number][] = [
    [-4.7, -3.6, 3.0, 3.6, mats.plasterCream, mats.roofRed, 0.08],
    [-4.9, 0.1, 2.7, 3.1, mats.plasterSage, mats.roofTeal, 0.05],
    [4.7, -3.4, 3.1, 3.8, mats.plasterWarm, mats.roofAmber, -0.06],
    [4.8, 0.4, 2.8, 3.2, mats.plasterCream, mats.roofRed, -0.04],
    [0.0, -7.8, 4.4, 4.0, mats.plasterWarm, mats.roofTeal, 0],
  ];
  for (const [x, z, w, h, wallMat, roofMat, ry] of houses) {
    const hg = new THREE.Group();
    const body = new THREE.Mesh(new RoundedBoxGeometry(w, h, 2.8, 2, 0.08), wallMat);
    body.position.y = h / 2;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.78, 1.65, 4), roofMat);
    roof.rotation.y = Math.PI / 4;
    roof.position.y = h + 0.78;
    const door = new THREE.Mesh(new RoundedBoxGeometry(0.75, 1.4, 0.12, 1, 0.03), mats.woodDark);
    door.position.set(0, 0.7, 1.4);
    const winL = new THREE.Mesh(new RoundedBoxGeometry(0.62, 0.68, 0.12, 1, 0.02), mats.lampEmissive);
    winL.position.set(-w * 0.25, h * 0.65, 1.4);
    const winR = winL.clone();
    winR.position.x = w * 0.25;
    hg.add(shadowify(body), shadowify(roof), door, winL, winR);
    hg.position.set(x, 0.04, z);
    hg.rotation.y = ry;
    g.add(hg);
  }

  const l1 = makeLampPost(mats, 2.9);
  l1.position.set(-2.45, 0.08, -2.5);
  const l2 = makeLampPost(mats, 2.9);
  l2.position.set(2.45, 0.08, -4.5);
  l2.rotation.y = Math.PI;
  const t1 = makeTree(mats, 71, 2.9);
  t1.position.set(-2.6, 0.04, -6.2);
  const t2 = makeTree(mats, 83, 3.2);
  t2.position.set(2.8, 0.04, -6.6);
  g.add(l1, l2, t1, t2);

  const grassCount = quality === "high" ? 460 : quality === "balanced" ? 220 : 100;
  const grass = addDioramaGrass(g, grassCount, 303, (x, z) => Math.abs(x) < 3.5 || z < -6.0);
  return { group: g, grass };
};

const buildBridge = (mats: SharedMats, quality: "fast" | "balanced" | "high") => {
  const g = new THREE.Group();
  // Water channel recessed at y = -0.35
  const water = new THREE.Mesh(new THREE.BoxGeometry(24, 0.4, 22), mats.water);
  water.position.set(0, -0.55, -2.5);
  water.receiveShadow = true;
  g.add(water);

  // Stone bridge deck spanning camera to background (top at y = 0.0 so characters stand cleanly!)
  const deck = new THREE.Mesh(new RoundedBoxGeometry(5.8, 0.5, 12.5, 2, 0.08), mats.stone);
  deck.position.set(0, -0.25, -1.5);
  deck.receiveShadow = true;
  g.add(shadowify(deck));

  // Parapet stone walls & iron lanterns on both sides
  for (const s of [-1, 1]) {
    const curb = new THREE.Mesh(new RoundedBoxGeometry(0.45, 0.85, 12.2, 2, 0.06), mats.stoneDark);
    curb.position.set(s * 2.75, 0.425, -1.5);
    g.add(shadowify(curb));
    for (let i = 0; i < 4; i++) {
      const cap = new THREE.Mesh(new RoundedBoxGeometry(0.62, 1.08, 0.62, 2, 0.06), mats.stone);
      cap.position.set(s * 2.75, 0.54, -6.2 + i * 3.1);
      g.add(shadowify(cap));
    }
    // Grassy river banks at far left/right
    const bank = new THREE.Mesh(new RoundedBoxGeometry(7.2, 0.65, 18, 2, 0.14), mats.foliage);
    bank.position.set(s * 7.6, -0.28, -3.5);
    g.add(shadowify(bank));
  }

  // Far bank hill + arch tower
  const farBank = new THREE.Mesh(new RoundedBoxGeometry(22, 1.2, 7.5, 2, 0.2), mats.foliageLight);
  farBank.position.set(0, -0.35, -10.5);
  const farHouse = new THREE.Mesh(new RoundedBoxGeometry(3.8, 3.4, 2.8, 2, 0.08), mats.plasterCream);
  farHouse.position.set(-2.6, 1.8, -9.8);
  const farRoof = new THREE.Mesh(new THREE.ConeGeometry(2.8, 1.6, 4), mats.roofRed);
  farRoof.rotation.y = Math.PI / 4;
  farRoof.position.set(-2.6, 4.2, -9.8);
  g.add(shadowify(farBank), shadowify(farHouse), shadowify(farRoof));

  const lp1 = makeLampPost(mats, 2.5);
  lp1.position.set(-2.75, 0.82, -3.1);
  const lp2 = makeLampPost(mats, 2.5);
  lp2.position.set(2.75, 0.82, -3.1);
  lp2.rotation.y = Math.PI;
  const t1 = makeTree(mats, 91, 3.5);
  t1.position.set(2.6, 0.15, -9.2);
  const t2 = makeTree(mats, 97, 3.0);
  t2.position.set(-5.8, 0.02, -4.5);
  const t3 = makeTree(mats, 99, 2.8);
  t3.position.set(5.9, 0.02, -3.8);
  g.add(lp1, lp2, t1, t2, t3);

  const grassCount = quality === "high" ? 360 : quality === "balanced" ? 180 : 90;
  const grass = addDioramaGrass(g, grassCount, 404, (x, z) => Math.abs(x) < 4.5 && z > -7.2);
  return { group: g, grass };
};

const buildHall = (mats: SharedMats, _quality: "fast" | "balanced" | "high") => {
  const g = new THREE.Group();
  g.add(makeMiniatureBase(mats, mats.marbleA));

  // Checkered tiles (2cm step!)
  const tileGeo = new THREE.BoxGeometry(1.3, 0.04, 1.3);
  const tiles = new THREE.InstancedMesh(tileGeo, mats.marbleB, 64);
  const dm = new THREE.Object3D();
  let ti = 0;
  for (let gx = -5; gx <= 5; gx++) {
    for (let gz = -5; gz <= 4; gz++) {
      if ((gx + gz) % 2 !== 0 || ti >= 64) continue;
      dm.position.set(gx * 1.3, 0.02, gz * 1.3);
      dm.updateMatrix();
      tiles.setMatrixAt(ti++, dm.matrix);
    }
  }
  tiles.count = ti;
  tiles.instanceMatrix.needsUpdate = true;
  tiles.receiveShadow = true;
  g.add(tiles);

  // Back grand hall wall + velvet runner (4cm step!)
  const runner = new THREE.Mesh(new RoundedBoxGeometry(2.5, 0.04, 10.5, 1, 0.01), mats.rug);
  runner.position.set(0, 0.05, -0.6);
  runner.receiveShadow = true;
  const back = new THREE.Mesh(new RoundedBoxGeometry(13, 6.2, 0.6, 2, 0.08), mats.plasterCream);
  back.position.set(0, 3.1, -5.8);
  g.add(runner, shadowify(back));

  // Tall classic diorama columns
  for (const x of [-4.2, -2.1, 2.1, 4.2]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 5.2, 12), mats.stone);
    col.position.set(x, 2.6, -5.1);
    const plinth = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.45, 0.95, 1, 0.05), mats.stoneDark);
    plinth.position.set(x, 0.225, -5.1);
    const cap = plinth.clone();
    cap.position.y = 5.25;
    g.add(shadowify(col), shadowify(plinth), shadowify(cap));
  }

  // Gilded framed painting behind centre
  const goldFrame = new THREE.Mesh(new RoundedBoxGeometry(2.5, 2.9, 0.16, 2, 0.04), mats.gold);
  goldFrame.position.set(0, 3.15, -5.42);
  const canvas = new THREE.Mesh(new THREE.BoxGeometry(2.05, 2.45, 0.1), mats.roofTeal);
  canvas.position.set(0, 3.15, -5.36);
  const lampL = makeLampPost(mats, 2.6);
  lampL.position.set(-3.1, 0.04, -3.5);
  const lampR = makeLampPost(mats, 2.6);
  lampR.position.set(3.1, 0.04, -3.5);
  lampR.rotation.y = Math.PI;
  g.add(shadowify(goldFrame), canvas, lampL, lampR);

  return { group: g };
};

export const buildHeroProp = (
  kind: HeroPropKind,
  mats: SharedMats,
  accentHex?: string
): THREE.Group => {
  const g = new THREE.Group();
  const accent = accentHex
    ? new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.65, metalness: 0.1 })
    : mats.roofRed;

  if (kind === "none") return g;
  if (kind === "board") {
    for (const s of [-0.46, 0.46]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.55, 0.08), mats.woodDark);
      leg.position.set(s, 0.77, 0);
      g.add(leg);
    }
    const panel = new THREE.Mesh(new RoundedBoxGeometry(1.25, 0.98, 0.09, 1, 0.03), mats.board);
    panel.position.set(0, 1.18, 0.02);
    const note = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.34, 0.03), mats.paper);
    note.position.set(-0.2, 1.24, 0.07);
    note.rotation.z = -0.06;
    const pin = new THREE.Mesh(new THREE.SphereGeometry(0.04, 8, 8), accent);
    pin.position.set(-0.2, 1.38, 0.09);
    g.add(panel, note, pin);
  } else if (kind === "crate") {
    const b1 = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.85, 0.95, 2, 0.05), mats.wood);
    b1.position.y = 0.425;
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.12, 0.98), accent);
    band.position.y = 0.45;
    g.add(b1, band);
  } else if (kind === "workbench" || kind === "blueprint_table") {
    const top = new THREE.Mesh(new RoundedBoxGeometry(1.65, 0.14, 0.92, 2, 0.04), mats.woodLight);
    top.position.y = 0.88;
    for (const sx of [-0.68, 0.68]) {
      for (const sz of [-0.34, 0.34]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.86, 0.11), mats.woodDark);
        leg.position.set(sx, 0.43, sz);
        g.add(leg);
      }
    }
    const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.025, 0.56), kind === "blueprint_table" ? mats.roofTeal : mats.paper);
    sheet.position.set(0, 0.96, 0);
    sheet.rotation.y = 0.09;
    const obj = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.24, 10), accent);
    obj.position.set(0.54, 1.07, -0.14);
    g.add(top, sheet, obj);
  } else if (kind === "chest") {
    const base = new THREE.Mesh(new RoundedBoxGeometry(1.15, 0.56, 0.72, 2, 0.05), mats.woodDark);
    base.position.y = 0.28;
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1.15, 10, 1, false, 0, Math.PI), mats.wood);
    lid.rotation.z = Math.PI / 2;
    lid.position.y = 0.56;
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.08), mats.gold);
    clasp.position.set(0, 0.52, 0.36);
    g.add(base, lid, clasp);
  } else if (kind === "bell") {
    const stand = new THREE.Mesh(new RoundedBoxGeometry(0.9, 0.16, 0.65, 1, 0.03), mats.woodDark);
    stand.position.y = 0.08;
    for (const s of [-0.34, 0.34]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.35, 0.1), mats.wood);
      p.position.set(s, 0.76, 0);
      g.add(p);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.11, 0.11), mats.woodDark);
    bar.position.y = 1.42;
    const bell = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.45, 14), mats.gold);
    bell.position.y = 1.12;
    g.add(stand, bar, bell);
  } else if (kind === "signpost") {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.85, 8), mats.woodDark);
    post.position.y = 0.925;
    const signA = new THREE.Mesh(new RoundedBoxGeometry(1.1, 0.28, 0.07, 1, 0.02), mats.woodLight);
    signA.position.set(0.18, 1.56, 0);
    signA.rotation.z = 0.05;
    const signB = new THREE.Mesh(new RoundedBoxGeometry(0.95, 0.25, 0.07, 1, 0.02), accent);
    signB.position.set(-0.16, 1.22, 0.04);
    signB.rotation.z = -0.06;
    g.add(post, signA, signB);
  } else if (kind === "barrel_stack") {
    const mk = (x: number, y: number, z: number) => {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.3, 0.76, 12), mats.wood);
      b.position.set(x, y, z);
      const r1 = new THREE.Mesh(new THREE.TorusGeometry(0.315, 0.025, 6, 14), mats.iron);
      r1.rotation.x = Math.PI / 2;
      r1.position.set(x, y + 0.18, z);
      const r2 = r1.clone();
      r2.position.y = y - 0.18;
      g.add(b, r1, r2);
    };
    mk(-0.34, 0.38, 0);
    mk(0.34, 0.38, 0.05);
    mk(0, 1.12, 0.02);
  } else if (kind === "scale_stand") {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.36, 0.14, 12), mats.woodDark);
    base.position.y = 0.07;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 1.25, 8), mats.gold);
    pole.position.y = 0.7;
    const beam = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.06, 0.06), mats.gold);
    beam.position.y = 1.28;
    beam.rotation.z = 0.12;
    const panL = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.14, 0.08, 12), mats.gold);
    panL.position.set(-0.48, 0.92, 0);
    const panR = panL.clone();
    panR.position.set(0.48, 1.04, 0);
    g.add(base, pole, beam, panL, panR);
  } else if (kind === "bridge_model") {
    const table = new THREE.Mesh(new RoundedBoxGeometry(1.65, 0.72, 0.85, 2, 0.04), mats.woodLight);
    table.position.y = 0.36;
    const river = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.04, 0.62), mats.water);
    river.position.y = 0.74;
    const span = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.12, 0.34, 2, 0.03), accent);
    span.position.y = 0.98;
    for (const s of [-0.52, 0.52]) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.32, 0.38), mats.stone);
      pier.position.set(s, 0.86, 0);
      g.add(pier);
    }
    g.add(table, river, span);
  } else if (kind === "lectern") {
    const ped = new THREE.Mesh(new RoundedBoxGeometry(0.68, 1.15, 0.52, 2, 0.04), mats.woodDark);
    ped.position.y = 0.575;
    const top = new THREE.Mesh(new RoundedBoxGeometry(0.86, 0.12, 0.64, 1, 0.03), mats.wood);
    top.position.set(0, 1.2, 0.04);
    top.rotation.x = 0.25;
    const book = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.38), mats.paper);
    book.position.set(0, 1.28, 0.06);
    book.rotation.x = 0.25;
    g.add(ped, top, book);
  }
  return shadowify(g);
};

export class ProceduralDioramaWorld {
  readonly root = new THREE.Group();
  readonly mats: SharedMats;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fill: THREE.DirectionalLight;
  readonly skyTexCache = new Map<LightMood, THREE.CanvasTexture>();
  readonly envCache = new Map<LightMood, THREE.Texture>();
  private readonly setGroup: THREE.Group;
  private readonly grass?: THREE.InstancedMesh;
  private readonly propSlot = new THREE.Group();
  private currentPropKey = "";
  private currentMood: LightMood | null = null;
  private pmrem: THREE.PMREMGenerator;

  constructor(
    public readonly setKind: SetKind,
    private readonly gl: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    quality: "fast" | "balanced" | "high" = "balanced"
  ) {
    this.mats = makeMats(quality);
    this.pmrem = new THREE.PMREMGenerator(gl);
    this.pmrem.compileEquirectangularShader();

    this.sun = new THREE.DirectionalLight("#fff0d1", 3.1);
    this.sun.castShadow = true;
    const mapSize = quality === "high" ? 2048 : quality === "balanced" ? 1024 : 512;
    this.sun.shadow.mapSize.set(mapSize, mapSize);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 36;
    const b = 9.5;
    this.sun.shadow.camera.left = -b;
    this.sun.shadow.camera.right = b;
    this.sun.shadow.camera.top = b;
    this.sun.shadow.camera.bottom = -b;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.03;
    this.root.add(this.sun);

    this.hemi = new THREE.HemisphereLight("#a8d2ff", "#8d7252", 1.0);
    this.root.add(this.hemi);

    this.fill = new THREE.DirectionalLight("#ffe7c2", 0.55);
    this.fill.position.set(-5, 4, 10);
    this.fill.castShadow = false;
    this.root.add(this.fill);

    const built: { group: THREE.Group; grass?: THREE.InstancedMesh } =
      setKind === "workshop"
        ? buildWorkshop(this.mats, quality)
        : setKind === "street"
          ? buildStreet(this.mats, quality)
          : setKind === "bridge"
            ? buildBridge(this.mats, quality)
            : setKind === "hall"
              ? buildHall(this.mats, quality)
              : buildCourtyard(this.mats, quality);

    this.setGroup = built.group;
    this.grass = built.grass;
    this.root.add(this.setGroup);
    this.root.add(this.propSlot);
  }

  applyMood(mood: LightMood): LightSpec {
    const spec = LIGHT_PRESETS[mood] ?? LIGHT_PRESETS.golden;
    if (this.currentMood !== mood) {
      this.currentMood = mood;
      let sky = this.skyTexCache.get(mood);
      if (!sky) {
        sky = makeSkyTexture(spec, mood.length * 97 + 13);
        this.skyTexCache.set(mood, sky);
      }
      let env = this.envCache.get(mood);
      if (!env) {
        env = this.pmrem.fromEquirectangular(sky).texture;
        this.envCache.set(mood, env);
      }
      this.scene.background = sky;
      this.scene.environment = env;
      this.scene.fog = new THREE.Fog(spec.fogColor, spec.fogNear, spec.fogFar);

      this.sun.color.set(spec.sunColor);
      this.sun.intensity = spec.sunIntensity;
      this.sun.position.set(...spec.sunPos);

      this.hemi.color.set(spec.hemiSky);
      this.hemi.groundColor.set(spec.hemiGround);
      this.hemi.intensity = spec.hemiIntensity;

      this.fill.color.set(spec.fillColor);
      this.fill.intensity = spec.fillIntensity;

      this.mats.lampEmissive.emissiveIntensity = spec.lampGlow;
    }
    return spec;
  }

  setHeroProp(prop?: { kind: HeroPropKind; x: number; z: number; yaw?: number; scale?: number; accentColor?: string }) {
    const key = prop ? `${prop.kind}|${prop.accentColor ?? ""}` : "none";
    if (key !== this.currentPropKey) {
      this.currentPropKey = key;
      this.propSlot.clear();
      if (prop && prop.kind !== "none") {
        this.propSlot.add(buildHeroProp(prop.kind, this.mats, prop.accentColor));
      }
    }
    if (prop && prop.kind !== "none") {
      this.propSlot.visible = true;
      this.propSlot.position.set(prop.x, 0.02, prop.z);
      this.propSlot.rotation.y = prop.yaw ?? 0;
      this.propSlot.scale.setScalar(prop.scale ?? 1);
    } else {
      this.propSlot.visible = false;
    }
  }

  animate(frame: number) {
    // Gentle breeze sway on miniature grass so the world is never frozen
    if (this.grass) {
      this.grass.rotation.z = Math.sin(frame * 0.045) * 0.008;
    }
  }

  dispose() {
    this.pmrem.dispose();
    for (const t of this.skyTexCache.values()) t.dispose();
    for (const e of this.envCache.values()) e.dispose();
  }
}
