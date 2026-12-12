// Runs the print A/B (ab.html) in Chromium on this Mac's GPU and saves its pictures.
//   node tools/print-ab/run.mjs [--rec=.devdata/captures/rec-….json] [--frame=N] [--runs=8]
//        [--base=<commit>] (drumroll at that commit against the working tree)
//        [--iterations=40] [--batch=30] [--app=<an app's public folder>] [--serve] (keep serving for a phone)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { serve } from "../bench-app/serve.mjs";

const root = path.resolve(new URL("../..", import.meta.url).pathname);
const { chromium } = createRequire(path.join(root, "package.json"))("@playwright/test");
const opt = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const app = opt.app ?? process.env.RISO_BENCH_APP ?? "";
const rec = opt.rec ?? ".devdata/captures/rec-2026-12-07T06-02-04-954Z.json";
// --base: drumroll's source at that commit, for the A/B to load beside the working tree's.
let base = "";
if (opt.base) {
  base = execFileSync("git", ["rev-parse", "--short", opt.base], { cwd: root, encoding: "utf8" }).trim();
  const dir = path.join(root, ".devdata/engines", `drumroll-${base}`);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    const tar = execFileSync("git", ["archive", base, "packages/drumroll/src"], { cwd: root, maxBuffer: 1 << 28 });
    execFileSync("tar", ["-x", "--strip-components=2", "-C", dir], { input: tar });
  }
}
const q = new URLSearchParams({ rec: `/${path.relative(root, path.resolve(rec))}`, frame: opt.frame ?? "-1", runs: opt.runs ?? "8", iterations: opt.iterations ?? "40", batch: opt.batch ?? "30", still: opt.still ?? "0", base, swap: opt.swap ?? "0", unpin: opt.unpin ?? "0", app: app ? "/app/" : "" });

if (opt.serve) {
  // For a phone on the same network: print the page's address and keep serving.
  const server = await serve({ root, app, host: "0.0.0.0", port: Number(opt.port ?? 8077) });
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i?.family === "IPv4" && !i.internal)?.address;
  console.log(`open http://${lan}:${opt.port ?? 8077}/tools/print-ab/ab.html?${q}`);
  void server;
} else {
  const server = await serve({ root, app });
  const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-frame-rate-limit", "--disable-gpu-vsync"] });
  const r = JSON.parse(fs.readFileSync(path.resolve(rec), "utf8"));
  const page = await browser.newPage({ viewport: { width: r.window[0], height: r.window[1] }, deviceScaleFactor: r.dpr });
  page.on("pageerror", (e) => console.log("page error:", String(e).slice(0, 2000)));
  if (opt.verbose) page.on("console", (m) => console.log("  ", m.text().slice(0, 300)));
  await page.goto(`${server.base}/tools/print-ab/ab.html?${q}`);
  const res = await page.evaluate(() => /** @type {any} */ (window).__ab).catch((e) => ({ error: String(e) }));
  await browser.close();
  server.close();
  if (res.error) {
    console.log("failed:", res.error.slice(0, 4000));
    process.exit(1);
  }
  const out = path.join(root, ".devdata/print-ab", new Date().toISOString().replace(/[:.]/g, "-"));
  fs.mkdirSync(out, { recursive: true });
  for (const [k, url] of Object.entries(res.shots)) fs.writeFileSync(path.join(out, `${k}.png`), Buffer.from(String(url).split(",")[1], "base64"));
  const { shots, ...rest } = res;
  fs.writeFileSync(path.join(out, "result.json"), JSON.stringify(rest, null, 1));
  if (base) {
    const { shots, ...rest } = res;
    void shots;
    console.log(JSON.stringify(rest, null, 1));
  } else console.log(JSON.stringify({ glError: res.glError, size: res.size, look: res.look, timing: Object.fromEntries(Object.entries(res.timing).map(([k, v]) => [k, { median: v.median, p90: v.p90 }])), breakdown: res.breakdown, engineStats: res.engineStats }, null, 1));
  console.log("pictures in", out);
}
