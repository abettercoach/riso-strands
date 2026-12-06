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
  // Misregistration moves to the print, sampling the master between pixels; parity is without it.
  for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
  const one = draw();
  const before = press.printer.source.includes("state.masters");
  press._masters = true;
  // The region exactly the canvas: no margin, at the screen's resolution.
  press._masterMargin = 1;
  press._masterFine = 1;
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

// Masters on the paper (ADR-0014, step 2), at their defaults: a margin around the view, finer than
// the screen.
const FLAT = (drum, gray, zoom) => `
  const tone = (masters) => {
    const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7, effects: false });
    for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
    press._masters = masters;
    press.view.zoom = ${zoom};
    press.drum(${drum}).draw(() => { p.fill(${gray}); p.rect(-4000, -4000, 8000, 8000); });
    press.print();
    const a = read();
    let s = 0;
    for (let i = 0; i < a.length; i += 4) s += a[i] + a[i + 1] + a[i + 2];
    press.remove();
    return s / (3 * a.length / 4);
  };
  return [tone(false), tone(true)];`;

test("masters on the paper print each ink's tints at the single pass's tone", async ({ page }) => {
  for (const [drum, gray, zoom] of [
    [0, 64, 1.37],
    [0, 128, 1.37],
    [1, 200, 1.37],
    [0, 128, 0.3],
    [1, 128, 2.6],
  ]) {
    const [one, split] = /** @type {number[]} */ (await sketch(page, FLAT(drum, gray, zoom)));
    expect(Math.abs(one - split)).toBeLessThanOrEqual(5);
  }
});

test("within a zoom step and inside the region, the masters aren't cut again; far out, a new region", async ({
  page,
}) => {
  const r = /** @type {any} */ (
    await sketch(
      page,
      `const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7,
         effects: { mottle: true } });
       press.boil.rate = 0;
       press._masters = true;
       const at = (zoom, x, y) => {
         Object.assign(press.view, { zoom, x, y });
         press.clear();
         press.drum(0).draw(() => { p.fill(120); p.rect(-60, -30, 70, 60); p.fill(255); p.circle(20, 0, 36); });
         press.drum(1).draw(() => { p.fill(200); p.rect(-10, -30, 60, 60); });
         press.print();
         const fb = press.state.masters[0];
         fb.loadPixels();
         return [Array.from(fb.pixels), JSON.stringify(press._region)];
       };
       const [m1, r1] = at(1.37, 0, 0);
       const [m2, r2] = at(1.4, 3.3, -2.1);
       const [, r3] = at(1.4, 300, 0);
       let diff = 0;
       for (let i = 0; i < m1.length; i++) if (m1[i] !== m2[i]) diff++;
       return { same: r1 === r2, diff, moved: r3 !== r2 };`,
    )
  );
  expect(r.same).toBe(true);
  expect(r.diff).toBe(0);
  expect(r.moved).toBe(true);
});

// display.screenAnchor (ADR-0014): a blue 50% tint on the left, a solid pink circle on the right.
const ANCHOR = (anchor) => `
  const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7, effects: false,
    display: { screenAnchor: "${anchor}" } });
  press.boil.rate = 0;
  for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
  press._masters = true;
  const at = (x) => {
    press.view.x = x;
    press.clear();
    press.drum(0).draw(() => { p.fill(128); p.rect(-80, -40, 90, 80); });
    press.drum(1).draw(() => { p.fill(255); p.circle(40, 0, 30); });
    press.print();
    return read();
  };
  const a = at(0);
  const b = at(3);
  // Pixels off by more than a rounding step, in the tint (columns 10–40), unshifted and shifted.
  const off = (dx) => {
    let n = 0;
    for (let y = 8; y < 56; y++) for (let x = 10; x < 40; x++) {
      let m = 0;
      for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(a[(y * 128 + x + dx) * 4 + c] - b[(y * 128 + x) * 4 + c]));
      if (m > 2) n++;
    }
    return n;
  };
  // The circle's left edge: the first strongly pink column on the middle row.
  const edge = (px) => { let x = 60; while (x < 128 && !(px[(32 * 128 + x) * 4] > 200 && px[(32 * 128 + x) * 4 + 1] < 150)) x++; return x; };
  return { stay: off(0), move: off(3), edges: [edge(a), edge(b)] };`;

test("screenAnchor canvas: tint dots stay on the canvas while panning; solids follow the paper", async ({
  page,
}) => {
  const canvas = /** @type {any} */ (await sketch(page, ANCHOR("canvas")));
  const paper = /** @type {any} */ (await sketch(page, ANCHOR("paper")));
  // On the canvas, the tint's dots don't move; on the paper, they move with it.
  expect(canvas.stay).toBe(0);
  expect(canvas.move).toBeGreaterThan(50);
  expect(paper.move).toBe(0);
  expect(paper.stay).toBeGreaterThan(50);
  // The solid circle moves with the paper either way.
  expect(canvas.edges[0] - canvas.edges[1]).toBe(3);
  expect(paper.edges[0] - paper.edges[1]).toBe(3);
});

test("screenAnchor takes only paper or canvas", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"], units: "px", display: { screenAnchor: "screen" } });
     try { press.print(); return "no error"; } catch (e) { return String(e.message ?? e); }`,
  );
  expect(r).toContain('display.screenAnchor is "paper" or "canvas"');
});

test("the ink film's boil doesn't make masters again; the edges' boil does", async ({ page }) => {
  const r = /** @type {any} */ (
    await sketch(
      page,
      `const run = (boil) => {
         const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7, effects: { mottle: true } });
         Object.assign(press.boil, boil);
         press._masters = true;
         press.drum(0).draw(() => { p.fill(120); p.rect(-60, -30, 70, 60); });
         press.drum(1).draw(() => { p.fill(255); p.circle(20, 0, 36); });
         const made = [];
         for (const t of [0, 0.5, 1, 1.5]) {
           press.time = t;
           press.print();
           made.push(press.state.renders);
         }
         press.remove();
         return made;
       };
       // Defaults: streaks, drift, mottle and pinholes boil; edges don't.
       return { quiet: run({ mottle: 0 }), edges: run({ mottle: 0, edges: 1 }) };`,
    )
  );
  // Prints at later pulls redraw the ink film but keep the masters.
  expect(r.quiet[3]).toBe(r.quiet[0]);
  // Boiling edges change the cut, so the masters are made again.
  expect(r.edges[3]).toBeGreaterThan(r.edges[0]);
});

test("the region stays within what the GPU allows: the margin gives way, then the fineness", async ({
  page,
}) => {
  const r = /** @type {any} */ (
    await sketch(
      page,
      `const run = (limit) => {
         const press = riso.createPress(p, { inks: ["blue"], units: "px", seed: 7, effects: false });
         press.boil.rate = 0;
         press.drums[0].offset = [0, 0];
         press.drums[0].rotation = 0;
         press._masters = true;
         press._drumLimit = limit;
         press.drum(0).draw(() => { p.fill(128); p.rect(-4000, -4000, 8000, 8000); p.fill(255); p.circle(0, 0, 30); });
         press.print();
         const a = read();
         let s = 0;
         for (let i = 0; i < a.length; i += 4) s += a[i] + a[i + 1] + a[i + 2];
         const out = { w: press._region.w, h: press._region.h, tone: s / (3 * a.length / 4) };
         press.remove();
         return out;
       };
       // The canvas is 128 × 64: at the defaults the region is 384 × 192.
       return { free: run(0), margin: run(300), fine: run(150) };`,
    )
  );
  expect(r.free.w).toBe(384);
  // Under 300: the margin gives way first (256 wide at fineness 2).
  expect(r.margin.w).toBeLessThanOrEqual(300);
  expect(r.margin.w).toBeGreaterThanOrEqual(256);
  // Under 150: then the fineness.
  expect(r.fine.w).toBeLessThanOrEqual(150);
  // Each still prints the same picture.
  expect(Math.abs(r.margin.tone - r.free.tone)).toBeLessThanOrEqual(5);
  expect(Math.abs(r.fine.tone - r.free.tone)).toBeLessThanOrEqual(5);
});

test("a damaged rectangle remakes only that part of the masters, the same as making them in full", async ({
  page,
}) => {
  const r = /** @type {any} */ (
    await sketch(
      page,
      `const make = () => {
         const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7, effects: { mottle: true } });
         press.boil.rate = 0;
         press._masters = true;
         return press;
       };
       const scene = (press, x) => {
         press.drum(0).draw(() => { p.fill(120); p.rect(-60, -30, 70, 60); p.fill(255); p.circle(x, 4, 16); });
         press.drum(1).draw(() => { p.fill(200); p.rect(-10, -30, 60, 60); });
       };
       const masters = (press) => press.state.masters.map((fb) => { fb.loadPixels(); return Array.from(fb.pixels); });
       // Partial: print, move the circle, report the rectangle it moved within, print again.
       const a = make();
       scene(a, 20);
       a.print();
       const from = JSON.stringify(a.drums.map((d) => d.version));
       scene(a, 34);
       const to = JSON.stringify(a.drums.map((d) => d.version));
       const { Z, C } = a.drumSpace(false);
       const box = [20 - 8, 4 - 8, 34 + 8, 4 + 8];
       a.state.damage = { rect: [box[0] * Z + C[0], box[1] * Z + C[1], box[2] * Z + C[0], box[3] * Z + C[1]], from, to };
       a.print();
       const partial = masters(a);
       const partials = a.state.partials;
       // In full, from scratch.
       const b = make();
       scene(b, 34);
       b.print();
       const full = masters(b);
       let diff = 0;
       for (let i = 0; i < partial.length; i++) for (let j = 0; j < partial[i].length; j++) if (Math.abs(partial[i][j] - full[i][j]) > 1) diff++;
       return { partials, diff };`,
    )
  );
  expect(r.partials).toBe(1);
  expect(r.diff).toBe(0);
});
