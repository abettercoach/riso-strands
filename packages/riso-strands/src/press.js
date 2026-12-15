// The press: what a sketch makes and draws into (ADR-0005). It owns one drum per ink, keeps the
// overlap colors current, and prints through the generated shader.

import { createEngine, getInk, linearToSrgb8, MAX_DRUMS, neugebauerPrimaries, xyzToLab } from "drumroll";
import { createCopy } from "./copy.js";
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
const TEXTURE = ["sheet", "canvas"];
// Runs' own ink sets kept at once (their overlap colors).
const RUN_SETS_KEPT = 64;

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
 * @typedef {import("drumroll").InkName | import("drumroll").Ink} InkSpec
 * @typedef {(typeof SCREENS)[number]} ScreenType
 * @typedef {object} PlateRun A run the artwork drew into the plates (its own inks, paper, sheet or
 *   registration), and where its placement is.
 * @property {{inks?: (string | null | undefined)[], paper?: string | number[], ownSheet?: boolean, registration?: {offset?: number[], rotation?: number}[], screens?: ({kind?: string, lpi?: number, angle?: number} | null | undefined)[]}} run
 * @property {number[]} corner Its artwork's origin on the canvas, canvas px.
 * @property {number} turn Radians.
 * @property {number} scale Its size against the press's sheet at this zoom.
 * @property {boolean} pinned
 * @property {number} mask The drums it prints with, a bit each.
 * @property {number[]} [box] For the print by run: a box holding its run's pixels, target pixels.
 * @property {number[][]} [edges] Its papers' edges and those of cards over it, target pixels.
 * @property {number} [margin] How far past its box those were looked for, target pixels.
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
 * @property {"sheet" | "canvas"} texture Where the paper's and the ink's texture (tooth, paper
 *   texture, mottle, streaks, edges, pinholes) sits as the view moves: on the sheet with the
 *   screens ("sheet", default), or held still on the canvas and sized by the zoom ("canvas": it
 *   doesn't pan, it zooms about the canvas's center). Pinned drawing keeps its own (ADR-0009).
 * @property {number} ppi Canvas pixels per inch of paper at zoom 1. Default 96, the web's inch
 *   (not the screen's physical ppi).
 * @property {number} antialias MSAA samples for shapes drawn into the drums. Default 4.
 * @property {ViewShow} show The print (default), or one drum's master, by index or ink name.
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
      texture: "sheet",
      ppi: options.dpi ?? 96,
      antialias: options.antialias ?? 4,
      show: "print",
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
    /** Set once anything is drawn cut by the stencil; the print shader then reads the cut mark. */
    this.cutUsed = false;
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
    /** The print's configuration now, and the one `printer` was built for. */
    this.printerKey = "";
    this.printerBuilt = "";
    /**
     * Plates drawn for every drum at once (the drumroll ADR), standing in for the drums' own
     * buffers: `versions` is each drum's version when they were drawn, `unpacked` whether the
     * drums' buffers have them yet, `runs` what their run numbers stand for. Internal: see
     * setPlates().
     * @type {{textures: WebGLTexture[], versions: number[], unpacked: boolean, runs: (PlateRun | null)[], depth?: {renderbuffer: WebGLRenderbuffer, width: number, height: number}} | null}
     */
    this.plates = null;
    /** Internal, for A/Bs: which parts of the print's run work to leave out (drumroll runSplit, set by the artwork). @type {any} */
    this._runSplit = null;
    /** Internal, a probe: the print made twice (set by the artwork). */
    this._printTwice = false;
    /** The last print with runs' own screens printed the press's while their print compiles. */
    this._screensPending = false;
    /** Overlap colors of runs' own ink sets and papers, by set. @type {Map<string, number[][]>} */
    this.runSets = new Map();
    /**
     * Drumroll's print engine, made when plates are first printed.
     * @type {ReturnType<typeof createEngine> | null}
     */
    this.engine = null;
    this.cache = p.createFramebuffer({ antialias: false, depth: false });
    /**
     * The print is put onto the canvas by the press's own copy (copy.js) in place of p5's image().
     * An internal switch: false for tests and A/Bs. Where the print is stretched to the canvas, a
     * value that lies halfway between two bytes can round the other way from p5's, by one step:
     * how often depends on the GPU (copy.spec.js).
     */
    this._bare = true;
    /**
     * The print reads the edges' noise fields at one point where they don't show (drumroll's
     * `lean`): the same print, byte for byte. An internal switch: false for tests and A/Bs.
     */
    this._lean = true;
    /** @type {ReturnType<typeof createCopy> | null} */
    this.copier = null;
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
    const v = this.view;
    if (v.x === 0 && v.y === 0 && v.zoom === 1) return;
    const p = this.p;
    const k = this.pxPerUnit() / this.density();
    p.translate(-p.width / 2, -p.height / 2);
    p.scale(v.zoom);
    p.translate(p.width / 2 - v.x * k, p.height / 2 - v.y * k);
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
   * Takes plates drawn for every drum at once as what the drums hold, replacing it. Internal: the
   * artwork package's draw. One RGBA texture per ink (coverage in red, the cut mark in green), then
   * the marks plate (the pinned mark in green), top row first, at the drums' size: as drumroll's
   * plateLayout({ perInk: true }). Until something else writes to a drum, the press prints straight
   * from them; a drum's own buffer gets its plate when it is read or written to.
   * @param {WebGLTexture[]} textures
   * @param {(PlateRun | null)[]} [runs] By run number, what the marks plate's run numbers stand
   *   for (null: the press's own, as run 0 always is).
   * @param {{renderbuffer: WebGLRenderbuffer, width: number, height: number}} [depth] The plates'
   *   depth buffer, which the print may use after them (drumroll's print by run).
   */
  setPlates(textures, runs = [null], depth = undefined) {
    for (const d of this.drums) {
      d.writes = [];
      d.fresh = false;
      d.version++;
    }
    this.plates = {
      textures,
      versions: this.drums.map((d) => d.version),
      unpacked: false,
      runs: runs.length ? runs : [null],
      depth,
    };
  }

  /**
   * Lets go of plates about to be freed; the drums keep what they held. Internal.
   * @param {WebGLTexture[]} textures
   */
  dropPlates(textures) {
    if (this.plates?.textures !== textures) return;
    this.unpackPlates();
    this.plates = null;
  }

  /** The plates are what every drum holds: nothing has written to a drum since. */
  platesCurrent() {
    const pl = this.plates;
    return !!pl && this.drums.every((d, i) => d.version === pl.versions[i]);
  }

  /** Copies the plates into the drums' own buffers, once, for whatever reads or writes those. */
  unpackPlates() {
    const pl = this.plates;
    if (!pl || pl.unpacked) return;
    pl.unpacked = true;
    const engine = this.plateEngine();
    const n = this.drums.length;
    for (const d of this.drums) {
      d.fit();
      const size = {
        width: Math.floor(d.current.width * d.current.density),
        height: Math.floor(d.current.height * d.current.density),
      };
      const ink = { tex: pl.textures[d.index], comp: "r" };
      engine.unpack({ fb: d.current.framebuffer, ...size }, [ink, ink, ink, 1]);
      engine.unpack({ fb: d.marksCurrent.framebuffer, ...size }, [
        { tex: pl.textures[d.index], comp: "g" },
        { tex: pl.textures[n], comp: "g" },
        0,
        1,
      ]);
    }
  }

  /** @returns {ReturnType<typeof createEngine>} */
  plateEngine() {
    this.engine ??= createEngine(/** @type {WebGL2RenderingContext} */ (this.p.drawingContext));
    return this.engine;
  }

  /**
   * Builds the print shader, or rebuilds it when the effects in it, or which of the static ones
   * boil, changed.
   * @param {Record<Effect, number | false>} fx
   * @param {("edges" | "sheet")[]} boiling
   */
  ensurePrinter(fx, boiling) {
    const effects = EFFECTS.filter((e) => fx[e] !== false);
    const key = `${effects}|${boiling}|${this.pinnedUsed}|${this.cutUsed}`;
    this.printerKey = key;
    if (this.printer && key === this.printerBuilt) return;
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
        cut: this.cutUsed,
      },
      this.state,
    );
    this.printerBuilt = key;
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
    const inks = this.drums.map((d) => /** @type {import("drumroll").Ink} */ (d.ink));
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
    // Plates nothing has written over are printed as they are (drumroll's print), and nothing
    // waits to be applied; otherwise the drums' own buffers are, by the press's own print.
    const plates = this.platesCurrent() ? this.plates : null;
    if (!plates) this.composer.flush();
    fit(p, this.cache, pd);
    const v = this.view;
    if (!(v.zoom > 0)) throw new Error(`riso: view.zoom must be above 0, got ${v.zoom}`);
    const zoomedOut = this.display.zoomedOut;
    if (!ZOOMED_OUT.includes(zoomedOut)) {
      throw new Error(`riso: display.zoomedOut is "fade", "coarsen" or "exact", got "${zoomedOut}"`);
    }
    const texture = this.display.texture ?? "sheet";
    if (!TEXTURE.includes(texture)) {
      throw new Error(`riso: display.texture is "sheet" or "canvas", got "${texture}"`);
    }
    this.state.view = {
      at: [v.x * k, v.y * k],
      zoom: v.zoom,
      zoomedOut,
      ...(texture === "sheet" ? {} : { texture }),
      pxPerMm: (this.display.ppi / 25.4) * v.zoom,
    };
    this.state.sheet = this.sheet && [this.sheet[0] * k, this.sheet[1] * k];
    const show = this.display.show;
    const fx = this.effectStrengths();
    // The master view shows the stencil, so no ink or paper texture.
    this.state.fx = Object.fromEntries(EFFECTS.map((e) => [e, show === "print" ? fx[e] || 0 : 0]));
    this.state.tu = (this.display.ppi * pd) / 120;
    const { jitter, boiling } = this.updatePull(fx);
    const effects = EFFECTS.filter((e) => fx[e] !== false);
    if (plates) this.printerKey = `${effects}|${boiling}|${this.pinnedUsed}|${this.cutUsed}`;
    else this.ensurePrinter(fx, boiling);
    for (const d of this.drums) d.updateUniforms(k, pd, jitter[d.index]);
    if (show === "print") {
      this.updateColors();
    } else {
      this.masterView(this.drum(/** @type {number | string} */ (show)).index);
    }
    const key = JSON.stringify([
      this.printerKey,
      !!plates,
      this._lean,
      this._runSplit,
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
    if (key !== this.lastKey || this._screensPending) {
      this.lastKey = key;
      if (plates) {
        const printing = {
          config: {
            inks: this.drums.length,
            screens: this.screens,
            effects,
            // Every field is read live, so nothing is baked (the still-fields ADR); a field that
            // doesn't boil holds still because its place doesn't change from pull to pull.
            boiling: ["edges", "sheet"],
            pinned: this.pinnedUsed,
            cut: this.cutUsed,
            perInk: true,
            lean: this._lean,
            ...(this._runSplit && { runSplit: this._runSplit }),
          },
          state: this.state,
          runs: this.plateRuns(plates.runs, k, pd, jitter),
          plates: plates.textures,
          ...(this._runSplit?.draws && plates.depth && { depth: plates.depth }),
          target: {
            fb: this.cache.framebuffer,
            width: Math.floor(this.cache.width * this.cache.density),
            height: Math.floor(this.cache.height * this.cache.density),
          },
        };
        this.plateEngine().print(printing);
        // A probe (the artwork's _printTwice): the same print again, into the same target.
        if (this._printTwice) this.plateEngine().print(printing);
        this._screensPending = this.plateEngine().status.pending;
      } else {
        /** @type {NonNullable<Press["printer"]>} */ (this.printer).draw(this.cache);
      }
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
    } else if (this._bare && this.cache.colorTexture) {
      // Onto the canvas: cleared as before, then the press's own copy. (The depth buffer stays
      // cleared, where p5's image() left its plane in it.)
      p.clear();
      this.copier ??= createCopy(/** @type {WebGL2RenderingContext} */ (p.drawingContext));
      this.copier.draw(this.cache.colorTexture);
    } else {
      blit();
    }
  }

  /**
   * What drumroll's print takes per run: the press's drums and colours, or a run's own.
   * @param {(PlateRun | null)[]} runs
   * @param {number} k Sheet pixels per press unit.
   * @param {number} pd Device pixels per canvas pixel.
   * @param {number[][]} jitter The boil's shift per drum, press units.
   * @returns {any[]} drumroll's runs (its print's Run).
   */
  plateRuns(runs, k, pd, jitter) {
    const press = { drums: this.state.drums, primaries: this.state.P };
    const rad = Math.PI / 180;
    return runs.map((e) => {
      if (!e) return press;
      const run = e.run;
      const named = run.inks ?? [];
      const ownInks = named.some((n, i) => n && n !== (this.drums[i]?.inkName ?? null));
      const ownPaper = run.paper !== undefined && JSON.stringify(run.paper) !== JSON.stringify(this.paper);
      const reg = Array.isArray(run.registration) && run.registration.length > 0 ? run.registration : null;
      // Its own screens: per drum where it names one, the press's drum's kind, ruling and angle
      // where it leaves one out (cell and angle as a drum's are set).
      const screens =
        Array.isArray(run.screens) && run.screens.length > 0
          ? this.drums.map((d, i) => {
              const sc = run.screens?.[i];
              if (!sc) return null;
              const kind = sc.kind ?? this.screens[i];
              if (!SCREENS.includes(/** @type {any} */ (kind)))
                throw new Error(
                  `riso: a run's screens[${i}].kind is one of ${SCREENS.join(", ")}, got "${kind}"`,
                );
              const lpi = sc.lpi ?? d.screen.lpi;
              if (!(lpi > 0)) throw new Error(`riso: a run's screens[${i}].lpi must be above 0, got ${lpi}`);
              return { kind, cell: (this.display.ppi * pd) / lpi, angle: (sc.angle ?? d.screen.angle) * rad };
            })
          : undefined;
      return {
        primaries:
          (ownInks || ownPaper) && this.display.show === "print"
            ? this.runColors(named, ownPaper ? /** @type {string | number[]} */ (run.paper) : this.paper)
            : this.state.P,
        // Its own registration: per drum where it names one, set as a drum's is.
        drums: reg
          ? this.state.drums.map((d, i) => {
              const r = reg[i];
              if (!r) return d;
              const off = r.offset ?? this.drums[i].offset;
              const j = jitter[i] ?? [0, 0];
              return {
                ...d,
                offset: [(off[0] + j[0]) * k, (off[1] + j[1]) * k],
                rotation: (r.rotation ?? this.drums[i].rotation) * rad,
              };
            })
          : this.state.drums,
        frame: {
          corner: [e.corner[0] * pd, e.corner[1] * pd],
          turn: e.turn,
          scale: e.scale,
          pinned: e.pinned,
          ...(e.box && { box: e.box, edges: e.edges, margin: e.margin }),
        },
        ownSheet: !!run.ownSheet,
        pivot: !!reg,
        mask: e.mask,
        screens,
      };
    });
  }

  /**
   * The overlap colors of a run's own inks (by name per drum, the press's where it names none) on
   * a paper, at the press's densities and order. Kept per distinct set.
   * @param {(string | undefined | null)[]} named
   * @param {string | number[]} paper
   * @returns {number[][]}
   */
  runColors(named, paper) {
    const density = this.drums.map((d) => d.density);
    const key = JSON.stringify([
      this.drums.map((d, i) => named[i] || (d.inkName ?? d.ink)),
      density,
      this.order,
      paper,
    ]);
    let P = this.runSets.get(key);
    if (!P) {
      const inks = this.drums.map((d, i) => {
        const name = named[i];
        return name ? getInk(name) : /** @type {import("drumroll").Ink} */ (d.ink);
      });
      const prim = neugebauerPrimaries({ inks, density, order: this.order, paper: paperRGB(paper) });
      P = Array.from({ length: prim.length / 3 }, (_, m) => [prim[3 * m], prim[3 * m + 1], prim[3 * m + 2]]);
      if (this.runSets.size >= RUN_SETS_KEPT)
        this.runSets.delete(/** @type {string} */ (this.runSets.keys().next().value));
      this.runSets.set(key, P);
    }
    return P;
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
    this.engine?.remove();
    this.copier?.remove();
    this.copier = null;
    this.plates = null;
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
    /** @type {import("drumroll").Ink} */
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
    // The marks layer beside it (ADR-0016): what the drawing knows about each pixel, which the ink
    // alone can't say. Green: pinned (ADR-0009). Red: cut by the stencil (its edge coverage).
    this.marksCurrent = fb();
    this.marksOther = fb();
    /**
     * Writes waiting for the drum's next pass, in call order.
     * @type {import("./print/compose.js").Write[]}
     */
    this.writes = [];
    /** Cleared since the last pass, so the pass starts from no ink. */
    this.fresh = true;
    /** Bumped whenever the drum's content changes, or its ink. */
    this.version = 0;
    /** @type {import("./print/printer.js").DrumState} */
    this.uniforms = {
      framebuffer: this.current,
      marks: this.marksCurrent,
      offset: [0, 0],
      rotation: 0,
      angle: 0,
      cell: 1,
      visible: 1,
      invert: 0,
    };
  }

  /**
   * The drum's coverage as a p5.Framebuffer, with every waiting write applied: one separation,
   * white = full ink. Get it right before drawing into it directly, then call touch().
   */
  get framebuffer() {
    this.press.composer.flush();
    return this.current;
  }

  /**
   * The drum's marks layer as a p5.Framebuffer, with every waiting write applied: green 1 where
   * the drawing is pinned to the canvas (its screen and texture anchored there, ADR-0009), red the
   * coverage of drawing the stencil cuts instead of screening (ADR-0016). Swatches,
   * `drum.draw({ pinned })` and the artwork package write it; to pin drawing made straight into
   * `drum.framebuffer`, draw its shape here in green and set `press.pinnedUsed = true`.
   */
  get marks() {
    this.press.composer.flush();
    return this.marksCurrent;
  }

  /**
   * The drum's ink. Can change while the sketch runs.
   * @returns {import("drumroll").Ink}
   */
  get ink() {
    return this._ink;
  }

  /** @param {InkSpec} v */
  set ink(v) {
    const ink = getInk(v);
    const name = typeof v === "string" ? v : undefined;
    // The same ink again (a sketch may set it every frame) changes nothing.
    const same =
      name === this.inkName && (ink === this._ink || JSON.stringify(ink) === JSON.stringify(this._ink));
    this._ink = ink;
    this.inkName = name;
    // What it prints changed: what was drawn for it by ink name (an artwork's swatches) is drawn
    // again.
    if (!same) this.version++;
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

  /** Keeps both buffers at the canvas's size and the press's density. */
  fit() {
    const p = this.press.p;
    const d = this.press.drumDensity();
    fit(p, this.current, d);
    fit(p, this.other, d);
    fit(p, this.marksCurrent, d);
    fit(p, this.marksOther, d);
  }

  swap() {
    [this.current, this.other] = [this.other, this.current];
    this.uniforms.framebuffer = this.current;
  }

  swapMarks() {
    [this.marksCurrent, this.marksOther] = [this.marksOther, this.marksCurrent];
    this.uniforms.marks = this.marksCurrent;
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
    this.marksCurrent.remove();
    this.marksOther.remove();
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
