// Spike 17: does the library draw a pinned card placed partly above the canvas? Ink pixels in drum 1 by the card's y.
import fs from "node:fs";
import { createRequire } from "node:module";
const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const [recPath, aid = "615"] = process.argv.slice(2);
const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await b.newPage({ viewport: { width: rec.window[0], height: rec.window[1] }, deviceScaleFactor: rec.dpr });
await page.goto("http://127.0.0.1:8040/spikes/17-card-prints/index.html");
await page.waitForFunction(() => window.p5 && window.riso && window.riso.artwork);
console.log(JSON.stringify(await page.evaluate(async ({ art0, W, H }) => {
  let p, press, art, job = () => {};
  await new Promise((res) => new p5((pp) => { pp.setup = () => { pp.createCanvas(W, H, pp.WEBGL); pp.noLoop(); p = pp;
    press = riso.createPress(pp, { inks: ["black", "fluorescentPink", "blue", "yellow", "teal"], units: "px" }); art = riso.artwork(press); pp.draw = () => job(); res(); }; }));
  await p.redraw();
  const out = {};
  let pl;
  for (const y of [37, -100, -300, -500, -700, -730]) {
    for (const frame of [true, false]) {
      job = () => {
        const o = { x: 37, y, scale: 2.83, rotate: 0, pinned: true, frame };
        if (!pl) pl = art.place(art0, o); else { pl.set(art0); pl.move(o); }
        art.draw();
        const f = press.drums[1].framebuffer; f.loadPixels(); let n = 0; for (let i = 0; i < f.pixels.length; i += 4) if (f.pixels[i] > 20) n++;
        out[`y${y} frame:${frame}`] = n;
      };
      await p.redraw();
    }
  }
  return out;
}, { art0: rec.artworks[aid], W: rec.window[0], H: rec.window[1] })));
await b.close();
