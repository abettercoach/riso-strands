// Counts the workload of an app's recorded sessions (workload.js) in Chromium and writes
// .devdata/workload/<recording>.json plus a summary to stdout:
//   node tools/bench-app/workload.mjs --app=<an app's public folder> [--recs=a.json,b.json] [--every=8]
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { serve } from "./serve.mjs";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const { chromium } = createRequire(path.join(root, "package.json"))("@playwright/test");
const opt = Object.fromEntries(process.argv.slice(2).map((a) => [...a.replace(/^--/, "").split("="), "1"].slice(0, 2)));
const capDir = path.join(root, ".devdata/captures");
const recs = opt.recs
  ? opt.recs.split(",").map((r) => path.resolve(r))
  : fs.readdirSync(capDir).filter((f) => f.startsWith("rec-")).map((f) => path.join(capDir, f))
      .filter((f) => Object.keys(JSON.parse(fs.readFileSync(f, "utf8")).artworks ?? {}).length > 0);
const app = opt.app ?? process.env.RISO_BENCH_APP ?? "";
const server = await serve({ root, app });
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const outDir = path.join(root, ".devdata/workload");
fs.mkdirSync(outDir, { recursive: true });
const q = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
for (const rec of recs) {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("page error:", String(e).slice(0, 300)));
  const url = `${server.base}/tools/bench-app/workload.html?rec=/${path.relative(root, rec)}&every=${opt.every ?? 8}${app ? "&app=/app/" : ""}`;
  await page.goto(url);
  const r = await page.evaluate(() => window.__work);
  await page.close();
  fs.writeFileSync(path.join(outDir, path.basename(rec)), JSON.stringify(r));
  const col = (f) => r.rows.map(f);
  const fmt = (a) => `${q(a, 0.5).toFixed(2)} / ${q(a, 0.9).toFixed(2)} / ${Math.max(...a).toFixed(2)}`;
  console.log(`${path.basename(rec)}: ${r.window.join("×")} @${r.dpr}, ${r.frames} frames over ${r.seconds.toFixed(0)} s, ${r.contents} contents`);
  console.log(`  median / p90 / max: placements ${fmt(col((x) => x.placements))}, papers ${fmt(col((x) => x.papers))}, instances ${fmt(col((x) => x.instances))}, glyphs ${fmt(col((x) => x.byKind.glyph))}`);
  console.log(`  k ${fmt(col((x) => x.k))}, k_vis ${fmt(col((x) => x.kVis))}, k glyph ${fmt(col((x) => x.kByKind.glyph))}, k_vis glyph ${fmt(col((x) => x.kVisByKind.glyph))}`);
  console.log(`  shaded per pixel, today (drums x k) ${fmt(col((x) => x.todayPx))}, new ${fmt(col((x) => x.newPx))}, ratio ${fmt(col((x) => x.todayPx / Math.max(x.newPx, 1e-6)))}`);
  const sum = {};
  for (const x of r.rows) for (const [k, v] of Object.entries(x.split)) sum[k] = (sum[k] ?? 0) + v;
  const tot = Object.values(sum).reduce((a, b) => a + b, 0);
  console.log(`  instances by blend: ${Object.entries(sum).map(([k, v]) => `${k} ${((100 * v) / tot).toFixed(1)}%`).join(", ")}`);
  console.log(`  new contents per second: ${(r.contents / r.seconds).toFixed(2)}`);
}
await browser.close();
server.close();
