// The press: what a sketch makes and draws into (ADR-0005). It owns one drum per ink, keeps the
// overlap colors current, and prints through the generated shader.

import { xyzToLab } from "./color/lab.js";
import { getInk, linearToSrgb8, MAX_DRUMS, neugebauerPrimaries } from "./color/model.js";
import { createComposer } from "./print/compose.js";
import { fit } from "./print/draw.js";
import { blueNoiseTexture, NOISE_TILE, noiseTexture } from "./print/noise.js";
import { createPrinter } from "./print/printer.js";
import { bayerTexture, ellipticalTexture } from "./print/screens.js";
import { EFFECTS, SCREENS } from "./print/source.js";
import { Swatch } from "./swatch.js";

/** Paper colors (sRGB), as in Riso Room. */
export const PAPERS = {
  natural: [245, 240, 228],
  brightWhite: [250, 251, 255],
  cream: [243, 230, 200],
  newsprint: [226, 222, 210],
  kraft: [196, 162, 120],
  pink: [247, 214, 214],
  sky: [205, 225, 236],
};

// Per-drum defaults, from Riso Room: screen angles spread apart to avoid moiré, and a little
// misregistration, as on a real press.
const ANGLES = [15, 75, 0, 45, 30, 60];
const OFFSETS_MM = [
  [0, 0],
  [0.53, -0.32],
  [-0.32, 0.42],
  [0.21, 0.21],
  [-0.42, -0.21],
  [0.11, -0.42],
];
const ROTATIONS = [0, 0.08, -0.06, 0.04, -0.03, 0.05];
const UNITS = /** @type {const} */ (["mm", "in", "px"]);

// Effect strengths, 0–1. Riso Room's ink effects read as much blotchier than a real print, so
// these are lower, and mottle is off unless asked for (`true` gives the strength here).
const EFFECT_DEFAULTS = {
  edges: 1,
  tooth: 0.1,
  paperTexture: 0.35,
  pinholes: 0.15,
  streaks: 0.08,
  drift: 0.08,
  mottle: 0.3,
};
const OFF_BY_DEFAULT = new Set(["mottle"]);
// What changes from pull to pull by default: the ink, not the paper or the stencil.
const BOIL_DEFAULTS = {
  rate: 12,
  edges: 0,
  tooth: 0,
  paperTexture: 0,
  pinholes: 1,
  streaks: 1,
  drift: 1,
  mottle: 1,
};
const REGISTRATION_MM = 0.15;
// Noise fields that move with boil; tooth and paper texture share the sheet.
// "wobble" is the edges' wander on the paper (ADR-0013): it moves with the edges' boil.
const FIELDS = ["edges", "streaks", "drift", "mottle", "sheet", "wobble"];

/** Quality presets: [pixelDensity, masterDensity] (ADR-0013). */
const QUALITY = /** @type {Record<string, ["device" | number, "dense" | "light" | "lightest"]>} */ ({
  full: ["device", "dense"],
  normal: [2, "dense"],
  fast: [2, "light"],
  fastest: [1, "lightest"],
});
const ZOOMED_OUT = ["fade", "coarsen", "exact"];

/** Old names and where they went (ADR-0013); each warns once. */
const RENAMED = {
  dpi: "display.ppi",
  antialias: "display.antialias",
  quality: "display.quality",
  maxDensity: "display.pixelDensity",
  "view.exact": 'display.zoomedOut = "exact"',
  "view.show": "display.show",
};
const warned = new Set();
/** @param {keyof typeof RENAMED} name */
function deprecated(name) {
  if (warned.has(name)) return;
  warned.add(name);
  console.warn(`riso: ${name} is deprecated; use ${RENAMED[name]} (removed at 1.0).`);
}

/**
 * The view: x, y and zoom, plus the old exact and show, forwarding to the display.
 * @param {PressDisplay} display
 * @param {Partial<PressView>} [start]
 * @returns {PressView}
 */
function makeView(display, start = {}) {
  const view = { x: 0, y: 0, zoom: 1 };
  Object.defineProperties(view, {
    exact: {
      get: () => display.zoomedOut === "exact",
      set: (v) => {
        deprecated("view.exact");
        display.zoomedOut = v ? "exact" : "fade";
      },
    },
    show: {
      get: () => display.show,
      set: (v) => {
        deprecated("view.show");
        display.show = v;
      },
    },
  });
  return Object.assign(view, start);
}

/**
 * @typedef {import("./color/data.js").InkName | import("./color/types.js").Ink} InkSpec
 * @typedef {(typeof SCREENS)[number]} ScreenType
 * @typedef {"print" | number | string} ViewShow
 * @typedef {object} PressView Where you're looking (ADR-0009, ADR-0013).
 * @property {number} x The sheet position at the canvas's left edge, in the press's units.
 * @property {number} y ... and at its top edge.
 * @property {number} zoom 1 = actual size (`display.ppi` canvas pixels per inch of paper).
 * @property {boolean} [exact] Deprecated: `display.zoomedOut = "exact"`.
 * @property {ViewShow} [show] Deprecated: `display.show`.
 * @typedef {"full" | "normal" | "fast" | "fastest"} Quality
 * @typedef {object} PressDisplay How this screen renders the print (ADR-0013).
 * @property {Quality} quality Between look and speed: sets `pixelDensity` and `masterDensity`
 *   unless they're set. "full": the device's density, separations as dense; "normal" (default):
 *   2 (or the device's, if lower), as dense; "fast": 2, separations one step lighter; "fastest":
 *   1 for both.
 * @property {"device" | number} [pixelDensity] Device pixels per canvas pixel for the print: the
 *   dots, inks and texture. Never above the device's.
 * @property {"dense" | "light" | "lightest"} [masterDensity] How sharply the separations (the
 *   shapes and type in the drums) are drawn: as dense as the print, one step lighter, or 1.
 * @property {"fade" | "coarsen" | "exact"} zoomedOut Detail too small for the screen: "fade"
 *   (default) fades the screen into its tone and the fine texture away; "coarsen" doubles the
 *   ruling so dots stay visible; "exact" keeps the true ruling and texture at any zoom.
 * @property {number} ppi Canvas pixels per inch of paper at zoom 1. Default 96, the web's inch
 *   (not the screen's physical ppi).
 * @property {number} antialias MSAA samples for shapes drawn into the drums. Default 4.
 * @property {ViewShow} show The print (default), or one drum's master, by index or ink name.
 * @property {"paper" | "canvas"} [screenAnchor] Where tint dots sit: on the paper (default, as on a
 *   press), or fixed to the canvas while the artwork moves and scales (a screen-only look; solids
 *   and their edges stay on the paper). Takes effect with the masters on the paper (ADR-0014).
 * @typedef {import("./print/source.js").Effect} Effect
 * @typedef {Partial<Record<Effect, number | boolean>>} Effects
 * @typedef {Partial<Record<Effect, number | boolean>> & {rate?: number, registration?: number}} Boil
 */

/**
 * @typedef {object} PressOptions
 * @property {InkSpec[]} inks One drum per ink, 1–6.
 * @property {string | number[]} [paper] A paper name or [r, g, b]. Default "natural".
 * @property {ScreenType | ScreenType[]} [screens] Per drum, or one for all: "dot" (default),
 *   "square", "elliptical", "line", "grain", "bayer" or "solid".
 * @property {"mm" | "in" | "px"} [units] For offsets. Default "mm".
 * @property {number} [lpi] Default screen ruling. Default 13, Riso Room's on-screen size.
 * @property {Partial<PressView>} [view] Where to start looking: x, y, zoom.
 * @property {Partial<PressDisplay>} [display] How this screen renders the print.
 * @property {number} [dpi] Deprecated: `display.ppi`.
 * @property {number} [antialias] Deprecated: `display.antialias`.
 * @property {"fast" | "full" | Quality} [quality] Deprecated: `display.quality`.
 * @property {boolean | Effects} [effects] Texture effects: all but mottle (default), none, or strengths by
 *   name, with `false` leaving an effect out of the shader.
 * @property {number} [seed] The random seed for the print texture. Default random.
 * @property {number[]} [sheet] [width, height] in the press's units: misregistration turns about its
 *   center. Default: the canvas at zoom 1.
 * @property {number} [maxDensity] Deprecated: `display.pixelDensity`. Caps the print's and the
 *   drums' pixel density.
 */

/**
 * Makes a press. In global mode, leave out `p`.
 * @param {any} p The p5 instance, with a WEBGL canvas.
 * @param {PressOptions} [options]
 */
export function createPress(p, options) {
  if (!isP5(p)) {
    options = p;
    p = /** @type {any} */ (globalThis).p5?.instance;
    if (!isP5(p))
      throw new Error("riso: createPress needs the p5 instance (or a running global-mode sketch)");
  }
  if (!options || !Array.isArray(options.inks)) throw new Error("riso: createPress needs { inks: [...] }");
  if (!p._renderer?.isP3D) {
    throw new Error("riso: the press prints onto a WEBGL canvas: createCanvas(w, h, WEBGL)");
  }
  return new Press(p, options);
}

/** @param {any} p */
function isP5(p) {
  return !!p && typeof p.createFramebuffer === "function" && typeof p.buildFilterShader === "function";
}

/** @param {string | number[]} paper */
function paperRGB(paper) {
  if (Array.isArray(paper)) return paper;
  const rgb = PAPERS[/** @type {keyof typeof PAPERS} */ (paper)];
  if (!rgb) throw new Error(`riso: unknown paper "${paper}". Papers: ${Object.keys(PAPERS).join(", ")}`);
  return rgb;
}

export class Press {
  /**
   * @param {any} p
   * @param {PressOptions} options
   */
  constructor(p, options) {
    const n = options.inks.length;
    if (n < 1 || n > MAX_DRUMS) throw new Error(`riso: 1 to ${MAX_DRUMS} inks, got ${n}`);
    const screens = /** @type {ScreenType[]} */ (
      Array.isArray(options.screens) ? options.screens : options.inks.map(() => options.screens ?? "dot")
    );
    if (screens.length !== n) throw new Error("riso: one screen per ink");
    const units = options.units ?? "mm";
    if (!UNITS.includes(units)) throw new Error(`riso: units must be one of ${UNITS.join(", ")}`);

    this.p = p;
    this.units = units;
    /** @type {ScreenType[]} */
    this.screens = screens;
    this.paper = options.paper ?? "natural";
    this.order = options.inks.map((_, i) => i);
    /** Set to a number of seconds to drive time yourself (e.g. when recording). */
    this.time = /** @type {number | null} */ (null);
    for (const k of /** @type {const} */ (["dpi", "antialias", "quality", "maxDensity"])) {
      if (options[k] !== undefined) deprecated(k);
    }
    /** @type {PressDisplay} */
    this.display = {
      quality: /** @type {Quality} */ (options.quality ?? "normal"),
      zoomedOut: "fade",
      ppi: options.dpi ?? 96,
      antialias: options.antialias ?? 4,
      show: "print",
      screenAnchor: "paper",
      ...options.display,
    };
    /** @type {PressView} */
    this.view = makeView(this.display, options.view);
    /** @type {number[] | undefined} */
    this.sheet = options.sheet;
    /** Deprecated: a cap on the print's and the drums' pixel density (`display.pixelDensity`). @type {number | undefined} */
    this.maxDensity = options.maxDensity;
    /** Set once anything is drawn pinned; the print shader then reads the pinned mark. */
    this.pinnedUsed = false;
    /**
     * Internal, while ADR-0014 is built: make each drum's master in its own pass, then ink them,
     * instead of one pass. Off by default; not part of the public API.
     */
    this._masters = !!(/** @type {any} */ (options)._masters);
    /**
     * Internal, with `_masters`: the drums cover the view plus this margin (1.5 = a quarter of the
     * view on each side), at this many times the screen's resolution, on the paper (ADR-0014).
     */
    this._masterMargin = 1.5;
    this._masterFine = 2;
    /** Overrides drumLimit() (tests). */
    this._drumLimit = 0;
    /**
     * The region of the paper the drums hold, with `_masters`: its top-left in sheet pixels at
     * zoom 1 (canvas pixels, at the press's density 1), drum pixels per sheet pixel, and its size
     * in drum pixels. Chosen when drums are drawn from scratch.
     * @type {{at: number[], scale: number, step: number, w: number, h: number, key: string} | null}
     */
    this._region = null;
    /**
     * Effect strengths (0–1), live. `false` leaves an effect out of the shader, so switching it
     * on or off rebuilds the shader.
     * @type {Effects}
     */
    this.effects =
      options.effects === false
        ? Object.fromEntries(EFFECTS.map((e) => [e, false]))
        : { ...(options.effects === true ? {} : options.effects) };
    /**
     * How the print changes from pull to pull: `rate` pulls per second (0 freezes it), and per
     * effect true, false or an amount 0–1. `registration` moves each drum by up to that many
     * units per pull.
     * @type {Boil}
     */
    this.boil = {};
    /** The random seed for the print texture. Set it for repeatable prints. */
    this.seed = options.seed ?? Math.floor(Math.random() * 1000);

    this.composer = createComposer(this);

    const mmToUnits = { mm: 1, in: 1 / 25.4, px: 96 / 25.4 }[units];
    this.registrationDefault = REGISTRATION_MM * mmToUnits;
    /** @type {Drum[]} */
    this.drums = options.inks.map(
      (ink, i) =>
        new Drum(this, i, ink, {
          lpi: options.lpi ?? 13,
          angle: ANGLES[i],
          offset: OFFSETS_MM[i].map((v) => v * mmToUnits),
          rotation: ROTATIONS[i],
        }),
    );

    /** @type {import("./print/printer.js").PrintState} */
    this.state = {
      drums: this.drums.map((d) => d.uniforms),
      P: [],
      yn: 1.6,
      spread: 0.05,
      tu: 1,
      fx: {},
      fields: {},
      pins: { base: 0, pull: 0, move: 0 },
    };
    if (screens.includes("grain")) this.state.blue = blueNoiseTexture(p);
    if (screens.includes("elliptical")) this.state.elliptical = ellipticalTexture(p);
    if (screens.includes("bayer")) this.state.bayer = bayerTexture(p);
    /** @type {ReturnType<typeof createPrinter> | null} */
    this.printer = null;
    this.printerKey = "";
    this.cache = p.createFramebuffer({ antialias: false, depth: false });
    this.lastKey = "";
    /** @type {{key: string, P: number[][]}} */
    this.colors = { key: "", P: [] };
    /** Number of times the print shader actually ran (for tests and the perf meter). */
    this.renders = 0;
  }

  /**
   * A drum, by index or by ink name.
   * @param {number | string} which
   */
  drum(which) {
    if (typeof which === "number") {
      const d = this.drums[which];
      if (!d) throw new Error(`riso: no drum ${which}; this press has ${this.drums.length}`);
      return d;
    }
    const d = this.drums.find((x) => x.inkName === which);
    if (!d) throw new Error(`riso: no drum with ink "${which}"`);
    return d;
  }

  /**
   * A swatch: a color made of drum amounts, drawn once onto several drums.
   * @param {Record<string, number | import("./swatch.js").Gradient>} amounts Ink names or drum
   *   indices → 0–1, or a gradient (`riso.gradient(from, to, options)`).
   * @param {import("./swatch.js").SwatchOptions} [options]
   */
  swatch(amounts, options) {
    return new Swatch(this, amounts, options);
  }

  /** Clears every drum to no ink. */
  clear() {
    for (const d of this.drums) d.clear();
  }

  /**
   * Applies the view to drawing into the drums, so the sketch draws in sheet coordinates: p5's
   * WEBGL coordinates (origin at the canvas center) at the view's top-left are the sheet's at the
   * default view.
   */
  applyView() {
    if (this._masters) {
      this.applyDrawing(false);
      return;
    }
    const v = this.view;
    if (v.x === 0 && v.y === 0 && v.zoom === 1) return;
    const p = this.p;
    const k = this.pxPerUnit() / this.density();
    p.translate(-p.width / 2, -p.height / 2);
    p.scale(v.zoom);
    p.translate(p.width / 2 - v.x * k, p.height / 2 - v.y * k);
  }

  /**
   * Maps drawing coordinates P (WEBGL: origin at the canvas center, in canvas pixels at zoom 1) to
   * a drum's pixels s from its top-left: s = P·Z + C, for drawing on the sheet or pinned. W × H
   * is the drum's size (p5 framebuffer units) and d its density.
   * @param {boolean} pinned
   * @param {boolean} [choose] Drawing is starting: choose the region again if the view left it.
   * @returns {{W: number, H: number, Z: number, C: number[], d: number}}
   */
  drumSpace(pinned, choose = false) {
    const p = this.p;
    const W = p.width;
    const H = p.height;
    const v = this.view;
    const k = this.pxPerUnit() / this.density();
    if (!this._masters) {
      const d = this.drumDensity();
      if (pinned) return { W, H, Z: 1, C: [W / 2, H / 2], d };
      return { W, H, Z: v.zoom, C: [(W / 2 - v.x * k) * v.zoom, (H / 2 - v.y * k) * v.zoom], d };
    }
    const r = this.region(choose);
    const Zr = r.scale;
    if (pinned) {
      // Pinned: canvas pixels σ = P + (W, H)/2, at sheet pixels q = V + σ/zoom.
      const Z = Zr / v.zoom;
      return {
        W: r.w,
        H: r.h,
        Z,
        C: [(W / 2 / v.zoom + v.x * k - r.at[0]) * Zr, (H / 2 / v.zoom + v.y * k - r.at[1]) * Zr],
        d: 1,
      };
    }
    return { W: r.w, H: r.h, Z: Zr, C: [(W / 2 - r.at[0]) * Zr, (H / 2 - r.at[1]) * Zr], d: 1 };
  }

  /**
   * Applies drumSpace(pinned) to drawing into a drum: p5's WEBGL origin is the drum's center.
   * @param {boolean} pinned
   */
  applyDrawing(pinned) {
    const p = this.p;
    const { W, H, Z, C } = this.drumSpace(pinned, true);
    p.translate(-W / 2 + C[0], -H / 2 + C[1]);
    p.scale(Z);
  }

  /**
   * With `_masters`, the region of the paper the drums hold (ADR-0014): the view plus a margin, at
   * the screen's resolution times the fineness, in half-octave steps of the zoom, snapped to its
   * pixel grid on the paper so a region drawn again lands on the same pixels. Kept while the view
   * stays inside it at the same step; else chosen again, but only when drawing starts (`choose`):
   * the print reads the drums in the region they were drawn in.
   * @param {boolean} [choose]
   */
  region(choose = false) {
    if (!choose && this._region) return this._region;
    const p = this.p;
    const v = this.view;
    const k = this.pxPerUnit() / this.density();
    const step = 2 ** (Math.ceil(2 * Math.log2(v.zoom) - 1e-9) / 2);
    const at = [v.x * k, v.y * k];
    const span = [p.width / v.zoom, p.height / v.zoom];
    // The drums can't be larger than the GPU allows (p5 caps a framebuffer at the largest texture
    // over the canvas's density): first the margin gives way, then the fineness.
    const limit = this.drumLimit();
    let m = this._masterMargin;
    let scale = step * this.drumDensity() * this._masterFine;
    const widest = () => Math.max(span[0], span[1]) * m * scale;
    if (widest() > limit) m = Math.max(1, limit / (Math.max(span[0], span[1]) * scale));
    if (widest() > limit) scale = limit / (Math.max(span[0], span[1]) * m);
    const key = JSON.stringify([scale, p.width, p.height, m]);
    const r = this._region;
    const inside =
      r &&
      r.key === key &&
      at[0] >= r.at[0] &&
      at[1] >= r.at[1] &&
      (at[0] + span[0] - r.at[0]) * scale <= r.w &&
      (at[1] + span[1] - r.at[1]) * scale <= r.h;
    if (inside) return r;
    const from = [0, 1].map((i) => Math.floor((at[i] - (span[i] * (m - 1)) / 2) * scale) / scale);
    this._region = {
      at: from,
      scale,
      step,
      w: Math.min(limit, Math.ceil(span[0] * m * scale)),
      h: Math.min(limit, Math.ceil(span[1] * m * scale)),
      key,
    };
    return this._region;
  }

  /**
   * The largest drum, in pixels, that p5 will make: the GPU's largest texture over the canvas's
   * pixel density (p5 caps framebuffers so). `_drumLimit` overrides it (tests).
   */
  drumLimit() {
    if (this._drumLimit) return this._drumLimit;
    const gl = this.p.drawingContext;
    return Math.floor(gl.getParameter(gl.MAX_TEXTURE_SIZE) / this.p.pixelDensity());
  }

  /** Print pixels (at the press's density) per unit of `units`. */
  pxPerUnit() {
    const pd = this.density();
    if (this.units === "px") return pd;
    const ppi = this.display.ppi;
    return (this.units === "mm" ? ppi / 25.4 : ppi) * pd;
  }

  /** The press's clock, in seconds. */
  now() {
    return this.time ?? this.p.millis() / 1000;
  }

  /**
   * The effect strengths in use, with defaults filled in; `false` for effects left out.
   * @returns {Record<Effect, number | false>}
   */
  effectStrengths() {
    const out = /** @type {Record<Effect, number | false>} */ ({});
    for (const e of EFFECTS) {
      const v = this.effects[e];
      const off = v === false || (v === undefined && OFF_BY_DEFAULT.has(e));
      out[e] = off ? false : v === undefined || v === true ? EFFECT_DEFAULTS[e] : v;
    }
    return out;
  }

  /**
   * Builds the print shader, or rebuilds it when the effects in it, or which of the static ones
   * boil, changed.
   * @param {Record<Effect, number | false>} fx
   * @param {("edges" | "sheet")[]} boiling
   */
  ensurePrinter(fx, boiling) {
    const effects = EFFECTS.filter((e) => fx[e] !== false);
    const anchor = this.display.screenAnchor ?? "paper";
    if (anchor !== "paper" && anchor !== "canvas")
      throw new Error(`riso: display.screenAnchor is "paper" or "canvas", got "${anchor}"`);
    const key = `${effects}|${boiling}|${this.pinnedUsed}|${this._masters}|${anchor}`;
    if (this.printer && key === this.printerKey) return;
    if (effects.length > 0) this.state.noise = noiseTexture(this.p);
    this.printer?.remove();
    this.printer = createPrinter(
      this.p,
      {
        drums: this.drums.length,
        screens: this.screens,
        effects,
        boiling,
        pinned: this.pinnedUsed,
        masters: this._masters,
        screenAnchor: this._masters ? anchor : "paper",
      },
      this.state,
    );
    this.printerKey = key;
  }

  /**
   * Fills the boil uniforms for the current pull.
   * @param {Record<Effect, number | false>} fx
   * @returns {{jitter: number[][], boiling: ("edges" | "sheet")[]}} The registration jitter per
   *   drum ([x, y] in units), and which static fields boil.
   */
  updatePull(fx) {
    const b = { rate: BOIL_DEFAULTS.rate, registration: this.registrationDefault, ...this.boil };
    /** @param {Effect} e */
    const amount = (e) => {
      if (fx[e] === false) return 0;
      const v = b[e] ?? BOIL_DEFAULTS[e];
      return v === true ? 1 : v === false ? 0 : v;
    };
    const reg = b.registration ?? 0;
    const boils = (b.rate ?? 0) > 0 && (reg > 0 || EFFECTS.some((e) => amount(e) > 0));
    const pull = boils ? Math.floor(this.now() * /** @type {number} */ (b.rate)) % 100003 : 0;
    const seed = Math.round(this.seed);
    const st = this.state;
    const sheet = Math.max(amount("tooth"), amount("paperTexture"));
    /** @type {("edges" | "sheet")[]} */
    const boiling = [];
    if (boils && amount("edges") > 0) boiling.push("edges");
    if (boils && sheet > 0) boiling.push("sheet");
    st.bakeShift = [rand(seed, 98, 0) * 500, rand(seed, 98, 1) * 500];

    FIELDS.forEach((f, k) => {
      const a = f === "sheet" ? sheet : amount(/** @type {Effect} */ (f === "wobble" ? "edges" : f));
      // Each pull moves the field around its base position: by up to 2 noise units at amount 1
      // (an unrelated pattern), less for a gentler change.
      const s = boils ? 4 * a : 0;
      /** @type {Record<string, number[]>} */ (st.fields)[f] = [
        rand(seed, k, 0) * NOISE_TILE + (rand(seed, k, pull + 1) - 0.5) * s,
        rand(seed, k, 1) * NOISE_TILE + (rand(seed, k + 7, pull + 1) - 0.5) * s,
      ];
    });
    st.pins = { base: rand(seed, 99, 0) * 100, pull: boils ? (pull % 997) + 1 : 0, move: amount("pinholes") };

    // The first drum in print order is the reference; the others land a little differently on
    // each pull.
    const jitter = this.drums.map((d) => {
      if (!boils || reg <= 0 || d.index === this.order[0]) return [0, 0];
      const t = rand(seed, 50 + d.index, pull) * 2 * Math.PI;
      const r = Math.sqrt(rand(seed, 60 + d.index, pull)) * reg;
      return [r * Math.cos(t), r * Math.sin(t)];
    });
    return { jitter, boiling };
  }

  /** The quality preset's pixel density and master density (ADR-0013). */
  preset() {
    const q = QUALITY[this.display.quality];
    if (!q) {
      throw new Error(
        `riso: display.quality is "full", "normal", "fast" or "fastest", got "${this.display.quality}"`,
      );
    }
    return q;
  }

  /** The pixel density the print is drawn at (the display's `pixelDensity`); it's then scaled to the canvas. */
  density() {
    const device = this.p.pixelDensity();
    const want = this.display.pixelDensity ?? this.preset()[0];
    const d = want === "device" ? device : Math.min(device, want);
    if (!(d > 0)) throw new Error(`riso: display.pixelDensity is "device" or a number above 0, got ${want}`);
    return Math.min(d, this.maxDensity ?? Infinity);
  }

  /**
   * The pixel density the separations (the drums, and the sheets shapes are drawn into) are drawn
   * at: the display's `masterDensity`, relative to the print's. The print samples them smoothly.
   */
  drumDensity() {
    const d = this.density();
    const m = this.display.masterDensity ?? this.preset()[1];
    if (m === "dense") return d;
    if (m === "light") return Math.max(1, d - 1);
    if (m === "lightest") return Math.min(d, 1);
    throw new Error(`riso: display.masterDensity is "dense", "light" or "lightest", got "${m}"`);
  }

  /** Deprecated: `display.quality`. */
  get quality() {
    deprecated("quality");
    return this.display.quality;
  }
  set quality(v) {
    deprecated("quality");
    this.display.quality = v;
  }

  /** Deprecated: `display.ppi`. */
  get dpi() {
    deprecated("dpi");
    return this.display.ppi;
  }
  set dpi(v) {
    deprecated("dpi");
    this.display.ppi = v;
  }

  /** Deprecated: `display.antialias`. */
  get antialias() {
    deprecated("antialias");
    return this.display.antialias;
  }
  set antialias(v) {
    deprecated("antialias");
    this.display.antialias = v;
  }

  /** Recomputes the overlap colors when inks, density, order or paper change. */
  updateColors() {
    const P = this.overlapColors();
    if (P === this.state.P) return;
    this.state.P = P;
  }

  /**
   * The linear sRGB color of every overlap of the drums (entry m: drum k inked where bit k is
   * set; 0 is paper), at the current inks, densities, order and paper. Cached until one changes.
   * @returns {number[][]}
   */
  overlapColors() {
    const inks = this.drums.map((d) => /** @type {import("./color/types.js").Ink} */ (d.ink));
    const density = this.drums.map((d) => d.density);
    const paper = paperRGB(this.paper);
    const key = JSON.stringify([this.drums.map((d) => d.inkName ?? d.ink), density, this.order, paper]);
    if (key !== this.colors.key) {
      const prim = neugebauerPrimaries({ inks, density, order: this.order, paper });
      this.colors = {
        key,
        P: Array.from({ length: prim.length / 3 }, (_, m) => [prim[3 * m], prim[3 * m + 1], prim[3 * m + 2]]),
      };
    }
    return this.colors.P;
  }

  /**
   * The linear sRGB color of solid ink on the drums named (paper if none).
   * @param {(number | string)[]} inks Ink names or drum indices.
   */
  overprint(inks) {
    let m = 0;
    for (const ink of inks) m |= 1 << this.drum(ink).index;
    return this.overlapColors()[m];
  }

  /**
   * The color the press prints for one ink, or an overprint of several, solid on the paper, at
   * the current densities and print order: `press.color("blue", "yellow")`. No inks: the paper.
   * Inks by name or drum index (by index when two drums carry the same ink). A p5.Color.
   * @param {...(number | string)} inks
   */
  color(...inks) {
    const hex = this.overprint(inks)
      .map((v) => linearToSrgb8(v).toString(16).padStart(2, "0"))
      .join("");
    return this.p.color(`#${hex}`);
  }

  /**
   * The CIE L* (0 black, 100 white) of `press.color(...inks)`, to rank inks by how dark they print.
   * @param {...(number | string)} inks
   */
  lightness(...inks) {
    const [r, g, b] = this.overprint(inks);
    const Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b;
    return xyzToLab([Y, Y, Y], [1, 1, 1])[0];
  }

  /**
   * Prints onto the canvas, or into a p5.Framebuffer.
   * Skips the print shader when nothing changed since the last print.
   * @param {any} [target]
   */
  print(target) {
    const p = this.p;
    const k = this.pxPerUnit();
    const pd = this.density();
    for (const d of this.drums) d.fit();
    this.composer.flush();
    fit(p, this.cache, pd);
    const v = this.view;
    if (!(v.zoom > 0)) throw new Error(`riso: view.zoom must be above 0, got ${v.zoom}`);
    const zoomedOut = this.display.zoomedOut;
    if (!ZOOMED_OUT.includes(zoomedOut)) {
      throw new Error(`riso: display.zoomedOut is "fade", "coarsen" or "exact", got "${zoomedOut}"`);
    }
    this.state.view = {
      at: [v.x * k, v.y * k],
      zoom: v.zoom,
      zoomedOut,
      pxPerMm: (this.display.ppi / 25.4) * v.zoom,
    };
    this.state.sheet = this.sheet && [this.sheet[0] * k, this.sheet[1] * k];
    const show = this.display.show;
    const fx = this.effectStrengths();
    // The master view shows the stencil, so no ink or paper texture.
    this.state.fx = Object.fromEntries(EFFECTS.map((e) => [e, show === "print" ? fx[e] || 0 : 0]));
    this.state.tu = (this.display.ppi * pd) / 120;
    const { jitter, boiling } = this.updatePull(fx);
    this.ensurePrinter(fx, boiling);
    for (const d of this.drums) d.updateUniforms(k, pd, jitter[d.index]);
    if (show === "print") {
      this.updateColors();
    } else {
      this.masterView(this.drum(/** @type {number | string} */ (show)).index);
    }
    if (this._masters) {
      // The region the drums were drawn in (ADR-0014).
      this.state.region = this.region();
      this.state.regionDensity = pd;
    }
    const key = JSON.stringify([
      this.printerKey,
      this._masters ? this.state.region : null,
      [p.width, p.height, pd],
      this.state.view,
      this.state.sheet,
      this.state.P,
      this.state.fx,
      this.state.fields,
      this.state.pins,
      this.state.bakeShift,
      this.drums.map((d) => [
        d.version,
        d.uniforms.offset,
        d.uniforms.rotation,
        d.uniforms.angle,
        d.uniforms.cell,
        d.uniforms.visible,
        d.uniforms.invert,
      ]),
    ]);
    if (key !== this.lastKey) {
      this.lastKey = key;
      /** @type {NonNullable<Press["printer"]>} */ (this.printer).draw(this.cache);
      this.renders++;
    }
    const blit = () => {
      p.push();
      p.clear();
      p.resetMatrix();
      p.imageMode(p.CENTER);
      p.image(this.cache, 0, 0, p.width, p.height);
      p.pop();
    };
    if (target) {
      target.begin();
      blit();
      target.end();
    } else {
      blit();
    }
  }

  /**
   * Overlap colors that show one drum's screened master as black on white.
   * @param {number} i
   */
  masterView(i) {
    this.state.P = Array.from({ length: 1 << this.drums.length }, (_, m) =>
      m & (1 << i) ? [0, 0, 0] : [1, 1, 1],
    );
  }

  /** Frees the drums and the print cache. */
  remove() {
    this.printer?.remove();
    for (const d of this.drums) d.remove();
    this.composer.remove();
    this.cache.remove();
  }
}

export class Drum {
  /**
   * @param {Press} press
   * @param {number} index
   * @param {InkSpec} ink
   * @param {{lpi: number, angle: number, offset: number[], rotation: number}} init
   */
  constructor(press, index, ink, init) {
    this.press = press;
    this.index = index;
    /** @type {import("./color/types.js").Ink} */
    this._ink = getInk(ink);
    /** @type {string | undefined} */
    this.inkName = typeof ink === "string" ? ink : undefined;
    /** Ink film thickness, 1 = normal. */
    this.density = 1;
    /** Misregistration [x, y], in the press's units. */
    this.offset = init.offset;
    /** Misregistration rotation, in degrees. */
    this.rotation = init.rotation;
    /** Screen angle (degrees) and ruling (lines per inch). */
    this.screen = { angle: init.angle, lpi: init.lpi };
    this.visible = true;
    /** Print the drum as its negative. */
    this.invert = false;
    // Two buffers: a pass that reads the drum writes the other one, and they swap (compose.js).
    const fb = () => press.p.createFramebuffer({ antialias: false, depth: false });
    this.current = fb();
    this.other = fb();
    /**
     * Writes waiting for the drum's next pass, in call order.
     * @type {import("./print/compose.js").Write[]}
     */
    this.writes = [];
    /** Cleared since the last pass, so the pass starts from no ink. */
    this.fresh = true;
    /** Bumped whenever the drum's content changes. */
    this.version = 0;
    /** @type {import("./print/printer.js").DrumState} */
    this.uniforms = {
      framebuffer: this.current,
      offset: [0, 0],
      rotation: 0,
      angle: 0,
      cell: 1,
      visible: 1,
      invert: 0,
    };
  }

  /**
   * The drum's coverage as a p5.Framebuffer, with every waiting write applied. Get it right before
   * drawing into it directly, then call touch(). Red is the ink (white = full). Green above blue
   * marks pinned drawing (ADR-0009): drawing gray (red = green = blue) is on the sheet; to draw
   * pinned, write green 1 and blue 0.
   */
  get framebuffer() {
    this.press.composer.flush();
    return this.current;
  }

  /**
   * The drum's ink. Can change while the sketch runs.
   * @returns {import("./color/types.js").Ink}
   */
  get ink() {
    return this._ink;
  }

  /** @param {InkSpec} v */
  set ink(v) {
    this._ink = getInk(v);
    this.inkName = typeof v === "string" ? v : undefined;
  }

  /**
   * Clears the drum to no ink (unless `clear: false`), then draws `fn` into it. White = full ink.
   * `pinned: true` draws in canvas pixels, with the screen and texture anchored to the canvas, so
   * the view doesn't move or resize it (ADR-0009).
   * @param {() => void} fn
   * @param {{clear?: boolean, pinned?: boolean}} [options]
   */
  draw(fn, options) {
    if (options?.clear !== false) this.clear();
    this.begin(options);
    try {
      fn();
    } finally {
      this.end();
    }
  }

  /**
   * Starts drawing into the drum, like p5.Framebuffer.begin(). Doesn't clear.
   * @param {{pinned?: boolean}} [options]
   */
  begin(options) {
    const c = this.press.composer;
    this._pinned = !!options?.pinned;
    if (this._pinned) this.press.pinnedUsed = true;
    this._slot = c.take("layer");
    c.begin(this._slot, this._pinned);
  }

  /** Ends drawing into the drum. */
  end() {
    this.press.composer.end();
    const slot = /** @type {{sheet: number, channel: number}} */ (this._slot);
    this.write({ ...slot, mode: 0, amount: 1, reach: 0, pinned: this._pinned });
  }

  /** Clears the drum to no ink. */
  clear() {
    this.writes = [];
    this.fresh = true;
    this.version++;
  }

  /**
   * Queues a write for the drum's next pass.
   * @param {import("./print/compose.js").Write} w
   */
  write(w) {
    this.writes.push(w);
    this.version++;
  }

  /** Keeps both buffers at the canvas's size and the press's density (or the region's, ADR-0014). */
  fit() {
    const p = this.press.p;
    if (this.press._masters) {
      const { W, H } = this.press.drumSpace(false);
      for (const fb of [this.current, this.other]) {
        if (fb.width !== W || fb.height !== H || fb.density !== 1) {
          fb.resize(W, H);
          fb.pixelDensity(1);
        }
      }
      return;
    }
    const d = this.press.drumDensity();
    fit(p, this.current, d);
    fit(p, this.other, d);
  }

  swap() {
    [this.current, this.other] = [this.other, this.current];
    this.uniforms.framebuffer = this.current;
  }

  /** Marks the drum changed, after drawing into `drum.framebuffer` directly. */
  touch() {
    // What it holds is now the drum: later writes apply over it, not over a cleared drum.
    this.fresh = false;
    this.version++;
  }

  remove() {
    this.current.remove();
    this.other.remove();
  }

  /**
   * Converts the live properties into shader units.
   * @param {number} k Device pixels per unit.
   * @param {number} pd Pixel density.
   * @param {number[]} [jitter] Registration jitter for this pull, in units.
   */
  updateUniforms(k, pd, jitter = [0, 0]) {
    const u = this.uniforms;
    const rad = Math.PI / 180;
    u.offset = [(this.offset[0] + jitter[0]) * k, (this.offset[1] + jitter[1]) * k];
    u.rotation = this.rotation * rad;
    u.angle = this.screen.angle * rad;
    u.cell = (this.press.display.ppi * pd) / this.screen.lpi;
    u.visible = this.visible ? 1 : 0;
    u.invert = this.invert ? 1 : 0;
    u.version = this.version;
  }
}

/**
 * A repeatable random number in [0, 1) from three integers.
 * @param {number} a
 * @param {number} b
 * @param {number} c
 */
function rand(a, b, c) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
