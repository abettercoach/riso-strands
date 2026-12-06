// Runs a sketch body in setup on a 128×64 WEBGL canvas, with riso.strands and the artwork package.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");
const dist = (/** @type {string} */ f) => new URL(f, import.meta.url).pathname;

/**
 * Runs `body(p, riso)` in setup; it can use `drumAt(i, x, y)` (a drum's coverage, 0–255).
 * @param {import("@playwright/test").Page} page
 * @param {string} body
 * @param {{min?: boolean}} [options] Load the minified builds.
 */
export async function sketch(page, body, options = {}) {
  const m = options.min ? ".min" : "";
  // The test fonts (test/fonts), at https://fonts.test/<file>.
  await page.route("https://fonts.test/**", (route) =>
    route.fulfill({
      path: dist(`../fonts/${new URL(route.request().url()).pathname.slice(1)}`),
      headers: { "access-control-allow-origin": "*", "content-type": "font/ttf" },
    }),
  );
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  await page.addScriptTag({ path: dist(`../../../riso-strands/dist/riso-strands${m}.js`) });
  await page.addScriptTag({ path: dist(`../../dist/riso-strands-artwork${m}.js`) });
  return page.evaluate(
    (src) =>
      new Promise((resolve, reject) => {
        const P5 = /** @type {any} */ (window).p5;
        new P5((/** @type {any} */ p) => {
          p.setup = () => {
            try {
              p.createCanvas(128, 64, p.WEBGL);
              p.pixelDensity(1);
              const run = new Function("p", "riso", src);
              resolve(run(p, /** @type {any} */ (window).riso));
            } catch (e) {
              reject(String(e?.stack ?? e));
            }
          };
        });
      }),
    body,
  );
}

/** A press with one black drum (or the inks given), no screen, no texture, and `art`. */
export const SETUP = (inks = '["black"]') => `
  const press = riso.createPress(p, { inks: ${inks}, screens: "solid", effects: false, units: "px" });
  for (const d of press.drums) d.offset = [0, 0];
  const art = riso.artwork(press);
  const drumAt = (i, x, y) => press.drum(i).framebuffer.get(x, y)[0];
  const doc = (items, extra = {}) => ({ schema: "riso-artwork", version: 1, units: "px", items, ...extra });`;
