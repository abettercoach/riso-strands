// ADR-0014, step 1: the print split into a master pass per drum and a print pass that inks them
// prints what the single pass prints, for every screen, with every effect, pinned and zoomed out.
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

/** The largest channel difference, and the share of pixels off by more than `tol`. */
function diff(/** @type {number[]} */ a, /** @type {number[]} */ b, tol = 2) {
  let max = 0;
  let off = 0;
  for (let i = 0; i < a.length; i += 4) {
    let m = 0;
    for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(a[i + c] - b[i + c]));
    max = Math.max(max, m);
    if (m > tol) off++;
  }
  return { max, off: off / (a.length / 4) };
}

// Two inks, every effect, frozen: tints, a gradient, a solid circle with type-like strokes, a
// pinned card; printed once each way.
const BOTH = (screen, zoom = 1) => `
  const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], screens: "${screen}", units: "px",
    seed: 7, effects: { mottle: true } });
  press.boil.rate = 0;
  press.view.zoom = ${zoom};
  const card = press.swatch({ blue: 0.55, fluorescentPink: 0.8 }, { pinned: true, knockout: true });
  const draw = () => {
    press.clear();
    press.drum(0).draw(() => { p.fill(120); p.rect(-60, -30, 70, 60); p.fill(255); p.circle(20, 0, 36); p.rect(-50, -8, 30, 3); });
    press.drum(1).draw(() => { for (let x = 0; x < 60; x++) { p.fill(x * 4); p.rect(-10 + x, -30, 1, 60); } });
    card.draw(() => p.rect(36, 6, 20, 20));
    press.print();
    return read();
  };
  const one = draw();
  const before = press.printer.source.includes("state.masters");
  press._masters = true;
  const split = draw();
  // The split really ran: the print pass reads the masters.
  return [one, split, before, press.printer.source.includes("state.masters")];`;

for (const screen of ["dot", "square", "elliptical", "line", "grain", "bayer", "solid"]) {
  test(`split print matches the single pass: ${screen}`, async ({ page }) => {
    const [one, split, before, after] = /** @type {any[]} */ (await sketch(page, BOTH(screen)));
    expect([before, after]).toEqual([false, true]);
    const d = diff(one, split);
    expect(d.max).toBeLessThanOrEqual(2);
    expect(d.off).toBe(0);
  });
}

test("split print matches the single pass zoomed out (the screen fades to tone)", async ({ page }) => {
  const [one, split, before, after] = /** @type {any[]} */ (await sketch(page, BOTH("dot", 0.3)));
  expect([before, after]).toEqual([false, true]);
  const d = diff(one, split);
  expect(d.max).toBeLessThanOrEqual(2);
  expect(d.off).toBe(0);
});
