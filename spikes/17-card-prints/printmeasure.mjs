// Spike 17, third part: the print pass per card against today's shape, and today's real print for
// calibration (five drums, every effect on), all at 3008 × 1618 device px.
// node spikes/17-card-prints/printmeasure.mjs   (static server at the repo root on 8040)
import { createRequire } from "node:module";
const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit"] });
const page = await b.newPage({ viewport: { width: 1504, height: 809 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 400)));
await page.goto("http://127.0.0.1:8040/spikes/17-card-prints/index.html");
await page.waitForFunction(() => window.p5 && window.riso);
const pair = await page.evaluate(async () => (await import("/spikes/17-card-prints/printbench.js")).run(3008, 1618));
console.log("stand-ins (ms a frame):", JSON.stringify(pair));
const real = await page.evaluate(async () => {
  let p, press, job = () => {};
  await new Promise((res) => new p5((pp) => { pp.setup = () => { pp.createCanvas(1504, 809, pp.WEBGL); pp.noLoop(); p = pp;
    press = riso.createPress(pp, { inks: ["black", "fluorescentPink", "blue", "yellow", "teal"], screens: ["dot", "dot", "line", "grain", "dot"], units: "px",
      effects: { edges: 1, tooth: 1, paperTexture: 1, pinholes: 1, streaks: 1, drift: 1, mottle: 1 } });
    pp.draw = () => job(); res(); }; }));
  await p.redraw();
  const gl = p.drawingContext;
  const px1 = new Uint8Array(4); const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  const out = {};
  for (const fx of ["all", "none"]) {
    if (fx === "none") for (const e of Object.keys(press.effects)) press.effects[e] = 0;
    let ms = [];
    job = () => {
      press.drums.forEach((d, i) => d.draw(() => { p.background(0); p.noStroke(); p.fill(255 * (0.3 + 0.15 * i)); p.rect(-600 + i * 80, -300, 700, 500); }));
      press.print(); sync();
      for (let r = 0; r < 5; r++) { const t = performance.now(); for (let k = 0; k < 20; k++) { press.print(); sync(); } ms.push((performance.now() - t) / 20); }
    };
    await p.redraw(); await p.redraw();
    ms = ms.sort((a, c) => a - c);
    out[fx] = +ms[Math.floor(ms.length / 2)].toFixed(2);
  }
  return out;
});
console.log("today's real print (ms a frame), effects all / none:", JSON.stringify(real));
await b.close();
