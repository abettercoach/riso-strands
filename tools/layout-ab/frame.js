// An artwork's frame for drumroll's passes, and its press's print config: the bridge from today's
// engine (the artwork package's scene builder, a riso.strands press) to drumroll. Shared by the
// artwork A/B and by the passes swapped into a running app (tools/bench-app/new-passes.js).

import { amountFor, batch } from "../../packages/artwork/src/render.js";
import { buildScene, MASK_FLOATS, STRIDE } from "../../packages/artwork/src/scene.js";
import { EFFECTS } from "../../packages/drumroll/src/index.js";

/**
 * The frame of what an artwork has placed, from today's scene builder, one placement at a time.
 * @param {any} art An artwork (riso.artwork(press, …)).
 */
export function frameBuilder(art) {
  const press = art.press;
  const p = art.p;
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
      drumOf: (/** @type {string} */ name) => press.drums.find((/** @type {any} */ d) => d.inkName === name)?.index ?? -1,
      drumDensity: press.drumDensity(),
      text: (/** @type {any} */ o, /** @type {any} */ t, /** @type {any} */ emit, /** @type {any} */ env) => art.type.emitText(o, t, emit, env),
    };
    art.type.frame();
    const C = art.placed.length;
    const scenes = art.placed.map((/** @type {any} */ pl) => buildScene([pl], ctx));
    /** @type {any[]} */
    const items = [];
    let count = 0;
    let maskCount = 0;
    for (const s of scenes) count += s.count;
    const flat = new Float32Array(count * STRIDE);
    const z = new Float32Array(count * 2);
    const masks = [];
    let at = 0;
    scenes.forEach((s, j) => {
      flat.set(s.data, at * STRIDE);
      const pinned = art.placed[j].pinned ? 1 : 0;
      for (let i = at; i < at + s.count; i++) {
        z[2 * i] = 1 - (j + 1) / (C + 1);
        z[2 * i + 1] = pinned;
      }
      for (let i = 0; i < s.count; i++) if (flat[(at + i) * STRIDE + 34] > 0.5) flat[(at + i) * STRIDE + 33] += maskCount;
      for (const it of s.items) items.push({ ...it, start: it.start + at });
      masks.push(s.masks);
      maskCount += s.masks.length / MASK_FLOATS;
      at += s.count;
    });
    // Batches as today's renderer makes them, laid out in order.
    const batches = batch(items, p.width, p.height);
    const instances = new Float32Array(count * STRIDE);
    const depth = new Float32Array(count * 2);
    /** @type {import("../../packages/drumroll/src/draw/drawing.js").Draw[]} */
    const draws = [];
    /** @type {{instance: number, run: number}[]} */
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
        const o = it.start * STRIDE;
        if (ink.knockout && !ink.amounts.some((/** @type {number} */ a) => a > 0) && it.count === 1 && flat[o] === 0 && flat[o + 3] * flat[o + 4] >= 1600)
          papers.push({ instance: w, run: 0 });
        w += it.count;
      }
      const ink = b.ink;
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
        if (!g) groups.set(key, (g = { inks: [], amounts: new Array(n).fill(0), mode, grow, alphaRamp }));
        g.inks.push(j);
        g.amounts[j] = a;
      }
      for (const g of groups.values()) {
        const px = 1 / ((ink.pinned ? 1 : v.zoom) * press.drumDensity());
        const d = { start, count: w - start, inks: g.inks, amounts: g.amounts, grow: g.grow, alphaRamp: g.alphaRamp, px };
        // A knockout fading with a gradient fades its ink, not its cut: two blends.
        if (g.mode === "cover" && g.alphaRamp) draws.push({ ...d, blend: "coverInk" }, { ...d, alphaRamp: false, blend: "marks" });
        else if (g.mode === "cover") draws.push({ ...d, blend: "cover" });
        else draws.push({ ...d, blend: /** @type {"add" | "invert"} */ (g.mode) }, { ...d, blend: "marks" });
      }
    }
    const all = new Float32Array(maskCount * MASK_FLOATS);
    let m = 0;
    for (const s of masks) {
      all.set(s, m);
      m += s.length;
    }
    const k = press.pxPerUnit() / press.density();
    return {
      frame: {
        css: /** @type {[number, number]} */ ([p.width, p.height]),
        instances,
        place: depth,
        view: /** @type {[number, number, number]} */ ([v.x * k, v.y * k, v.zoom]),
        draws,
        papers,
        masks: all,
        atlas: art.type.atlas?.color?.rawTexture?.().texture ?? null,
        spread: Math.max(0, Number(art.inkSpread) || 0) * k,
      },
      batches: batches.length,
      allPinned,
      anyPinned,
    };
  };
}

/**
 * The print config, as the press has it, with one plate per ink for the new plates.
 * @param {any} press
 */
export function printConfig(press) {
  const n = press.drums.length;
  const [effectList, boilList, pinnedS, cutS] = press.printerKey.split("|");
  return {
    inks: n,
    screens: press.screens,
    effects: effectList ? effectList.split(",").filter((/** @type {string} */ e) => EFFECTS.includes(e)) : [],
    boiling: boilList ? boilList.split(",") : [],
    pinned: pinnedS === "true",
    cut: cutS === "true",
    perInk: true,
  };
}
