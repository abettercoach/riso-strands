// The print shader against the CPU color model (#25): every overlap of 3 drums, as solids and
// through the dot screen at full coverage, plus misregistration.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");

/** @type {string} */
let bundle;
test.beforeAll(async () => {
  const out = await build({
    entryPoints: [new URL("print-entry.js", import.meta.url).pathname],
    bundle: true,
    format: "iife",
    write: false,
  });
  bundle = out.outputFiles[0].text;
});

/**
 * Renders 8 patches (one per overlap of 3 drums) and returns their center pixels and the colors
 * the CPU model expects.
 * @param {import("@playwright/test").Page} page
 * @param {object} opts
 */
async function render(page, opts) {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  await page.addScriptTag({ content: bundle });
  return page.evaluate(async (o) => {
    const T = /** @type {any} */ (window).__risoTest;
    const P5 = /** @type {any} */ (window).p5;
    const W = 128;
    const H = 64;
    const C = 32; // patch size
    return await new Promise((resolve, reject) => {
      new P5((/** @type {any} */ p) => {
        p.setup = () => {
          try {
            p.createCanvas(W, H, p.WEBGL);
            p.pixelDensity(1);
            const inks = ["fluorescentPink", "blue", "yellow"];
            const prim = T.neugebauerPrimaries({ inks, order: o.order });
            const P = Array.from({ length: 8 }, (_, m) => [prim[3 * m], prim[3 * m + 1], prim[3 * m + 2]]);
            const drums = [0, 1, 2].map((k) => {
              const fb = p.createFramebuffer({ antialias: false, density: 1 });
              fb.begin();
              p.background(0);
              p.noStroke();
              p.fill(255);
              for (let m = 0; m < 8; m++) {
                if (m & (1 << k)) p.rect(-W / 2 + (m % 4) * C, -H / 2 + Math.floor(m / 4) * C, C, C);
              }
              fb.end();
              return {
                framebuffer: fb,
                offset: o.offsets[k],
                rotation: 0,
                angle: 0.3,
                cell: 6,
                visible: 1,
                invert: 0,
              };
            });
            const state = { drums, P, yn: 1.6, spread: 0, page: [W, H], origin: [0, 0] };
            const printer = T.createPrinter(p, { drums: 3, screens: o.screens }, state);
            printer.draw();
            const got = [];
            const want = [];
            for (let m = 0; m < 8; m++) {
              const x = (m % 4) * C + C / 2;
              const y = Math.floor(m / 4) * C + C / 2;
              got.push(p.get(x, y).slice(0, 3));
              want.push(P[m].map(T.linearToSrgb8));
            }
            resolve({ got, want, probe: o.probe ? o.probe.map(([x, y]) => p.get(x, y).slice(0, 3)) : [] });
          } catch (e) {
            reject(String(e));
          }
        };
      });
    });
  }, opts);
}

/** @param {number[][]} got @param {number[][]} want @param {number} tol */
function expectClose(got, want, tol) {
  for (let m = 0; m < want.length; m++) {
    for (let c = 0; c < 3; c++) {
      expect(
        Math.abs(got[m][c] - want[m][c]),
        `patch ${m} channel ${c}: ${got[m]} vs ${want[m]}`,
      ).toBeLessThanOrEqual(tol);
    }
  }
}

const noOffsets = [
  [0, 0],
  [0, 0],
  [0, 0],
];

test("solid screens: every overlap matches the CPU color model", async ({ page }) => {
  const r = await render(page, {
    screens: ["solid", "solid", "solid"],
    order: [0, 1, 2],
    offsets: noOffsets,
  });
  expectClose(r.got, r.want, 2);
});

test("print order is honored", async ({ page }) => {
  const r = await render(page, {
    screens: ["solid", "solid", "solid"],
    order: [2, 1, 0],
    offsets: noOffsets,
  });
  expectClose(r.got, r.want, 2);
});

test("dot and line screens print full coverage as solid", async ({ page }) => {
  const r = await render(page, { screens: ["dot", "line", "dot"], order: [0, 1, 2], offsets: noOffsets });
  expectClose(r.got, r.want, 2);
});

test("misregistration shifts a drum by its offset", async ({ page }) => {
  // Drum 0 (pink) moved 8 px right: patch 1's pink now starts at x = 40, so x = 36 is paper and
  // x = 44 is pink.
  const r = await render(page, {
    screens: ["solid", "solid", "solid"],
    order: [0, 1, 2],
    offsets: [
      [8, 0],
      [0, 0],
      [0, 0],
    ],
    probe: [
      [36, 16],
      [44, 16],
    ],
  });
  expectClose([r.probe[0]], [r.want[0]], 2);
  expectClose([r.probe[1]], [r.want[1]], 2);
});
