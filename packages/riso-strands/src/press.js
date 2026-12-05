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
  wobble: 1,
};
const OFF_BY_DEFAULT = new Set(["mottle", "wobble"]);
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
  wobble: 0,
};
const REGISTRATION_MM = 0.15;
// Noise fields that move with boil; tooth and paper texture share the sheet.
const FIELDS = ["edges", "streaks", "drift", "mottle", "sheet", "wobble"];

/**
 * @typedef {import("./color/data.js").InkName | import("./color/types.js").Ink} InkSpec
 * @typedef {(typeof SCREENS)[number]} ScreenType
 * @typedef {"print" | number | string} ViewShow
 * @typedef {object} PressView What the canvas shows (ADR-0009).
 * @property {ViewShow} show The print, or one drum's master.
 * @property {number} x The sheet position at the canvas's left edge, in the press's units.
 * @property {number} y ... and at its top edge.
 * @property {number} zoom 1 = actual size (units at the press's dpi).
 * @property {boolean} exact Keep the set ruling and fine texture at any zoom (no coarsening when
 *   zoomed out).
 * @property {boolean} [wobbleZoom] SPIKE: the wobble follows the zoom curve (printer.js).
 * @property {"coarsen" | "fade"} far SPIKE: zoomed out past what a pixel can show, coarsen the
 *   ruling or fade the screen into flat tone.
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
 * @property {number} [dpi] Canvas pixels (CSS) per inch. Default 96.
 * @property {number} [lpi] Default screen ruling. Default 13, Riso Room's on-screen size.
 * @property {number} [antialias] MSAA samples for shapes drawn into the drums. Default 4.
 * @property {"fast" | "full"} [quality] "fast" (default) prints at no more than 2× pixel density
 *   and draws shapes into the drums at no more than 1×; "full" uses the canvas's density for both.
 * @property {boolean | Effects} [effects] Texture effects: all but mottle (default), none, or strengths by
 *   name, with `false` leaving an effect out of the shader.
 * @property {number} [seed] The random seed for the print texture. Default random.
 * @property {number[]} [sheet] [width, height] in the press's units: misregistration turns about its
 *   center. Default: the canvas at zoom 1.
 * @property {number} [maxDensity] Caps the pixel density of the print and the drums, below what
 *   `quality` picks, for devices short on GPU memory.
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
    this.dpi = options.dpi ?? 96;
    /** @type {ScreenType[]} */
    this.screens = screens;
    this.paper = options.paper ?? "natural";
    this.order = options.inks.map((_, i) => i);
    /** Set to a number of seconds to drive time yourself (e.g. when recording). */
    this.time = /** @type {number | null} */ (null);
    /** @type {PressView} */
    this.view = { show: "print", x: 0, y: 0, zoom: 1, exact: false, far: "coarsen" };
    /** @type {number[] | undefined} */
    this.sheet = options.sheet;
    /** @type {number | undefined} */
    this.maxDensity = options.maxDensity;
    /** Set once anything is drawn pinned; the print shader then reads the pinned mark. */
    this.pinnedUsed = false;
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
    /**
     * "fast" prints at no more than 2× pixel density (scaled up to the canvas) and draws shapes into
     * the drums at no more than 1×; "full" uses the canvas's density for both. Measured on an
     * iPhone 15, 3× doesn't hold 60 fps, nor do 2× drums when shapes change every frame.
     * @type {"fast" | "full"}
     */
    this.quality = options.quality ?? "fast";
    /** The random seed for the print texture. Set it for repeatable prints. */
    this.seed = options.seed ?? Math.floor(Math.random() * 1000);

    /** MSAA samples for the sheets that shapes are drawn into. */
    this.antialias = options.antialias ?? 4;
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
    return (this.units === "mm" ? this.dpi / 25.4 : this.dpi) * pd;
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
    const key = `${effects}|${boiling}|${this.pinnedUsed}`;
    if (this.printer && key === this.printerKey) return;
    if (effects.length > 0) this.state.noise = noiseTexture(this.p);
    this.printer?.remove();
    this.printer = createPrinter(
      this.p,
      { drums: this.drums.length, screens: this.screens, effects, boiling, pinned: this.pinnedUsed },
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
      const a = f === "sheet" ? sheet : amount(/** @type {Effect} */ (f));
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

  /** The pixel density the drums and the print are drawn at; the print is then scaled to the canvas. */
  density() {
    const pd = Math.min(this.p.pixelDensity(), this.maxDensity ?? Infinity);
    if (this.quality === "full") return pd;
    if (this.quality !== "fast") throw new Error(`riso: quality is "fast" or "full", got "${this.quality}"`);
    return Math.min(pd, 2);
  }

  /**
   * The pixel density of the drums and the sheets shapes are drawn into. "fast" keeps them at 1×
   * at most: the print samples them smoothly and draws the dots and texture at its own density,
   * and a quarter of the pixels is what holds a 3× phone at 60 fps when shapes change every frame.
   */
  drumDensity() {
    return this.quality === "full" ? this.density() : Math.min(this.density(), 1);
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
    this.state.view = {
      at: [v.x * k, v.y * k],
      zoom: v.zoom,
      exact: v.exact,
      far: v.far,
      wobbleZoom: v.wobbleZoom,
    };
    this.state.sheet = this.sheet && [this.sheet[0] * k, this.sheet[1] * k];
    const show = this.view.show;
    const fx = this.effectStrengths();
    // The master view shows the stencil, so no ink or paper texture.
    this.state.fx = Object.fromEntries(EFFECTS.map((e) => [e, show === "print" ? fx[e] || 0 : 0]));
    this.state.tu = (this.dpi * pd) / 120;
    const { jitter, boiling } = this.updatePull(fx);
    this.ensurePrinter(fx, boiling);
    for (const d of this.drums) d.updateUniforms(k, pd, jitter[d.index]);
    if (show === "print") {
      this.updateColors();
    } else {
      this.masterView(this.drum(/** @type {number | string} */ (show)).index);
    }
    const key = JSON.stringify([
      this.printerKey,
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
   * The drum's coverage as a p5.Framebuffer (red channel, white = full ink), with every waiting
   * write applied. Get it right before drawing into it directly, then call touch().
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

  /** Keeps both buffers at the canvas's size and the press's density. */
  fit() {
    const p = this.press.p;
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
    u.cell = (this.press.dpi * pd) / this.screen.lpi;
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
