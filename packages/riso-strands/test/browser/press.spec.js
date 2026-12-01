// The public press API through the single-file build.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");
const bundlePath = new URL("../../dist/riso-strands.js", import.meta.url).pathname;

/**
 * Runs `body(p, riso)` in setup of an instance-mode sketch on a 128×64 WEBGL canvas.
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
        const run = new Function("p", "riso", src);
        const P5 = /** @type {any} */ (window).p5;
        new P5((/** @type {any} */ p) => {
          p.setup = () => {
            try {
              p.createCanvas(128, 64, p.WEBGL);
              p.pixelDensity(1);
              resolve(run(p, /** @type {any} */ (window).riso));
            } catch (e) {
              reject(String(e));
            }
          };
        });
      }),
    body,
  );
}

test("a press prints its drums: solid ink, overlap and paper differ", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["fluorescentPink", "blue"], screens: "solid" });
     for (const d of press.drums) d.offset = [0, 0];
     press.drum(0).draw(() => { p.noStroke(); p.fill(255); p.rect(-64, -32, 64, 64); });
     press.drum("blue").draw(() => { p.noStroke(); p.fill(255); p.rect(-32, -32, 96, 64); });
     press.print();
     return { pink: p.get(10, 32).slice(0, 3), both: p.get(48, 32).slice(0, 3), blue: p.get(100, 32).slice(0, 3) };`,
  );
  expect(r.pink).not.toEqual(r.blue);
  expect(r.both).not.toEqual(r.pink);
  // Pink is light and warm; blue is darker and blue.
  expect(r.pink[0]).toBeGreaterThan(r.pink[2]);
  expect(r.blue[2]).toBeGreaterThan(r.blue[0]);
});

test("press.color is what the press prints solid; lightness ranks inks by darkness", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["yellow", "blue", "black"], screens: "solid", effects: false });
     for (const d of press.drums) d.offset = [0, 0];
     press.drum(0).draw(() => { p.noStroke(); p.fill(255); p.rect(-64, -32, 64, 64); });
     press.drum(1).draw(() => { p.noStroke(); p.fill(255); p.rect(-32, -32, 64, 64); });
     press.print();
     const rgb = (c) => [p.red(c), p.green(c), p.blue(c)];
     const out = {
       printed: { yellow: p.get(10, 32).slice(0, 3), both: p.get(48, 32).slice(0, 3), paper: p.get(120, 32).slice(0, 3) },
       color: { yellow: rgb(press.color("yellow")), both: rgb(press.color(0, "blue")), paper: rgb(press.color()) },
       L: { paper: press.lightness(), yellow: press.lightness("yellow"), blue: press.lightness(1),
            black: press.lightness("black"), both: press.lightness("yellow", "blue") },
     };
     press.view.show = 0;
     press.print();
     out.afterMaster = rgb(press.color("yellow"));
     press.drum(0).density = 0.5;
     out.lighter = press.lightness("yellow");
     return out;`,
  );
  for (const k of ["yellow", "both", "paper"]) {
    for (let c = 0; c < 3; c++) expect(Math.abs(r.color[k][c] - r.printed[k][c])).toBeLessThanOrEqual(2);
  }
  expect(r.L.paper).toBeGreaterThan(r.L.yellow);
  expect(r.L.yellow).toBeGreaterThan(r.L.blue);
  expect(r.L.blue).toBeGreaterThan(r.L.black);
  expect(r.L.both).toBeLessThan(r.L.yellow);
  expect(r.L.paper).toBeLessThanOrEqual(100);
  expect(r.L.black).toBeGreaterThanOrEqual(0);
  expect(r.afterMaster).toEqual(r.color.yellow);
  expect(r.lighter).toBeGreaterThan(r.L.yellow);
});

test("nothing changed, nothing rendered; a change renders again", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"] });
     press.boil = { rate: 0 };
     press.drum(0).draw(() => p.circle(0, 0, 40));
     press.print(); press.print(); press.print();
     const afterSame = press.renders;
     press.drum(0).offset = [1, 0]; press.print();
     const afterOffset = press.renders;
     press.paper = "kraft"; press.print();
     return { afterSame, afterOffset, afterPaper: press.renders };`,
  );
  expect(r).toEqual({ afterSame: 1, afterOffset: 2, afterPaper: 3 });
});

test("invert prints ink where nothing is drawn", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false });
     press.drum(0).offset = [0, 0];
     press.drum(0).draw(() => { p.noStroke(); p.fill(255); p.rect(-64, -32, 64, 64); });
     press.print();
     const before = [p.get(10, 32)[0], p.get(100, 32)[0]];
     press.drum(0).invert = true; press.print();
     return { before, after: [p.get(10, 32)[0], p.get(100, 32)[0]] };`,
  );
  expect(r.before[0]).toBeLessThan(80); // ink on the left
  expect(r.before[1]).toBeGreaterThan(200); // paper on the right
  expect(r.after[0]).toBeGreaterThan(200);
  expect(r.after[1]).toBeLessThan(80);
});

// Red channel of every pixel, after a print.
const RED =
  "const red = () => { p.loadPixels(); const v = []; for (let i = 0; i < p.pixels.length; i += 4) v.push(p.pixels[i]); return v; };";

test("effects texture a solid; without them it's flat", async ({ page }) => {
  const r = await sketch(
    page,
    `${RED}
     const spread = (effects) => {
       const press = riso.createPress(p, { inks: ["blue"], screens: "solid", effects, seed: 3 });
       press.drum(0).offset = [0, 0];
       press.drum(0).draw(() => p.background(255));
       press.print();
       const v = red();
       press.remove();
       return Math.max(...v) - Math.min(...v);
     };
     return { on: spread(true), off: spread(false) };`,
  );
  expect(r.off).toBe(0);
  expect(r.on).toBeGreaterThan(10);
});

test("boil: a new pull per 1/rate seconds of press.time; rate 0 holds", async ({ page }) => {
  const r = await sketch(
    page,
    `${RED}
     const press = riso.createPress(p, { inks: ["blue", "yellow"], seed: 5 });
     press.drum(0).draw(() => p.background(255));
     press.drum(1).draw(() => p.circle(0, 0, 50));
     press.time = 0; press.print(); const a = red();
     press.time = 0.01; press.print(); const same = press.renders;
     press.time = 0.1; press.print(); const b = red();
     press.boil = { rate: 0 }; press.time = 5; press.print();
     press.time = 9; press.print();
     return { same, renders: press.renders, changed: a.some((v, i) => v !== b[i]) };`,
  );
  expect(r.same).toBe(1); // still the first pull
  expect(r.changed).toBe(true);
  expect(r.renders).toBe(3); // the frozen press rendered once and then held
});

test("the same seed prints the same texture; another seed doesn't", async ({ page }) => {
  const r = await sketch(
    page,
    `${RED}
     const print = (seed) => {
       const press = riso.createPress(p, { inks: ["blue"], seed });
       press.time = 0;
       press.drum(0).draw(() => p.background(255));
       press.print();
       const v = red();
       press.remove();
       return v;
     };
     const a = print(7), b = print(7), c = print(8);
     return { same: a.every((v, i) => v === b[i]), differ: a.some((v, i) => v !== c[i]) };`,
  );
  expect(r).toEqual({ same: true, differ: true });
});

test("switching an effect off rebuilds the shader without it", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"] });
     press.print();
     const before = press.printer.source.includes("fxPinholes");
     press.effects.pinholes = false; press.print();
     const after = press.printer.source.includes("fxPinholes");
     press.effects.streaks = 0.9; press.print();
     return { before, after, streaks: press.printer.source.includes("fxStreaks") };`,
  );
  expect(r).toEqual({ before: true, after: false, streaks: true });
});

test("the noise texture matches p5's noise(): mean 0.5, SD 0.207, in each channel", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"] });
     press.print();
     const fb = press.state.noise;
     fb.loadPixels();
     const out = [];
     for (let c = 0; c < 3; c++) {
       let m = 0, q = 0, n = 0;
       for (let i = c; i < fb.pixels.length; i += 4) { const v = fb.pixels[i] / 255; m += v; q += v * v; n++; }
       m /= n;
       out.push([m, Math.sqrt(q / n - m * m)]);
     }
     return out;`,
  );
  for (const [mean, sd] of r) {
    expect(mean).toBeCloseTo(0.5, 1);
    expect(sd).toBeGreaterThan(0.19);
    expect(sd).toBeLessThan(0.225);
  }
});

test("static fields are baked unless they boil", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"] });
     press.time = 0;
     press.print();
     const before = { baked: press.printer.source.includes("bake0"), edges: press.printer.source.includes("oEdges") };
     press.boil = { edges: 1 }; press.print();
     return { before, after: press.printer.source.includes("oEdges") };`,
  );
  expect(r).toEqual({ before: { baked: true, edges: false }, after: true });
});

test("the grain screen prints a 30% gray as about 30% ink", async ({ page }) => {
  const r = await sketch(
    page,
    `${RED}
     const press = riso.createPress(p, { inks: ["black"], screens: "grain", effects: false, dpi: 240 });
     press.drum(0).offset = [0, 0];
     press.drum(0).draw(() => p.background(77));
     press.print();
     const v = red();
     return v.filter((x) => x < 128).length / v.length;`,
  );
  expect(r).toBeGreaterThan(0.25);
  expect(r).toBeLessThan(0.36);
});

test("view.show displays one drum's master as black on white", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["yellow", "blue"], screens: "solid" });
     for (const d of press.drums) d.offset = [0, 0];
     press.drum(0).draw(() => { p.noStroke(); p.fill(255); p.rect(-64, -32, 64, 64); });
     press.view.show = "yellow"; press.print();
     return [p.get(10, 32).slice(0, 3), p.get(100, 32).slice(0, 3)];`,
  );
  expect(r[0]).toEqual([0, 0, 0]);
  expect(r[1]).toEqual([255, 255, 255]);
});

test("fast quality: the print at 2× at most, drums at 1×; full: both at the canvas's density", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.pixelDensity(3);
     const press = riso.createPress(p, { inks: ["blue"], screens: "solid", effects: false });
     press.drum(0).offset = [0, 0];
     const shape = () => { p.noStroke(); p.fill(255); p.rect(-64, -32, 64, 64); };
     press.drum(0).draw(shape);
     press.print();
     const fast = { drum: press.drum(0).framebuffer.density, print: press.cache.density, ink: p.get(20, 32)[0], paper: p.get(100, 32)[0] };
     press.quality = "full";
     press.drum(0).draw(shape);
     const full = press.drum(0).framebuffer.density;
     p.resizeCanvas(64, 32);
     press.print();
     const resized = [press.drum(0).framebuffer.width, press.drum(0).framebuffer.density];
     press.quality = "best";
     let error = "";
     try { press.print(); } catch (e) { error = e.message; }
     return { fast, full, canvas: p.pixelDensity(), resized, error };`,
  );
  expect(r.fast.drum).toBe(1);
  expect(r.fast.print).toBe(2);
  expect(r.fast.ink).toBeLessThan(r.fast.paper - 50);
  expect(r.full).toBe(3);
  expect(r.canvas).toBe(3);
  expect(r.resized).toEqual([64, 3]);
  expect(r.error).toContain('"fast" or "full"');
});

test("helpful errors", async ({ page }) => {
  const r = await sketch(
    page,
    `const out = [];
     for (const f of [
       () => riso.createPress(p, { inks: ["fluorescentPnk"] }),
       () => riso.createPress(p, { inks: [] }),
       () => riso.createPress(p, { inks: ["blue"], paper: "glossy" }).print(),
       () => riso.createPress(p, { inks: ["blue"] }).drum(3),
     ]) { try { f(); out.push("no error"); } catch (e) { out.push(e.message); } }
     return out;`,
  );
  expect(r[0]).toContain('Did you mean "fluorescentPink"?');
  expect(r[1]).toContain("1 to 6 inks");
  expect(r[2]).toContain('unknown paper "glossy"');
  expect(r[3]).toContain("no drum 3");
});
