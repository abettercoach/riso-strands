// The workload of an app's recorded session, counted on the CPU: per frame, how many placements,
// shapes and glyphs; how many shapes cover an average pixel (k), and how many are left once
// everything under a later card's paper is skipped (k_vis, what a depth pre-pass would leave).
// Shapes come from today's library (its scene, captured as the renderer receives it), so the
// counts are what the app draws. Areas are each instance's quad (what a GPU shades), counted on a
// half-resolution grid of the canvas in CSS px. See workload.mjs.
import { appFonts, applyPress, framesOf } from "./replay.js";

const script = (src) =>
  new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error(`couldn't load ${src}`));
    document.head.append(s);
  });

const KIND = ["rect", "ellipse", "segment", "triangle", "glyph", "rectLine", "ellipseLine"];
const STRIDE = 36;
const G = 2; // CSS px per grid cell

export async function workload({ rec: recUrl, app = "", every = 8, say = () => {} }) {
  await script("/packages/drumroll-layout/node_modules/p5/lib/p5.min.js");
  await script("/packages/drumroll-p5/dist/drumroll-p5.js");
  await script("/packages/drumroll-layout/dist/drumroll-layout.js");
  const { riso, p5 } = globalThis;
  const cfg = await (await fetch("/tools/bench-app/press.json")).json();
  const rec = await (await fetch(recUrl)).json();
  const frames = framesOf(rec, 1);
  const fonts = await appFonts(app, rec.artworks);
  const [W, H] = rec.window;
  let p;
  let job = () => {};
  await new Promise((ok) => {
    new p5((pp) => {
      pp.setup = () => {
        pp.createCanvas(W, H, pp.WEBGL);
        pp.pixelDensity(1);
        pp.noLoop();
        p = pp;
        ok();
      };
      pp.draw = () => job();
    });
  });
  const press = riso.createPress(p, { inks: cfg.inks, paper: cfg.paper, screens: cfg.screens, seed: cfg.seed, units: "px", display: cfg.display });
  applyPress(press, cfg);
  const art = riso.artwork(press, { atlasSize: cfg.atlasSize, defaultFont: cfg.defaultFont, fonts });
  if (fonts.length && art.ready) {
    let done = false;
    const ready = art.ready().then(() => (done = true));
    for (let i = 0; i < 600 && !done; i++) {
      art.draw();
      await new Promise((r) => setTimeout(r, 16));
    }
    await ready;
  }
  let scene = null;
  const draw = art.renderer.draw.bind(art.renderer);
  art.renderer.draw = (s, o) => {
    scene = s;
    return draw(s, o);
  };

  const parsed = new Map();
  const artworkOf = (id) => {
    if (!parsed.has(id)) parsed.set(id, riso.artwork.parse(rec.artworks[id]).artwork);
    return parsed.get(id);
  };
  const slots = [];
  const gw = Math.ceil(W / G);
  const gh = Math.ceil(H / G);
  const paperAt = new Int32Array(gw * gh);
  const cells = gw * gh;
  const seen = new Set();
  const out = [];
  let lastT = frames[0]?.t ?? 0;
  for (let fi = 0; fi < frames.length; fi++) {
    const f = frames[fi];
    // Contents new to the session (first appearances), on every frame, not only sampled ones.
    let fresh = 0;
    for (const [id] of f.scene) if (!seen.has(id)) seen.add(id), fresh++;
    if (fi % every) continue;
    for (let j = 0; j < f.scene.length; j++) {
      const [id, x, y, scale, rotate, pinned, frame] = f.scene[j];
      const at = { x, y, scale, rotate, pinned: !!pinned, frame: !!frame };
      if (!slots[j]) slots[j] = { id, pl: art.place(artworkOf(id), at) };
      else {
        if (slots[j].id !== id) {
          slots[j].pl.set(artworkOf(id));
          slots[j].id = id;
        }
        slots[j].pl.move(at);
      }
    }
    while (slots.length > f.scene.length) slots.pop().pl.remove();
    art.order(slots.map((s) => s.pl));
    if (f.view) Object.assign(press.view, f.view);
    scene = null;
    job = () => art.draw();
    await p.redraw();
    if (!scene) continue;
    const { data, count, items } = scene;
    // Drawing coordinates are centred on the canvas (and, unpinned, under the press's view).
    const v = press.view;
    const kv = press.pxPerUnit() / press.density();
    const toCanvas = (/** @type {number[]} */ [x0, y0, x1, y1], /** @type {boolean} */ pinned) =>
      pinned
        ? [x0 + W / 2, y0 + H / 2, x1 + W / 2, y1 + H / 2]
        : [x0, y0, x1, y1].map((u, j) => (u + (j % 2 ? H : W) / 2 - (j % 2 ? v.y : v.x) * kv) * v.zoom);
    const pinnedOf = new Uint8Array(count);
    for (const it of items) pinnedOf.fill(it.ink.pinned ? 1 : 0, it.start, it.start + it.count);
    // Today: a shape is drawn once into every drum it inks or knocks out (paper: every drum).
    // New: once, or twice where its inks need two blends (split, below).
    const drumsOf = new Uint8Array(count);
    const drawsOf = new Uint8Array(count);
    for (const it of items) {
      const ink = it.ink;
      const inked = ink.amounts.some((x) => x > 0);
      const n = ink.amounts.filter((x, j) => !inked || x > 0 || ink.knockout).length;
      const two = inked && (ink.mode !== "cover" || ink.holdback > 0 || (ink.overlap && ink.knockout));
      drumsOf.fill(n, it.start, it.start + it.count);
      drawsOf.fill(two ? 2 : 1, it.start, it.start + it.count);
    }
    let today = 0;
    let fresh2 = 0;

    // Pass 1's occluders: each card's paper (a knockout rect of no ink), inset by its corner.
    paperAt.fill(-1);
    let papers = 0;
    for (const it of items) {
      if (!it.ink.knockout || it.ink.amounts.some((a) => a > 0) || it.count !== 1) continue;
      const o = it.start * STRIDE;
      if (data[o] !== 0) continue;
      const [x0, y0, w, h, c] = [data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5]];
      if (w * h < 40 * 40) continue;
      papers++;
      const [a0, b0, a1, b1] = toCanvas([x0 + c, y0 + c, x0 + w - c, y0 + h - c], it.ink.pinned);
      fillBox(paperAt, gw, gh, a0, b0, a1, b1, it.start);
    }

    // Every instance's quad: all of it (k), and what no later paper covers (k_vis).
    let area = 0;
    let visible = 0;
    const byKind = Object.fromEntries(KIND.map((k) => [k, 0]));
    const areaByKind = Object.fromEntries(KIND.map((k) => [k, 0]));
    const visByKind = Object.fromEntries(KIND.map((k) => [k, 0]));
    for (let i = 0; i < count; i++) {
      const o = i * STRIDE;
      const kind = KIND[data[o]] ?? "rect";
      const box = quadBox(kind, data, o);
      if (!box) continue;
      const [a, vis] = countBox(paperAt, gw, gh, toCanvas(box, pinnedOf[i] === 1), i);
      area += a;
      visible += vis;
      today += a * drumsOf[i];
      fresh2 += vis * drawsOf[i];
      byKind[kind]++;
      areaByKind[kind] += a;
      visByKind[kind] += vis;
    }
    // Which instances one draw can put on every plate at once (cover, one coverage for every ink),
    // and which need a draw per group of channels (add, invert, held back, overlap, a knockout
    // under a gradient).
    const split = { cover: 0, add: 0, invert: 0, held: 0, overlap: 0, koGradient: 0 };
    for (const it of items) {
      const ink = it.ink;
      const inked = ink.amounts.some((a) => a > 0);
      const fill = data[it.start * STRIDE + 15];
      if (ink.mode === "add" && inked) split.add += it.count;
      else if (ink.mode === "invert" && inked) split.invert += it.count;
      else if (ink.holdback > 0 && inked) split.held += it.count;
      else if (ink.overlap && ink.knockout) split.overlap += it.count;
      else if (ink.knockout && inked && fill > 0.5 && fill < 2.5) split.koGradient += it.count;
      else split.cover += it.count;
    }
    out.push({
      t: f.t,
      split,
      placements: f.scene.length,
      papers,
      instances: count,
      items: items.length,
      byKind,
      k: area / cells,
      kVis: visible / cells,
      todayPx: today / cells,
      newPx: fresh2 / cells,
      kByKind: Object.fromEntries(KIND.map((k) => [k, +(areaByKind[k] / cells).toFixed(3)])),
      kVisByKind: Object.fromEntries(KIND.map((k) => [k, +(visByKind[k] / cells).toFixed(3)])),
      fresh,
      dt: f.t - lastT,
    });
    lastT = f.t;
    if (out.length % 20 === 0) {
      say(`${out.length} frames`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const seconds = (frames.at(-1).t - frames[0].t) / 1000;
  return { window: rec.window, dpr: rec.dpr, frames: frames.length, sampled: out.length, seconds, contents: seen.size, rows: out };
}

/** The quad a kind is drawn on, in CSS px (rotation ignored: the area is the same). */
function quadBox(kind, d, o) {
  if (kind === "segment") {
    const [x0, y0, x1, y1, r] = [d[o + 1], d[o + 2], d[o + 3], d[o + 4], d[o + 5]];
    return [Math.min(x0, x1) - r, Math.min(y0, y1) - r, Math.max(x0, x1) + r, Math.max(y0, y1) + r];
  }
  if (kind === "triangle") {
    const xs = [d[o + 1], d[o + 3], d[o + 5]];
    const ys = [d[o + 2], d[o + 4], d[o + 6]];
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  }
  const [x, y, w, h] = [d[o + 1], d[o + 2], d[o + 3], d[o + 4]];
  return w > 0 && h > 0 ? [x, y, x + w, y + h] : null;
}

function fillBox(grid, gw, gh, x0, y0, x1, y1, value) {
  const a = Math.max(0, Math.floor(x0 / G));
  const b = Math.min(gw, Math.ceil(x1 / G));
  const c = Math.max(0, Math.floor(y0 / G));
  const e = Math.min(gh, Math.ceil(y1 / G));
  for (let y = c; y < e; y++) grid.fill(value, y * gw + a, y * gw + Math.max(a, b));
}

/** Cells of the box on screen, and those of them no paper drawn after `order` covers. */
function countBox(grid, gw, gh, [x0, y0, x1, y1], order) {
  const a = Math.max(0, Math.floor(x0 / G));
  const b = Math.min(gw, Math.ceil(x1 / G));
  const c = Math.max(0, Math.floor(y0 / G));
  const e = Math.min(gh, Math.ceil(y1 / G));
  let all = 0;
  let vis = 0;
  for (let y = c; y < e; y++)
    for (let x = a; x < b; x++) {
      all++;
      if (grid[y * gw + x] <= order) vis++;
    }
  return [all, vis];
}
