// Spike 15: time to make a glyph's stamp, today's at 128 and 512 px per em, and MTSDF at 64 and
// 128 (MSDF plus the exact distance in alpha, reach ⅛ and ¼ em), per glyph on the main thread.
// node spikes/15-msdf-glyphs/measure-time.mjs
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const FONTS = [
  ["Space Grotesk", "/spikes/14-glyph-stamps/fonts/SpaceGrotesk-400.ttf"],
  ["Fraunces", "/spikes/14-glyph-stamps/fonts/Fraunces-400.ttf"],
  ["Zorzal Bold", "/spikes/15-msdf-glyphs/fonts/Zorzal-Bold.otf"],
];
const TEXT = "Hamburgefonstiv ACCOUNTABILITY @&";
const b = await chromium.launch({ args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu"] });
const page = await b.newPage();
await page.goto("http://127.0.0.1:8040/spikes/14-glyph-stamps/blank.html");
const rows = await page.evaluate(
  async ({ FONTS, TEXT }) => {
    const B = await import("/spikes/15-msdf-glyphs/bench.js");
    const out = [];
    for (const [name, url] of FONTS) {
      await B.loadFont(name, url);
      const gids = [...new Set([...TEXT.replace(/ /g, "")].map((c) => B.gidOf(name, c)))];
      for (const [v, kind, ppem, pxrange, reach] of [
        ["today 128", "sdf", 128, 0, 1 / 8],
        ["today 512", "sdf", 512, 0, 1 / 8],
        ["mtsdf 64", "mtsdf", 64, -4, 1 / 8],
        ["mtsdf 128", "mtsdf", 128, -6, 1 / 8],
        ["mtsdf 128, reach ¼", "mtsdf", 128, -6, 1 / 4],
      ]) {
        const t0 = performance.now();
        for (const gid of gids) B.stamp(kind, name, gid, ppem, pxrange, reach);
        out.push({ font: name, v, ms: (performance.now() - t0) / gids.length });
      }
    }
    return out;
  },
  { FONTS, TEXT },
);
await b.close();
for (const r of rows) console.log(`${r.font.padEnd(13)} ${r.v.padEnd(20)} ${r.ms.toFixed(1).padStart(6)} ms/glyph`);
