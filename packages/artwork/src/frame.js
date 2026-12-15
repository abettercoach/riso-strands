// An artwork's frame for drumroll's artwork passes (drumroll/draw): every placement's instances in
// drawing order, each with its placement's depth (and with runs its run number and tint), and the
// draws that put them on the plates.

import { amountFor, batch } from "./render.js";
import { apply, buildScene, NO_CLIP, placementXf, STRIDE } from "./scene.js";

/**
 * A run the print reads, and where its placement is.
 * @typedef {object} RunAt
 * @property {import("./artwork.js").Run} run
 * @property {[number, number]} corner Its artwork's origin on the canvas, CSS px.
 * @property {number} turn Radians.
 * @property {number} scale Its size on the canvas against the press's sheet's (its scale, times
 *   the zoom unless it's pinned).
 * @property {boolean} pinned
 * @property {number} mask The drums it prints with, a bit each.
 * @property {number[]} [box] For the print by run (drumroll's RunFrame): a box holding every pixel
 *   of its run, target pixels.
 * @property {number[][]} [edges] Its papers' edges and those of cards over it near its box.
 * @property {number} [margin] How far past its box those were looked for, target pixels.
 */

/** How far past a run's box the print by run looks for cards over it, CSS px. */
const EDGE_MARGIN = 24;

/**
 * Whether the print reads a placement's run: anything but its tint (which pass 2 prints) set
 * apart from the press's.
 * @param {import("./artwork.js").Run} run
 * @param {any} press
 */
function printsOwn(run, press) {
  if (run.ownSheet) return true;
  if (run.inks?.some((n, i) => n && n !== (press.drums[i]?.inkName ?? null))) return true;
  if (Array.isArray(run.registration) && run.registration.length > 0) return true;
  if (Array.isArray(run.screens) && run.screens.length > 0) return true;
  return run.paper !== undefined && JSON.stringify(run.paper) !== JSON.stringify(press.paper);
}

/**
 * The frame of what an artwork has placed, from its scene.
 * @param {any} art An artwork (riso.artwork(press, …)).
 * @returns {() => {frame: import("drumroll/draw").Frame, batches: number, kept: number, allPinned: boolean, anyPinned: boolean, settled: number, runs: (RunAt | null)[]}}
 */
export function frameBuilder(art) {
  const press = art.press;
  const p = art.p;
  /**
   * What each placement emitted, kept between frames (scene.js), with what all of it depends on:
   * when that changes, everything is emitted again.
   * @type {{key: string, of: WeakMap<object, import("./scene.js").Kept>}}
   */
  const keep = { key: "", of: new WeakMap() };
  return () => {
    const n = press.drums.length;
    const v = press.view;
    const darkest = art.darkest();
    const ctx = {
      W: p.width,
      H: p.height,
      k: press.pxPerUnit() / press.density(),
      units: press.units,
      view: v,
      drums: n,
      darkest,
      drumOf: (/** @type {string} */ name) =>
        press.drums.find((/** @type {any} */ d) => d.inkName === name)?.index ?? -1,
      drumDensity: press.drumDensity(),
      text: (/** @type {any} */ o, /** @type {any} */ t, /** @type {any} */ emit, /** @type {any} */ env) =>
        art.type.emitText(o, t, emit, env),
      picture: (/** @type {any} */ o, /** @type {any} */ pl) =>
        art._pictures ? art.pictures.lookup(o, pl) : null,
    };
    art.type.frame();
    const C = art.placed.length;
    // Rows are noted and kept only in a frame that follows one with the same key: while the key
    // changes every frame (a pan, a zoom) nothing kept could be used, and keeping costs.
    let keeping = false;
    if (art._reuse) {
      // What every placement's rows depend on. (A pan or a zoom is in it: type is set by its size
      // on screen and by what's on the canvas, and the coverage map is in canvas pixels.)
      const key = [
        p.width,
        p.height,
        ctx.k,
        press.units,
        v.x,
        v.y,
        v.zoom,
        press.drums.map((/** @type {any} */ d) => d.inkName).join(),
        ctx.drumDensity,
        // (Not the typesetter's version, which also counts every field as it's made: kept rows are
        // of settled type, which a new field doesn't change. Fonts changing empties the atlas: gen.)
        art.type.gen,
        // A picture becoming ready: placements that emitted nothing for it emit again.
        art.pictures.gen,
        art.epoch,
      ].join("|");
      keeping = key === keep.key;
      if (!keeping) {
        keep.key = key;
        keep.of = new WeakMap();
      }
    }
    const scene = buildScene(art.placed, keeping ? { ...ctx, keep, noting: art.type.noting } : ctx);
    const { items, count } = scene;
    const flat = scene.data;
    // A card's paper for its run: one rect that clears every drum, a solid fill, no mask, of any
    // size and clipped or not. It owns the pixels it covers (inside its clip) for its placement's
    // run: pass 1's second step writes the run of every one.
    // A picture never is: its tone varies, whatever its swatch.
    const owns = (/** @type {import("./scene.js").Item} */ it) => {
      const o = it.start * STRIDE;
      if (it.image || !it.ink.knockout) return false;
      const am = it.ink.amounts;
      for (let j = 0; j < am.length; j++) if (am[j] > 0) return false;
      return it.count === 1 && flat[o] === 0 && flat[o + 7] === 1 && flat[o + 15] === 0 && flat[o + 34] === 0;
    };
    // A paper for pass 1: one of those of some size, and all of itself: full coverage, no clip, its
    // edge not held back past its corners. Pass 1 draws it inset by its corner radius, and whatever
    // is behind is hidden wherever that lands, so a paper that clears less than that isn't one
    // (pass 2 alone draws it, in order).
    const isPaper = (/** @type {import("./scene.js").Item} */ it) => {
      const o = it.start * STRIDE;
      return (
        owns(it) &&
        flat[o + 3] * flat[o + 4] >= 1600 &&
        flat[o + 29] >= NO_CLIP &&
        flat[o + 30] >= NO_CLIP &&
        Math.min(flat[o + 5], 0.5 * Math.min(flat[o + 3], flat[o + 4])) >= (it.ink.overlap || 0)
      );
    };
    // Whether a paper's box reaches onto the canvas (as drumroll/draw's place() puts it there).
    const onCanvas = (/** @type {import("./scene.js").Item} */ it) => {
      const o = it.start * STRIDE;
      const pinned = art.placed[it.placement].pinned;
      const zoom = pinned ? 1 : v.zoom;
      const vx = pinned ? 0 : v.x * ctx.k;
      const vy = pinned ? 0 : v.y * ctx.k;
      const cs = Math.cos(flat[o + 12]);
      const sn = Math.sin(flat[o + 12]);
      const cx = flat[o + 13];
      const cy = flat[o + 14];
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let c = 0; c < 4; c++) {
        const x = flat[o + 1] + (c & 1) * flat[o + 3] - cx;
        const y = flat[o + 2] + (c >> 1) * flat[o + 4] - cy;
        const qx = (cx + cs * x - sn * y + p.width / 2 - vx) * zoom;
        const qy = (cy + sn * x + cs * y + p.height / 2 - vy) * zoom;
        x0 = Math.min(x0, qx);
        y0 = Math.min(y0, qy);
        x1 = Math.max(x1, qx);
        y1 = Math.max(y1, qy);
      }
      return x1 > 0 && y1 > 0 && x0 < p.width && y0 < p.height;
    };
    // With runs, a placement's tint, and the run number of one whose run the print reads.
    /** @type {(RunAt | null)[]} */
    const runs = [null];
    const runOf = new Uint32Array(C);
    const tintOf = new Float32Array(C).fill(1);
    let withRuns = false;
    /** With runs numbered, each item's owns() (by its place in items). @type {Uint8Array | null} */
    let own = null;
    // A bench's timing of the runs' parts (ms summed over frames), while art._timing.on.
    const timing = art._timing;
    const clock = () => (timing?.on ? performance.now() : 0);
    const spent = (/** @type {string} */ part, /** @type {number} */ t0) => {
      if (timing?.on) timing.ms[part] = (timing.ms[part] ?? 0) + performance.now() - t0;
    };
    let t0 = clock();
    // Parts of runs, each an internal switch for A/Bs (artwork.js).
    const tintOn = art._runsTint !== false;
    if (art._runs) {
      for (let c = 0; c < C; c++) {
        const run = art.placed[c].run;
        if (!run) continue;
        const t = Number(run.tint ?? 1);
        tintOf[c] = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 1;
        if (tintOf[c] !== 1 || printsOwn(run, press)) withRuns = true;
      }
    }
    spent("runs", t0);
    t0 = clock();
    if (withRuns && art._runsNumber !== false) {
      // Only a paper carries a run onto the plates, so a placement is numbered if it has one on
      // the canvas.
      const shows = new Uint8Array(C);
      const mask = new Uint8Array(C);
      let tn = clock();
      own = new Uint8Array(items.length);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const pl = it.placement;
        const am = it.ink.amounts;
        for (let j = 0; j < am.length; j++) if (am[j] > 0) mask[pl] |= 1 << j;
        if (!owns(it)) continue;
        own[i] = 1;
        if (!shows[pl] && onCanvas(it)) shows[pl] = 1;
      }
      // Each owned item where it lands, target pixels: a rounded rect (centre, half sizes, cos
      // and sin of its turn, corner radius), and its clip's where it has one (what it owns is
      // inside both, so a pixel far from both edges is far from its own), and its box, as
      // onCanvas puts it there.
      spent("n.items", tn);
      tn = clock();
      const pd = press.density();
      /** @type {{e: number[][], box: number[]}[][]} */
      const rects = Array.from({ length: C }, () => []);
      for (let i = 0; i < items.length; i++) {
        if (!art._printDraws || !own[i]) continue;
        const it = items[i];
        const o = it.start * STRIDE;
        const pinned = art.placed[it.placement].pinned;
        const zoom = (pinned ? 1 : v.zoom) * pd;
        const vx = pinned ? 0 : v.x * ctx.k;
        const vy = pinned ? 0 : v.y * ctx.k;
        const cs = Math.cos(flat[o + 12]);
        const sn = Math.sin(flat[o + 12]);
        const [cx, cy, w, h] = [flat[o + 13], flat[o + 14], flat[o + 3], flat[o + 4]];
        const lx = flat[o + 1] + w / 2 - cx;
        const ly = flat[o + 2] + h / 2 - cy;
        const X = (cx + cs * lx - sn * ly + p.width / 2 - vx) * zoom;
        const Y = (cy + sn * lx + cs * ly + p.height / 2 - vy) * zoom;
        const [hx, hy] = [(w / 2) * zoom, (h / 2) * zoom];
        const ex = Math.abs(cs) * hx + Math.abs(sn) * hy;
        const ey = Math.abs(sn) * hx + Math.abs(cs) * hy;
        const e = [[X, Y, hx, hy, cs, sn, Math.min(flat[o + 5], 0.5 * Math.min(w, h)) * zoom]];
        if (flat[o + 29] < NO_CLIP || flat[o + 30] < NO_CLIP) {
          const [qx, qy, qw, qh, qa, qr] = flat.subarray(o + 27, o + 33);
          const q = [
            (qx + p.width / 2 - vx) * zoom,
            (qy + p.height / 2 - vy) * zoom,
            Math.min(qw, 1e6) * zoom,
            Math.min(qh, 1e6) * zoom,
            Math.cos(qa),
            Math.sin(qa),
            Math.min(qr, qw, qh) * zoom,
          ];
          // A frame's clip is often its paper: then one edge.
          if (q.some((v, j) => Math.abs(v - e[0][j]) > 0.01)) e.push(q);
        }
        rects[it.placement].push({ e, box: [X - ex, Y - ey, X + ex, Y + ey] });
      }
      spent("n.rects", tn);
      tn = clock();
      if (timing?.on) {
        timing.ms.items = (timing.ms.items ?? 0) + items.length;
        timing.ms.C = (timing.ms.C ?? 0) + C;
      }
      const margin = EDGE_MARGIN * pd;
      for (let c = C - 1; c >= 0; c--) {
        const pl = art.placed[c];
        if (!shows[c] || !printsOwn(pl.run, press)) continue;
        runOf[c] = runs.length;
        const { t, toCanvas } = placementXf(pl, ctx);
        const corner = toCanvas(...apply(t, 0, 0));
        // Its box, a pixel over for the edges' antialiasing; its own edges, and those of the
        // cards over it that come near.
        const box = [Infinity, Infinity, -Infinity, -Infinity];
        for (const q of rects[c]) {
          box[0] = Math.min(box[0], q.box[0] - 2);
          box[1] = Math.min(box[1], q.box[1] - 2);
          box[2] = Math.max(box[2], q.box[2] + 2);
          box[3] = Math.max(box[3], q.box[3] + 2);
        }
        const edges = rects[c].flatMap((q) => q.e);
        for (let d = c + 1; d < C; d++)
          for (const q of rects[d])
            if (
              q.box[0] < box[2] + margin &&
              q.box[2] > box[0] - margin &&
              q.box[1] < box[3] + margin &&
              q.box[3] > box[1] - margin
            )
              edges.push(...q.e);
        runs.push({
          run: pl.run,
          corner,
          turn: t.angle,
          scale: pl.scale * (pl.pinned ? 1 : v.zoom),
          pinned: !!pl.pinned,
          mask: mask[c],
          ...(rects[c].length && { box, margin, edges }),
        });
      }
      spent("n.runs", tn);
    }
    spent("numbers", t0);
    t0 = clock();
    // Floats an instance in `place`.
    const S = withRuns ? 4 : 2;
    // Per instance: its placement's depth (the first placed is the farthest), whether it is
    // pinned, and with runs its run number and tint.
    const z = new Float32Array(count * S);
    for (const it of items) {
      const far = 1 - (it.placement + 1) / (C + 1);
      const pinned = art.placed[it.placement].pinned ? 1 : 0;
      for (let i = it.start; i < it.start + it.count; i++) {
        z[S * i] = far;
        z[S * i + 1] = pinned;
      }
      if (withRuns)
        for (let i = it.start; i < it.start + it.count; i++) {
          z[S * i + 2] = runOf[it.placement];
          z[S * i + 3] = tintOf[it.placement];
        }
    }
    spent("place", t0);
    // A paper pass 1 settles: one not marked as cut, the first such on its placement. Inside its
    // inset what's farther is hidden and what its placement drew before it is cleared by it, so
    // there it only leaves zeros, and the pinned mark: pass 1 writes that mark, and pass 2 shades
    // neither the paper there again nor what's under it (over a third of the pixels pass 2
    // shades for an app). A rect's edge is hard, so where
    // the inset lies a pixel inside the edge (the corner radius, less what an overlap takes off)
    // the paper covers all of it: asked of a pinned paper, for its mark, and of one with
    // something under it. The first thing on a placement under the view needs neither.
    const settles = (/** @type {import("./scene.js").Item} */ it, /** @type {boolean} */ first) => {
      const o = it.start * STRIDE;
      if (flat[o + 35] > 0.5) return false;
      const pinned = art.placed[it.placement].pinned;
      if (first && !pinned) return true;
      const r = Math.min(flat[o + 5], 0.5 * Math.min(flat[o + 3], flat[o + 4]));
      return (r - (it.ink.overlap || 0)) * (pinned ? 1 : v.zoom) * press.drumDensity() >= 1;
    };
    // In depth, a step is a quarter of the gap between placements. A settled paper is drawn in
    // pass 2 a step behind where pass 1 put it, with what its placement drew before it (so they
    // fail against its inset, and its rim still draws), and the placement's other papers go two
    // steps behind in pass 1 (so that rim, and what was under, draw over them as they did). The
    // rest of the placement stays where it was, in front of all of these.
    const step = art._settle && C < 65536 ? 0.25 / (C + 1) : 0;
    /** Per placement, the paper pass 1 settles. @type {(import("./scene.js").Item | undefined)[]} */
    const settled = new Array(C);
    /** What a placement drew before its settled paper. @type {Set<import("./scene.js").Item>} */
    const under = new Set();
    if (step) {
      const firstAt = new Int32Array(C).fill(-1);
      const settledAt = new Int32Array(C).fill(-1);
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const pl = it.placement;
        if (firstAt[pl] < 0) firstAt[pl] = i;
        if (settledAt[pl] < 0 && isPaper(it) && settles(it, firstAt[pl] === i)) {
          settledAt[pl] = i;
          settled[pl] = it;
          for (let j = firstAt[pl]; j < i; j++) if (items[j].placement === pl) under.add(items[j]);
        }
      }
    }
    // Batches as today's renderer makes them, laid out in order.
    const batches = batch(items, p.width, p.height);
    // With runs numbered, every paper again after the rest, for pass 1's second step.
    t0 = clock();
    let rimCount = 0;
    if (runs.length > 1 && art._runsBand !== false)
      for (let i = 0; i < items.length; i++) if (own ? own[i] : owns(items[i])) rimCount++;
    spent("rimCount", t0);
    const tb = clock();
    /** The second step's papers, back to front: where each is, and pass 1's depth if it drew it. */
    /** @type {{instance: number, depth?: number}[]} */
    const rims = [];
    const instances = new Float32Array((count + rimCount) * STRIDE);
    const depth = new Float32Array((count + rimCount) * S);
    /** @type {import("drumroll/draw").Draw[]} */
    const draws = [];
    /** The texture units its pictures take. @type {0 | 1 | 2} */
    let pictures = 0;
    /** @type {import("drumroll/draw").Frame["papers"]} */
    const papers = [];
    let w = 0;
    let allPinned = true;
    let anyPinned = false;
    for (const b of batches) {
      const start = w;
      let gradient = false;
      for (const it of b.items) {
        instances.set(flat.subarray(it.start * STRIDE, (it.start + it.count) * STRIDE), w * STRIDE);
        depth.set(z.subarray(S * it.start, S * (it.start + it.count)), S * w);
        for (let i = 0; i < it.count; i++) {
          const fill = flat[(it.start + i) * STRIDE + 15];
          if (fill > 0.5 && fill < 2.5) gradient = true;
        }
        const ink = it.ink;
        if (!ink.pinned) allPinned = false;
        else anyPinned = true;
        const first = settled[it.placement];
        const far = z[S * it.start];
        if (first === it || under.has(it)) for (let i = 0; i < it.count; i++) depth[S * (w + i)] = far + step;
        if (isPaper(it)) {
          const run = runOf[it.placement];
          if (first === it) papers.push({ instance: w, run, depth: far, pin: z[S * it.start + 1] });
          else if (first) papers.push({ instance: w, run, depth: far + 2 * step });
          else papers.push({ instance: w, run });
          if (rimCount) rims.push(papers[papers.length - 1]);
        } else if (rimCount && owns(it)) rims.push({ instance: w });
        w += it.count;
      }
      const ink = b.ink;
      // A batch of a picture is all of one picture (its key has the picture's id).
      const first = b.items[0];
      const image = first.image;
      /** @type {Map<string, {inks: number[], amounts: number[], mode: string, grow: number, alphaRamp: boolean}>} */
      const groups = new Map();
      for (let j = 0; j < n; j++) {
        const a = amountFor(ink, j);
        if (a === undefined) continue;
        const inked = ink.amounts[j] > 0;
        const mode = ink.knockout || !inked ? "cover" : ink.mode;
        const held = ink.holdback > 0 && a > 0 && j !== darkest ? ink.holdback : 0;
        const grow = a === 0 && ink.overlap ? -ink.overlap : -held;
        const alphaRamp = a === 0 && gradient;
        const key = `${mode}|${grow}|${alphaRamp}`;
        let g = groups.get(key);
        if (!g) {
          g = { inks: [], amounts: new Array(n).fill(0), mode, grow, alphaRamp };
          groups.set(key, g);
        }
        g.inks.push(j);
        g.amounts[j] = a;
      }
      for (const g of groups.values()) {
        const px = 1 / ((ink.pinned ? 1 : v.zoom) * press.drumDensity());
        /** @type {Omit<import("drumroll/draw").Draw, "blend">} */
        const d = {
          start,
          count: w - start,
          inks: g.inks,
          amounts: g.amounts,
          grow: g.grow,
          alphaRamp: g.alphaRamp,
          px,
        };
        if (image) {
          d.image = image;
          if (first.packed) {
            d.packed = first.packed;
            if (first.image1) d.image1 = first.image1;
          }
          // The units its pictures take, counted here rather than found again by drawing.
          const units = first.image1 ? 2 : 1;
          if (units > pictures) pictures = units;
        }
        // A knockout fading with a gradient fades its ink, not its cut: two blends.
        if (g.mode === "cover" && g.alphaRamp)
          draws.push({ ...d, blend: "coverInk" }, { ...d, alphaRamp: false, blend: "marks" });
        else if (g.mode === "cover") draws.push({ ...d, blend: "cover" });
        else draws.push({ ...d, blend: /** @type {"add" | "invert"} */ (g.mode) }, { ...d, blend: "marks" });
      }
    }
    spent("batches", tb);
    t0 = clock();
    // The second step's papers, back to front, each at the depth pass 1 drew it at.
    if (rimCount) {
      let r = count;
      for (const q of rims) {
        instances.copyWithin(r * STRIDE, q.instance * STRIDE, (q.instance + 1) * STRIDE);
        depth.copyWithin(r * S, q.instance * S, (q.instance + 1) * S);
        if (q.depth !== undefined) depth[r * S] = q.depth;
        r++;
      }
    }
    spent("rims", t0);
    if (timing?.on) timing.frames++;
    const k = press.pxPerUnit() / press.density();
    /** @type {import("drumroll/draw").Frame} */
    const frame = {
      css: /** @type {[number, number]} */ ([p.width, p.height]),
      instances,
      place: depth,
      runs: withRuns,
      tint: withRuns && tintOn,
      numbered: runs.length > 1,
      rims: rimCount ? { start: count, count: rimCount } : null,
      view: /** @type {[number, number, number]} */ ([v.x * k, v.y * k, v.zoom]),
      draws,
      papers,
      masks: scene.masks,
      atlas: art.type.atlas?.color?.rawTexture?.().texture ?? null,
      spread: Math.max(0, Number(art.inkSpread) || 0) * k,
    };
    if (pictures) frame.pictures = pictures;
    return {
      frame,
      batches: batches.length,
      kept: scene.kept,
      allPinned,
      anyPinned,
      settled: papers.filter((q) => q.pin !== undefined).length,
      runs,
    };
  };
}
