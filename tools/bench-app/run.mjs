// Replays an app's recorded sessions on several engine builds in Chromium (Metal on a Mac), each
// frame timed with the GPU finished, the builds interleaved in shuffled order, and writes the
// results and screenshots to .devdata/bench/<time>/.
//
//   node tools/bench-app/run.mjs [--recs=a.json,b.json] [--engines=0.2.0-beta.5,0.3.0-runs.13,head]
//        [--every=4] [--repeats=2] [--shots=40,120] [--app=<an app's public folder>]
//
// Recordings default to .devdata/captures/rec-*.json that hold artworks. A release not yet in
// .devdata/engines/ is downloaded with gh. "head" is this checkout's dist/ (run `just build` first).
// The app folder (or RISO_BENCH_APP) supplies its fonts, as the app does; without it type prints in
// the fallback path, which isn't what the app runs.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { summarize } from "./replay.js";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const { chromium } = createRequire(path.join(root, "package.json"))("@playwright/test");
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));

const capDir = path.join(root, ".devdata/captures");
const recs = opt.recs
  ? opt.recs.split(",").map((r) => path.resolve(r))
  : fs.readdirSync(capDir).filter((f) => f.startsWith("rec-")).map((f) => path.join(capDir, f))
      .filter((f) => Object.keys(JSON.parse(fs.readFileSync(f, "utf8")).artworks ?? {}).length > 0);
const engines = (opt.engines ?? "0.2.0-beta.5,0.3.0-runs.13").split(",");
const every = Number(opt.every ?? 4);
const repeats = Number(opt.repeats ?? 2);
const app = opt.app ?? process.env.RISO_BENCH_APP ?? "";

for (const e of engines) {
  if (e === "head") continue;
  const dir = path.join(root, ".devdata/engines", e);
  if (fs.existsSync(path.join(dir, `riso-strands-${e}`))) continue;
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("gh", ["release", "download", `v${e}`, "-D", dir, "--clobber"], { stdio: "inherit" });
  const zip = fs.readdirSync(dir).find((f) => f.endsWith(".zip"));
  execFileSync("unzip", ["-oq", zip], { cwd: dir });
  fs.rmSync(path.join(dir, zip));
}

// A static server: the repo at /, the app's public folder at /app/.
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".otf": "font/otf", ".ttf": "font/ttf", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".wasm": "application/wasm" };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = url.startsWith("/app/") && app ? path.join(app, url.slice(5)) : path.join(root, url);
  if (!file.startsWith(root) && !(app && file.startsWith(path.resolve(app)))) return res.writeHead(403).end();
  fs.readFile(file, (err, data) => {
    if (err) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(data);
  });
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}`;

// Every (recording, engine) pair `repeats` times, in shuffled order, so drift in the machine's
// state (heat, other load) doesn't favour one build.
let seed = 12345;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const runs = [];
for (let k = 0; k < repeats; k++) for (const r of recs) for (const e of engines) runs.push({ rec: r, engine: e });
for (let i = runs.length - 1; i > 0; i--) {
  const j = Math.floor(rnd() * (i + 1));
  [runs[i], runs[j]] = [runs[j], runs[i]];
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const outDir = path.join(root, ".devdata/bench", stamp);
fs.mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-frame-rate-limit", "--disable-gpu-vsync"] });
const results = [];
for (const [n, r] of runs.entries()) {
  const rec = JSON.parse(fs.readFileSync(r.rec, "utf8"));
  const page = await browser.newPage({ viewport: { width: rec.window[0], height: rec.window[1] }, deviceScaleFactor: rec.dpr });
  page.on("pageerror", (e) => console.log("  page error:", String(e).slice(0, 300)));
  if (opt.verbose) page.on("console", (m) => console.log("  ", m.text().slice(0, 200)));
  if (opt.verbose) page.on("response", (r) => { if (r.status() >= 400) console.log("   HTTP", r.status(), r.url()); });
  const q = new URLSearchParams({ engine: r.engine, rec: `/${path.relative(root, r.rec)}`, every: String(every), shots: opt.shots ?? "", app: app ? "/app/" : "" });
  process.stdout.write(`[${n + 1}/${runs.length}] ${path.basename(r.rec)} on ${r.engine}… `);
  await page.goto(`${base}/tools/bench-app/replay.html?${q}`);
  const res = await page.evaluate(() => window.__bench).catch((e) => ({ error: String(e) }));
  await page.close();
  if (res.error) {
    console.log("failed:", res.error.slice(0, 300));
    continue;
  }
  console.log(`warm median ${summarize(res.warm).median} ms`);
  for (const [i, url] of Object.entries(res.shots)) fs.writeFileSync(path.join(outDir, `${path.basename(r.rec, ".json")}-${r.engine}-f${i}.png`), Buffer.from(url.split(",")[1], "base64"));
  results.push({ rec: path.basename(r.rec), ...res, shots: Object.keys(res.shots) });
}
await browser.close();
server.close();
fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify({ every, repeats, app: !!app, results }, null, 1));

// One row per (recording, engine): every repeat's frames pooled.
console.log(`\nms per frame, GPU finished (${outDir})`);
console.log(["recording", "engine", "pass", "n", "median", "p90", "p99", ">16.7%", ">33%"].join("\t"));
for (const rec of [...new Set(results.map((r) => r.rec))]) {
  for (const e of engines) {
    const mine = results.filter((r) => r.rec === rec && r.engine === e);
    if (!mine.length) continue;
    for (const p of ["cold", "warm"]) {
      const s = summarize(mine.flatMap((r) => r[p]));
      console.log([rec.slice(4, 23), `${e}${mine[0].board ? " (board)" : ""}`, p, s.n, s.median, s.p90, s.p99, s.over16, s.over33].join("\t"));
    }
  }
}
