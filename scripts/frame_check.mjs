// usage: node scripts/frame_check.mjs [step=6] [from=0] [to=TOTAL]
// Renders every step-th frame with inputProps { frameCheck: true } and prints, per shot, the characters that are cut by
// the side / top of the frame (CUT) or stand near a side (EDGE). Crowd extras (folk*) are left out.
import path from "node:path";
import os from "node:os";
import { setupTempDir, resolveBrowser, resolveChromiumOptions, selectTargetComposition } from "./_remotion_env.mjs";

setupTempDir();
const { bundle } = await import("@remotion/bundler");
const { renderStill, selectComposition, getCompositions } = await import("@remotion/renderer");

const [step = "6", from = "0", to] = process.argv.slice(2);
const browserExecutable = resolveBrowser();
const chromiumOptions = resolveChromiumOptions();
const inputProps = { frameCheck: true };
const serveUrl = await bundle({ entryPoint: path.resolve(process.env.BRIDGE_ENTRY || "src/index.ts"), publicDir: path.resolve("public") });
const composition = await selectTargetComposition({ getCompositions, selectComposition, serveUrl, id: process.env.COMP || null, browserExecutable, chromiumOptions, inputProps });
const end = to ? Number(to) : composition.durationInFrames;
const hits = [];
const clip = new Set();
const speeds = [];
const safe = [], cardclip = [];
const onBrowserLog = (l) => {
  if (l.text.startsWith("FRAMECHK|")) hits.push(l.text.split("|").slice(1));
  if (/^(COLLIDE|FLOOR|ZFIGHT|PROPFLOOR|PROPCLIP)\|/.test(l.text)) clip.add(l.text);
  if (l.text.startsWith("CAMSPD|")) speeds.push(l.text.split("|").slice(1).map(Number));
  if (l.text.startsWith("SAFE|")) safe.push(l.text.split("|").slice(1));
  if (l.text.startsWith("CARDCLIP|")) cardclip.push(l.text.split("|").slice(1));
};
const tmp = path.join(os.tmpdir(), "framecheck.jpg");
for (let f = Number(from); f < end; f += Number(step))
  await renderStill({ composition, serveUrl, frame: f, output: tmp, imageFormat: "jpeg", scale: 0.25, browserExecutable, chromiumOptions, inputProps, onBrowserLog, timeoutInMilliseconds: 180000 });
const byShot = new Map();
for (const [f, id, who, x0, x1, y1, kind] of hits) {
  if (who.startsWith("folk")) continue;
  const k = `${id}|${who}|${kind}`, e = byShot.get(k) ?? { id: Number(id), who, kind, frames: [], worst: 0 };
  e.frames.push(Number(f)); e.worst = Math.max(e.worst, Math.abs(Number(x0)), Math.abs(Number(x1)), Number(y1));
  byShot.set(k, e);
}
const rows = [...byShot.values()].sort((a, b) => a.id - b.id || a.who.localeCompare(b.who));
for (const r of rows) console.log(`shot ${r.id}\t${r.kind}\t${r.who}\tframes ${r.frames[0]}-${r.frames[r.frames.length - 1]} (${r.frames.length})\tworst ${r.worst.toFixed(2)}`);
const fast = new Map();
for (const [f, id, px] of speeds) if (px > 25) { const e = fast.get(id) ?? { frames: [], worst: 0 }; e.frames.push(f); e.worst = Math.max(e.worst, px); fast.set(id, e); }
for (const [id, e] of fast) console.log(`shot ${id}\tFAST\tcamera\tframes ${e.frames[0]}-${e.frames[e.frames.length - 1]} (${e.frames.length})\tworst ${e.worst.toFixed(1)} px/f`);
const moving = speeds.filter(([, , px]) => px >= 2).length;
console.log(`camera: ${speeds.length ? Math.round((100 * moving) / speeds.length) : 0} % of sampled frames moving (>= 2 px/f; reference ~65 %)`);
const zf = [...clip].filter((l) => /^(ZFIGHT|PROPFLOOR|PROPCLIP)\|/.test(l));
const cg = new Map();
for (const l of clip) {
  if (/^(ZFIGHT|PROPFLOOR|PROPCLIP)\|/.test(l)) continue;
  const [kind, f, id, who, what] = l.split("|"), k = `${kind}|${id}|${who}|${what}`, e = cg.get(k) ?? [];
  e.push(Number(f)); cg.set(k, e);
}
for (const [k, fs] of [...cg].sort()) { fs.sort((a, b) => a - b); const [kind, id, who, what] = k.split("|"); console.log(`shot ${id}\t${kind}\t${who}\t${what}\tframes ${fs[0]}-${fs[fs.length - 1]} (${fs.length})`); }
for (const l of zf) console.log(l);
console.log(`clipping: ${cg.size} collide/floor problems, ${zf.length} z-fighting / prop-floor problems`);
const group = (list, keyOf) => { const m = new Map(); for (const r of list) { const k = keyOf(r), e = m.get(k) ?? []; e.push(r); m.set(k, e); } return m; };
const safeG = group(safe.filter(([, , who]) => !who.startsWith("folk")), ([, id, who, e]) => `${id}|${who}|${e}`);
for (const [k, rs] of [...safeG].sort((a, b) => Number(a[0].split("|")[0]) - Number(b[0].split("|")[0]))) {
  const [id, who, e] = k.split("|"), fs = rs.map((r) => Number(r[0])).sort((a, b) => a - b);
  const w = rs.reduce((m, r) => ({ x0: Math.min(m.x0, +r[4]), y0: Math.min(m.y0, +r[5]), x1: Math.max(m.x1, +r[6]), y1: Math.max(m.y1, +r[7]), fb: Math.max(m.fb, +r[8]) }), { x0: 9, y0: 9, x1: -9, y1: -9, fb: -9 });
  console.log(`shot ${id}\tSAFE\t${who}\t${e}\tframes ${fs[0]}-${fs[fs.length - 1]} (${fs.length})\tkey box x ${w.x0.toFixed(3)}-${w.x1.toFixed(3)} y ${w.y0.toFixed(3)}-${w.y1.toFixed(3)} feet ${w.fb.toFixed(3)}`);
}
const ccG = group(cardclip, ([, id, who, e]) => `${id}|${who}|${e}`);
for (const [k, rs] of ccG) { const [id, who, e] = k.split("|"), fs = rs.map((r) => Number(r[0])).sort((a, b) => a - b); console.log(`shot ${id}\tCARDCLIP\t${who}\t${e}\tframes ${fs[0]}-${fs[fs.length - 1]} (${fs.length})`); }
console.log(`safe: ${safeG.size} safe-zone problems, ${ccG.size} card-clip problems`);
console.log(`checked ${Math.ceil((end - Number(from)) / Number(step))} frames, ${rows.length + fast.size + safeG.size + ccG.size} problems`);
