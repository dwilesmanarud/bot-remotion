// usage: node scripts/diorama-stills.mjs <outDir> [scale=0.5] [frames=9,62,82,105] [propsJSON]
// Renders test stills of a Diorama sandbox or main entry with Chrome + ANGLE.
import fs from "node:fs";
import path from "node:path";
import { setupTempDir, resolveBrowser, resolveChromiumOptions, selectTargetComposition } from "./_remotion_env.mjs";

setupTempDir();
const { bundle } = await import("@remotion/bundler");
const { renderStill, selectComposition, getCompositions } = await import("@remotion/renderer");

const [out = "out/diorama/t1", scale = "0.5", frames = "9,62,82,105", props = "{}"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browserExecutable = resolveBrowser();
const chromiumOptions = resolveChromiumOptions();
const inputProps = JSON.parse(props);
const serveUrl = await bundle({ entryPoint: path.resolve(process.env.BRIDGE_ENTRY || "src/index.ts"), publicDir: path.resolve("public") });
const composition = await selectTargetComposition({ getCompositions, selectComposition, serveUrl, id: process.env.COMP || null, browserExecutable, chromiumOptions, inputProps, timeoutInMilliseconds: 180000 });
const onBrowserLog = (l) => { if (l.type === "error" || /error|warn/i.test(l.text)) console.log("[browser]", l.type, l.text.slice(0, 300)); };
for (const f of frames.split(",").map(Number)) {
  const t0 = Date.now();
  const file = path.join(out, `f${String(f).padStart(3, "0")}.png`);
  await renderStill({ composition, serveUrl, frame: f, output: file, imageFormat: "png", scale: Number(scale), browserExecutable, chromiumOptions, inputProps, onBrowserLog, timeoutInMilliseconds: 240000 });
  console.log(`frame ${f} -> ${file} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
