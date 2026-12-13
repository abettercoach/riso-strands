// The press's own copy of the print onto the canvas (copy.js): at the print's own size the canvas
// holds what p5's image() put there, byte for byte; stretched, the same but for values halfway
// between two bytes, which the two can round differently by one step; and what a sketch draws
// after the print lands on top as before.
// How often they round differently depends on what draws. Measured at a 2× print on a 3× canvas:
// about 1.5% of the bytes on the software renderer these tests run on, none on an Apple GPU
// (Chrome on Metal), where 2:1 has none either and 1.5:1 has 0.03%. Why the two differ wasn't
// found: not blending, not the depth test, not multisampling, and p5's quad reaches the canvas's
// corners exactly at sizes where they still differ.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");
const bundlePath = new URL("../../dist/riso-strands.js", import.meta.url).pathname;

/**
 * Runs `body(p, riso, read)` in setup on a 128×64 WEBGL canvas; `read()` returns the canvas's RGBA
 * at its own size.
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
              const read = () => {
                const gl = p.drawingContext;
                const a = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
                gl.readPixels(
                  0,
                  0,
                  gl.drawingBufferWidth,
                  gl.drawingBufferHeight,
                  gl.RGBA,
                  gl.UNSIGNED_BYTE,
                  a,
                );
                return a;
              };
              resolve(run(p, /** @type {any} */ (window).riso, read));
            } catch (e) {
              reject(String(e?.stack ?? e));
            }
          };
        });
      }),
    body,
  );
}

// Two inks, every effect, frozen; the print with the press's copy and with p5's image(), and how
// many of the canvas's bytes differ.
const BOTH = `
  const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7, effects: { mottle: true }, ...MORE });
  press.boil.rate = 0;
  press.drum(0).draw(() => { p.fill(120); p.rect(-400, -300, 4000, 3000); });
  press.drum(1).draw(() => { p.fill(255); p.circle(20, 0, 40); p.fill(90); p.rect(-40, -10, 30, 30); });
  const gl = p.drawingContext;
  // What the copy must leave as it found it (p5 remembers what it has bound).
  const state = () => [gl.getParameter(gl.CURRENT_PROGRAM), gl.getParameter(gl.VERTEX_ARRAY_BINDING), gl.getParameter(gl.ACTIVE_TEXTURE), gl.getParameter(gl.TEXTURE_BINDING_2D), gl.isEnabled(gl.DEPTH_TEST), gl.isEnabled(gl.BLEND)];
  let stateKept = null;
  const both = (after = () => {}) => {
    press._bare = true;
    press.print();
    if (press.copier && stateKept === null) {
      const draw = press.copier.draw;
      press.copier.draw = (t) => { const was = state(); draw(t); stateKept = state().every((v, i) => v === was[i]); };
      press.print();
    }
    after();
    const a = read();
    press._bare = false;
    press.print();
    after();
    const b = read();
    let differ = 0, most = 0, set = 0;
    for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d) differ++; most = Math.max(most, d); if (a[i]) set++; }
    return { differ, most, set, bytes: a.length, copied: !!press.copier, stateKept };
  };
`;

test("the press's own copy: the canvas as p5's image() leaves it, at the print's own size", async ({
  page,
}) => {
  const r = await sketch(page, `p.pixelDensity(1); const MORE = {}; ${BOTH} return both();`);
  expect(r.copied).toBe(true);
  expect(r.differ).toBe(0);
  expect(r.set).toBeGreaterThan(r.bytes / 2);
  expect(r.stateKept).toBe(true);
});

test("the press's own copy: a print at 2× stretched over a 3× canvas, the same to within one step", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.pixelDensity(3); const MORE = { display: { pixelDensity: 2 } }; ${BOTH}
     press.view.zoom = 1.7; press.view.x = 12; press.view.y = -7;
     return { ...both(), size: [gl.drawingBufferWidth, gl.drawingBufferHeight], density: press.density() };`,
  );
  expect(r.size).toEqual([384, 192]);
  expect(r.density).toBe(2);
  // Values halfway between two bytes can round the other way: a step, in a few of a hundred bytes
  // here (a software renderer).
  expect(r.most).toBeLessThanOrEqual(1);
  expect(r.differ / r.bytes).toBeLessThan(0.03);
  expect(r.set).toBeGreaterThan(r.bytes / 2);
});

test("the press's own copy: what a sketch draws after the print is on top, as before", async ({ page }) => {
  const r = await sketch(
    page,
    `p.pixelDensity(2); const MORE = {}; ${BOTH}
     const none = both();
     const over = both(() => { p.push(); p.noStroke(); p.fill(255, 0, 0); p.rect(-20, -10, 40, 20); p.fill(0, 0, 255, 128); p.circle(10, 5, 30); p.pop(); });
     // The red rect's middle, read from the last canvas (p5's own way).
     const px = read();
     const i = ((gl.drawingBufferHeight >> 1) * gl.drawingBufferWidth + (gl.drawingBufferWidth >> 1) - 30) * 4;
     return { none, over, mid: [px[i], px[i + 1], px[i + 2]] };`,
  );
  expect(r.none.differ).toBe(0);
  expect(r.over.differ).toBe(0);
  expect(r.mid[0]).toBeGreaterThan(200);
  expect(r.mid[1]).toBeLessThan(60);
});

test("the press's own copy: a sheet smaller than the canvas, and a sketch that left blending as ADD", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.pixelDensity(1); const MORE = { sheet: [90, 40] }; ${BOTH}
     const sheet = both();
     p.blendMode(p.ADD); p.fill(10); p.rect(0, 0, 5, 5);
     const add = both();
     return { sheet, add };`,
  );
  expect(r.sheet.differ).toBe(0);
  expect(r.add.differ).toBe(0);
});
