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

test("nothing changed, nothing rendered; a change renders again", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["blue"] });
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
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid" });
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
