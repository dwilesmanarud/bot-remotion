// usage: node scripts/bridge-stills.mjs <outPrefix> <frame,frame,...> [scale]  (bundles once, GPU via ANGLE, jpeg)
// BRIDGE_ENTRY=src/sandboxes/<name>/index.tsx renders a sandbox copy instead of the main project entry.
// COMP=<CompositionId> picks a specific composition (defaults to the first registered composition).
import path from "node:path";
import { setupTempDir, resolveBrowser, resolveChromiumOptions, selectTargetComposition } from "./_remotion_env.mjs";

setupTempDir();
const { bundle } = await import("@remotion/bundler");
const { renderStill, selectComposition, getCompositions } = await import("@remotion/renderer");

const [prefix, frames, scale = "0.5"] = process.argv.slice(2);
const browserExecutable = resolveBrowser();
const chromiumOptions = resolveChromiumOptions();
const serveUrl = await bundle({ entryPoint: path.resolve(process.env.BRIDGE_ENTRY || "src/index.ts"), publicDir: path.resolve("public") });
const composition = await selectTargetComposition({ getCompositions, selectComposition, serveUrl, id: process.env.COMP || null, browserExecutable, chromiumOptions });
const onBrowserLog = (l) => { if (l.type === "error" || l.type === "warning") console.log(`[${l.type}]`, l.text.slice(0, 300)); };
for (const f of frames.split(",").map(Number)) {
  const t0 = Date.now();
  await renderStill({
    composition, serveUrl, frame: f, output: `${prefix}${f}.jpg`, imageFormat: "jpeg", jpegQuality: 88,
    scale: Number(scale), browserExecutable, chromiumOptions, timeoutInMilliseconds: 180000, onBrowserLog,
  });
  console.log("still", f, ((Date.now() - t0) / 1000).toFixed(1) + "s");
}
