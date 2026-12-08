// The press's view (ADR-0009): panning moves the print and its texture together, far from the
// origin as near it; zoomed out, the display fades, coarsens or keeps detail (ADR-0013); the
// edges' wander follows how big the paper looks; maxDensity caps the density.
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

test("zoomed out: fade keeps the ruling and fades the screen to tone; coarsen doubles it; exact keeps both", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"], effects: false });
     press.drum(0).draw(() => { p.fill(128); p.rect(-64, -32, 128, 64); });
     press.print();
     const at1 = [press.state.drums[0].cellShown, press.state.drums[0].screenShown];
     press.view.zoom = 0.1;
     press.print();
     const fade = [press.state.drums[0].cellShown, press.state.drums[0].screenShown];
     // Faded to tone, the print is flat: every pixel alike.
     const shades = new Set();
     p.loadPixels();
     for (let i = 0; i < p.pixels.length; i += 4) shades.add(p.pixels[i]);
     press.display.zoomedOut = "coarsen";
     press.print();
     const coarsen = [press.state.drums[0].cellShown, press.state.drums[0].screenShown];
     press.display.zoomedOut = "exact";
     press.print();
     const exact = [press.state.drums[0].cellShown, press.state.drums[0].screenShown];
     return { at1, fade, shades: shades.size, coarsen, exact };`,
  );
  expect(r.at1[0]).toBeCloseTo(96 / 13, 5);
  expect(r.at1[1]).toBe(1);
  expect(r.fade[0]).toBeCloseTo((96 / 13) * 0.1, 5);
  expect(r.fade[1]).toBe(0);
  expect(r.shades).toBeLessThanOrEqual(3);
  expect(r.coarsen[0]).toBeGreaterThanOrEqual(3.5);
  expect(r.coarsen[0]).toBeLessThan(7);
  expect(r.coarsen[1]).toBe(1);
  expect(r.exact[0]).toBeCloseTo((96 / 13) * 0.1, 5);
  expect(r.exact[1]).toBe(1);
});

test("view.exact still works, as display.zoomedOut, and warns once", async ({ page }) => {
  const warnings = [];
  page.on("console", (m) => {
    if (m.type() === "warning") warnings.push(m.text());
  });
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"], effects: false });
     press.view.exact = true;
     const a = press.display.zoomedOut;
     press.view.exact = true;
     return { a, exact: press.view.exact };`,
  );
  expect(r.a).toBe("exact");
  expect(r.exact).toBe(true);
  expect(warnings.filter((w) => w.includes("view.exact"))).toHaveLength(1);
});

test("the edges' wander follows how big the paper looks: none at zoom 0.4, all at 2, all when exact", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"], effects: { edges: 1 } });
     press.drum(0).draw(() => { p.fill(255); p.rect(-30, -20, 60, 40); });
     const at = (zoom) => { press.view.zoom = zoom; press.print(); return press.state.at.fx.wobble; };
     const out = { far: at(0.3), z04: at(0.4), z1: at(1), z2: at(2), z4: at(4) };
     press.display.zoomedOut = "exact";
     out.exact = at(0.3);
     press.display.zoomedOut = "fade";
     // The same size on screen at twice the canvas pixels per inch: the same wander.
     press.display.ppi = 192;
     out.ppi = at(0.5);
     press.effects.edges = false;
     press.print();
     out.off = press.state.fx.edges;
     return out;`,
  );
  expect(r.far).toBe(0);
  expect(r.z04).toBeCloseTo(0, 5);
  // ln(2.5) / ln(5) of full (0.5) at zoom 1.
  expect(r.z1).toBeCloseTo((0.5 * Math.log(2.5)) / Math.log(5), 5);
  expect(r.z2).toBeCloseTo(0.5, 5);
  expect(r.z4).toBeCloseTo(0.5, 5);
  expect(r.exact).toBeCloseTo(0.5, 5);
  expect(r.ppi).toBeCloseTo(r.z1, 5);
  expect(r.off).toBe(0);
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

// Pinned drawing (ADR-0009): a card in canvas pixels, over a sheet that pans and zooms.
const PINNED = `
  const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 5,
    effects: { mottle: true } });
  press.boil.rate = 0;
  const sheet = press.swatch({ blue: 0.4, fluorescentPink: 0.3 });
  const card = press.swatch({ blue: 0.55, fluorescentPink: 0.8 }, { pinned: true, knockout: true });
  const at = (x, y, zoom) => {
    Object.assign(press.view, { x, y, zoom });
    press.clear();
    sheet.draw(() => p.rect(-400, -300, 800, 600));
    card.draw(() => p.rect(-24, -24, 48, 48));
    press.print();
    return read();
  };`;

/** The canvas's RGBA inside [x0, x1) × [y0, y1), rows counted from the top. */
function region(/** @type {number[]} */ px, x0 = 44, x1 = 84, y0 = 12, y1 = 52) {
  const out = [];
  for (let y = y0; y < y1; y++) {
    const row = 63 - y;
    for (let x = x0; x < x1; x++) out.push(...px.slice((row * 128 + x) * 4, (row * 128 + x) * 4 + 3));
  }
  return out;
}

test("a pinned card prints the same at every zoom and pan", async ({ page }) => {
  const r = /** @type {number[][]} */ (
    await sketch(
      page,
      `${PINNED} return [at(0, 0, 1), at(37, 11, 0.5), at(-500, 300, 3), at(1e6, 2e5, 0.1)];`,
    )
  );
  // Inside the card, every print is the same. Inset by mottle's reach (up to 12 texture units,
  // about 10 px): whether ink starves depends on the ink around it, here the sheet's.
  const inside = r.map((px) => region(px, 52, 76, 20, 44));
  for (const k of [1, 2, 3]) expect(inside[k]).toEqual(inside[0]);
  // Outside it, the sheet changes with the view.
  const outside = r.map((px) => region(px, 2, 30, 2, 60));
  expect(outside[2]).not.toEqual(outside[0]);
});

test("pinned drawing is in canvas pixels; the view doesn't move it", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"], screens: "solid", effects: false, units: "px" });
     press.drum(0).offset = [0, 0];
     press.view.zoom = 3;
     press.view.x = 40;
     // 10 canvas pixels square at the canvas's top-left.
     press.drum(0).draw(() => { p.fill(255); p.rect(-64, -32, 10, 10); }, { pinned: true });
     press.print();
     return { in: p.get(8, 8)[0], out: p.get(14, 14)[0], paper: p.get(100, 50)[0] };`,
  );
  expect(r.in).toBeLessThan(r.paper - 50);
  expect(r.out).toBe(r.paper);
});

test("the pin follows drawing order: sheet drawing over a pinned card is anchored to the sheet", async ({
  page,
}) => {
  const r = /** @type {number[][]} */ (
    await sketch(
      page,
      `${PINNED}
       const top = press.swatch({ blue: 0.5 });
       const over = (x, y, zoom) => {
         Object.assign(press.view, { x, y, zoom });
         press.clear();
         sheet.draw(() => p.rect(-400, -300, 800, 600));
         card.draw(() => p.rect(-24, -24, 48, 48));
         // A sheet rectangle drawn after the card, covering the card's right half on screen.
         top.draw(() => { const k = 1 / zoom; p.translate(-64 + x, -32 + y); p.scale(k); p.translate(64, 32); p.rect(0, -24, 24, 48); });
         press.print();
         return read();
       };
       return [over(0, 0, 1), over(-500, 300, 3)];`,
    )
  );
  // The card's left half stays put; its right half, now sheet drawing, follows the view.
  expect(region(r[1], 52, 58, 20, 44)).toEqual(region(r[0], 52, 58, 20, 44));
  expect(region(r[1], 68, 84)).not.toEqual(region(r[0], 68, 84));
});

test("gray drawn straight into a drum prints on the sheet; green in its marks layer pins it", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"], effects: false, units: "px", seed: 5 });
     press.boil.rate = 0;
     // Something pinned elsewhere, so the print reads the pinned mark.
     press.swatch({ blue: 1 }, { pinned: true }).draw(() => p.rect(-64, -32, 4, 4));
     const fb = press.drum(0).framebuffer;
     fb.begin();
     p.push(); p.noStroke();
     p.fill(128); p.rect(-60, -32, 56, 64);  // left: gray, as a shader writing coverage everywhere would
     p.fill(128); p.rect(4, -32, 56, 64);    // right: the same, then marked pinned in the marks layer
     p.pop();
     fb.end();
     const mk = press.drum(0).marks;
     mk.begin();
     p.push(); p.noStroke(); p.fill(0, 255, 0); p.rect(4, -32, 56, 64); p.pop();
     mk.end();
     press.drum(0).touch();
     press.print();
     const a = read();
     press.view.x = 3; press.view.y = 2;
     press.print();
     const b = read();
     // Share of pixels that changed, per half (rows of the canvas, 4 bytes a pixel).
     const changed = (x0, x1) => {
       let n = 0, all = 0;
       for (let y = 4; y < 60; y++) for (let x = x0; x < x1; x++) { const i = (y * 128 + x) * 4; all++; if (Math.abs(a[i] - b[i]) > 8) n++; }
       return n / all;
     };
     return { sheet: changed(8, 56), pinned: changed(72, 120) };`,
  );
  // The gray half's screen moved with the view under the same drawing; the pinned half's didn't.
  expect(r.sheet).toBeGreaterThan(0.1);
  expect(r.pinned).toBeLessThan(0.01);
});

test('display.texture "canvas": the texture stays still on a pan and scales with the zoom; the screens still follow the sheet', async ({
  page,
}) => {
  const r = /** @type {any} */ (
    await sketch(
      page,
      `const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7,
         effects: { paperTexture: true, tooth: true, mottle: true } });
       press.boil.rate = 0;
       const at = (x, y, zoom, ink) => {
         press.view.x = x; press.view.y = y; press.view.zoom = zoom;
         press.drum(0).draw(() => { if (ink) { p.fill(120); p.rect(-400, -300, 4000, 3000); } });
         press.drum(1).draw(() => {});
         press.print();
         return read();
       };
       const out = {};
       for (const t of ["sheet", "canvas"]) {
         press.display.texture = t;
         out[t] = { a: at(0, 0, 1), b: at(16, 0, 1), z: at(0, 0, 2) };
       }
       // Screens alone, texture on the canvas: they still pan with the sheet.
       press.effects = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
       press.display.texture = "canvas";
       out.screens = { a: at(0, 0, 1, true), b: at(16, 0, 1, true) };

       let bad = "";
       try { press.display.texture = "screen"; at(0, 0, 1); } catch (e) { bad = String(e); }
       out.bad = bad;
       return out;`,
    )
  );
  const same = (/** @type {number[]} */ a, /** @type {number[]} */ b) => panDiff(a, b, 0).mean;
  // Blank paper: on the sheet, a pan moves the texture; on the canvas it stays where it was.
  expect(same(r.sheet.a, r.sheet.b)).toBeGreaterThan(0.1);
  expect(panDiff(r.sheet.a, r.sheet.b, 16).mean).toBeLessThan(0.02);
  expect(same(r.canvas.a, r.canvas.b)).toBe(0);
  // Zoomed, the canvas's texture is sized by the zoom: not what it was at zoom 1.
  expect(same(r.canvas.a, r.canvas.z)).toBeGreaterThan(0.1);
  const d = panDiff(r.screens.a, r.screens.b, 16);
  expect(d.mean).toBeLessThan(0.5);
  expect(d.off).toBeLessThan(0.005);
  expect(r.bad).toContain('display.texture is "sheet" or "canvas"');
});
