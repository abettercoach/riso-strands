// The package's API: place artwork on a press's sheet (or pinned to the screen), move it, and
// draw everything onto the press's plates (the drumroll ADR), or into its drums where the GPU
// can't draw that many plates at once (ADR-0011).

import { createDrawing, ROW } from "drumroll/draw";
import { frameBuilder } from "./frame.js";
import { boundsOf, hitTest, inside, placementFrame } from "./hit.js";
import { createPictures } from "./pictures.js";
import { createRenderer } from "./render.js";
import { buildScene } from "./scene.js";
import { LIMITS, PARSED, parse, shrunk } from "./schema.js";
import { createTypesetter } from "./text.js";

/**
 * @typedef {object} PlaceOptions
 * @property {number} [x] Where the artwork's top-left goes: on the sheet in the press's units, or
 *   in canvas pixels when pinned. Default 0.
 * @property {number} [y]
 * @property {number} [scale] Default 1.
 * @property {number} [rotate] Degrees, clockwise, about the root frame's center. Default 0.
 * @property {boolean} [pinned] Drawn in canvas pixels, the screen and texture anchored to the
 *   canvas (ADR-0009). Default false.
 * @property {boolean} [frame] Print the root frame's border and clip. Default true.
 * @property {Run} [run] Printed as its own run.
 */

/**
 * A placement printed as its own run, as a card printed separately and laid on the others would
 * be. Where placements meet, a pixel prints as the run of the top paper on it (a rect that clears
 * every drum); an overlay in some inks leaves the pixel to the card under it. Any number of runs.
 * @typedef {object} Run
 * @property {number} [tint] 0–1: every ink amount multiplied, as printing it with less ink (a
 *   fade; never opacity: the paper stays). Default 1. Changing it makes nothing new.
 * @property {string[]} [inks] Printed in its own inks: `inks[i]` on drum i, by name (the press's
 *   where it names none). Where it meets other placements, a pixel is printed in the inks of the
 *   top paper on it.
 * @property {{offset?: number[], rotation?: number}[]} [registration] Its own registration, as
 *   separate prints have: per drum, how far its ink sits off (`offset`, [x, y] in the press's
 *   units) and turned (`rotation`, degrees, about the placement's corner), the press's drum's where
 *   it names none.
 * @property {{kind?: string, lpi?: number, angle?: number}[]} [screens] Its own screens, per drum:
 *   the kind (as the press's `screens`), ruling (`lpi`) and angle (degrees), the press's where it
 *   names none.
 * @property {string | number[]} [paper] Printed on its own paper: a name from `riso.papers`, or
 *   [r, g, b] 0–255, as the press takes; the press's if none.
 * @property {boolean} [ownSheet] Printed on its own sheet: the screens sit on it, so its dots move,
 *   turn and scale with it, as a card printed on its own would. Default false: the press's screens.
 */

/**
 * @typedef {object} ParseOptions
 * @property {Partial<typeof import("./schema.js").LIMITS>} [limits] Limits for artwork that isn't
 *   parsed yet (default: `LIMITS`, for untrusted artwork). Parse it yourself to skip this.
 */

/**
 * Artwork ready to draw: as it is if it came out of parse(), else parsed now (throws if it doesn't).
 * @param {any} artwork
 * @param {ParseOptions} options
 */
function ready(artwork, options) {
  if (artwork && typeof artwork === "object" && PARSED.has(artwork)) return artwork;
  const r = parse(artwork, { limits: options.limits });
  if (!r.artwork)
    throw new Error(`riso.artwork: ${r.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
  return r.artwork;
}

/**
 * Artwork placed on the press: moves cheaply, prints in drawing order.
 */
export class Placed {
  /**
   * @param {Art} art
   * @param {any} artwork
   * @param {PlaceOptions & ParseOptions} options `limits` also limit loading its pictures.
   */
  constructor(art, artwork, options) {
    this.art = art;
    this.artwork = artwork;
    this.x = options.x ?? 0;
    this.y = options.y ?? 0;
    this.scale = options.scale ?? 1;
    this.rotate = options.rotate ?? 0;
    this.pinned = options.pinned ?? false;
    this.frame = options.frame ?? true;
    /** @type {Run} */
    this.run = { ...options.run };
    /** Bumped by move() and set(): what it emitted before no longer holds (scene.js). */
    this.rev = 0;
    /** What its pictures are loaded within. */
    this.limits = options.limits;
    /** The pictures it holds (pictures.js). @type {import("./pictures.js").Held} */
    this.held = [];
    /** What it holds for each image object. @type {Map<any, import("./pictures.js").Held[number]>} */
    this.heldOf = new Map();
    /** Separations standing in for pictures whose new settings are loading, by src. @type {Map<string, import("./pictures.js").Held[number]>} */
    this.standby = new Map();
    this.hold();
  }

  /**
   * Holds its artwork's pictures as they are now, then lets go of what it held before; but a
   * picture whose new settings are still loading keeps its last ready separation on screen until
   * they're ready (settle()), so a picture never blinks out while its settings change.
   */
  hold() {
    const P = this.art.pictures;
    const before = this.held;
    // (Not where each drum is drawn in a pass of its own: that path draws no pictures.)
    this.held = this.art._plates ? P.hold(this.artwork, this.limits) : [];
    this.heldOf = new Map(this.held.map((h) => [h.object, h]));
    /** @type {Map<string, import("./pictures.js").Held[number]>} */
    const standby = new Map();
    for (const h of this.held) {
      const src = h.picture.src;
      if (h.separated.sep || standby.has(src)) continue;
      const last = this.standby.get(src) ?? before.find((b) => b.picture === h.picture && b.separated.sep);
      if (last) standby.set(src, last);
    }
    // While both stand, the limits count both: every distinct separation held or standing by,
    // each at its picture's size once shrunk. Past them, nothing stands by.
    const L = { ...LIMITS, ...this.limits };
    /** Each distinct separation, with its picture. */
    const all = new Map([...this.held, ...standby.values()].map((h) => [h.separated, h.picture]));
    let pixels = 0;
    for (const [sd, pic] of all) {
      // Pixels × the textures it holds (two for five or six inks; not made yet, as many as it needs).
      const [w, h] = sd.sep ? [sd.sep.width, sd.sep.height] : shrunk(...(pic.size ?? [0, 0]), L.imageSide);
      pixels += w * h * (sd.sep ? sd.sep.textures.length : Math.ceil(sd.inkCount / 4));
    }
    if (all.size > L.separations || pixels > L.separationPixels) standby.clear();
    const kept = new Set(standby.values());
    P.release(before.filter((b) => !kept.has(b)));
    P.release([...this.standby.values()].filter((s) => !kept.has(s)));
    this.standby = standby;
  }

  /**
   * Lets go of separations standing by whose replacements are ready. One whose replacement failed
   * stays, as on a slow load, until something replaces it (new settings, or the placement going).
   */
  settle() {
    for (const [src, s] of this.standby) {
      const waiting = this.held.some((h) => h.picture.src === src && !h.separated.sep);
      if (waiting) continue;
      this.standby.delete(src);
      this.art.pictures.release([s]);
    }
  }

  /**
   * Moves, scales or turns it, or changes its run (`run` fields given replace those set).
   * @param {PlaceOptions} options
   */
  move(options) {
    let moved = false;
    for (const k of /** @type {const} */ (["x", "y", "scale", "rotate", "pinned", "frame"])) {
      if (options[k] !== undefined && /** @type {any} */ (this)[k] !== options[k]) {
        /** @type {any} */ (this)[k] = options[k];
        moved = true;
      }
    }
    // A run is read when the frame is laid out, never emitted: its rows stay.
    let ran = false;
    if (options.run)
      for (const [k, v] of Object.entries(options.run))
        if (JSON.stringify(/** @type {any} */ (this.run)[k]) !== JSON.stringify(v)) {
          /** @type {any} */ (this.run)[k] = v;
          ran = true;
        }
    // Moving to where it is changes nothing, so the next draw can be skipped; nor does a run
    // while runs are off (changed() when they go on again).
    if (moved) this.rev++;
    if (moved || (ran && this.art._runs)) this.art.moved();
  }

  /**
   * Replaces its artwork (after an edit). Like place(): parsed artwork as it is, anything else
   * parsed now (throws if it doesn't).
   * @param {any} artwork
   * @param {ParseOptions} [options]
   */
  set(artwork, options = {}) {
    this.artwork = ready(artwork, options);
    if (options.limits) this.limits = options.limits;
    // The new artwork's pictures are held before the old ones are let go: what both use stays.
    this.hold();
    this.art.type.prepare(this.artwork);
    this.rev++;
    this.art.moved();
  }

  /** Takes it off the press. */
  remove() {
    this.art.unplace(this);
  }
}

/**
 * @typedef {object} ArtOptions
 * @property {import("./text.js").FontSpec[]} [fonts] Fonts the artwork uses: family, weight,
 *   italic and url (the package ships none).
 * @property {string} [defaultFont] For text without a font, and when one hasn't loaded.
 * @property {number} [atlasSize] The type atlas's size in pixels (default 2048).
 * @property {number} [keptMB] Memory for type's distance fields kept to show again, in MB at a
 *   byte a pixel (default 32); the least recently used go first.
 * @property {number} [redactedBelow] Type smaller than this many device pixels per em on screen prints
 *   as gray bars, redacted, the same at every zoom (default 8).
 * @property {number} [inkSpread] How far ink spreads past the edge of type, in the press's units
 *   (default 0): type is set from the font's exact outline, and this thickens it as ink spreading
 *   into paper does (ADR-0017). Set `art.inkSpread` to change it at any time.
 */

export class Art {
  /**
   * @param {any} press A riso.strands press.
   * @param {ArtOptions} [options]
   */
  constructor(press, options = {}) {
    if (/** @type {any} */ (options).board !== undefined)
      throw new Error(
        "riso.artwork: there's no `board` option: remove it. Every frame is drawn whole, which is what the board did.",
      );
    this.press = press;
    this.p = press.p;
    /** @type {Placed[]} */
    this.placed = [];
    this.version = 0;
    this.lastKey = "";
    /** Stats from the last draw. */
    this.stats = { batches: 0, instances: 0, drawn: false, pending: false };
    /**
     * Draw every ink's plate in one pass (the drumroll ADR), in groups where the GPU has too few
     * draw buffers for an ink each and the marks (drumroll's plates()). An internal switch, for
     * tests and A/Bs: false draws each drum in a pass of its own, into its own buffer, as before.
     */
    this._plates = true;
    /** The most outputs a draw of the plates takes, below the GPU's (0: the GPU's). For tests and A/Bs. */
    this._outputs = 0;
    /** Pass 1 settles the papers it can (frame.js). An internal switch, for tests and A/Bs. */
    this._settle = true;
    /**
     * Placements that haven't changed keep the rows they emitted (scene.js), and only the others
     * are emitted again: the same frame, value for value. An internal switch: false for tests
     * and A/Bs.
     */
    this._reuse = true;
    /**
     * Pass 2 is drawn by the shaders' own form (drumroll's `own`: each pixel works out only what
     * its own shape needs): the same plates, byte for byte. An internal switch: false for tests and
     * A/Bs.
     */
    this._own = true;
    /**
     * Placements' runs print (frame.js). An internal switch for A/Bs: false prints as if no
     * placement had a run, as before runs. Flip it with changed().
     */
    this._runs = true;
    /**
     * Parts of runs, for A/Bs of what each costs (each false: that part left out, the rest as it
     * is; flip with changed()): the tint in pass 2, numbering runs, pass 1's second step (the band
     * up to each paper's edge), and the print reading the run.
     */
    this._runsTint = true;
    this._runsNumber = true;
    this._runsBand = true;
    this._runsPrint = true;
    /**
     * Parts of the print's run work, for A/Bs on a device (each false: that part left out, all
     * else as it is; no changed() needed): each ink's rows at the pixel's run (false: the press's),
     * the runs in the uniform block while they fit (false: in the runs texture however few), an
     * own sheet's rows worked out per pixel (false: read, five vec4s an ink, as place.js makes
     * them; _printFold false: folded on the CPU, two vec4s an ink), the clip reads, and the run's
     * own overprint table (false: run 0's). _printDraws: the print drawn once per run, every run's
     * values uniform in its draw, each pixel printed by the run the marks plate gives it (the depth
     * test against each run's depth); false: one draw, each pixel reading its run's (the rows,
     * block, sheet and fold switches are of that).
     */
    this._printDraws = true;
    /** With _printDraws, the clip reads only near a run's edges (false: everywhere, as one draw does). */
    this._printEdges = true;
    /** A bench's probe of the print by run (drumroll's runSplit probe); "" none. */
    this._printProbe = "";
    /** With _printDraws, each run's own rows (false: the press's, the same program: a probe). */
    this._printOwnRows = true;
    // Probes of the print with runs (a phone's held A/Bs), each one difference: the same print
    // twice; every print fragment a constant colour (false); the press's own table and brick
    // (false); the table's place as without runs (false); the pin read by one texelFetch with the
    // run, as before (true); every run drawn with the print without runs' program (false).
    this._printTwice = false;
    this._printFlat = true;
    this._printTableTex = true;
    this._printTableMath = true;
    this._printPinFetch = false;
    this._printRunsProgram = true;
    /** A probe: false, run 0's print program drawn once over the whole target, no depth step. */
    this._printSteps = true;
    /**
     * With _printDraws, each run printed without the clip but where the band step finds a pixel near
     * one of its edges, there with it (a program each); false, one program with both. The clip's
     * edge tests in the print's program cost its every pixel on the iPhone, run or not (~3.2 ms).
     */
    this._printBands = true;
    /**
     * With _printBands, the band step as geometry round each of a run's known edges (strips and
     * corner squares), with the depth step's fragment; false, every pixel of its box tested against
     * its edges (on the iPhone 0.2 to 0.6 ms more).
     */
    this._printRings = true;
    /**
     * With _printDraws: each program found by its sources as made and the draws grouped by an id
     * (false, a probe: by its sources joined into a new string and the draws sorted by their text,
     * as before; the same programs and picture).
     */
    this._printKeys = true;
    /**
     * With _printDraws, a candidate: the target's and the depth buffer's contents dropped before
     * the print by run, and the depth after it (no load or store of them on a tiled GPU).
     */
    this._printInvalidate = false;
    /**
     * With _printDraws, a candidate: the depth step as one draw over the whole target, each pixel's
     * depth its run's from the marks plate (false: the press's everywhere, then each run's box).
     */
    this._printDepthOnce = false;
    /** With _printDraws, a probe: false, every print uniform sent each time (true: only changes). */
    this._printHeld = true;
    this._printRows = true;
    this._printBlock = true;
    this._printSheet = true;
    this._printFold = true;
    this._printClip = true;
    this._printTable = true;
    /**
     * Placed pictures are drawn. False: each draws nothing, as a picture not ready yet, while its
     * separation and the programs stay as they are. An internal switch, for tests and A/Bs: call
     * changed() after flipping it.
     */
    this._pictures = true;
    /** Bumped by changed(): nothing emitted before is kept. */
    this.epoch = 0;
    /** @type {ReturnType<typeof createDrawing> | null} */
    this.drawing = null;
    /** @type {ReturnType<ReturnType<typeof createDrawing>["plates"]> | null} */
    this.plates = null;
    this.buildFrame = frameBuilder(this);
    /** @type {ReturnType<typeof createRenderer> | null} */
    this._renderer = null;
    /** How far ink spreads past the edge of type, in the press's units (0 or more). */
    this.inkSpread = options.inkSpread ?? 0;
    this.type = createTypesetter(this.p, options);
    this.type.watch(() => this.placed.map((pl) => pl.artwork));
    /**
     * Placed pictures, loaded and separated off the frame; one that becomes ready (or fails) draws
     * again: a changed artwork for the next draw, and rows kept without it are dropped (its gen).
     */
    this.pictures = createPictures(
      /** @type {WebGL2RenderingContext} */ (this.p.drawingContext),
      () => {
        for (const pl of this.placed) pl.settle();
        this.moved();
      },
      (form) => this.preparePictures(form),
      (name) => this.press.drums.find((/** @type {any} */ d) => d.inkName === name)?.index ?? -1,
      () => this.press.drums.length,
      (j) => this.press.drums[j]?.inkName,
    );
    /** The press's inks when the placements last held their pictures (named inks give drums). */
    this.inksHeld = this.inkNames();
    /** @type {(() => void)[]} */
    this.waiting = [];
    /** The last draw finished everything, and nothing has changed since. */
    this.settled = false;
  }

  /** The drum-by-drum renderer, made when first used. */
  get renderer() {
    this._renderer ??= createRenderer(this.p, this.press);
    return this._renderer;
  }

  /**
   * Resolves once the fonts are loaded, the type of everything placed is ready to show at any zoom
   * (its small stamps made ahead), and a draw has finished every piece of type on screen. Keep
   * calling draw() (each frame) meanwhile. To get a deck ready on load: place it, then await this.
   * @returns {Promise<void>}
   */
  async ready() {
    await this.type.fontsReady;
    await this.type.ahead();
    if (this.settled) return;
    await new Promise((resolve) => this.waiting.push(() => resolve(undefined)));
  }

  /**
   * The topmost object of a placement at a point (the press's units on the sheet, or canvas
   * pixels if pinned): `{ object, path, groups }`, or null. Respects turns, clips and masks;
   * skips mask shapes, and locked objects unless `locked: true`. Type is hit by its lines.
   * @param {Placed} placed
   * @param {number} x
   * @param {number} y
   * @param {{locked?: boolean}} [options]
   */
  hit(placed, x, y, options = {}) {
    return hitTest(placed, x, y, this.press.units, {
      locked: options.locked,
      byLines: (o) => this.type.layout(o).lines,
    });
  }

  /**
   * An object's box (in its parent's artwork units) and the four corners where it prints (the
   * press's units, or canvas pixels if pinned), by its path from hit().
   * @param {Placed} placed
   * @param {number[]} path
   */
  bounds(placed, path) {
    return boundsOf(placed, path, this.press.units);
  }

  /**
   * The topmost placement at a point: inside its root frame, or on one of its objects.
   * @param {number} x
   * @param {number} y
   * @param {{pinned?: boolean}} [options] Look at pinned placements (canvas pixels) instead.
   */
  placedAt(x, y, options = {}) {
    for (let i = this.placed.length - 1; i >= 0; i--) {
      const pl = this.placed[i];
      if (!!pl.pinned !== !!options.pinned) continue;
      const f = placementFrame(pl, this.press.units);
      if (f.root) {
        if (inside({ ...f.root, type: "rect", x: f.root.x ?? 0, y: f.root.y ?? 0 }, f.in(x, y))) return pl;
      } else if (this.hit(pl, x, y, { locked: true })) return pl;
    }
    return null;
  }

  /**
   * A text object's lines as they print: each line's text, left edge, baseline and width, in
   * artwork units from the text box's top-left. Measures without drawing.
   * @param {any} textObject
   */
  layoutText(textObject) {
    return this.type.layout(textObject).lines;
  }

  /**
   * Places artwork on the press: as it is if it came out of `parse()`, else parsed now with
   * `options.limits` (default `LIMITS`); throws if it doesn't parse. Parse untrusted artwork
   * yourself with `{ untrusted: true }` first.
   * @param {any} artwork
   * @param {PlaceOptions & ParseOptions} [options]
   */
  place(artwork, options = {}) {
    const pl = new Placed(this, ready(artwork, options), options);
    // Its type's small stamps are made ahead, between frames: ready to show at any zoom.
    this.type.prepare(pl.artwork);
    this.placed.push(pl);
    this.moved();
    return pl;
  }

  /** @param {Placed} pl */
  unplace(pl) {
    const i = this.placed.indexOf(pl);
    if (i >= 0) {
      this.placed.splice(i, 1);
      this.pictures.release([...pl.held, ...pl.standby.values()]);
      pl.standby.clear();
      pl.held = [];
    }
    this.moved();
  }

  /**
   * Sets the drawing order (first is drawn first, so last is on top). Placements left out keep
   * their order, after these.
   * @param {Placed[]} list
   */
  order(list) {
    const rest = this.placed.filter((p) => !list.includes(p));
    const next = [...list.filter((p) => this.placed.includes(p)), ...rest];
    // The same order changes nothing, so the next draw can be skipped.
    if (next.every((p, i) => p === this.placed[i])) return;
    this.placed = next;
    this.moved();
  }

  /** Something placed changed in a way this can't see (a placement's fields set by hand): draw again, all of it. */
  changed() {
    this.epoch++;
    // Pictures and their settings may have been edited by hand too: held again as they are now.
    for (const pl of this.placed) pl.hold();
    this.moved();
  }

  /** Compiles what drawing pictures needs now, off the frame (called when one becomes ready). */
  preparePictures(/** @type {true | 1 | 2} */ form = true) {
    if (!this._plates || !this.drawing) return;
    this.drawing.prepare(this.press.drums.length, {
      own: this._own,
      runs: !!this._tinted,
      image: form,
    });
  }

  /** A placement moved, changed, came, left or changed places: draw again. */
  moved() {
    this.version++;
    this.settled = false;
  }

  /** The drum that prints darkest (rich blacks hold the other inks back from it). */
  darkest() {
    let best = 0;
    let L = Infinity;
    for (const d of this.press.drums) {
      if (d.visible === false) continue;
      const l = this.press.lightness(d.index);
      if (l < L) {
        L = l;
        best = d.index;
      }
    }
    return best;
  }

  /**
   * Draws every placement into the drums, replacing what they held. Skipped when nothing
   * changed: not the placements, the view, the canvas, nor the drums since.
   */
  draw() {
    const press = this.press;
    const p = this.p;
    const v = press.view;
    const rows = !this._printRows
      ? "press"
      : !this._printBlock
        ? "texture"
        : !this._printSheet
          ? "read"
          : null;
    press._runSplit =
      this._printDraws ||
      rows ||
      !this._printFold ||
      !this._printClip ||
      !this._printTable ||
      this._printProbe ||
      !this._printOwnRows ||
      !this._printFlat ||
      !this._printTableTex ||
      !this._printTableMath ||
      this._printPinFetch ||
      !this._printRunsProgram ||
      !this._printSteps ||
      this._printBands ||
      this._printRings ||
      !this._printKeys ||
      this._printInvalidate ||
      this._printDepthOnce ||
      !this._printHeld
        ? {
            ...(this._printDraws && { draws: this._printDraws }),
            ...(!this._printEdges && { edges: false }),
            ...((this._printProbe || !this._printOwnRows || !this._printSteps) && {
              probe: this._printProbe || (this._printSteps ? "pressRows" : "one"),
            }),
            ...(!this._printFlat && { flat: true }),
            ...(!this._printTableTex && { tableTex: false }),
            ...(!this._printTableMath && { tableMath: false }),
            ...(this._printPinFetch && { pinFetch: true }),
            ...(!this._printRunsProgram && { v0: true }),
            ...(this._printBands && { bands: true }),
            ...(this._printRings && { rings: true }),
            ...(!this._printKeys && { keys: false }),
            ...(this._printInvalidate && { invalidate: true }),
            ...(this._printDepthOnce && { depthOnce: true }),
            ...(!this._printHeld && { held: false }),
            ...(rows && { rows }),
            ...(!this._printFold && { fold: true }),
            ...(!this._printClip && { clip: false }),
            ...(!this._printTable && { table: false }),
          }
        : null;
    press._printTwice = !!this._printTwice;
    const darkest = this.darkest();
    const key = () =>
      JSON.stringify([
        this.version,
        this.type.version,
        v.x,
        v.y,
        v.zoom,
        p.width,
        p.height,
        press.drumDensity(),
        darkest,
        press.drums.map((/** @type {any} */ d) => d.version),
        this.inkSpread,
        this._plates,
        this._runs,
        this._runsTint,
        this._runsNumber,
        this._runsBand,
        this._runsPrint,
      ]);
    if (key() === this.lastKey) {
      this.stats.drawn = false;
      this.stats.pending = !!press._screensPending || this.pictures.pending;
      return;
    }
    // The press's inks moved: pictures whose swatches name them are separated for their new
    // drums, as for new settings (the last ready separation standing in meanwhile).
    const inks = this.inkNames();
    if (inks !== this.inksHeld) {
      this.inksHeld = inks;
      for (const pl of this.placed) pl.hold();
    }
    const r = this._plates ? this.drawPlates() : this.drawDrums(darkest);
    const pending = this.type.pending;
    // A picture still loading is pending too, but needs no draw each frame meanwhile: it calls
    // for one when it's ready. Pending too while runs' own screens compile, the press's standing in
    // (press.js).
    const loading = this.pictures.pending;
    this.settled = !pending && !loading;
    this.stats = { ...r, drawn: true, pending: pending || loading || !!press._screensPending };
    // Type still waiting for the atlas: draw again next frame.
    this.lastKey = pending ? "" : key();
    if (this.settled && this.waiting.length) {
      this.type.fontsReady.then(() => {
        for (const w of this.waiting.splice(0)) w();
      });
    }
  }

  /** The press's ink names, drum by drum. */
  inkNames() {
    return this.press.drums.map((/** @type {any} */ d) => d.inkName).join();
  }

  /** Every ink's plate in one pass; the press prints straight from the plates. */
  drawPlates() {
    const press = this.press;
    const p = this.p;
    this.drawing ??= createDrawing(/** @type {WebGL2RenderingContext} */ (p.drawingContext));
    const built = this.buildFrame();
    // Whether pass 2 draws with the runs' tint: the form preparePictures() compiles ahead.
    this._tinted = !!built.frame.tint;
    // The size of the drums' own buffers (p5 cuts a framebuffer's size down to whole pixels).
    const dd = press.drumDensity();
    const w = Math.floor(p.width * dd);
    const h = Math.floor(p.height * dd);
    const old = this.plates;
    if (
      !old ||
      old.width !== w ||
      old.height !== h ||
      old.inks !== press.drums.length ||
      old.asked !== this._outputs
    )
      this.plates = this.drawing.plates(press.drums.length, w, h, this._outputs);
    const plates = /** @type {NonNullable<Art["plates"]>} */ (this.plates);
    // Top row first, as the drums' own buffers are.
    this.drawing.draw(plates, built.frame, { flipY: true, own: this._own });
    // The print reads the cut mark, and the pinned mark once anything is pinned.
    press.cutUsed = true;
    if (built.anyPinned) press.pinnedUsed = true;
    press.setPlates(plates.textures, this._runsPrint ? built.runs : [null], {
      renderbuffer: plates.depth,
      width: plates.width,
      height: plates.height,
    });
    if (old && old !== plates) old.remove();
    return {
      batches: built.batches,
      instances: built.frame.instances.length / ROW - (built.frame.rims?.count ?? 0),
      kept: built.kept,
      runs: built.runs.length - 1,
    };
  }

  /**
   * Each drum in a pass of its own, into its own buffer.
   * @param {number} darkest
   */
  drawDrums(darkest) {
    const press = this.press;
    const p = this.p;
    // Plates from before are let go: the drums' own buffers hold the drawing from here on.
    this.freePlates();
    const k = press.pxPerUnit() / press.density();
    this.type.frame();
    const scene = buildScene(this.placed, {
      W: p.width,
      H: p.height,
      k,
      units: press.units,
      view: press.view,
      drums: press.drums.length,
      darkest,
      drumOf: (/** @type {string} */ name) =>
        press.drums.find((/** @type {any} */ d) => d.inkName === name)?.index ?? -1,
      drumDensity: press.drumDensity(),
      text: (o, t, emit, env) => this.type.emitText(o, t, emit, env),
    });
    // Drawing is in CSS px at zoom 1, pinned or not.
    const spread = Math.max(0, Number(this.inkSpread) || 0) * k;
    return this.renderer.draw(scene, { darkest, atlas: this.type.atlas, inkSpread: spread });
  }

  /** Frees the plates; the drums keep what they held. */
  freePlates() {
    if (!this.plates) return;
    this.press.dropPlates(this.plates.textures);
    this.plates.remove();
    this.plates = null;
  }

  /**
   * Sets all type again, as if a font had just loaded. Fonts the page loads (a stylesheet,
   * `FontFace`) are noticed by themselves as they finish loading; call this after anything else
   * that changes how a font measures or draws.
   */
  fontsChanged() {
    this.type.fontsChanged();
    this.settled = false;
  }

  /** Frees the GPU resources and stops listening for fonts. */
  remove() {
    this.waiting = [];
    this.type.remove();
    this.pictures.dispose();
    this.freePlates();
    this.drawing?.remove();
    this._renderer?.remove();
  }
}
