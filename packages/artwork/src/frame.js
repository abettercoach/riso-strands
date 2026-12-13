// An artwork's frame for drumroll's artwork passes (drumroll/draw): every placement's instances in
// drawing order, each with its placement's depth, and the draws that put them on the plates.

import { amountFor, batch } from "./render.js";
import { buildScene, NO_CLIP, STRIDE } from "./scene.js";

/**
 * The frame of what an artwork has placed, from its scene.
 * @param {any} art An artwork (riso.artwork(press, …)).
 * @returns {() => {frame: import("drumroll/draw").Frame, batches: number, kept: number, allPinned: boolean, anyPinned: boolean, settled: number}}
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
    // Per instance: its placement's depth (the first placed is the farthest) and whether it is pinned.
    const z = new Float32Array(count * 2);
    for (const it of items) {
      const far = 1 - (it.placement + 1) / (C + 1);
      const pinned = art.placed[it.placement].pinned ? 1 : 0;
      for (let i = it.start; i < it.start + it.count; i++) {
        z[2 * i] = far;
        z[2 * i + 1] = pinned;
      }
    }
    // A paper for pass 1: one rect of some size that clears every drum, and all of itself: full
    // coverage, a solid fill, no clip, no mask, its edge not held back past its corners. Pass 1
    // draws it inset by its corner radius, and whatever is behind is hidden wherever that lands,
    // so a paper that clears less than that isn't one (pass 2 alone draws it, in order). A
    // picture is never one: its tone varies, whatever its swatch.
    const isPaper = (/** @type {import("./scene.js").Item} */ it) => {
      const o = it.start * STRIDE;
      return (
        !it.image &&
        it.ink.knockout &&
        !it.ink.amounts.some((/** @type {number} */ a) => a > 0) &&
        it.count === 1 &&
        flat[o] === 0 &&
        flat[o + 3] * flat[o + 4] >= 1600 &&
        flat[o + 7] === 1 &&
        flat[o + 15] === 0 &&
        flat[o + 34] === 0 &&
        flat[o + 29] >= NO_CLIP &&
        flat[o + 30] >= NO_CLIP &&
        Math.min(flat[o + 5], 0.5 * Math.min(flat[o + 3], flat[o + 4])) >= (it.ink.overlap || 0)
      );
    };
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
    const instances = new Float32Array(count * STRIDE);
    const depth = new Float32Array(count * 2);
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
        depth.set(z.subarray(2 * it.start, 2 * (it.start + it.count)), 2 * w);
        for (let i = 0; i < it.count; i++) {
          const fill = flat[(it.start + i) * STRIDE + 15];
          if (fill > 0.5 && fill < 2.5) gradient = true;
        }
        const ink = it.ink;
        if (!ink.pinned) allPinned = false;
        else anyPinned = true;
        const first = settled[it.placement];
        const far = z[2 * it.start];
        if (first === it || under.has(it)) for (let i = 0; i < it.count; i++) depth[2 * (w + i)] = far + step;
        if (isPaper(it)) {
          if (first === it) papers.push({ instance: w, run: 0, depth: far, pin: z[2 * it.start + 1] });
          else if (first) papers.push({ instance: w, run: 0, depth: far + 2 * step });
          else papers.push({ instance: w, run: 0 });
        }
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
    const k = press.pxPerUnit() / press.density();
    /** @type {import("drumroll/draw").Frame} */
    const frame = {
      css: /** @type {[number, number]} */ ([p.width, p.height]),
      instances,
      place: depth,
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
    };
  };
}
