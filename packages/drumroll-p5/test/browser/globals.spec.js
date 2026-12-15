// The single-file builds add exactly one global, `riso`, next to p5's own.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
// p5's package exports don't include lib/, so find the package folder from its main entry.
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");
const bundlePath = new URL("../../dist/drumroll-p5.js", import.meta.url).pathname;
const layoutPath = new URL("../../../drumroll-layout/dist/drumroll-layout.js", import.meta.url).pathname;

test("the single-file build adds only `riso`", async ({ page }) => {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  const before = await page.evaluate(() => Object.getOwnPropertyNames(window));
  await page.addScriptTag({ path: bundlePath });
  const added = await page.evaluate(
    (b) => Object.getOwnPropertyNames(window).filter((k) => !b.includes(k)),
    before,
  );
  expect(added).toEqual(["riso"]);
  expect(await page.evaluate(() => window.riso.VERSION)).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/);
});

for (const order of [
  [bundlePath, layoutPath],
  [layoutPath, bundlePath],
]) {
  const name = order[0] === bundlePath ? "drumroll-p5 first" : "drumroll-layout first";
  test(`with drumroll-layout too, still only \`riso\`, and riso.artwork works (${name})`, async ({
    page,
  }) => {
    await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
    await page.addScriptTag({ path: p5Path });
    const before = await page.evaluate(() => Object.getOwnPropertyNames(window));
    for (const path of order) await page.addScriptTag({ path });
    const added = await page.evaluate(
      (b) => Object.getOwnPropertyNames(window).filter((k) => !b.includes(k)),
      before,
    );
    expect(added).toEqual(["riso"]);
    expect(await page.evaluate(() => [typeof riso.createPress, typeof riso.artwork.parse])).toEqual([
      "function",
      "function",
    ]);
  });
}

test("without drumroll-layout, riso.artwork says it isn't loaded", async ({ page }) => {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: p5Path });
  await page.addScriptTag({ path: bundlePath });
  const message = await page.evaluate(() => {
    try {
      riso.artwork();
    } catch (e) {
      return e.message;
    }
  });
  expect(message).toContain("drumroll-layout, which isn't loaded");
});
