// Swatches: one shape written into several drums, by mode, knockout and overlap.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");
const bundlePath = new URL("../../dist/riso-strands.js", import.meta.url).pathname;

// A 128×64 canvas, 3 drums. `base` fills the whole page at 50% on every drum, then the swatch
// draws a rect over the left half. Returns each drum's value (0–255) left (x 32) and right (x 96).
/**
 * @param {import("@playwright/test").Page} page
 * @param {string} swatchArgs
 * @param {string} [shape]
 * @param {number} [times] How many times to call swatch.draw.
 */
async function run(page, swatchArgs, shape = "p.rect(-64, -32, 64, 64)", times = 1) {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  await page.addScriptTag({ path: bundlePath });
  return page.evaluate(
    ([args, draw, n]) =>
      new Promise((resolve, reject) => {
        const P5 = /** @type {any} */ (window).p5;
        const riso = /** @type {any} */ (window).riso;
        new P5((/** @type {any} */ p) => {
          p.setup = () => {
            try {
              p.createCanvas(128, 64, p.WEBGL);
              p.pixelDensity(1);
              const press = riso.createPress(p, { inks: ["fluorescentPink", "blue", "yellow"], units: "px" });
              for (const d of press.drums) d.draw(() => p.background(128));
              const sw = new Function("press", `return press.swatch(${String(args)})`)(press);
              for (let i = 0; i < Number(n); i++) sw.draw(() => new Function("p", String(draw))(p));
              resolve({
                left: press.drums.map((/** @type {any} */ d) => d.framebuffer.get(32, 32)[0]),
                right: press.drums.map((/** @type {any} */ d) => d.framebuffer.get(96, 32)[0]),
                edge: press.drums.map((/** @type {any} */ d) => d.framebuffer.get(61, 32)[0]),
              });
            } catch (e) {
              reject(String(e));
            }
          };
        });
      }),
    [swatchArgs, shape, times],
  );
}

/** @param {number} got @param {number} want */
const near = (got, want) => expect(Math.abs(got - want)).toBeLessThanOrEqual(2);

test("cover sets named drums, leaves the others (overprint), outside untouched", async ({ page }) => {
  const r = await run(page, `{ fluorescentPink: 1, blue: 0.25 }`);
  near(r.left[0], 255);
  near(r.left[1], 64);
  near(r.left[2], 128);
  expect(r.right).toEqual([128, 128, 128]);
});

test("knockout clears the drums the swatch doesn't name", async ({ page }) => {
  const r = await run(page, `{ blue: 1 }, { knockout: true }`);
  expect(r.left).toEqual([0, 255, 0]);
  expect(r.right).toEqual([128, 128, 128]);
});

test("amount 0 is a targeted knockout", async ({ page }) => {
  const r = await run(page, `{ blue: 0 }`);
  expect(r.left).toEqual([128, 0, 128]);
});

test("add never lightens", async ({ page }) => {
  const r = await run(page, `{ fluorescentPink: 1, blue: 0.25 }, { mode: "add" }`);
  near(r.left[0], 255);
  near(r.left[1], 128);
});

test("invert flips ink under the shape; a second draw flips it back (XOR)", async ({ page }) => {
  const args = `{ blue: 1 }, { mode: "invert" }`;
  const rect = "p.rect(-64, -32, 64, 64)";
  const once = await run(page, args, rect, 1);
  const twice = await run(page, args, rect, 2);
  near(once.left[1], 127); // 128 flipped
  expect(once.left[0]).toBe(128); // other drums untouched
  near(twice.left[1], 128); // flipped back
});

test("grays draw a partial swatch", async ({ page }) => {
  const r = await run(page, `{ blue: 1 }`, "p.fill(128); p.rect(-64, -32, 64, 64)");
  near(r.left[1], 192);
});

test("overlap shrinks the knocked-out hole", async ({ page }) => {
  // The rect's right edge is at x 64. Without overlap, x 61 is inside the hole (cleared);
  // with 6 px of overlap the hole stops at x 58, so x 61 keeps its ink.
  const without = await run(page, `{ blue: 1 }, { knockout: true }`);
  const withOverlap = await run(page, `{ blue: 1 }, { knockout: true, overlap: 6 }`);
  expect(without.edge[0]).toBe(0);
  expect(withOverlap.edge[0]).toBe(128);
  expect(withOverlap.left[0]).toBe(0);
});

test("unknown drum names fail early", async ({ page }) => {
  await expect(run(page, `{ teal: 1 }`)).rejects.toThrow(/no drum with ink "teal"/);
});

test("writes land in call order: past the sheets' room, and mixed with drum.draw", async ({ page }) => {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  await page.addScriptTag({ path: bundlePath });
  const r = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const P5 = /** @type {any} */ (window).p5;
        const riso = /** @type {any} */ (window).riso;
        new P5((/** @type {any} */ p) => {
          p.setup = () => {
            try {
              p.createCanvas(128, 64, p.WEBGL);
              p.pixelDensity(1);
              const press = riso.createPress(p, { inks: ["blue", "yellow"], units: "px" });
              const d = press.drum(0);
              const at = () => d.framebuffer.get(32, 32)[0];
              // 12 swatches: more than the sheets hold at once, so the drums catch up midway.
              for (let i = 1; i <= 12; i++)
                press.swatch({ blue: i === 12 ? 0.5 : i / 12 }).draw(() => p.rect(-64, -32, 128, 64));
              const last = at();
              const full = press.swatch({ blue: 1 });
              full.draw(() => p.rect(-64, -32, 128, 64));
              d.draw(
                () => {
                  p.noStroke();
                  p.fill(0);
                  p.rect(-64, -32, 64, 64);
                },
                { clear: false },
              );
              const drawAfter = at();
              d.draw(
                () => {
                  p.noStroke();
                  p.fill(0);
                  p.rect(-64, -32, 64, 64);
                },
                { clear: false },
              );
              full.draw(() => p.rect(-64, -32, 128, 64));
              const swatchAfter = at();
              resolve({ last, drawAfter, swatchAfter });
            } catch (e) {
              reject(String(e));
            }
          };
        });
      }),
  );
  near(/** @type {any} */ (r).last, 128);
  expect(/** @type {any} */ (r).drawAfter).toBe(0);
  expect(/** @type {any} */ (r).swatchAfter).toBe(255);
});

test("translucent drawing is partial ink; a sheet reused after a direct draw keeps masks right", async ({
  page,
}) => {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  await page.addScriptTag({ path: bundlePath });
  const r = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const P5 = /** @type {any} */ (window).p5;
        const riso = /** @type {any} */ (window).riso;
        new P5((/** @type {any} */ p) => {
          p.setup = () => {
            try {
              p.createCanvas(128, 64, p.WEBGL);
              p.pixelDensity(1);
              const press = riso.createPress(p, { inks: ["blue"], units: "px" });
              const d = press.drum(0);
              d.draw(() => {
                p.noStroke();
                p.fill(255, 64);
                p.rect(-64, -32, 128, 64);
              });
              const translucent = d.framebuffer.get(32, 32)[0];
              // The direct draws above and below leave alpha in their sheets; swatches reuse them.
              d.draw(() => {
                p.noStroke();
                p.fill(255, 64);
                p.rect(-64, -32, 128, 64);
              });
              d.draw(
                () => {
                  p.noStroke();
                  p.fill(255, 64);
                  p.rect(-64, -32, 128, 64);
                },
                { clear: false },
              );
              d.draw(
                () => {
                  p.noStroke();
                  p.fill(255, 64);
                  p.rect(-64, -32, 128, 64);
                },
                { clear: false },
              );
              press.clear();
              press.swatch({ blue: 0.5 }).draw(() => p.rect(-64, -32, 128, 64));
              resolve({ translucent, swatch: d.framebuffer.get(32, 32)[0] });
            } catch (e) {
              reject(String(e));
            }
          };
        });
      }),
  );
  near(/** @type {any} */ (r).translucent, 64);
  near(/** @type {any} */ (r).swatch, 128);
});
