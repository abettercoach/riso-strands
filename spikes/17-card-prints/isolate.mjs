// Spike 17: which step empties the drums? The library alone; after creating the board; after one separation.
import fs from "node:fs";
import { createRequire } from "node:module";
const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const [recPath, out] = process.argv.slice(2);
const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
const ids = Object.keys(rec.artworks);
const card = ids.find((id) => { const a = rec.artworks[id]; return a.items.length === 1 && a.items[0].type === "frame" && a.items[0].w < 600 && JSON.stringify(a).includes("text"); });
const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
for (const step of ["alone", "board", "separation"]) {
  const page = await b.newPage({ viewport: { width: rec.window[0], height: rec.window[1] }, deviceScaleFactor: rec.dpr });
  page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 300)));
  await page.goto("http://127.0.0.1:8040/spikes/17-card-prints/index.html");
  await page.waitForFunction(() => window.p5 && window.riso && window.riso.artwork);
  const png = await page.evaluate(async ({ art0, W, H, step }) => {
    const B = await import("/spikes/17-card-prints/bench.js");
    let p, press, art, job = () => {};
    await new Promise((res) => new p5((pp) => { pp.setup = () => { pp.createCanvas(W, H, pp.WEBGL); pp.noLoop(); p = pp;
      press = riso.createPress(pp, { inks: ["black", "fluorescentPink", "blue", "yellow", "teal"], units: "px" }); art = riso.artwork(press); pp.draw = () => job(); res(); }; }));
    await p.redraw();
    const board = step !== "alone" ? B.createBoard(p, press, art, { rowOf: () => 0, rows: [], paper: [1, 1, 1] }) : null;
    let pl;
    job = () => { if (step === "separation") board.separation("x", art0, 1, true); else { pl = art.place(art0, { x: 14, y: 14, scale: 1, pinned: true, frame: true }); art.draw(); } };
    await p.redraw();
    let shot;
    job = () => { press.print(); shot = p.canvas.toDataURL(); };
    await p.redraw();
    return shot;
  }, { art0: rec.artworks[card], W: rec.window[0], H: rec.window[1], step });
  fs.writeFileSync(`${out}/isolate-${step}.png`, Buffer.from(png.split(",")[1], "base64"));
  await page.close();
}
await b.close();
