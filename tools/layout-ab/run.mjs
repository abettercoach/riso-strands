// Runs the artwork passes A/B (ab.js) in Chromium (Metal on a Mac) on recorded sessions and writes
// .devdata/layout-ab/<time>/<recording>.json, with a summary to stdout:
//   node tools/layout-ab/run.mjs --app=<an app's public folder> [--recs=a.json,b.json]
//        [--frames=0.2,0.4,0.6,0.8] [--iterations=12] [--quality=normal]
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { serve } from "../bench-app/serve.mjs";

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
const outDir = path.join(root, ".devdata/layout-ab", new Date().toISOString().replace(/[:.]/g, "-"));
fs.mkdirSync(outDir, { recursive: true });
for (const rec of recs) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  page.on("pageerror", (e) => console.log("page error:", String(e).slice(0, 2000)));
  page.on("console", (m) => { if (m.type() === "error") console.log("console:", m.text().slice(0, 500)); });
  const q = new URLSearchParams({ rec: `/${path.relative(root, rec)}`, iterations: opt.iterations ?? "12" });
  if (app) q.set("app", "/app/");
  if (opt.frames) q.set("frames", opt.frames);
  if (opt.quality) q.set("quality", opt.quality);
  if (opt.nodepth) q.set("nodepth", "1");
  if (opt.dump) q.set("dump", "1");
  await page.goto(`${server.base}/tools/layout-ab/ab.html?${q}`);
  let r;
  try {
    r = await page.evaluate(() => window.__ab);
  } catch (e) {
    console.log(`${path.basename(rec)}: failed: ${String(e).slice(0, 3000)}`);
    await page.close();
    continue;
  }
  await page.close();
  fs.writeFileSync(path.join(outDir, path.basename(rec)), JSON.stringify(r, null, 1));
  console.log(`${path.basename(rec)}: plates ${r.size.join("×")}, flipY ${r.flipY}, glError ${r.glError}`);
  for (const x of r.results) {
    const worst = (a) => a.reduce((m, c) => ({ mean: Math.max(m.mean, c.mean), max: Math.max(m.max, c.max), over2: Math.max(m.over2, c.over2) }), { mean: 0, max: 0, over2: 0 });
    const f = (c) => `mean ${c.mean} max ${c.max} >2 ${c.over2}`;
    console.log(`  t=${x.t}: ${x.placements} placements, ${x.instances} shapes, ${x.batches} batches → ${x.draws} draws, ${x.papers} papers`);
    console.log(`    look: ink ${f(worst(x.look.ink))}; cut ${f(worst(x.look.cut))}; pin ${f(x.look.pin)}; print ${f(x.print)}`);
    console.log(`    time: today ${x.timing.today.median} ms; new: GPU ${x.timing.new.median} ms, CPU build ${x.timing["new, CPU build"].median} ms, both ${x.timing["new, build and draw"].median} ms`);
  }
}
await browser.close();
server.close();
