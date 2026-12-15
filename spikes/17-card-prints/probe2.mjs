// Spike 17: where each placement lands on the board (by its row id in compB) against where it should.
import fs from "node:fs";
import { createRequire } from "node:module";
const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const [recPath, at = "107"] = process.argv.slice(2);
const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
let last = null; const all = [];
for (const d of rec.draws) { if (!d.scene) continue; if (d.scene !== "same") last = d.scene; all.push(last); }
const fr0 = all.filter((_, i) => i % 8 === 0)[Number(at)]; const fr = process.argv[4] ? fr0.filter((p) => String(p[0]) === process.argv[4]) : fr0;
const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await b.newPage({ viewport: { width: rec.window[0], height: rec.window[1] }, deviceScaleFactor: rec.dpr });
page.on("console", (m) => { if (m.text().startsWith("QUAD")) console.log(m.text()); });
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 300)));
await page.goto("http://127.0.0.1:8040/spikes/17-card-prints/index.html");
await page.waitForFunction(() => window.p5 && window.riso && window.riso.artwork);
console.log(JSON.stringify(await page.evaluate(async ({ fr, artworks, W, H }) => {
  const B = await import("/spikes/17-card-prints/bench.js");
  let p, press, art, job = () => {};
  await new Promise((res) => new p5((pp) => { pp.setup = () => { pp.createCanvas(W, H, pp.WEBGL); pp.noLoop(); p = pp;
    press = riso.createPress(pp, { inks: ["black", "fluorescentPink", "blue", "yellow", "teal"], units: "px" }); art = riso.artwork(press); pp.draw = () => job(); res(); }; }));
  await p.redraw();
  const rows = Array.from({ length: 32 }, () => ({ inks: [[0,0,0],[0,0,0],[0,0,0],[0,0,0],[0,0,0]], screens: [[1,4,0],[1,4,0],[1,4,0],[1,4,0],[1,4,0]], shift: [[0,0],[0,0],[0,0],[0,0],[0,0]] }));
  const ids = fr.map((p) => p[0]);
  const board = B.createBoard(p, press, art, { rowOf: (aid) => 1 + ids.indexOf(aid), rows, paper: [1, 1, 1] });
  globalThis.__log = true; job = () => board.frame(fr, artworks);
  await p.redraw();
  const fb = board.compB;
  const gl = p.drawingContext; let vp; job = () => { fb.begin(); vp = Array.from(gl.getParameter(gl.VIEWPORT)); fb.end(); }; await p.redraw();
  console.log("QUAD fb", fb.width, fb.height, fb.density, "viewport", JSON.stringify(vp), "tex", fb.colorTexture && JSON.stringify([gl.getParameter(gl.MAX_VIEWPORT_DIMS)]));
  fb.loadPixels();
  const px = fb.pixels, w = fb.width * fb.density, h = fb.height * fb.density;
  const box = {};
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const r = Math.round(px[(y * w + x) * 4 + 2] - 0.5); if (r <= 0) continue;
    const bb = (box[r] ??= [1e9, 1e9, -1e9, -1e9]); bb[0] = Math.min(bb[0], x); bb[1] = Math.min(bb[1], y); bb[2] = Math.max(bb[2], x); bb[3] = Math.max(bb[3], y);
  }
  return { size: [w, h], box };
}, { fr, artworks: rec.artworks, W: rec.window[0], H: rec.window[1] })));
console.log("expected (device px, unturned box of the root frame):");
for (const [aid, x, y, s] of fr) { const a = rec.artworks[aid], f = a.items.length === 1 && a.items[0].type === "frame" ? a.items[0] : null; if (f) console.log(aid, "row", 1 + fr.map((p) => p[0]).indexOf(aid), [x + s * (f.x ?? 0), y + s * (f.y ?? 0), x + s * ((f.x ?? 0) + f.w), y + s * ((f.y ?? 0) + f.h)].map((v) => Math.round(v * 2))); }
await b.close();
