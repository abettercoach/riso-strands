// Prints the same card with a build's type, for looking at side by side: Latin at several sizes,
// and a line in each script spike 11 used.
// node spikes/14-glyph-stamps/look.mjs <artwork build.js> <out.png> [zoom]
import { LANGS } from "../11-type-atlas/langs.js";
import { chromium, open } from "./page.mjs";

const [, , buildPath, out, zoomArg = "1"] = process.argv;
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu"] });
const page = await open(browser, buildPath, { width: 900, height: 900 });
await page.evaluate(
  ({ langs, zoom }) =>
    new Promise((done) => {
      new p5((p) => {
        let a;
        let press;
        let f = 0;
        p.setup = () => {
          p.pixelDensity(2);
          p.createCanvas(900, 900, p.WEBGL);
          press = riso.createPress(p, { inks: ["black"], units: "px", seed: 1, effects: false, screens: "solid" });
          press.view.zoom = zoom;
          a = riso.artwork(press);
          const items = [];
          let y = 10;
          for (const size of [9, 12, 16, 24, 40, 72]) {
            items.push({ type: "text", x: 10, y, w: 880, h: size * 1.6, text: "Hamburgefonstiv office — Wave ffi 0123", font: "Fraunces", weight: 400, size, inks: { 0: 1 }, wrap: false });
            y += size * 1.5;
          }
          for (const l of langs) {
            items.push({ type: "text", x: 10, y, w: 880, h: 36, text: `${l.name}: ${l.line}`, font: l.font, weight: 400, size: 18, inks: { 0: 1 }, wrap: false, align: l.rtl ? "right" : "left" });
            y += 30;
          }
          a.place({ schema: "riso-artwork", version: 1, units: "px", items });
        };
        p.draw = () => {
          a.draw();
          press.print();
          if (++f > 3 && !a.stats.pending) {
            p.noLoop();
            done(undefined);
          }
          if (f > 400) {
            p.noLoop();
            done(undefined);
          }
        };
      });
    }),
  { langs: LANGS.filter((l) => l.name !== "Emoji"), zoom: Number(zoomArg) },
);
await page.screenshot({ path: out });
console.log(out, await page.evaluate(() => JSON.stringify(globalThis.__glyphs?.glyphStats ?? null)));
await browser.close();
