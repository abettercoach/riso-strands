// Opens a page with HarfBuzz, the spike's fonts (for the canvas as FontFaces, and as bytes for the
// shaper), p5, riso-strands and a build of the artwork package. Needs a static server at the repo
// root: python3 -m http.server 8040 --bind 127.0.0.1
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
export const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
export const FONTS = [
  ["Fraunces", 400], ["Fraunces", 500], ["Fraunces", 700], ["Space Grotesk", 400], ["Space Grotesk", 700],
  ["Noto Sans Arabic", 400], ["Noto Sans Hebrew", 400], ["Noto Sans Devanagari", 400], ["Noto Sans Thai", 400],
  ["Noto Sans JP", 400], ["Noto Sans SC", 400], ["Noto Sans KR", 400], ["Noto Serif", 400],
];

/**
 * @param {any} browser
 * @param {string} artworkBuild Path to a riso-strands-artwork.js
 * @param {{width?: number, height?: number, hooks?: string}} [o] `hooks`: code run before the build loads.
 */
export async function open(browser, artworkBuild, o = {}) {
  const page = await browser.newPage({ viewport: { width: o.width ?? 1000, height: o.height ?? 534 }, deviceScaleFactor: 2 });
  page.on("pageerror", (/** @type {any} */ e) => console.log("ERR", String(e).slice(0, 300)));
  await page.goto("http://127.0.0.1:8040/spikes/14-glyph-stamps/blank.html");
  await page.evaluate(async (fonts) => {
    const hb = await import("/node_modules/harfbuzzjs/dist/index.mjs");
    const g = /** @type {any} */ (globalThis);
    g.hb = hb;
    g.__fontFiles = new Map();
    for (const [family, weight] of fonts) {
      const bytes = await (await fetch(`/spikes/14-glyph-stamps/fonts/${family.replaceAll(" ", "")}-${weight}.ttf`)).arrayBuffer();
      g.__fontFiles.set(`${family}|${weight}|0`, bytes);
      const face = new FontFace(family, bytes, { weight: String(weight) });
      await face.load();
      document.fonts.add(face);
    }
  }, FONTS);
  if (o.hooks) await page.addScriptTag({ content: o.hooks });
  await page.addScriptTag({ path: `${root}node_modules/p5/lib/p5.min.js` });
  await page.addScriptTag({ path: `${root}packages/riso-strands/dist/riso-strands.js` });
  await page.addScriptTag({ content: readFileSync(artworkBuild, "utf8") });
  return page;
}
