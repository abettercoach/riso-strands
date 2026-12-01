// Gradients in swatches (ADR-0010), negative overlap, and the composer's shaders: a handful
// however swatches are combined (#47).
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");
const bundlePath = new URL("../../dist/riso-strands.js", import.meta.url).pathname;

/**
 * Runs `body(p, riso, read)` in setup on a 128×64 WEBGL canvas; `read()` returns the canvas's RGBA.
 * @param {import("@playwright/test").Page} page
 * @param {string} body
 */
async function sketch(page, body) {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  await page.addScriptTag({ path: bundlePath });
  return page.evaluate(
    (src) =>
      new Promise((resolve, reject) => {
        const run = new Function("p", "riso", "read", src);
        const P5 = /** @type {any} */ (window).p5;
        new P5((/** @type {any} */ p) => {
          p.setup = () => {
            try {
              p.createCanvas(128, 64, p.WEBGL);
              p.pixelDensity(1);
              const read = () => {
                const gl = p.drawingContext;
                const a = new Uint8Array(128 * 64 * 4);
                gl.readPixels(0, 0, 128, 64, gl.RGBA, gl.UNSIGNED_BYTE, a);
                return Array.from(a);
              };
              resolve(run(p, /** @type {any} */ (window).riso, read));
            } catch (e) {
              reject(String(e));
            }
          };
        });
      }),
    body,
  );
}

// One black ink, flat tints (no screen, no texture), so a pixel's gray is the amount there.
const FLAT = `
  const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
  press.drum(0).offset = [0, 0];
  // How much ink at a pixel (x, y from the top-left): 0 paper, 1 solid.
  const paper = () => { press.clear(); press.print(); return p.get(64, 32)[0]; };
  const P = paper();
  const solid = () => { press.drum(0).draw(() => { p.fill(255); p.rect(-64, -32, 128, 64); }); press.print(); return p.get(64, 32)[0]; };
  const S = solid();
  const ink = (x, y) => (P - p.get(x, y)[0]) / (P - S);
  const fill = (sw, x = -64, y = -32, w = 128, h = 64) => { press.clear(); sw.draw(() => p.rect(x, y, w, h)); press.print(); };`;

test("a linear gradient runs across its area at its angle", async ({ page }) => {
  const r = await sketch(
    page,
    `${FLAT}
     fill(press.swatch({ black: riso.gradient(1, 0, { angle: 90 }) }, { over: [-64, -32, 128, 64] }));
     const down = [ink(64, 1), ink(64, 32), ink(64, 62)];
     fill(press.swatch({ black: riso.gradient(1, 0) }, { over: [-64, -32, 128, 64] }));
     const across = [ink(1, 32), ink(64, 32), ink(126, 32)];
     // Over the left half only: past its end, the end amount.
     fill(press.swatch({ black: riso.gradient(0, 1) }, { over: [-64, -32, 64, 64] }));
     const half = [ink(1, 32), ink(32, 32), ink(100, 32)];
     return { down, across, half };`,
  );
  const near = (/** @type {number} */ a, /** @type {number} */ b) =>
    expect(Math.abs(a - b)).toBeLessThan(0.06);
  near(r.down[0], 1);
  near(r.down[1], 0.5);
  near(r.down[2], 0);
  near(r.across[0], 1);
  near(r.across[1], 0.5);
  near(r.across[2], 0);
  near(r.half[0], 0);
  near(r.half[1], 0.5);
  near(r.half[2], 1);
});

test("a radial gradient runs from the area's center to its edge; it follows the view", async ({ page }) => {
  const r = await sketch(
    page,
    `${FLAT}
     const sw = press.swatch({ black: riso.gradient(1, 0, { radial: true }) }, { over: [-32, -32, 64, 64] });
     fill(sw);
     const at1 = [ink(64, 32), ink(80, 32), ink(96, 32), ink(4, 32)];
     // Panned by 16 and zoomed 2× about the top-left: the area's center moves with the drawing.
     Object.assign(press.view, { x: 16, y: 16, zoom: 2 });
     fill(sw);
     return { at1, panned: [ink(96, 32), ink(64, 32)] };`,
  );
  expect(r.at1[0]).toBeGreaterThan(0.95);
  expect(Math.abs(r.at1[1] - 0.5)).toBeLessThan(0.06);
  expect(r.at1[2]).toBeLessThan(0.04);
  expect(r.at1[3]).toBeLessThan(0.04);
  // The area's center (drawing 0, 0) is now at canvas ((0 + 64 − 16) × 2, (0 + 32 − 16) × 2) = (96, 32).
  expect(r.panned[0]).toBeGreaterThan(0.95);
  expect(Math.abs(r.panned[1] - 0.5)).toBeLessThan(0.06);
});

test('over: "drawn" measures what was drawn; pinned gradients are in canvas pixels', async ({ page }) => {
  const r = await sketch(
    page,
    `${FLAT}
     fill(press.swatch({ black: riso.gradient(1, 0) }, { over: "drawn" }), -32, -32, 32, 64);
     const drawn = [ink(33, 32), ink(48, 32), ink(62, 32)];
     press.view.zoom = 3;
     fill(press.swatch({ black: riso.gradient(1, 0) }, { pinned: true }));
     const pinned = [ink(1, 32), ink(64, 32), ink(126, 32)];
     return { drawn, pinned };`,
  );
  expect(r.drawn[0]).toBeGreaterThan(0.9);
  expect(Math.abs(r.drawn[1] - 0.5)).toBeLessThan(0.08);
  expect(r.drawn[2]).toBeLessThan(0.1);
  expect(r.pinned[0]).toBeGreaterThan(0.95);
  expect(Math.abs(r.pinned[1] - 0.5)).toBeLessThan(0.06);
  expect(r.pinned[2]).toBeLessThan(0.04);
});

test("a negative overlap opens a paper gap around a knockout; a positive one closes it", async ({ page }) => {
  const r = await sketch(
    page,
    `${FLAT}
     const at = (overlap) => {
       press.clear();
       press.drum(0).draw(() => { p.fill(255); p.rect(-64, -32, 128, 64); });
       press.swatch({ black: 0 }, { overlap }).draw(() => p.rect(-16, -16, 32, 32));
       press.print();
       // Just outside the hole's left edge, and just inside it.
       return [ink(45, 32), ink(50, 32)];
     };
     return { none: at(0), gap: at(-3), closed: at(3) };`,
  );
  expect(r.none[0]).toBeGreaterThan(0.95);
  expect(r.none[1]).toBeLessThan(0.05);
  expect(r.gap[0]).toBeLessThan(0.05);
  expect(r.closed[1]).toBeGreaterThan(0.95);
});

test("swatches in any combination compile a handful of shaders", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue", "yellow", "black"], units: "px" });
     const modes = ["cover", "add", "invert"];
     for (let frame = 0; frame < 40; frame++) {
       press.clear();
       for (let i = 0; i < (frame % 7) + 1; i++) {
         const ink = ["blue", "yellow", "black"][(frame + i) % 3];
         const amount = (frame * 7 + i) % 3 === 0 ? riso.gradient(1, (i % 4) / 4, { angle: frame * 9 }) : ((i + 1) % 5) / 4;
         press.swatch({ [ink]: amount }, { mode: modes[(frame + 2 * i) % 3], knockout: i % 2 === 0, pinned: frame % 3 === 0 })
           .draw(() => p.rect(-60 + i * 8, -30 + i * 3, 40, 30));
       }
       press.print();
     }
     return press.composer.shaders.size;`,
  );
  // Before: a shader per pattern of sheets, channels, modes and pins (dozens here). Now: one per
  // drum's count of writes and which of them erode.
  expect(r).toBeLessThanOrEqual(16);
});
