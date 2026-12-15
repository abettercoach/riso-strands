// Where the print sits: the view folded into the print's uniforms, in double precision on the CPU
// (ADR-0009), so the print keeps its precision anywhere on the sheet. Pure; no GPU.

import { NOISE_TILE } from "./noise.js";

/**
 * @typedef {object} PrintConfig What a print shader is compiled for.
 * @property {number} drums 1–6.
 * @property {(typeof import("./screens.js").SCREENS)[number][]} screens One per drum.
 * @property {import("./shader.js").Effect[]} [effects]
 * @property {("edges" | "sheet")[]} [boiling] Static fields that boil, so aren't baked.
 * @property {boolean} [pinned] Some drawing is pinned to the canvas (ADR-0009).
 * @property {boolean} [cut] Some drawing is cut by the stencil (ADR-0016).
 */

/**
 * @typedef {object} DrumState Live per-drum values, in sheet pixels (device pixels at zoom 1) and
 *   radians.
 * @property {number[]} offset Misregistration [x, y].
 * @property {number} rotation Misregistration rotation.
 * @property {number} angle Screen angle.
 * @property {number} cell Screen cell size.
 * @property {number} visible 1 or 0.
 * @property {number} invert 1 or 0.
 * @property {number[]} [misregister] Set by place(): [cos − 1, sin] of the rotation, and the offset.
 * @property {number[]} [phase] Set by place(): where the screen's cells fall at the canvas corner.
 * @property {number} [cellShown] Set by place(): the cell on screen, in device pixels.
 * @property {number} [cellPin] Set by place(): the cell for pinned drawing.
 * @property {number[]} [phasePin] Set by place(): the screen phase for pinned drawing.
 * @property {number} [screenShown] Set by place(): how much of the screen shows (1), or of flat tone (0).
 * @property {number} [screenPin] Set by place(): the same, for pinned drawing.
 */

/**
 * @typedef {object} View Which part of the sheet the canvas shows (ADR-0009).
 * @property {number[]} at The sheet position at the canvas's top-left, in sheet pixels.
 * @property {number} zoom Device pixels per sheet pixel.
 * @property {"fade" | "coarsen" | "exact"} [zoomedOut] ADR-0013. Default "fade".
 * @property {number} [pxPerMm] Canvas pixels per millimeter of paper at this zoom.
 * @property {"sheet" | "canvas"} [texture] Where the texture (the effects' fields, the paper's)
 *   sits: on the sheet (default), or held on the canvas, sized by the zoom (it doesn't pan; it
 *   zooms about the canvas's centre). The screens, misregistration and grain screen stay the sheet's.
 */

/**
 * @typedef {object} PrintState Everything the print reads each frame.
 * @property {DrumState[]} drums
 * @property {number[][]} P The 2^N overlap colors, linear sRGB (from neugebauerPrimaries).
 * @property {number} yn Yule–Nielsen n (1.6 for uncoated paper).
 * @property {number} spread Dot gain, 0 = none.
 * @property {number[]} [sheet] The sheet's size in sheet pixels. Default: the canvas.
 * @property {View} [view] Default: the sheet's top-left at zoom 1.
 * @property {number} [tu] Sheet pixels per texture unit (1/120 inch).
 * @property {Record<string, number>} [fx] Effect strengths, 0–1.
 * @property {Record<string, number[]>} [fields] Noise-field offsets for this pull.
 * @property {{base: number, pull: number, move: number}} [pins] Pinhole seeds for this pull.
 * @property {number[]} [bakeShift] Where the baked fields sit in noise space (from the seed).
 * @property {any} [at] Set by place(): the view folded into texture offsets.
 * @property {any} [atPin] Set by place(): the same for pinned drawing.
 * @property {any} [bakeAt] Set by bakePlace(): where the baked fields sit.
 * @property {View} [textureView] Set by place(): the view the texture is anchored to.
 */

/** Rulings finer than this many device pixels per line on screen are coarsened (ADR-0009). */
export const MIN_CELL = 3.5;
/** Effects whose texture is finer than a pixel when zoomed out, so fade with the zoom. */
const FINE_FX = ["edges", "tooth", "pinholes"];
/** Pinhole cells are named modulo this, so their hash keeps its precision far out. */
const PIN_WRAP = 4096;
/**
 * Baked fields are computed with p5's noise(), which loses precision far from its origin, so a
 * bake's origin is taken modulo this many texture units (about 14 m of sheet): a pan that crosses
 * a multiple of it changes the still texture once, at the next bake.
 */
export const BAKE_WRAP = 65536;

/** x mod m, in [0, m). */
export const wrap = (/** @type {number} */ x, /** @type {number} */ m) => x - Math.floor(x / m) * m;

/**
 * Where the screen's cells fall at the canvas corner, for one drum: the shader adds this to the
 * cell position it computes from local pixels, so the screen stays anchored to the sheet. Kept in
 * [0, 1) (and, for bayer, the whole cell index modulo 8), so it keeps its precision anywhere.
 * @param {string} screen
 * @param {number} angle
 * @param {number} cell Sheet pixels per cell.
 * @param {number[]} at Sheet position at the canvas corner.
 */
export function screenPhase(screen, angle, cell, at) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const [x, y] = at;
  if (screen === "line") return [wrap((s * x + c * y) / cell, 1), 0, 0, 0];
  if (screen === "bayer") {
    const qx = x / cell;
    const qy = y / cell;
    return [wrap(qx, 1), wrap(qy, 1), wrap(Math.floor(qx), 8), wrap(Math.floor(qy), 8)];
  }
  return [wrap((c * x - s * y) / cell, 1), wrap((s * x + c * y) / cell, 1), 0, 0];
}

/**
 * Folds the view into the shader's uniforms, in double precision (ADR-0009): `state.at` for the
 * sheet through the view, `state.atPin` for pinned drawing (the canvas at zoom 1, exact).
 * @param {PrintState} state
 * @param {PrintConfig} config
 * @param {number[]} size The target's size in device pixels.
 */
export function place(state, config, size) {
  for (const d of state.drums) {
    // cos − 1 without cancellation, for small rotations.
    d.misregister = [-2 * Math.sin(d.rotation / 2) ** 2, Math.sin(d.rotation), d.offset[0], d.offset[1]];
  }
  const view = state.view ?? { at: [0, 0], zoom: 1 };
  const sheet = anchor(state, config, size, view, state.sheet ?? size);
  state.at = sheet.at;
  state.textureView = view;
  if (view.texture === "canvas") {
    // As a view that never pans and zooms about the canvas's centre (at the sheet's origin).
    const tv = { ...view, at: [-size[0] / 2 / view.zoom, -size[1] / 2 / view.zoom] };
    const t = anchor(state, config, size, tv, state.sheet ?? size).at;
    const { zoom, sheetQ, sheetH, grain } = sheet.at;
    state.at = { ...t, zoom, sheetQ, sheetH, grain };
    state.textureView = tv;
  }
  state.drums.forEach((d, i) => {
    d.cellShown = sheet.cells[i];
    d.phase = sheet.phases[i];
    d.screenShown = sheet.screens[i];
  });
  if (!config.pinned) return;
  // Pinned drawing is at zoom 1: nothing is too small, and the paper is its size at zoom 1.
  const zoom = state.view?.zoom ?? 1;
  const pinView = {
    at: [0, 0],
    zoom: 1,
    zoomedOut: state.view?.zoomedOut,
    pxPerMm: (state.view?.pxPerMm ?? PX_PER_MM) / zoom,
  };
  const pin = anchor(state, config, size, pinView, size);
  state.atPin = pin.at;
  state.drums.forEach((d, i) => {
    d.cellPin = pin.cells[i];
    d.phasePin = pin.phases[i];
    d.screenPin = pin.screens[i];
  });
}

/**
 * Where a run's placement is, for its rows (device px of the target).
 * @typedef {object} RunFrame
 * @property {number[]} corner Its artwork's origin.
 * @property {number} turn Radians.
 * @property {number} scale Its size against the sheet's at this zoom (the view's zoom times its
 *   scale, or its scale if pinned).
 * @property {boolean} pinned
 * @property {number[]} [box] For the print's draws by run: a box holding every pixel of its run,
 *   target pixels (x0, y0, x1, y1, top row first).
 * @property {number[][]} [edges] For their clip: the edges a misregistered spot may cross into
 *   another run's pixels (its own papers' and those of cards over it), each a rounded rect in
 *   target pixels: centre x, y, half width, half height, cos and sin of its turn, corner radius.
 *   Absent: unknown (the clip reads everywhere).
 * @property {number} [margin] How far past its box the cards over it in `edges` were looked for,
 *   target pixels: a spot that may go farther reads everywhere.
 */

/**
 * A run's rows where its placement is, from a placed state's: on its own sheet the screens sit on
 * it (turned with it, from its corner, the cell scaled by its size, coarsened or faded by that
 * size as the view is); with its own registration each drum turns about its corner, not the
 * sheet's centre (equal wherever the sheet's clamp doesn't apply). Grain screens stay the sheet's.
 * @param {PrintState} state Placed (place()).
 * @param {PrintConfig} config
 * @param {RunFrame} frame
 * @param {{ownSheet?: boolean, pivot?: boolean}} run
 * @returns {PrintState}
 */
export function onItsSheet(state, config, frame, run) {
  const mode = state.view?.zoomedOut ?? "fade";
  const a = frame.pinned && config.pinned ? state.atPin : state.at;
  const [ox, oy] = frame.corner;
  const drums = state.drums.map((d, i) => {
    const out = { ...d };
    const kind = config.screens[i];
    if (run.ownSheet && kind !== "grain" && kind !== "solid") {
      let cell = d.cell * frame.scale;
      if (mode === "coarsen" && cell < MIN_CELL) cell *= 2 ** Math.ceil(Math.log2(MIN_CELL / cell));
      out.angle = d.angle - frame.turn;
      out.cellShown = out.cellPin = cell;
      out.phase = out.phasePin = screenPhase(kind, out.angle, cell, [-ox, -oy]);
      out.screenShown = out.screenPin = mode === "fade" ? smooth(MIN_CELL * 0.55, MIN_CELL * 1.1, cell) : 1;
    }
    if (run.pivot && d.misregister) {
      // (R − I)(q − c) − o = (R − I) q − (o + (R − I) c): the corner c into the offset.
      const [cm, sn, mx, my] = d.misregister;
      const cx = a.sheetQ[0] + ox / a.zoom;
      const cy = a.sheetQ[1] + oy / a.zoom;
      out.misregister = [cm, sn, mx + cm * cx - sn * cy, my + sn * cx + cm * cy];
    }
    return out;
  });
  return { ...state, drums };
}

/**
 * The uniforms for one anchor: where the canvas sits on a sheet of the given size, seen through
 * the given view, and each drum's cell on screen and screen phase.
 * @param {PrintState} state
 * @param {PrintConfig} config
 * @param {number[]} size The target's size in device pixels.
 * @param {View} view
 * @param {number[]} sheet In sheet pixels.
 */
export function anchor(state, config, size, view, sheet) {
  const z = view.zoom;
  const V = view.at;
  const C = [sheet[0] / 2, sheet[1] / 2];
  const tuS = state.tu ?? 1;
  const tuD = tuS * z;
  const Vt = [V[0] / tuS, V[1] / tuS];
  /** @type {number[]} */
  const cells = [];
  /** @type {number[][]} */
  const phases = [];
  /** How much of the screen shows (1), or of the flat tone it averages to (0). @type {number[]} */
  const screens = [];
  const mode = view.zoomedOut ?? "fade";
  const exact = mode === "exact";
  state.drums.forEach((d, i) => {
    let cell = d.cell;
    // Too small for the screen: "coarsen" doubles the ruling (each step's cells nest in the
    // next); "fade" keeps it and fades the screen into its tone, as a print seen from afar.
    if (mode === "coarsen" && cell * z < MIN_CELL) cell *= 2 ** Math.ceil(Math.log2(MIN_CELL / (cell * z)));
    screens.push(
      mode === "fade" && config.screens[i] !== "grain"
        ? smooth(MIN_CELL * 0.55, MIN_CELL * 1.1, cell * z)
        : 1,
    );
    cells.push(cell * z);
    phases.push(screenPhase(config.screens[i], d.angle, cell, V));
  });
  const fade = exact ? 1 : smooth(0.2, 0.6, tuD);
  const fxIn = state.fx ?? {};
  // The edges' wander on the paper, scaled by how much of it this view shows.
  const wobble = (fxIn.edges ?? 0) * WOBBLE_FULL * (exact ? 1 : wobbleShown(view.pxPerMm ?? PX_PER_MM * z));
  const fx = state.fx ?? {};
  const f = state.fields ?? {};
  const N = NOISE_TILE;
  /** A field's offset at the canvas corner: base + per-drum shift + scale × V, wrapped. */
  const at = (/** @type {string} */ name, /** @type {number[]} */ k, /** @type {number[]} */ add) => {
    const o = f[name] ?? [0, 0];
    return [wrap(o[0] + add[0] + k[0] * Vt[0], N), wrap(o[1] + add[1] + k[1] * Vt[1], N)];
  };
  const perDrum = (/** @type {string} */ name, /** @type {number[]} */ k, /** @type {number[]} */ step) =>
    state.drums.map((_, i) => at(name, k, [step[0] * i + step[1], step[2]]));
  const pq = [0.8 * Vt[0], 0.8 * Vt[1]];
  return {
    cells,
    phases,
    screens,
    at: {
      zoom: z,
      // The canvas corner relative to the sheet's center, clamped near the sheet so it keeps its
      // precision (the shader clamps again, per pixel).
      sheetQ: [0, 1].map((k) => Math.min(Math.max(V[k] - C[k], -C[k] * 2 - size[k] / z), C[k] * 2)),
      sheetH: C,
      tu: tuD,
      fx: {
        ...Object.fromEntries(Object.entries(fx).map(([e, v]) => [e, FINE_FX.includes(e) ? v * fade : v])),
        wobble,
      },
      streaks: perDrum("streaks", [0.04, 0.0015], [13, 0, 0]),
      drift: perDrum("drift", [0.003, 0.003], [5, 0, 0]),
      mottle: perDrum("mottle", [0.05, 0.05], [3, 0, 0]),
      edges: perDrum("edges", [0.45, 0.45], [7, 0, 0]),
      wobble: perDrum("wobble", [0.15, 0.15], [9, 0, 0]),
      // Pinned pixels read mottle's reach from the noise texture (in the sheet it's baked).
      reach: perDrum("mottle", [0.02, 0.02], [4, 20.5, 23.7]),
      sheet: [...at("sheet", [0.6, 0.6], [0, 0]), ...at("sheet", [0.9, 0.09], [31.7, 12.9])],
      sheetPh: at("sheet", [0.05, 0.05], [7.1, 43.3]),
      pins: [
        wrap(pq[0], 1),
        wrap(pq[1], 1),
        wrap(Math.floor(pq[0]), PIN_WRAP),
        wrap(Math.floor(pq[1]), PIN_WRAP),
      ],
      grain: [wrap(Vt[0], 1), wrap(Vt[1], 1), wrap(Math.floor(Vt[0]), 64), wrap(Math.floor(Vt[1]), 64)],
    },
  };
}

/** Canvas pixels per millimeter of paper at zoom 1 and the web's 96 per inch. */
const PX_PER_MM = 96 / 25.4;
/** The edges' wander at full strength, as a share of the shader's amplitude (about 0.065 mm). */
const WOBBLE_FULL = 0.5;
/**
 * How much of the edges' wander shows, by how big the paper looks (canvas pixels per millimeter):
 * none at 1.5 and below, all at 7.6 and above, evenly per doubling between. The owner's choice by
 * eye on spike 07: zoom 0.4 to 2 at 96 per inch (ADR-0013). Fixed for now; the endpoints can become
 * display settings later.
 */
export const WOBBLE_SHOWN = [0.4 * PX_PER_MM, 2 * PX_PER_MM];
/** @param {number} pxPerMm */
export function wobbleShown(pxPerMm) {
  const [a, b] = WOBBLE_SHOWN;
  return Math.min(1, Math.max(0, Math.log(pxPerMm / a) / Math.log(b / a)));
}

/** @param {number} a @param {number} b @param {number} x */
export function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * @typedef {object} BakeRegion Where the still fields are baked: a power-of-two scale at or below
 *   the zoom, over the view plus a margin.
 * @property {string} key
 * @property {number} zb
 * @property {number[]} from
 * @property {number} w
 * @property {number} h
 * @property {number} tu Texture units per bake pixel's sheet pixel (for the bake shader).
 * @property {number[]} pu Where the bake's corner sits in noise space.
 */

/**
 * The region to bake the still fields over, or `last` when the view is still inside it (panning
 * within the margin or zooming within a step reads the same bake).
 * @param {PrintState} state
 * @param {number[]} size The target's size in device pixels.
 * @param {BakeRegion | null} last
 * @returns {BakeRegion}
 */
export function bakeRegion(state, size, last) {
  const view = state.view ?? { at: [0, 0], zoom: 1 };
  const z = view.zoom;
  const V = view.at;
  const tuS = state.tu ?? 1;
  const zb = 2 ** Math.floor(Math.log2(z) + 1e-9);
  const span = [size[0] / z, size[1] / z];
  const key = JSON.stringify([zb, tuS, state.bakeShift]);
  const inside =
    last &&
    last.key === key &&
    V[0] >= last.from[0] &&
    V[1] >= last.from[1] &&
    (V[0] + span[0] - last.from[0]) * zb <= last.w &&
    (V[1] + span[1] - last.from[1]) * zb <= last.h;
  if (inside) return last;
  // Snapped to the bake's pixel grid, so a re-bake lands on the same samples.
  const from = [0, 1].map((k) => Math.floor((V[k] - span[k] * 0.125) * zb) / zb);
  const shift = state.bakeShift ?? [0, 0];
  return {
    key,
    zb,
    from,
    w: Math.ceil(span[0] * 1.25 * zb) + 2,
    h: Math.ceil(span[1] * 1.25 * zb) + 2,
    tu: tuS * zb,
    // Wrapped about 0, so a view near the origin bakes what it always did.
    pu: [0, 1].map((k) => wrap(from[k] / tuS + BAKE_WRAP / 2, BAKE_WRAP) - BAKE_WRAP / 2 + shift[k]),
  };
}

/**
 * Local device pixel → bake pixel, for the print: (V + px / z − from) × zb.
 * @param {PrintState} state
 * @param {BakeRegion} b
 */
export function bakeTransform(state, b) {
  const view = state.view ?? { at: [0, 0], zoom: 1 };
  const V = view.at;
  return { xf: [b.zb / view.zoom, (V[0] - b.from[0]) * b.zb, (V[1] - b.from[1]) * b.zb], size: [b.w, b.h] };
}
