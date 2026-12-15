// With drumroll-p5's single file, the artwork package's adds `riso.artwork` and no other global,
// whichever loads first.
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";

const require = createRequire(import.meta.url);
const p5Path = join(dirname(require.resolve("p5")), "..", "lib", "p5.min.js");
const pressPath = new URL("../../../drumroll-p5/dist/drumroll-p5.js", import.meta.url).pathname;
const artPath = new URL("../../dist/drumroll-layout.js", import.meta.url).pathname;

for (const [name, order] of [
  ["drumroll-p5 first", [pressPath, artPath]],
  ["the artwork package first", [artPath, pressPath]],
]) {
  test(`only \`riso\`, with riso.artwork, ${name}`, async ({ page }) => {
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
