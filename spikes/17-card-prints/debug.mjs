// Spike 17 debug: one artwork's drums after the library draws it, and the separation copied from them.
import fs from "node:fs";
import { createRequire } from "node:module";
const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const [recPath, out] = process.argv.slice(2);
const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
const ids = Object.keys(rec.artworks);
const card = process.argv[4] ?? "581"; const SC = Number(process.argv[5] ?? 2.2227);
const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await b.newPage({ viewport: { width: rec.window[0], height: rec.window[1] }, deviceScaleFactor: rec.dpr });
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 300)));
page.on("console", (m) => console.log("LOG", m.text().slice(0, 300)));
await page.goto("http://127.0.0.1:8040/spikes/17-card-prints/index.html");
await page.waitForFunction(() => window.p5 && window.riso && window.riso.artwork);
const shots = await page.evaluate(async ({ art0, W, H, SC }) => {
  const B = await import("/spikes/17-card-prints/bench.js");
  let p, press, art, job = () => {};
  await new Promise((res) => new p5((pp) => { pp.setup = () => { pp.createCanvas(W, H, pp.WEBGL); pp.noLoop(); p = pp;
    press = riso.createPress(pp, { inks: ["black", "fluorescentPink", "blue", "yellow", "teal"], units: "px" }); art = riso.artwork(press); pp.draw = () => job(); res(); }; }));
  const board = B.createBoard(p, press, art, { rowOf: () => 0, rows: [], paper: [1, 1, 1] });
  const out = {};
  let sep;
  await p.redraw(); // p5 drops the first redraw, before setup has finished
  job = () => { sep = board.separation("x", art0, SC, true); };
  await p.redraw();
  console.log("sep", !!sep, JSON.stringify(art.stats));
  for (let i = 0; i < 20 && art.stats.pending; i++) { job = () => { art.draw(); }; await p.redraw(); }
  // The drums as the library left them: print the press.
  job = () => { press.print(); out.drums = p.canvas.toDataURL(); };
  await p.redraw();
  out.info = { sepW: sep.w, sepH: sep.h, L: sep.L, bx: sep.bx, dd: press.drumDensity(), canvas: [p.width, p.height, p.pixelDensity()], drum: [press.drums[0].framebuffer.width, press.drums[0].framebuffer.height, press.drums[0].framebuffer.density] };
  for (const k of ["a", "c"]) {
    job = () => { p.push(); p.resetShader(); p.background(40); p.imageMode(p.CORNER); p.image(sep[k], -W / 2, -H / 2, sep.w / 2, sep.h / 2); p.noFill(); p.stroke(255, 0, 0); p.rect(-W / 2, -H / 2, sep.w / 2, sep.h / 2); p.pop(); out[k] = p.canvas.toDataURL(); };
    await p.redraw();
  }
  return out;
}, { art0: rec.artworks[card], W: rec.window[0], H: rec.window[1], SC });
console.log(JSON.stringify(shots.info));
for (const k of ["drums", "a", "c"]) fs.writeFileSync(`${out}/debug-${k}.png`, Buffer.from(shots[k].split(",")[1], "base64"));
await b.close();
