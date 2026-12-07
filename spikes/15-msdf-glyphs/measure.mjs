// Spike 15: today's glyph stamps against MSDF, for each glyph at sizes on screen from 48 to 2400 px
// per em: how close each comes to the outline, its size in the atlas and the time to make it.
// Needs a static server at the repo root: python3 -m http.server 8040 --bind 127.0.0.1
// node spikes/15-msdf-glyphs/measure.mjs
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const FONTS = [
  ["Space Grotesk", "/spikes/14-glyph-stamps/fonts/SpaceGrotesk-400.ttf", "AVWMKEkgx&@"],
  ["Fraunces", "/spikes/14-glyph-stamps/fonts/Fraunces-400.ttf", "AVWMKEkgx&@"],
  ["Zorzal Bold", "/spikes/15-msdf-glyphs/fonts/Zorzal-Bold.otf", "ACOUNTBILY"],
];
const SIZES = [48, 160, 512, 1200, 2400];
const LEVELS = [8, 16, 32, 64, 128, 256, 512];
const VARIANTS = [
  ["today", (size) => LEVELS.filter((l) => l <= size).pop(), 0],
  ["msdf 32", () => 32, 4],
  ["msdf 64", () => 64, 4],
  ["msdf 128", () => 128, 6],
];

const b = await chromium.launch({ args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu"] });
const page = await b.newPage();
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 300)));
await page.goto("http://127.0.0.1:8040/spikes/14-glyph-stamps/blank.html");
const rows = await page.evaluate(
  async ({ FONTS, SIZES, VARIANTS }) => {
    const B = await import("/spikes/15-msdf-glyphs/bench.js");
    const out = [];
    for (const [name, url, chars] of FONTS) {
      await B.loadFont(name, url);
      for (const ch of chars) {
        const gid = B.gidOf(name, ch);
        for (const size of SIZES)
          for (const [vname, levels, pxrange] of VARIANTS) {
            const ppem = levels[size];
            const st = B.stamp(vname === "today" ? "sdf" : "msdf", name, gid, ppem, pxrange);
            if (!st) continue;
            const W = Math.ceil(1.6 * size) + 40;
            const H = Math.ceil(1.6 * size) + 40;
            const m = B.compare(B.draw(st, name, gid, size, 20 + 0.2 * size, 20 + 1.15 * size, W, H), W, H);
            out.push({ font: name, ch, size, v: vname, ppem, area: st.w * st.h, ms: st.ms, ...m });
          }
      }
    }
    return out;
  },
  { FONTS, SIZES, VARIANTS: VARIANTS.map(([n, f, r]) => [n, Object.fromEntries(SIZES.map((s) => [s, f(s)])), r]) },
);
await b.close();

// Per font, size and variant: mean IoU, worst error (px) and pixels more than 1.5 px off, summed
// over the glyphs; stamp area and time per glyph.
const key = (r) => `${r.font}|${r.size}|${r.v}`;
const groups = new Map();
for (const r of rows) {
  const g = groups.get(key(r)) ?? { ...r, n: 0, iou: 0, worst: 0, off1: 0, area: 0, ms: 0 };
  g.n++;
  g.iou += r.iou;
  g.worst = Math.max(g.worst, r.worst);
  g.off1 += r.off1;
  g.area += r.area;
  g.ms += r.ms;
  groups.set(key(r), g);
}
console.log("font          size  variant    level  IoU     worst px  >1.5px  area/glyph  ms/glyph");
for (const g of groups.values())
  console.log(
    `${g.font.padEnd(13)} ${String(g.size).padStart(5)}  ${g.v.padEnd(9)} ${String(g.ppem).padStart(5)}  ${(g.iou / g.n).toFixed(4)}  ${g.worst.toFixed(1).padStart(8)}  ${String(g.off1).padStart(6)}  ${String(Math.round(g.area / g.n)).padStart(10)}  ${(g.ms / g.n).toFixed(1).padStart(8)}`,
  );
