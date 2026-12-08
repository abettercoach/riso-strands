// Spike 17: an app's recorded session replayed two ways on one page: today's press (every placement
// drawn into the drums every frame, then printed) and three layers (separations per card, cached; a
// board of quads; one print). Frame time with the GPU finished, per frame.
// Needs a static server at the repo root: python3 -m http.server 8040 --bind 127.0.0.1
// node spikes/17-card-prints/measure.mjs <recording.json> [--every=4] [--shots=dir] [--frame=N]
import fs from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const { chromium } = createRequire(`${root}package.json`)("@playwright/test");
const [recPath, ...flags] = process.argv.slice(2);
const opt = Object.fromEntries(flags.map((f) => f.replace(/^--/, "").split("=")));
const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
let last = null;
const all = [];
for (const d of rec.draws) {
  if (!d.scene) continue;
  if (d.scene !== "same") last = d.scene;
  all.push(last);
}
const frames = all.filter((_, i) => i % Number(opt.every ?? 4) === 0).map((f) => (opt.only ? f.filter((pl) => opt.only.split(",").includes(String(pl[0]))) : f));
const shotAt = Number(opt.frame ?? Math.floor(frames.length * 0.6));

const b = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--disable-frame-rate-limit", "--disable-gpu-vsync"] });
const results = {};
for (const mode of (opt.modes ?? "today,board").split(",")) {
  const page = await b.newPage({ viewport: { width: rec.window[0], height: rec.window[1] }, deviceScaleFactor: rec.dpr });
  page.on("pageerror", (e) => console.log("ERR", String(e).slice(0, 300)));
  page.on("console", (m) => { if (m.text().startsWith("TILE")) console.log(m.text()); });
  await page.goto("http://127.0.0.1:8040/spikes/17-card-prints/index.html");
  await page.waitForFunction(() => window.p5 && window.riso && window.riso.artwork);
  results[mode] = await page.evaluate(
    async ({ mode, frames, artworks, shotAt, W, H, opt_log }) => {
      const B = await import("/spikes/17-card-prints/bench.js");
      const TB = await import("/spikes/17-card-prints/tiles.js");
      const INKS = ["black", "fluorescentPink", "blue", "yellow", "teal"];
      let p, press, art, board, job = () => {};
      await new Promise((res) => {
        new p5((pp) => {
          pp.setup = () => {
            pp.createCanvas(W, H, pp.WEBGL);
            pp.noLoop();
            p = pp;
            press = riso.createPress(pp, { inks: INKS, units: "px" });
            art = mode.startsWith("libboard") ? riso.artwork(press, { board: { budgetMB: Number(mode.split(":")[1] ?? 256), twoPasses: mode.includes(":two") } }) : riso.artwork(press);
            pp.draw = () => job();
            res();
          };
        });
      });
      const gl = p.drawingContext;
      // gl.finish() doesn't wait for the GPU in Chromium: reading back a pixel of the canvas does.
      const px1 = new Uint8Array(4); const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
      if (opt_log) globalThis.__log = true;
      const tick = () => new Promise((r) => setTimeout(r, 0));
      // Ink sets and screens: row 0 is the press's own inks with dot screens; each card gets a row of
      // its own, from a few palettes, screens and misregistrations.
      const rgb = (n) => { const h = riso.inks[n].hex; return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); };
      const PAL = [INKS, ["black", "aqua", "orange", "yellow", "teal"], ["midnight", "fluorescentPink", "sunflower", "mint", "black"], ["burgundy", "cornflower", "apricot", "yellow", "black"], ["green", "brightRed", "blue", "yellow", "black"]];
      const KINDS = [1, 2, 3, 4, 5];
      const cell = (lpi) => (96 * 2) / lpi;
      let seed = 7;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const rows = [{ inks: INKS.map(rgb), screens: INKS.map((_, k) => [1, cell(60), [15, 75, 0, 45, 30][k] * Math.PI / 180]), shift: INKS.map(() => [0, 0]) }];
      for (let r = 1; r < 32; r++) {
        const pal = PAL[r % PAL.length].filter((n) => riso.inks[n]);
        while (pal.length < 5) pal.push("black");
        const kind = KINDS[Math.floor(rnd() * KINDS.length)];
        rows.push({ inks: pal.map(rgb), screens: pal.map((_, k) => [kind, cell(30 + Math.floor(rnd() * 4) * 10), [15, 75, 0, 45, 30][k] * Math.PI / 180]), shift: pal.map(() => [(rnd() - 0.5) * 3, (rnd() - 0.5) * 3]) });
      }
      const isCard = (aid) => { const a = artworks[aid]; return a.items.length === 1 && a.items[0].type === "frame" && a.items[0].w < 600; };
      const rowOf = (aid) => (isCard(aid) ? 1 + ((Number(aid) * 2654435761) >>> 0) % 31 : 0);
      if (mode === "board") board = B.createBoard(p, press, art, { rowOf, rows, paper: [0.95, 0.93, 0.88] });
      if (mode.startsWith("tiles")) board = TB.createTileBoard(p, press, art, { rowOf, rows, paper: [0.95, 0.93, 0.88], budgetMB: Number(mode.split(":")[1] ?? 256), amountsAsData: mode.includes(":amounts"), occlude: mode.includes(":occlude"), nearest: mode.includes(":nearest"), makeBudgetMs: mode.includes(":budget") ? 6 : undefined });

      // Today: every placement placed and drawn every frame, as the replay of #169 did.
      const slots = [];
      const place = (list) => {
        for (let j = 0; j < list.length; j++) {
          const [aid, x, y, scale, rotate, pinned, frame] = list[j];
          const o = { x, y, scale, rotate, pinned: !!pinned, frame: !!frame };
          if (!slots[j]) slots[j] = { aid, pl: art.place(artworks[aid], o) };
          else { if (slots[j].aid !== aid) { slots[j].pl.set(artworks[aid]); slots[j].aid = aid; } slots[j].pl.move(o); }
        }
        while (slots.length > list.length) slots.pop().pl.remove();
        art.order(slots.map((s) => s.pl));
      };
      let shot = null;
      const printMs = [];
      const run = async (label) => {
        const rows2 = [];
        for (let i = 0; i < frames.length; i++) {
          const fr = frames[i];
          const made0 = board ? board.stats.made ?? board.stats.draws : 0, ms0 = board ? board.stats.makeMs : 0;
          sync();
          const t = performance.now();
          job = mode === "today" || mode.startsWith("libboard")
            ? () => { place(fr); art.lastKey = ""; art.draw(); sync(); const tp = performance.now(); press.print(); sync(); printMs.push(performance.now() - tp); }
            : () => board.frame(fr, artworks);
          await p.redraw();
          sync();
          const ms = performance.now() - t;
          rows2.push([ms, board ? (board.stats.made ?? board.stats.draws) - made0 : 0, board ? board.stats.makeMs - ms0 : 0]);
          if (label === "warm" && i === shotAt) shot = p.canvas.toDataURL("image/png");
          await tick();
        }
        return rows2;
      };
      // Today warms its type first (every stamp made), as #169's replay did; the board's first pass
      // is "cold": each separation made when first needed.
      if (mode === "today" || mode.startsWith("libboard")) {
        for (const fr of frames) { job = () => { place(fr); art.draw(); }; await p.redraw(); await tick(); }
        for (let i = 0; i < 300 && art.stats.pending; i++) { await p.redraw(); await tick(); }
      }
      const cold = mode !== "today" ? await run("cold") : null;
      const warm = await run("warm");
      // Today's look at the same frame (toDataURL after print in the same task).
      return { printMs, cold, warm, shot, stats: board ? { ...board.stats, cached: (board.cache ?? board.tiles).size } : art.board ? { ...art.board.stats } : null };
    },
    { mode, frames, artworks: rec.artworks, shotAt, W: rec.window[0], H: rec.window[1], opt_log: !!opt.log },
  );
  await page.close();
}
await b.close();

const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1); };
const sum = (rows) => { const t = rows.map((r) => r[0]); return { n: rows.length, median: q(t, 0.5), p90: q(t, 0.9), p99: q(t, 0.99), over33: +((100 * t.filter((v) => v > 33.4).length) / t.length).toFixed(1) }; };
for (const [m, r] of Object.entries(results)) {
  if (r.cold) console.log(`${m.padEnd(12)} cold`, JSON.stringify(sum(r.cold)), "draws/made:", r.cold.reduce((s, x) => s + x[1], 0), "in", Math.round(r.cold.reduce((s, x) => s + x[2], 0)), "ms");
  console.log(`${m.padEnd(12)} warm`, JSON.stringify(sum(r.warm)));
  if (r.printMs.length) console.log(`${m.padEnd(12)} print pass alone`, JSON.stringify({ median: q(r.printMs, 0.5), p90: q(r.printMs, 0.9) }));
  if (r.stats) console.log(`${m.padEnd(12)} stats`, JSON.stringify(r.stats));
}
if (opt.shots) {
  for (const m of Object.keys(results)) if (results[m].shot) fs.writeFileSync(`${opt.shots}/${m}.png`, Buffer.from(results[m].shot.split(",")[1], "base64"));
  console.log("shots in", opt.shots, "(frame", shotAt, "of", frames.length + ")");
}
