// The single-file build adds exactly one global, `riso` (hard rule 3), next to p5's own.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
// p5's package exports don't include lib/, so find the package folder from its main entry.
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");
const bundlePath = new URL("../../dist/riso-strands.js", import.meta.url).pathname;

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
