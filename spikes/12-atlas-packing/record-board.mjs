// Records an atlas trace from the current library on a heavy board: cards in piles (as groups lie on a
// board), a title, a line of small type and every fourth a giant letter, under a camera that starts
// on the whole board, zooms into piles, pans and zooms out.
// node spikes/12-atlas-packing/record-board.mjs <cards> <out.json>

import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const [, , cardsArg = "300", out = "board.json"] = process.argv;
const N = Number(cardsArg);
const root = new URL("../../", import.meta.url).pathname;
// Playwright from the repo's own install.
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
let art = readFileSync(`${root}packages/drumroll-layout/dist/drumroll-layout.js`, "utf8");
// The trace hooks: every stamp the type wants in the atlas each frame (hits, adds tried, stand-ins).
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
const WORDS = ["adventure", "belonging", "equilibrium", "authenticity", "accountability", "ambition", "beauty", "curiosity", "generosity", "integrity", "patience", "simplicity", "courage", "wisdom", "humour", "loyalty", "balance", "freedom", "growth", "honesty"];

const br = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu"] });
const page = await br.newPage({ viewport: { width: 1000, height: 534 }, deviceScaleFactor: 2 });
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 200)));
await page.setContent("<!doctype html><meta charset=utf-8><body style=margin:0></body>");
await page.addScriptTag({ path: `${root}node_modules/p5/lib/p5.min.js` });
await page.addScriptTag({ path: `${root}packages/drumroll-p5/dist/drumroll-p5.js` });
await page.addScriptTag({ content: art });
const trace = await page.evaluate(
  ({ N, WORDS }) =>
    new Promise((done) => {
      const tr = { A: 0, ids: new Map(), frames: [], cur: null };
      globalThis.__trFrame = (A) => {
        tr.A = A;
        tr.cur = [];
        tr.frames.push({ t: Math.round(performance.now()), s: tr.cur });
      };
      globalThis.__tr = (key, w, h) => {
        if (!tr.cur) return;
        let id = tr.ids.get(key);
        if (id === undefined) tr.ids.set(key, (id = tr.ids.size));
        tr.cur.push(id, w, h);
      };
      new p5((p) => {
        let a;
        let press;
        let f = 0;
        const piles = Math.ceil(N / 5);
        const cols = Math.ceil(Math.sqrt(piles));
        const W = cols * 900;
        p.setup = () => {
          p.pixelDensity(2);
          p.createCanvas(1000, 534, p.WEBGL);
          press = riso.createPress(p, { inks: ["black", "blue"], units: "px", seed: 1 });
          a = riso.artwork(press);
          let r = 1;
          const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
          for (let i = 0; i < N; i++) {
            const pile = Math.floor(i / 5);
            const x = (pile % cols) * 900 + (i % 5) * 40 + rnd() * 20;
            const y = Math.floor(pile / cols) * 900 + (i % 5) * 30 + rnd() * 20;
            const word = WORDS[i % WORDS.length];
            const items = [
              { type: "rect", x: 0, y: 0, w: 360, h: 360, corner: 8, swatch: "paper", knockout: true },
              { type: "text", x: 20, y: 240, w: 320, h: 60, text: word, size: 40, inks: { 0: 1 } },
              { type: "text", x: 20, y: 310, w: 320, h: 40, text: `${word} (n.) what matters, card ${i % 40}`, size: 11, inks: { 0: 1 } },
            ];
            if (i % 4 === 0) items.push({ type: "text", x: 20, y: -40, w: 320, h: 300, text: word[0].toUpperCase(), size: 300, weight: 700, inks: { 1: 1 } });
            a.place({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 360, h: 360, clip: false, items }] }, { x, y, rotate: (rnd() - 0.5) * 8 });
          }
        };
        // The camera: overview, into a pile, a pan across piles, deeper into a giant letter, out.
        const path = [];
        const z0 = 1000 / W;
        const push = (n, from, to) => {
          for (let k = 0; k < n; k++) {
            const t = k / (n - 1);
            const e = t * t * (3 - 2 * t);
            path.push({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, z: from.z * (to.z / from.z) ** e });
          }
        };
        const c = { x: W / 2, y: W / 2, z: z0 };
        const pile1 = { x: 900 * 1 + 250, y: 900 * 1 + 250, z: 1.2 };
        const pile2 = { x: 900 * 3 + 250, y: 900 * 2 + 250, z: 1.2 };
        const letter = { x: 900 * 3 + 200, y: 900 * 2 + 100, z: 6 };
        push(60, c, pile1);
        push(80, pile1, pile2);
        push(60, pile2, letter);
        push(60, letter, { ...pile2, z: 0.6 });
        push(60, { ...pile2, z: 0.6 }, c);
        p.draw = () => {
          const cam = path[Math.min(f, path.length - 1)];
          press.view.zoom = cam.z;
          press.view.x = cam.x - 500 / cam.z;
          press.view.y = cam.y - 267 / cam.z;
          a.draw();
          press.print();
          f++;
          if (f >= path.length + 30) {
            p.noLoop();
            done({ A: tr.A, keys: [...tr.ids.keys()].map((k) => k.slice(0, 600)), frames: tr.frames });
          }
        };
      });
    }),
  { N, WORDS },
);
writeFileSync(out, JSON.stringify(trace));
const wants = trace.frames.reduce((n, f) => n + f.s.length / 3, 0);
console.log(`${N} cards: ${trace.frames.length} frames, ${wants} wants → ${out}`);
await br.close();
