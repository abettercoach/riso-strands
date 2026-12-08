// Builds the print shader for one configuration and draws it onto the canvas or a framebuffer.
// It draws a plane rather than calling filter(), which copies the canvas twice (ADR-0003).
// The press owns a printer and fills `state` from its live properties.

import { drawFilter, repeat } from "./draw.js";
import { NOISE_TILE } from "./noise.js";
import { bakeSources, markSource, printSource } from "./source.js";

/**
 * @typedef {object} DrumState Live per-drum values, in sheet pixels (device pixels at zoom 1) and
 *   radians.
 * @property {any} framebuffer A p5.Framebuffer; coverage is its red channel (white = full ink).
 * @property {any} marks Its marks layer: green pinned, red the stencil's cut coverage.
 *   Drawn in canvas space (the view already applied).
 * @property {number[]} offset Misregistration [x, y].
 * @property {number} rotation Misregistration rotation.
 * @property {number} angle Screen angle.
 * @property {number} cell Screen cell size.
 * @property {number} visible 1 or 0.
 * @property {number} invert 1 or 0.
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
 * @property {"sheet" | "canvas"} [texture] Where the paper's and ink's texture sits: on the sheet
 *   with the screens (default), or held still on the canvas and sized by the zoom.
 * @property {number} [pxPerMm] Canvas pixels per millimeter of paper at this zoom: how big the
 *   paper looks, which sets how much of the edges' wander shows.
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
 * @property {any} [at] Set by the printer: the view folded into texture offsets.
 * @property {any} [atPin] Set by the printer: the same for pinned drawing (the canvas at zoom 1).
 * @property {any} [bakeAt] Set by the printer: where the baked fields sit.
 * @property {View} [textureView] Set by the printer: the view the texture is anchored by.
 * @property {{table: any, sets?: {P?: number[][], boxes: number[][], misregister?: number[][], screens?: {kinds: string[], cells: number[], angles: number[]}}[], min?: number, fade?: number, coarsen?: number}} [runs]
 *   Placements printed as their own runs: a 1-texel-high 8-bit table, six texels a row, each value
 *   24-bit fixed point in RGB (alpha 1): origin x, y (device px), device px per sheet px, the turn's
 *   cos, sin; then the ink set, 1 on its own sheet, the drums it prints with (bits), a byte each.
 *   And the ink sets other than the press's, each with its overlap colors and where its placements
 *   are (canvas px).
 * @property {number} [runSet] Set by the printer: the ink set this pass prints (0: the press's).
 * @property {number} [variants] Set by the printer: print variants made so far (a new one: print again).
 * @property {number} [runReg] Set by the printer: 1 while a pass prints a set with its own
 *   registration (each drum's [cos − 1, sin, x, y] in `sets[k].misregister`, turning about the
 *   owner's corner). The printer sets how they're zoomed out.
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
  for (const d of state.drums) {
    // cos − 1 without cancellation, for small rotations.
    d.misregister = [-2 * Math.sin(d.rotation / 2) ** 2, Math.sin(d.rotation), d.offset[0], d.offset[1]];
  }
  const view = state.view ?? { at: [0, 0], zoom: 1 };
  if (state.runs) {
    const mode = view.zoomedOut ?? "fade";
    state.runs.min = MIN_CELL;
    state.runs.fade = mode === "fade" ? 1 : 0;
    state.runs.coarsen = mode === "coarsen" ? 1 : 0;
  }
  const sheet = anchor(state, config, size, view, state.sheet ?? size);
  state.at = sheet.at;
  state.textureView = view;
  if (view.texture === "canvas") {
    // The texture held on the canvas and sized by the zoom: anchored as a view that zooms about the
    // canvas's center and never pans. The screens, misregistration and grain screen keep the sheet's.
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
function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * @param {any} p The p5 instance (WEBGL canvas).
 * @param {import("./source.js").PrintConfig} config
 * @param {PrintState} state Read live by the shader's uniforms.
 */
export function createPrinter(p, config, state) {
  const source = printSource(config);
  const shader = p.buildFilterShader(source, { p, state });
  const bakeShaders = bakeSources(config).map((src) => p.buildFilterShader(src, { p, state }));
  // Still fields are baked in sheet space, at a power-of-two scale at or below the zoom, over the
  // view plus a margin; panning within the margin or zooming within a step reads the same bake.
  const bakes = bakeShaders.map(() =>
    p.createFramebuffer({ width: 1, height: 1, density: 1, antialias: false, depth: false }),
  );
  /** @type {{key: string, zb: number, from: number[], w: number, h: number} | null} */
  let baked = null;
  /** The mark pass of a print of runs in several ink sets (made when first needed). @type {any} */
  let markShader = null;
  /** Print variants for runs with other screen kinds (the bakes don't depend on screens, so shared). */
  const variants = new Map([[config.screens.join(), { shader, config }]]);
  /** @param {string[]} screens */
  const variantFor = (screens) => {
    const key = screens.join();
    let v = variants.get(key);
    if (!v) {
      const cfg = { ...config, screens: /** @type {any} */ (screens) };
      v = { shader: p.buildFilterShader(printSource(cfg), { p, state }), config: cfg };
      variants.set(key, v);
    }
    return v;
  };
  /**
   * A variant ready to print with, or null while it's being made: compiling a shader takes the
   * main thread for up to a second on a phone, so a new one is compiled when the page is next
   * idle (at most half a second on), not in the middle of a frame; meanwhile the press's screens
   * stand in. `state.variants` counts the ones made, so the print is drawn again when one is.
   * @param {string[]} screens
   */
  const variantSoon = (screens) => {
    const key = screens.join();
    if (variants.has(key)) return /** @type {any} */ (variants.get(key));
    if (!compiling.has(key)) {
      compiling.add(key);
      const make = () => {
        const v = variantFor(screens);
        // Drawn once into a pixel, which compiles and links it.
        const fb = p.createFramebuffer({ width: 1, height: 1, density: 1, antialias: false, depth: false });
        drawFilter(p, v.shader, fb, state.drums[0].framebuffer);
        fb.remove();
        compiling.delete(key);
        state.variants = (state.variants ?? 0) + 1;
      };
      const idle = /** @type {any} */ (globalThis).requestIdleCallback;
      if (idle) idle(make, { timeout: 500 });
      else setTimeout(make, 0);
    }
    return null;
  };
  /** Variants waiting to be compiled. */
  const compiling = new Set();

  /**
   * Draws the print into a framebuffer at its density, or onto the canvas.
   * @param {any} [target]
   */
  function draw(target) {
    if (state.noise) repeat(p, state.noise);
    const pd = target ? target.density : p.pixelDensity();
    const size = [(target ? target.width : p.width) * pd, (target ? target.height : p.height) * pd];
    place(state, config, size);
    if (bakes.length > 0) bake(size);
    // Runs in their own inks: a pass per ink set, over its placements, each pixel kept by its
    // owner's set (the same print, with that set's overlap colors). With a stencil, each pixel is
    // shaded once: its set marked first, the press's pass only where no set is.
    const sets = config.runs && target ? (state.runs?.sets ?? []) : [];
    const gl = p.drawingContext;
    const stencil = sets.length > 0 && !!target?.useStencil;
    if (stencil) {
      markShader ??= p.buildFilterShader(markSource(), { p, state });
      target.begin();
      p.clear();
      gl.clearStencil(0);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      target.end();
      gl.enable(gl.STENCIL_TEST);
      gl.colorMask(false, false, false, false);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      sets.forEach((set, k) => {
        if (!set.P || !set.boxes.length) return;
        state.runSet = k + 1;
        gl.stencilFunc(gl.ALWAYS, k + 1, 0xff);
        drawFilter(p, markShader, target, state.drums[0].framebuffer, set.boxes);
      });
      gl.colorMask(true, true, true, true);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      gl.stencilFunc(gl.EQUAL, 0, 0xff);
    }
    // A filter shader expects tex0; ours reads only the drums.
    state.runSet = 0;
    drawFilter(p, shader, target, state.drums[0].framebuffer, undefined, { keep: stencil });
    if (sets.length) {
      const P = state.P;
      const keep = state.drums.map((d) => [d.cell, d.angle]);
      sets.forEach((set, k) => {
        if (!set.P || !set.boxes.length) return;
        // Its screens: kinds compiled in (a variant), ruling and angle placed as the press's are.
        // Its screens' variant, or (while that's being made) the press's screens standing in.
        const own = set.screens ? variantSoon(set.screens.kinds) : null;
        const v = own ?? variantFor(config.screens);
        state.drums.forEach((d, i) => {
          d.cell = (own && set.screens?.cells[i]) || keep[i][0];
          d.angle = own ? (set.screens?.angles[i] ?? keep[i][1]) : keep[i][1];
        });
        place(state, v.config, size);
        state.P = set.P;
        state.runSet = k + 1;
        if (stencil) gl.stencilFunc(gl.EQUAL, k + 1, 0xff);
        state.runReg = set.misregister ? 1 : 0;
        if (set.misregister)
          state.drums.forEach((d, i) => {
            d.misregister = set.misregister?.[i] ?? d.misregister;
          });
        drawFilter(p, v.shader, target, state.drums[0].framebuffer, set.boxes);
      });
      state.P = P;
      state.runSet = 0;
      state.runReg = 0;
      state.drums.forEach((d, i) => {
        [d.cell, d.angle] = keep[i];
      });
      place(state, config, size);
      if (stencil) gl.disable(gl.STENCIL_TEST);
    }
  }

  /** Bakes the still fields again when the view leaves the baked area or crosses a zoom step. */
  function bake(/** @type {number[]} */ size) {
    const view = state.textureView ?? state.view ?? { at: [0, 0], zoom: 1 };
    const z = view.zoom;
    const V = view.at;
    const tuS = state.tu ?? 1;
    const zb = 2 ** Math.floor(Math.log2(z) + 1e-9);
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

  /** Frees the bake framebuffers. */
  function remove() {
    for (const b of bakes) b.remove();
  }
  // (Variant shaders are freed with the GL context, as the main one is.)

  return {
    shader,
    source,
    draw,
    remove,
    /** Print variants still being made (draw again once they are). */
    get pending() {
      return compiling.size > 0;
    },
  };
}
