// Runs scenes on a build of the artwork package and measures what the type asks of its atlas: per
// frame, the stamps wanted (hits, stamps tried, stand-ins) and their pixels, and the time to draw.
// node spikes/13-coverage-map/measure.mjs <artwork build.js> <scene> [cell]
//   scenes: piles300, piles1000 (cards in piles of five, camera over the board),
//           landing (stacked instruction cards close up, a pop-up card over them)

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const [, , buildPath, scene = "piles300", cell = "16"] = process.argv;

let art = readFileSync(buildPath, "utf8");
// Every stamp the type wants each frame, with its size in the atlas.
const HOOKS = [
  ["      frame() {\n        frameNo++;\n      },", "      frame() {\n        frameNo++;\n        globalThis.__trFrame?.(A);\n      },"],
  ["        if (!e) return null;\n        e.shelf.last = frameNo;\n        return e;", "        if (!e) return null;\n        e.shelf.last = frameNo;\n        globalThis.__tr?.(key, e.pw, e.ph);\n        return e;"],
  ["        const ph = Math.min(A, Math.ceil(h) + 2);", "        const ph = Math.min(A, Math.ceil(h) + 2);\n        globalThis.__tr?.(key, pw, ph);"],
  ["          epoch: shelf.epoch\n        };", "          epoch: shelf.epoch,\n          key, pw, ph\n        };"],
  ["      touch(e) {\n        e.shelf.last = frameNo;", "      touch(e) {\n        e.shelf.last = frameNo;\n        globalThis.__tr?.(e.key, e.pw, e.ph);"],
];
for (const [a, b] of HOOKS) {
  if (!art.includes(a)) throw new Error(`hook point not found: ${a.slice(0, 40)}`);
  art = art.replace(a, b);
}

const br = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu"] });
const page = await br.newPage({ viewport: { width: 1000, height: 534 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 200)));
await page.setContent("<!doctype html><meta charset=utf-8><body style=margin:0></body>");
await page.addScriptTag({ content: `globalThis.__coverCell = ${Number(cell)};` });
await page.addScriptTag({ path: `${root}node_modules/p5/lib/p5.min.js` });
await page.addScriptTag({ path: `${root}packages/riso-strands/dist/riso-strands.js` });
await page.addScriptTag({ content: art });

const result = await page.evaluate(
  (scene) =>
    new Promise((done) => {
      const tr = { cur: null, frames: [] };
      globalThis.__trFrame = () => {
        tr.cur = new Map();
        tr.frames.push(tr.cur);
      };
      globalThis.__tr = (key, w, h) => tr.cur?.set(key, w * h);
      const WORDS = ["adventure", "belonging", "equilibrium", "authenticity", "accountability", "ambition", "beauty", "curiosity", "generosity", "integrity", "patience", "simplicity", "courage", "wisdom", "humour", "loyalty", "balance", "freedom", "growth", "honesty"];
      const PARA = "They may be someone else's values. They may be yours in the future. They may have been yours in the past. But not today. Saying no is part of knowing what matters.";
      const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 360, h: 360, clip: false, items }] });
      const paper = { type: "rect", x: 0, y: 0, w: 360, h: 360, corner: 8, swatch: "paper", knockout: true };
      let r = 1;
      const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
      new p5((p) => {
        let a;
        let press;
        let f = 0;
        const path = [];
        const times = [];
        const push = (n, from, to) => {
          for (let k = 0; k < n; k++) {
            const t = k / Math.max(1, n - 1);
            const e = t * t * (3 - 2 * t);
            path.push({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z * (to.z / from.z) ** e });
          }
        };
        p.setup = () => {
          p.pixelDensity(2);
          p.createCanvas(1000, 534, p.WEBGL);
          press = riso.createPress(p, { inks: ["black", "blue"], units: "px", seed: 1 });
          a = riso.artwork(press);
          if (scene === "landing") {
            // Four instruction cards stacked, each a heading and a paragraph; a pop-up card above.
            for (let i = 0; i < 4; i++)
              a.place(doc([paper, { type: "text", x: 24, y: 20, w: 312, h: 40, text: String(i + 1), size: 40, inks: { 0: 1 } }, { type: "text", x: 24, y: 80, w: 312, h: 260, text: PARA, size: 22, inks: { 0: 1 } }]), { x: 40 + i * 18, y: 30 + i * 10, rotate: [-3, 2, -1, 3][i] });
            a.place(doc([paper, { type: "text", x: 24, y: 24, w: 312, h: 312, text: `No.\n\n${PARA}`, size: 22, inks: { 1: 1 } }]), { x: 260, y: 60, rotate: -4 });
            push(40, { x: 260, y: 220, z: 0.9 }, { x: 260, y: 220, z: 3.2 });
            push(60, { x: 260, y: 220, z: 3.2 }, { x: 420, y: 260, z: 3.2 });
            push(40, { x: 420, y: 260, z: 3.2 }, { x: 260, y: 220, z: 0.9 });
          } else {
            const N = scene === "piles1000" ? 1000 : 300;
            const piles = Math.ceil(N / 5);
            const cols = Math.ceil(Math.sqrt(piles));
            const W = cols * 900;
            for (let i = 0; i < N; i++) {
              const pile = Math.floor(i / 5);
              const word = WORDS[i % WORDS.length];
              const items = [paper, { type: "text", x: 20, y: 240, w: 320, h: 60, text: word, size: 40, inks: { 0: 1 } }, { type: "text", x: 20, y: 310, w: 320, h: 40, text: `${word} (n.) what matters, card ${i % 40}`, size: 11, inks: { 0: 1 } }];
              if (i % 4 === 0) items.push({ type: "text", x: 20, y: -40, w: 320, h: 300, text: word[0].toUpperCase(), size: 300, weight: 700, inks: { 1: 1 } });
              a.place(doc(items), { x: (pile % cols) * 900 + (i % 5) * 40 + rnd() * 20, y: Math.floor(pile / cols) * 900 + (i % 5) * 30 + rnd() * 20, rotate: (rnd() - 0.5) * 8 });
            }
            const c = { x: W / 2, y: W / 2, z: 1000 / W };
            const pile1 = { x: 900 + 250, y: 900 + 250, z: 1.2 };
            const pile2 = { x: 900 * 3 + 250, y: 900 * 2 + 250, z: 1.2 };
            push(60, c, pile1);
            push(80, pile1, pile2);
            push(60, pile2, { x: 900 * 3 + 200, y: 900 * 2 + 100, z: 6 });
            push(60, { x: 900 * 3 + 200, y: 900 * 2 + 100, z: 6 }, { ...pile2, z: 0.6 });
            push(60, { ...pile2, z: 0.6 }, c);
          }
        };
        p.draw = () => {
          const cam = path[Math.min(f, path.length - 1)];
          press.view.zoom = cam.z;
          press.view.x = cam.x - 500 / cam.z;
          press.view.y = cam.y - 267 / cam.z;
          const t0 = performance.now();
          a.draw();
          times.push(performance.now() - t0);
          press.print();
          f++;
          if (f >= path.length + 20) {
            p.noLoop();
            const px = tr.frames.map((m) => [...m.values()].reduce((s, v) => s + v, 0));
            const n = tr.frames.map((m) => m.size);
            const sorted = [...times].sort((x, y) => x - y);
            done({
              frames: tr.frames.length,
              stampsAvg: n.reduce((s, v) => s + v, 0) / n.length,
              stampsPeak: Math.max(...n),
              pxAvg: px.reduce((s, v) => s + v, 0) / px.length,
              pxPeak: Math.max(...px),
              drawMs: sorted[Math.floor(sorted.length / 2)],
              drawP95: sorted[Math.floor(sorted.length * 0.95)],
              bars: a.type.stats.bars,
              showing: globalThis.__vis ? globalThis.__vis[0] / globalThis.__vis[1] : null,
            });
          }
        };
      });
    }),
  scene,
);
const A2 = 2048 * 2048;
console.log(
  `${scene.padEnd(10)} cell ${String(cell).padStart(2)}: stamps ${result.stampsAvg.toFixed(0).padStart(4)} avg ${String(result.stampsPeak).padStart(4)} peak; atlas ${((result.pxAvg / A2) * 100).toFixed(0).padStart(3)}% avg ${((result.pxPeak / A2) * 100).toFixed(0).padStart(3)}% peak; draw ${result.drawMs.toFixed(2)} ms median, ${result.drawP95.toFixed(2)} p95${result.showing === null ? "" : `; of the stamped pieces, ${(result.showing * 100).toFixed(0)}% shows`}`,
);
await br.close();
