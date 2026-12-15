// The print shader against the CPU color model (#25): every overlap of 3 drums, as solids and
// through the dot screen at full coverage, misregistration, and the 125-patch chart of tints.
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

// Bayer appears once per chart: ordered dithers on several drums interlock instead of overlapping
// at random (two 50% checkerboards side by side), as dithered separations do on a real press, so
// the mixing model doesn't apply to them.

/**
 * Prints the 125-patch chart (every mix of 0, 25, 50, 75 and 100% on 3 drums) and returns the ΔE2000
 * of each patch's mean color against the color model. A halftone patch is a mosaic of the overlap
 * colors, so its mean is the overlaps mixed by area: Demichel weights, linear light. Yule–Nielsen
 * is off (n = 1): it only acts on antialiased edge pixels, so it would test the pixel size, not
 * the screen.
 * @param {import("@playwright/test").Page} page
 * @param {string[]} screens
 */
async function chart(page, screens) {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  await page.addScriptTag({ content: bundle });
  return page.evaluate(async (screens) => {
    const T = /** @type {any} */ (window).__risoTest;
    const P5 = /** @type {any} */ (window).p5;
    const TONES = [0, 0.25, 0.5, 0.75, 1];
    const S = 64; // patch size: 10 cells of the screen
    const COLS = 25;
    const W = COLS * S;
    const H = 5 * S;
    const tone = (/** @type {number} */ n, /** @type {number} */ k) => TONES[Math.floor(n / 5 ** k) % 5];
    // sRGB (D65) linear RGB to XYZ, and its white.
    const toLab = (/** @type {number[]} */ c) => {
      const xyz = [
        0.4124 * c[0] + 0.3576 * c[1] + 0.1805 * c[2],
        0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2],
        0.0193 * c[0] + 0.1192 * c[1] + 0.9505 * c[2],
      ];
      const wp = [0.9505, 1, 1.089];
      const f = (/** @type {number} */ t) =>
        t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29;
      const [fx, fy, fz] = xyz.map((v, i) => f(v / wp[i]));
      return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
    };
    return await new Promise((resolve, reject) => {
      new P5((/** @type {any} */ p) => {
        p.setup = () => {
          try {
            p.createCanvas(W, H, p.WEBGL);
            p.pixelDensity(1);
            const prim = T.neugebauerPrimaries({
              inks: ["fluorescentPink", "blue", "yellow"],
              order: [0, 1, 2],
            });
            const P = Array.from({ length: 8 }, (_, m) => [prim[3 * m], prim[3 * m + 1], prim[3 * m + 2]]);
            const angles = [15, 75, 0];
            const drums = [0, 1, 2].map((k) => {
              const fb = p.createFramebuffer({ antialias: false, density: 1 });
              fb.begin();
              p.background(0);
              p.noStroke();
              for (let n = 0; n < 125; n++) {
                p.fill(Math.round(tone(n, k) * 255));
                p.rect(-W / 2 + (n % COLS) * S, -H / 2 + Math.floor(n / COLS) * S, S, S);
              }
              fb.end();
              return {
                framebuffer: fb,
                offset: [0, 0],
                rotation: 0,
                angle: (angles[k] * Math.PI) / 180,
                cell: 6.4,
                visible: 1,
                invert: 0,
              };
            });
            const state = {
              drums,
              P,
              yn: 1,
              spread: 0,
              page: [W, H],
              origin: [0, 0],
              elliptical: T.ellipticalTexture(p),
              bayer: T.bayerTexture(p),
            };
            T.createPrinter(p, { drums: 3, screens }, state).draw();
            p.loadPixels();
            const dE = [];
            for (let n = 0; n < 125; n++) {
              const x0 = (n % COLS) * S;
              const y0 = Math.floor(n / COLS) * S;
              const sum = [0, 0, 0];
              let count = 0;
              // The interior: patch edges mix with the neighbors.
              for (let y = y0 + 6; y < y0 + S - 6; y++) {
                for (let x = x0 + 6; x < x0 + S - 6; x++) {
                  const i = 4 * (y * W + x);
                  for (let c = 0; c < 3; c++) sum[c] += T.srgb8ToLinear(p.pixels[i + c]);
                  count++;
                }
              }
              const want = [0, 0, 0];
              for (let m = 0; m < 8; m++) {
                let w = 1;
                for (let k = 0; k < 3; k++) w *= m & (1 << k) ? tone(n, k) : 1 - tone(n, k);
                for (let c = 0; c < 3; c++) want[c] += w * P[m][c];
              }
              dE.push(T.deltaE2000(toLab(sum.map((v) => v / count)), toLab(want)));
            }
            resolve(dE);
          } catch (e) {
            reject(String(e));
          }
        };
      });
    });
  }, screens);
}

for (const screens of [
  ["dot", "dot", "dot"],
  ["line", "line", "line"],
  ["dot", "line", "dot"],
  ["square", "square", "square"],
  ["elliptical", "elliptical", "elliptical"],
  ["bayer", "dot", "line"],
  ["elliptical", "square", "bayer"],
]) {
  test(`125-patch chart, ${screens.join("/")} screens: each patch prints its tones`, async ({ page }) => {
    const dE = await chart(page, screens);
    const sorted = [...dE].sort((a, b) => a - b);
    const mean = dE.reduce((a, b) => a + b) / dE.length;
    // ΔE 1 is about the smallest visible difference.
    expect(mean).toBeLessThan(1);
    expect(sorted.at(-1)).toBeLessThan(2.5);
  });
}
