// Assembles the phone pages, served from the Mac over Wi-Fi: the print A/B (index.html), the
// artwork passes A/B (layout.html) and the GPU's basic costs (costs.html).
//   node tools/print-ab/artifact.mjs --app=<an app's public folder> [--rec=…] [--out=…] [--serve [--port=8077]]
// The pages hold frames of a recorded session (only the artworks on screen then) and only the
// open-licence font files those frames name, beside the libraries, drumroll's source and the
// artwork package's scene builder.
import fs from "node:fs";
import path from "node:path";
import { framesOf } from "../bench-app/replay.js";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const opt = Object.fromEntries(process.argv.slice(2).map((a) => [...a.replace(/^--/, "").split("="), "1"].slice(0, 2)));
const app = path.resolve(opt.app ?? process.env.RISO_BENCH_APP ?? "");
const recPath = path.resolve(opt.rec ?? ".devdata/captures/rec-2026-12-07T06-02-04-954Z.json");
const out = path.resolve(opt.out ?? path.join(root, ".devdata/print-ab-artifact"));
if (!opt.app && !process.env.RISO_BENCH_APP) throw new Error("--app=<an app's public folder> is needed for its fonts");

fs.rmSync(out, { recursive: true, force: true });
/** Copies a file to the same place under `out` (following links). */
const copy = (/** @type {string} */ from, /** @type {string} */ to = path.relative(root, from)) => {
  const dest = path.join(out, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(fs.realpathSync(from), dest);
};
const write = (/** @type {string} */ to, /** @type {string} */ text) => {
  const dest = path.join(out, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, text);
};

// The code: the page, the A/B, drumroll's source, the libraries.
copy(path.join(root, "tools/print-ab/phone.html"), "index.html");
copy(path.join(root, "tools/layout-ab/phone.html"), "layout.html");
copy(path.join(root, "tools/print-ab/bake.html"), "bake.html");
copy(path.join(root, "tools/gpu-costs/phone.html"), "costs.html");
copy(path.join(root, "tools/gpu-costs/costs.js"));
for (const f of ["tools/print-ab/ab.js", "tools/layout-ab/ab.js", "tools/layout-ab/frame.js", "tools/bench-app/replay.js", "tools/bench-app/js-speed.js", "tools/bench-app/press.json"])
  copy(path.join(root, f));
// The scene builder the artwork A/B reuses, and what it imports.
for (const f of ["render.js", "pack.js", "scene.js", "shader.js", "coverage.js", "schema.js"])
  copy(path.join(root, "packages/drumroll-layout/src", f));
const walk = (/** @type {string} */ dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".js")) copy(p);
  }
};
walk(path.join(root, "packages/drumroll/src"));
copy(path.join(root, "packages/drumroll-layout/node_modules/p5/lib/p5.min.js"));
copy(path.join(root, "packages/drumroll-p5/dist/drumroll-p5.js"));
copy(path.join(root, "packages/drumroll-layout/dist/drumroll-layout.js"));

// One frame of the recording: the one the Mac runs use (60% of the way through).
const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
const frames = framesOf(rec, 1);
const f = frames[Math.floor(frames.length * 0.6)];
/** @type {Record<string, unknown>} */
const artworks = {};
for (const [id] of f.scene) artworks[id] = rec.artworks[id];
write("rec.json", JSON.stringify({ window: rec.window, dpr: rec.dpr, artworks, draws: [{ t: f.t, scene: f.scene, view: f.view }] }));
// The artwork A/B's frames: the four the Mac runs use (20%, 40%, 60%, 80% of the way through).
const picked = [0.2, 0.4, 0.6, 0.8].map((x) => frames[Math.floor(frames.length * x)]);
for (const g of picked) for (const [id] of g.scene) artworks[id] = rec.artworks[id];
write(
  "rec-layout.json",
  JSON.stringify({ window: rec.window, dpr: rec.dpr, artworks, draws: picked.map((g) => ({ t: g.t, scene: g.scene, view: g.view })) }),
);

// The fonts that frame names: the app's open-licence faces (fonts-ofl), Latin files only.
const named = new Set();
const find = (/** @type {unknown} */ o) => {
  if (Array.isArray(o)) o.forEach(find);
  else if (o && typeof o === "object") {
    const r = /** @type {Record<string, unknown>} */ (o);
    if (typeof r.font === "string") named.add(r.font);
    Object.values(r).forEach(find);
  }
};
find(artworks);
const read = (/** @type {string} */ rel) => {
  try {
    return fs.readFileSync(path.join(app, rel), "utf8");
  } catch {
    return "";
  }
};
// The app's own faces (outside fonts-ofl) carry no licence file: they stay out, and the type
// set in them falls back to the nearest face supplied. The print pass being timed doesn't change.
const left = (JSON.parse(read("cards.json") || "{}").fonts ?? []).filter((/** @type {any} */ x) => named.has(x.family));
write("app/cards.json", JSON.stringify({ fonts: [] }));
for (const sheet of ["fonts-ofl/fonts.css", "fonts-ofl/library.css"]) {
  const kept = [];
  for (const [block, body] of read(sheet).matchAll(/@font-face\s*{([^}]*)}/g)) {
    const field = (/** @type {string} */ k) => body.match(new RegExp(`${k}\\s*:\\s*([^;]+)`))?.[1].trim();
    if (!field("unicode-range")?.startsWith("U+0000-00FF")) continue;
    if (!named.has(field("font-family")?.replace(/['"]/g, ""))) continue;
    const url = field("src")?.match(/url\(([^)]+)\)/)?.[1].replace(/['"]/g, "");
    if (!url) continue;
    copy(path.join(app, "fonts-ofl", url), path.join("app/fonts-ofl", url));
    kept.push(block);
  }
  write(`app/${sheet}`, kept.join("\n"));
}

const files = [];
const list = (/** @type {string} */ dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) list(p);
    else files.push({ as: path.relative(out, p), path: p, bytes: fs.statSync(p).size });
  }
};
list(out);
fs.writeFileSync(path.join(root, ".devdata/print-ab-artifact.files.json"), JSON.stringify(files.map(({ as, path: p }) => ({ as, path: p })), null, 1));
console.log(`${files.length} files, ${(files.reduce((s, x) => s + x.bytes, 0) / 1e6).toFixed(1)} MB in ${out}`);
console.log(`fonts named: ${[...named].join(", ")}; left out (no licence file): ${[...new Set(left.map((/** @type {any} */ x) => x.family))].join(", ") || "none"}`);

if (opt.serve) {
  // For a phone on the same Wi-Fi: serve the page and keep serving.
  const os = await import("node:os");
  const { serve } = await import("../bench-app/serve.mjs");
  const port = Number(opt.port ?? 8077);
  await serve({ root: out, host: "0.0.0.0", port, results: path.join(root, ".devdata/phone") });
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i?.family === "IPv4" && !i.internal)?.address;
  console.log(`on the phone, open http://${lan}:${port}/index.html (print), /bake.html (the print's baked fields), /layout.html (artwork passes) or /costs.html (basic costs)`);
}
