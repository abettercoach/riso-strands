// The press's view (ADR-0009): panning moves the print and its texture together, far from the
// origin as near it; zoomed out, rulings coarsen unless exact; maxDensity caps the density.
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

// Two inks, every effect, frozen: a gray field, and a circle whose edges show misregistration.
const PRINT_AT = `
  const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7,
    effects: { mottle: true } });
  press.boil.rate = 0;
  // The view at (x, y); the shapes at a fixed place on the sheet near (bx, by).
  const at = (x, y, bx = 0, by = 0) => {
    press.view.x = x;
    press.view.y = y;
    press.drum(0).draw(() => { p.fill(120); p.rect(bx - 400, by - 300, 4000, 3000); });
    press.drum(1).draw(() => { p.fill(255); p.circle(bx + 20, by, 40); p.fill(90); p.rect(bx - 40, by - 10, 30, 30); });
    press.print();
    return read();
  };`;

/**
 * How a and b differ, with b panned `dx` pixels right: the mean channel difference, and the share
 * of pixels off by more than a rounding step. A few pixels may flip where dots meet near 50%, where
 * the screen's rank jumps and any rounding decides the pixel.
 */
function panDiff(/** @type {number[]} */ a, /** @type {number[]} */ b, /** @type {number} */ dx) {
  let sum = 0;
  let off = 0;
  let n = 0;
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 128 - dx; x++) {
      let m = 0;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(a[(y * 128 + x + dx) * 4 + c] - b[(y * 128 + x) * 4 + c]);
        sum += d;
        m = Math.max(m, d);
      }
      if (m > 8) off++;
      n++;
    }
  }
  return { mean: sum / (3 * n), off: off / n };
}

test("panning moves the print and its texture together", async ({ page }) => {
  const r = /** @type {{a: number[], b: number[], same: number[]}} */ (
    await sketch(page, `${PRINT_AT} return { a: at(0, 0), b: at(16, 0), same: at(0, 0) };`)
  );
  // Compare where both prints show the same part of the sheet.
  const d = panDiff(r.a, r.b, 16);
  expect(d.mean).toBeLessThan(0.5);
  expect(d.off).toBeLessThan(0.005);
  expect(r.same).toEqual(r.a);
});

test("far from the origin, panning still lines up and the print keeps its tones", async ({ page }) => {
  const r = /** @type {{a: number[], b: number[], near: number[], far: number[]}} */ (
    await sketch(
      page,
      `${PRINT_AT}
       const a = at(1e6, 3e5, 1e6, 3e5);
       const b = at(1e6 + 16, 3e5, 1e6, 3e5);
       // The screens alone: lost precision shows as smeared or blocky dots, so a different tone.
       press.effects = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
       const near = at(0, 0);
       const far = at(1e6, 3e5, 1e6, 3e5);
       return { a, b, near, far };`,
    )
  );
  const d = panDiff(r.a, r.b, 16);
  expect(d.mean).toBeLessThan(0.5);
  expect(d.off).toBeLessThan(0.005);
  const mean = (/** @type {number[]} */ px) =>
    px.reduce((s, v, i) => (i % 4 === 3 ? s : s + v), 0) / ((px.length * 3) / 4);
  expect(Math.abs(mean(r.far) - mean(r.near))).toBeLessThan(1);
});

test("zoomed out, rulings coarsen to about 3.5 device pixels; exact keeps them", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"], effects: false });
     press.drum(0).draw(() => { p.fill(128); p.rect(-64, -32, 128, 64); });
     press.print();
     const at1 = press.state.drums[0].cellShown;
     press.view.zoom = 0.1;
     press.print();
     const coarse = press.state.drums[0].cellShown;
     press.view.exact = true;
     press.print();
     return { at1, coarse, exact: press.state.drums[0].cellShown };`,
  );
  expect(r.at1).toBeCloseTo(96 / 13, 5);
  expect(r.coarse).toBeGreaterThanOrEqual(3.5);
  expect(r.coarse).toBeLessThan(7);
  expect(r.exact).toBeCloseTo((96 / 13) * 0.1, 5);
});

test("zoom scales the drawing about the view's top-left", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"], screens: "solid", effects: false, units: "px" });
     press.drum(0).offset = [0, 0];
     press.view.zoom = 2;
     // A 10-px square at the sheet's top-left corner: 20 device pixels at zoom 2.
     press.drum(0).draw(() => { p.fill(255); p.rect(-64, -32, 10, 10); });
     press.print();
     return { in: p.get(18, 18)[0], out: p.get(22, 10)[0], paper: p.get(100, 50)[0] };`,
  );
  expect(r.in).toBeLessThan(r.paper - 50);
  expect(r.out).toBe(r.paper);
});

test("maxDensity caps the print's and the drums' density", async ({ page }) => {
  const r = await sketch(
    page,
    `p.pixelDensity(3);
     const press = riso.createPress(p, { inks: ["blue"], quality: "full", maxDensity: 1.5 });
     press.drum(0).draw(() => { p.fill(255); p.rect(-64, -32, 64, 64); });
     press.print();
     return { print: press.cache.density, drum: press.drum(0).framebuffer.density };`,
  );
  expect(r.print).toBe(1.5);
  expect(r.drum).toBe(1.5);
});
