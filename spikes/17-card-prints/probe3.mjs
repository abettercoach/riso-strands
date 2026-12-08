// Spike 17: what each tile of one placement holds (ink per channel, coverage), and where its ink sits.
import fs from "node:fs";
import { createRequire } from "node:module";
const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const [recPath, aid = "615", at = "107"] = process.argv.slice(2);
const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
let last = null; const all = [];
for (const d of rec.draws) { if (!d.scene) continue; if (d.scene !== "same") last = d.scene; all.push(last); }
const fr = all.filter((_, i) => i % 8 === 0)[Number(at)].filter((p) => String(p[0]) === aid);
const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await b.newPage({ viewport: { width: rec.window[0], height: rec.window[1] }, deviceScaleFactor: rec.dpr });
page.on("console", (m) => { if (m.text().startsWith("DRAW") || m.text().startsWith("COPIED")) console.log(m.text()); });
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 300)));
await page.goto("http://127.0.0.1:8040/spikes/17-card-prints/index.html");
await page.waitForFunction(() => window.p5 && window.riso && window.riso.artwork);
console.log((await page.evaluate(async ({ fr, artworks, W, H }) => {
  const TB = await import("/spikes/17-card-prints/tiles.js");
  let p, press, art, job = () => {};
  await new Promise((res) => new p5((pp) => { pp.setup = () => { pp.createCanvas(W, H, pp.WEBGL); pp.noLoop(); p = pp;
    press = riso.createPress(pp, { inks: ["black", "fluorescentPink", "blue", "yellow", "teal"], units: "px" }); art = riso.artwork(press); pp.draw = () => job(); res(); }; }));
  await p.redraw();
  const rows = Array.from({ length: 32 }, () => ({ inks: Array(5).fill([0, 0, 0]), screens: Array(5).fill([1, 4, 0]), shift: Array(5).fill([0, 0]) }));
  const board = TB.createTileBoard(p, press, art, { rowOf: () => 0, rows, paper: [1, 1, 1], budgetMB: 4096 });
  globalThis.__log = true; job = () => board.frame(fr, artworks);
  await p.redraw();
  const out = [];
  for (const [k, t] of board.tiles) {
    const count = (f, ch) => { f.loadPixels(); const a = f.pixels; let n = 0, y0 = 1e9, y1 = -1; const w = t.tw;
      for (let i = 0; i < a.length; i += 4) if (a[i + ch] > 20) { n++; const y = Math.floor(i / 4 / w); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return `${n}${n ? `[y${y0}-${y1}]` : ""}`; };
    out.push(`${k.split("|").slice(-1)[0]} ${t.tw}x${t.th} pink(a.g)=${count(t.a, 1)} teal(b.r)=${count(t.b, 0)} cov(b.a)=${count(t.b, 3)}`);
  }
  return out.join("\n");
}, { fr, artworks: rec.artworks, W: rec.window[0], H: rec.window[1] })));
await b.close();
