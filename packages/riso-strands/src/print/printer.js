// Builds the print shader for one configuration and draws it onto the canvas or a framebuffer.
// It draws a plane rather than calling filter(), which copies the canvas twice (ADR-0003).
// The press owns a printer and fills `state` from its live properties.

import { drawFilter, repeat } from "./draw.js";
import { NOISE_TILE } from "./noise.js";
import { bakeSources, printSource } from "./source.js";

/**
 * @typedef {object} DrumState Live per-drum values, in sheet pixels (device pixels at zoom 1) and
 *   radians.
 * @property {any} framebuffer A p5.Framebuffer; coverage is its red channel (white = full ink).
 *   Drawn in canvas space (the view already applied).
 * @property {number[]} offset Misregistration [x, y].
 * @property {number} rotation Misregistration rotation.
 * @property {number} angle Screen angle.
 * @property {number} cell Screen cell size.
 * @property {number} visible 1 or 0.
 * @property {number} invert 1 or 0.
 * @property {number} [version] Bumped whenever what's drawn in the drum changes.
 * @property {number[]} [misregister] Set by the printer: [cos − 1, sin] of the rotation, and the
 *   offset.
 * @property {number[]} [phase] Set by the printer: where the screen's cells fall at the canvas corner.
 * @property {number} [cellShown] Set by the printer: the cell on screen, in device pixels.
 * @property {number} [cellPin] Set by the printer: the cell for pinned drawing.
 * @property {number[]} [phasePin] Set by the printer: the screen phase for pinned drawing.
 * @property {number} [screenShown] Set by the printer: how much of the screen shows (1), or of
 *   flat tone (0).
 * @property {number} [screenPin] Set by the printer: the same, for pinned drawing.
 */

/**
 * @typedef {object} View Which part of the sheet the canvas shows (ADR-0009).
 * @property {number[]} at The sheet position at the canvas's top-left, in sheet pixels.
 * @property {number} zoom Device pixels per sheet pixel.
 * @property {"fade" | "coarsen" | "exact"} [zoomedOut] What happens to detail too small for the
 *   screen (ADR-0013). Default "fade".
 * @property {number} [pxPerMm] Canvas pixels per millimeter of paper at this zoom: how big the
 *   paper looks, which sets how much of the edges' wander shows.
 * @property {number} [screenZoom] When drawing somewhere other than the screen (a master on the
 *   paper, ADR-0014): the screen's zoom, which decides what's too small to show.
 */

/**
 * @typedef {object} PrintState Everything the shader reads each frame.
 * @property {DrumState[]} drums
 * @property {number[][]} P The 2^N overlap colors, linear sRGB (from neugebauerPrimaries).
 * @property {number} yn Yule–Nielsen n (1.6 for uncoated paper).
 * @property {number} spread Dot gain, 0 = none.
 * @property {number[]} [sheet] The sheet's size in sheet pixels: misregistration turns about its
 *   center. Default: the canvas.
 * @property {View} [view] Default: the sheet's top-left at zoom 1.
 * @property {number} [tu] Sheet pixels per texture unit (1/120 inch). Needed by effects and grain.
 * @property {any} [noise] The noise texture (noise.js), when there are effects.
 * @property {any} [blue] The blue-noise texture, when a drum uses the grain screen.
 * @property {any} [elliptical] The elliptical dot's rank table (screens.js), when a drum uses it.
 * @property {any} [bayer] The 8×8 Bayer matrix, when a drum uses the bayer screen.
 * @property {Record<string, number>} [fx] Effect strengths, 0–1.
 * @property {Record<string, number[]>} [fields] Noise-field offsets for this pull: edges, streaks,
 *   drift, mottle, sheet (tooth and paper texture).
 * @property {{base: number, pull: number, move: number}} [pins] Pinhole seeds for this pull, and
 *   the share of pinholes that move each pull.
 * @property {number[]} [bakeShift] Where the baked fields sit in noise space (from the seed).
 * @property {any[]} [bake] The baked fields (set by the printer).
 * @property {any[]} [masters] Each drum's master, when the print is split (set by the printer).
 * @property {{at: number[], scale: number, step: number, w: number, h: number}} [region] The region
 *   of the paper the drums hold when the print is split (ADR-0014): its top-left in sheet pixels,
 *   drum pixels per sheet pixel, the zoom step it was made for, and its size in drum pixels.
 * @property {number[]} [masterAt] Set by the printer: local print pixels to master pixels,
 *   [scale, x, y].
 * @property {number[]} [masterSize] Set by the printer: the masters' size in pixels.
 * @property {number} [regionDensity] Device pixels per sheet pixel of the region's `at`.
 * @property {number} [renders] Set by the printer: how many times the masters were made.
 * @property {number} [partials] Set by the printer: how many of those were only a rectangle.
 * @property {{rect: number[], from: string, to: string} | null} [damage] Drawing that changed only
 *   a rectangle of the drums (in their pixels from the top-left), and the drums' versions before
 *   and after it: the masters are then made again only there. Taken by the next print.
 * @property {any} [at] Set by the printer: the view folded into texture offsets.
 * @property {any} [atPin] Set by the printer: the same for pinned drawing (the canvas at zoom 1).
 * @property {any} [bakeAt] Set by the printer: where the baked fields sit.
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
const BAKE_WRAP = 65536;

/** x mod m, in [0, m). */
const wrap = (/** @type {number} */ x, /** @type {number} */ m) => x - Math.floor(x / m) * m;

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
 * @param {import("./source.js").PrintConfig} config
 * @param {number[]} size The target's size in device pixels.
 */
export function place(state, config, size) {
  const view = state.view ?? { at: [0, 0], zoom: 1 };
  // Pinned drawing is at zoom 1: nothing is too small, and the paper is its size at zoom 1.
  const pinView = {
    at: [0, 0],
    zoom: 1,
    zoomedOut: view.zoomedOut,
    pxPerMm: (view.pxPerMm ?? PX_PER_MM) / view.zoom,
  };
  placeIn(state, config, size, view, pinView, true, size);
}

/**
 * The masters' uniforms (ADR-0014): the region of the paper the drums hold, drawn at its own
 * scale, with no misregistration (the print applies it). What's too small still follows the screen.
 * @param {PrintState} state
 * @param {import("./source.js").PrintConfig} config
 * @param {number[]} printSize The print's size in device pixels.
 */
export function placeMasters(state, config, printSize) {
  const view = state.view ?? { at: [0, 0], zoom: 1 };
  const r = /** @type {NonNullable<PrintState["region"]>} */ (state.region);
  const pd = state.regionDensity ?? 1;
  const at = [r.at[0] * pd, r.at[1] * pd];
  const zr = r.scale / pd;
  // The wander shown follows the zoom step, so the master stays the same within a step.
  const pxPerMm = ((view.pxPerMm ?? PX_PER_MM * view.zoom) / view.zoom) * r.step;
  const sheetView = { at, zoom: zr, screenZoom: view.zoom, zoomedOut: view.zoomedOut, pxPerMm };
  // Pinned drawing sits where it is on the screen: canvas pixels (R − V)·zoom + m·zoom / zr.
  const pinView = {
    at: [(at[0] - view.at[0]) * view.zoom, (at[1] - view.at[1]) * view.zoom],
    zoom: zr / view.zoom,
    screenZoom: 1,
    zoomedOut: view.zoomedOut,
    pxPerMm: (view.pxPerMm ?? PX_PER_MM) / view.zoom,
  };
  placeIn(state, config, [r.w, r.h], sheetView, pinView, false, printSize);
}

/**
 * @param {PrintState} state
 * @param {import("./source.js").PrintConfig} config
 * @param {number[]} size The target's size in device pixels.
 * @param {View} view The sheet through the target.
 * @param {View} pinView The canvas through the target.
 * @param {boolean} misregister Apply each drum's misregistration (else none).
 * @param {number[]} pinSheet The canvas's size in device pixels.
 */
function placeIn(state, config, size, view, pinView, misregister, pinSheet) {
  for (const d of state.drums) {
    // cos − 1 without cancellation, for small rotations.
    d.misregister = misregister
      ? [-2 * Math.sin(d.rotation / 2) ** 2, Math.sin(d.rotation), d.offset[0], d.offset[1]]
      : [0, 0, 0, 0];
  }
  const sheet = anchor(state, config, size, view, state.sheet ?? size);
  state.at = sheet.at;
  state.drums.forEach((d, i) => {
    d.cellShown = sheet.cells[i];
    d.phase = sheet.phases[i];
    d.screenShown = sheet.screens[i];
  });
  // The canvas's screen: for pinned drawing, and for tint dots fixed to the canvas (ADR-0014).
  if (!config.pinned && config.screenAnchor !== "canvas") return;
  const pin = anchor(state, config, size, pinView, pinSheet);
  state.atPin = pin.at;
  state.drums.forEach((d, i) => {
    d.cellPin = pin.cells[i];
    d.phasePin = pin.phases[i];
    d.screenPin = pin.screens[i];
  });
}

/**
 * The uniforms for one anchor: where the canvas sits on a sheet of the given size, seen through
 * the given view, and each drum's cell on screen and screen phase.
 * @param {PrintState} state
 * @param {import("./source.js").PrintConfig} config
 * @param {number[]} size The target's size in device pixels.
 * @param {View} view
 * @param {number[]} sheet In sheet pixels.
 */
function anchor(state, config, size, view, sheet) {
  const z = view.zoom;
  // What's too small to show is the screen's call, wherever this is drawn.
  const zs = view.screenZoom ?? z;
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
    if (mode === "coarsen" && cell * zs < MIN_CELL) cell *= 2 ** Math.ceil(Math.log2(MIN_CELL / (cell * zs)));
    screens.push(
      mode === "fade" && config.screens[i] !== "grain"
        ? smooth(MIN_CELL * 0.55, MIN_CELL * 1.1, cell * zs)
        : 1,
    );
    cells.push(cell * z);
    phases.push(screenPhase(config.screens[i], d.angle, cell, V));
  });
  const fade = exact ? 1 : smooth(0.2, 0.6, tuS * zs);
  const fxIn = state.fx ?? {};
  // The edges' wander on the paper, scaled by how much of it this view shows.
  const wobble = (fxIn.edges ?? 0) * WOBBLE_FULL * (exact ? 1 : wobbleShown(view.pxPerMm ?? PX_PER_MM * zs));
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

/**
 * What a master pass reads of an anchor's uniforms (ADR-0014): where it sits, the screen's grain
 * offsets, and the cut edge's effects (ragged edges and wobble, and mottle's reach for its solid
 * mask). The ink film's and the paper's fields boil every pull and belong to the print.
 * @param {any} at
 * @param {import("./source.js").PrintConfig} config
 */
function masterInputs(at, config) {
  if (!at) return null;
  const fx = new Set(config.effects ?? []);
  return [
    at.zoom,
    at.sheetQ,
    at.sheetH,
    at.tu,
    at.grain,
    fx.has("edges") ? [at.fx.edges, at.fx.wobble, at.edges, at.wobble] : null,
    fx.has("mottle") ? at.reach : null,
  ];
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
function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * @param {any} p The p5 instance (WEBGL canvas).
 * @param {import("./source.js").PrintConfig & {masters?: boolean}} config `masters`: make each
 *   drum's master in its own pass, then ink them (ADR-0014); else one pass.
 * @param {PrintState} state Read live by the shader's uniforms.
 */
export function createPrinter(p, config, state) {
  const split = !!config.masters;
  const source = printSource({ ...config, part: split ? "print" : "all" });
  const shader = p.buildFilterShader(source, { p, state });
  const masterShaders = split
    ? Array.from({ length: config.drums }, (_, i) =>
        p.buildFilterShader(printSource({ ...config, part: i }), { p, state }),
      )
    : [];
  const masters = masterShaders.map(() =>
    p.createFramebuffer({ width: 1, height: 1, density: 1, antialias: false, depth: false }),
  );
  const bakeShaders = bakeSources(config).map((src) => p.buildFilterShader(src, { p, state }));
  // Still fields are baked in sheet space, at a power-of-two scale at or below the zoom, over the
  // view plus a margin; panning within the margin or zooming within a step reads the same bake.
  const bakes = bakeShaders.map(() =>
    p.createFramebuffer({ width: 1, height: 1, density: 1, antialias: false, depth: false }),
  );
  /** @type {{key: string, zb: number, from: number[], w: number, h: number} | null} */
  let baked = null;
  /** What the masters were last made from: made again only when it changes (ADR-0014). */
  let mastersKey = "";
  let mastersVersions = "";

  /**
   * Draws the print into a framebuffer at its density, or onto the canvas.
   * @param {any} [target]
   */
  function draw(target) {
    if (state.noise) repeat(p, state.noise);
    const pd = target ? target.density : p.pixelDensity();
    const size = [(target ? target.width : p.width) * pd, (target ? target.height : p.height) * pd];
    if (split) {
      // The masters (ADR-0014): the region of the paper the drums hold, at its own scale.
      const r = /** @type {NonNullable<PrintState["region"]>} */ (state.region);
      placeMasters(state, config, size);
      const regionView = {
        at: [r.at[0] * (state.regionDensity ?? 1), r.at[1] * (state.regionDensity ?? 1)],
        zoom: r.scale / (state.regionDensity ?? 1),
      };
      // Everything a master is made from: the region, the drawing, the screen as placed there,
      // and the cut edge's effects and fields (pinned drawing's place follows the view, so it's in
      // atPin). Not the ink film's or the paper's fields, which boil every pull in the print.
      const versions = JSON.stringify(state.drums.map((d) => d.version));
      const key = JSON.stringify([
        r,
        masterInputs(state.at, config),
        config.pinned ? masterInputs(state.atPin, config) : null,
        state.drums.map((d) => [
          d.framebuffer.width,
          d.cellShown,
          d.phase,
          d.screenShown,
          d.cellPin,
          d.phasePin,
          d.screenPin,
          d.visible,
          d.invert,
        ]),
        state.spread,
        state.bakeShift,
      ]);
      const damage = state.damage;
      state.damage = null;
      if (key !== mastersKey || versions !== mastersVersions) {
        // Only a rectangle changed, by drawing that said so: make the masters again there, widened
        // by how far the cut reads around a pixel (the wobble; mottle's reach for its solid mask).
        const partial =
          key === mastersKey && damage && damage.from === mastersVersions && damage.to === versions;
        let within = null;
        if (partial) {
          const fx = new Set(config.effects ?? []);
          const tu = state.at?.tu ?? 1;
          const grow = Math.ceil(((fx.has("edges") ? 1.5 : 0) + (fx.has("mottle") ? 12 : 0)) * tu) + 2;
          const d = /** @type {NonNullable<typeof damage>} */ (damage).rect;
          within = [
            Math.max(0, Math.floor(d[0]) - grow),
            Math.max(0, Math.floor(d[1]) - grow),
            Math.min(r.w, Math.ceil(d[2]) + grow),
            Math.min(r.h, Math.ceil(d[3]) + grow),
          ];
        }
        mastersKey = key;
        mastersVersions = versions;
        if (bakes.length > 0) bake([r.w, r.h], regionView);
        masters.forEach((m, i) => {
          if (m.width !== r.w || m.height !== r.h || m.density !== 1) {
            m.resize(r.w, r.h);
            m.pixelDensity(1);
          }
          drawFilter(p, masterShaders[i], m, state.drums[0].framebuffer, within);
        });
        state.renders = (state.renders ?? 0) + 1;
        if (within) state.partials = (state.partials ?? 0) + 1;
      }
      state.masters = masters;
      // Local print pixels to master pixels: (V + px / zoom − R) · zr.
      const view = state.view ?? { at: [0, 0], zoom: 1 };
      state.masterAt = [
        regionView.zoom / view.zoom,
        (view.at[0] - regionView.at[0]) * regionView.zoom,
        (view.at[1] - regionView.at[1]) * regionView.zoom,
      ];
      state.masterSize = [r.w, r.h];
    }
    place(state, config, size);
    if (bakes.length > 0) bake(size, state.view ?? { at: [0, 0], zoom: 1 });
    // A filter shader expects tex0; ours reads only the drums.
    drawFilter(p, shader, target, state.drums[0].framebuffer);
  }

  /**
   * Bakes the still fields again when what's drawn leaves the baked area or the view crosses a
   * zoom step, and points `state.bakeAt` at the baked area from `drawn`'s pixels. The bake's scale
   * follows the screen's zoom, so the print and the masters (ADR-0014) share one bake.
   * @param {number[]} size What's drawn, in its pixels.
   * @param {{at: number[], zoom: number}} drawn Where it sits on the sheet.
   */
  function bake(size, drawn) {
    const screen = state.view ?? { at: [0, 0], zoom: 1 };
    const z = drawn.zoom;
    const V = drawn.at;
    const tuS = state.tu ?? 1;
    const zb = 2 ** Math.floor(Math.log2(screen.zoom) + 1e-9);
    const span = [size[0] / z, size[1] / z];
    const key = JSON.stringify([zb, tuS, state.bakeShift]);
    const inside =
      baked &&
      baked.key === key &&
      V[0] >= baked.from[0] &&
      V[1] >= baked.from[1] &&
      (V[0] + span[0] - baked.from[0]) * zb <= baked.w &&
      (V[1] + span[1] - baked.from[1]) * zb <= baked.h;
    if (!inside) {
      // Snapped to the bake's pixel grid, so a re-bake lands on the same samples.
      const from = [0, 1].map((k) => Math.floor((V[k] - span[k] * 0.125) * zb) / zb);
      const w = Math.ceil(span[0] * 1.25 * zb) + 2;
      const h = Math.ceil(span[1] * 1.25 * zb) + 2;
      const shift = state.bakeShift ?? [0, 0];
      state.bakeAt = {
        tu: tuS * zb,
        // Wrapped about 0, so a view near the origin bakes what it always did.
        pu: [0, 1].map((k) => wrap(from[k] / tuS + BAKE_WRAP / 2, BAKE_WRAP) - BAKE_WRAP / 2 + shift[k]),
      };
      for (let k = 0; k < bakes.length; k++) {
        if (bakes[k].width !== w || bakes[k].height !== h) bakes[k].resize(w, h);
        drawFilter(p, bakeShaders[k], bakes[k], state.drums[0].framebuffer);
      }
      baked = { key, zb, from, w, h };
    }
    const b = /** @type {NonNullable<typeof baked>} */ (baked);
    state.bake = bakes;
    // Local device pixel → bake pixel: (V + px / z − from) × zb.
    state.bakeAt = {
      ...state.bakeAt,
      xf: [b.zb / z, (V[0] - b.from[0]) * b.zb, (V[1] - b.from[1]) * b.zb],
      size: [b.w, b.h],
    };
  }

  /** Frees the bake and master framebuffers. */
  function remove() {
    for (const b of bakes) b.remove();
    for (const m of masters) m.remove();
  }

  return { shader, source, draw, remove };
}
