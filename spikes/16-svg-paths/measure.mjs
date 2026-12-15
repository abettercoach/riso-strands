// Spike 16: SVG paths through the glyph stamps. For each test path: does our parse match the
// browser's, and how close does its stamp (MTSDF at 128 px per em) come to the browser's own fill or
// stroke at sizes on screen from 64 to 1200 px per em; time to make the stamp.
// Needs a static server at the repo root: python3 -m http.server 8040 --bind 127.0.0.1
// node spikes/16-svg-paths/measure.mjs [pictures-dir]
import fs from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const pics = process.argv[2];

const V = [0, 0, 100, 100];
const TESTS = [
  { name: "arcs: circle", vb: V, d: "M10 50 A40 40 0 1 1 90 50 A40 40 0 1 1 10 50 Z" },
  { name: "arcs: rounded rect, relative", vb: V, d: "M20 10 h60 a10 10 0 0 1 10 10 v60 a10 10 0 0 1 -10 10 h-60 a10 10 0 0 1 -10 -10 v-60 a10 10 0 0 1 10 -10 z" },
  { name: "arcs: turned ellipse, packed flags", vb: V, d: "M20 50a30 15 30 1110 0z M50 80 a30 15 -30 1 0 40 -10z" },
  { name: "smooth: c s q t, relative", vb: V, d: "M5 60 c10-40 30-40 40 0 s30 40 40 0 l0 30 q-20 10-40 0 t-40 0 z" },
  { name: "holes: donut, even-odd", vb: V, rule: "evenodd", d: "M50 5 a45 45 0 1 1 0 90 a45 45 0 1 1 0 -90 Z M50 25 a25 25 0 1 1 0 50 a25 25 0 1 1 0 -50 Z" },
  { name: "holes: donut, nonzero", vb: V, d: "M50 5 a45 45 0 1 1 0 90 a45 45 0 1 1 0 -90 Z M50 25 a25 25 0 1 0 0 50 a25 25 0 1 0 0 -50 Z" },
  { name: "holes: frame, island, even-odd", vb: V, rule: "evenodd", d: "M5 5h90v90h-90z M20 20h60v60h-60z M35 35h30v30h-30z" },
  { name: "star: one line, even-odd", vb: V, rule: "evenodd", d: "M50 5 L79 95 L2 40 L98 40 L21 95 Z" },
  { name: "star: one line, nonzero", vb: V, d: "M50 5 L79 95 L2 40 L98 40 L21 95 Z" },
  { name: "overlap: two squares", vb: V, d: "M10 10 h50 v50 h-50 z M40 40 h50 v50 h-50 z" },
  { name: "stroke: wave, open", vb: V, stroke: 6, d: "M5 50 C20 10 35 10 50 50 S80 90 95 50" },
  { name: "stroke: zigzag, open", vb: V, stroke: 5, d: "M5 80 L25 20 L45 80 L65 20 L85 80" },
];
const sig = `${root}spikes/16-svg-paths/private/signature.svg`;
if (fs.existsSync(sig)) {
  const s = fs.readFileSync(sig, "utf8");
  TESTS.push({ name: "signature (private)", vb: s.match(/viewBox="([^"]+)"/)[1].split(" ").map(Number), d: s.match(/ d="([^"]+)"/)[1], private: true });
}
const SIZES = [64, 160, 512, 1200];

const b = await chromium.launch({ args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--enable-gpu"] });
const page = await b.newPage();
page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 300)));
await page.goto("http://127.0.0.1:8040/spikes/16-svg-paths/index.html");
const rows = await page.evaluate(
  async ({ TESTS, SIZES, pics }) => {
    const B = await import("/spikes/16-svg-paths/bench.js");
    const out = [];
    for (const t of TESTS) {
      const variants = t.rule === "evenodd" ? [["", {}], ["as nonzero", { reorient: false }]] : t.stroke ? [["", {}], ["own field", { own: true }]] : t.private ? [["", {}], ["256", { ppem: 256 }]] : [["", {}]];
      for (const [vname, o] of variants) {
        const st = B.stamp(t, o);
        if (!st) { out.push({ name: t.name, v: vname, error: "no stamp" }); continue; }
        // Parse: our commands (before any turning) drawn by the browser, against `d` itself.
        let parse = null;
        if (!vname) {
          const k = 512 / st.em, W = 560, H = 560;
          const cmds = (await import("/spikes/16-svg-paths/svgpath.js")).parsePath(t.d);
          const mineP = B.reference(t, k, 20, 20, W, H, "butt", B.dOf(cmds));
          parse = B.compare({ mine: mineP, want: B.reference(t, k, 20, 20, W, H) }, W, H);
        }
        for (const size of SIZES)
          for (const caps of t.stroke ? ["butt", "round"] : ["butt"]) {
            const W = Math.ceil((size * t.vb[2]) / st.em) + 40, H = Math.ceil((size * t.vb[3]) / st.em) + 40;
            const m = B.draw(st, t, size, 20, 20, W, H, caps);
            const r = { name: t.name, v: vname + (t.stroke ? ` vs ${caps}` : ""), size, area: st.w * st.h, ms: st.ms, parse: size === SIZES[0] ? parse : null, ...B.compare(m, W, H) };
            if (pics && size === 512 && !t.private) r.png = Array.from(await B.picture(m, W, H));
            out.push(r);
          }
      }
    }
    return out;
  },
  { TESTS, SIZES, pics: !!pics },
);
await b.close();

console.log("test                                  variant            size  IoU     worst px  >1.5px  area    ms     parse IoU / worst");
for (const r of rows) {
  if (r.error) { console.log(r.name, r.v, r.error); continue; }
  console.log(
    `${r.name.padEnd(37)} ${r.v.padEnd(18)} ${String(r.size).padStart(5)}  ${r.iou.toFixed(4)}  ${r.worst.toFixed(1).padStart(8)}  ${String(r.off).padStart(6)}  ${String(r.area).padStart(6)}  ${r.ms.toFixed(1).padStart(5)}  ${r.parse ? `${r.parse.iou.toFixed(4)} / ${r.parse.worst.toFixed(1)}` : ""}`,
  );
  if (r.png) fs.writeFileSync(`${pics}/${r.name.replace(/[^a-z0-9]+/gi, "-")}${r.v ? `-${r.v.replace(/[^a-z0-9]+/gi, "-")}` : ""}.png`, Buffer.from(r.png));
}
