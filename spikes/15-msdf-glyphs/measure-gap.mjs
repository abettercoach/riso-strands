// Spike 15: a paper gap (the edge moved out by gapEm) with today's stamps (reach stepped past the
// gap), an MSDF whose range covers the gap, and MSDF + a true distance in alpha (MTSDF), against
// the exact grown outline. node spikes/15-msdf-glyphs/measure-gap.mjs
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const FONTS = [
  ["Space Grotesk", "/spikes/14-glyph-stamps/fonts/SpaceGrotesk-400.ttf", "AVkg&"],
  ["Zorzal Bold", "/spikes/15-msdf-glyphs/fonts/Zorzal-Bold.otf", "ACY"],
];
const SIZES = [160, 1200, 2400];
const GAPS = [0.1, 0.25];
const LEVELS = [8, 16, 32, 64, 128, 256, 512];
const REACH = [1 / 8, 1 / 4, 1 / 2];
const reachOf = (g) => REACH.find((r) => r >= g + 1 / 32) ?? 0.5;

const b = await chromium.launch({ args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu"] });
const page = await b.newPage();
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 300)));
await page.goto("http://127.0.0.1:8040/spikes/14-glyph-stamps/blank.html");
const jobs = [];
for (const size of SIZES)
  for (const gap of GAPS) {
    const r = reachOf(gap);
    jobs.push({ size, gap, v: "today", kind: "sdf", ppem: LEVELS.filter((l) => l <= size).pop(), pxrange: 0, reach: r });
    jobs.push({ size, gap, v: "mtsdf", kind: "mtsdf", ppem: 128, pxrange: 6, reach: r });
    jobs.push({ size, gap, v: "mtsdf exact", kind: "mtsdf", ppem: 128, pxrange: -6, reach: r });
    jobs.push({ size, gap: 0, v: "mtsdf no gap", kind: "mtsdf", ppem: 128, pxrange: 6, reach: r });
  }
const rows = await page.evaluate(
  async ({ FONTS, jobs }) => {
    const B = await import("/spikes/15-msdf-glyphs/bench.js");
    const out = [];
    for (const [name, url, chars] of FONTS) {
      await B.loadFont(name, url);
      for (const ch of chars) {
        const gid = B.gidOf(name, ch);
        for (const j of jobs) {
          const st = B.stamp(j.kind, name, gid, j.ppem, j.pxrange, j.reach);
          const m = Math.ceil(j.gap * j.size) + 20;
          const W = Math.ceil(1.6 * j.size) + 2 * m;
          const H = Math.ceil(1.6 * j.size) + 2 * m;
          const r = B.compare(B.draw(st, name, gid, j.size, m + 0.2 * j.size, m + 1.15 * j.size, W, H, j.gap, j.ppem), W, H);
          out.push({ font: name, ...j, area: st.w * st.h, ...r });
        }
      }
    }
    return out;
  },
  { FONTS, jobs },
);
await b.close();
const groups = new Map();
for (const r of rows) {
  const k = `${r.size}|${r.gap}|${r.v}`;
  const g = groups.get(k) ?? { ...r, n: 0, iou: 0, worst: 0, off1: 0, area: 0 };
  g.n++;
  g.iou += r.iou;
  g.worst = Math.max(g.worst, r.worst);
  g.off1 += r.off1;
  g.area += r.area;
  groups.set(k, g);
}
console.log("size  gap   variant        level  IoU     worst px  >1.5px  area/glyph");
for (const g of groups.values())
  console.log(
    `${String(g.size).padStart(4)}  ${String(g.gap).padEnd(4)}  ${g.v.padEnd(13)} ${String(g.ppem).padStart(5)}  ${(g.iou / g.n).toFixed(4)}  ${g.worst.toFixed(1).padStart(8)}  ${String(g.off1).padStart(6)}  ${String(Math.round(g.area / g.n)).padStart(10)}`,
  );
