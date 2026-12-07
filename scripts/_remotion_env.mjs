// Shared Chrome, OpenGL, temp-dir, and Remotion composition helpers for render/QA scripts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function setupTempDir() {
  const tmp = process.env.REMOTION_TMP || os.tmpdir();
  fs.mkdirSync(tmp, { recursive: true });
  process.env.TEMP = process.env.TMP = tmp;
  return tmp;
}

const CHROME_CANDIDATES = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

export function resolveBrowser() {
  return process.env.CHROME_PATH || CHROME_CANDIDATES.find((p) => fs.existsSync(p)) || null;
}

export function resolveChromiumOptions() {
  return { gl: process.env.REMOTION_GL || "angle" };
}

export function resolvePython() {
  return process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
}

export async function selectTargetComposition({ getCompositions, selectComposition, serveUrl, id, browserExecutable, chromiumOptions, inputProps, timeoutInMilliseconds }) {
  if (id) {
    return selectComposition({ serveUrl, id, browserExecutable, chromiumOptions, ...(inputProps ? { inputProps } : {}), ...(timeoutInMilliseconds ? { timeoutInMilliseconds } : {}) });
  }
  const list = await getCompositions(serveUrl, { browserExecutable, chromiumOptions, ...(inputProps ? { inputProps } : {}), ...(timeoutInMilliseconds ? { timeoutInMilliseconds } : {}) });
  if (!list.length) throw new Error("No Remotion compositions found in entry point.");
  return list[0];
}
