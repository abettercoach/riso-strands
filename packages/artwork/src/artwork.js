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
   * Moves, scales or turns it.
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
    // Moving to where it is changes nothing, so the next draw can be skipped.
    if (moved) {
      this.rev++;
      this.art.moved();
    }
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
    this.press = press;
    this.p = press.p;
    /** @type {Placed[]} */
    this.placed = [];
    this.version = 0;
    this.lastKey = "";
    /** Stats from the last draw. */
    this.stats = { batches: 0, instances: 0, drawn: false, pending: false };
    const gl = /** @type {WebGL2RenderingContext} */ (this.p.drawingContext);
    /**
     * Draw every ink's plate in one pass (the drumroll ADR). Off where the GPU has too few draw
     * buffers for an ink each and the marks: each drum is then drawn in a pass of its own, into
     * its own buffer, as before. An internal switch, for tests and A/Bs.
     */
    this._plates = gl.getParameter(gl.MAX_DRAW_BUFFERS) > press.drums.length;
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
      gl,
      () => {
        for (const pl of this.placed) pl.settle();
        this.moved();
      },
      (form) => this.preparePictures(form),
      (name) => this.press.drums.find((/** @type {any} */ d) => d.inkName === name)?.index ?? -1,
      () => this.press.drums.length,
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
    this.drawing.prepare(this.press.drums.length, { own: this._own, image: form });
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
        // (A drum's ink changing doesn't draw into it: named inks move.)
        this.inkNames(),
        this.inkSpread,
        this._plates,
      ]);
    if (key() === this.lastKey) {
      this.stats.drawn = false;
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
    // for one when it's ready.
    const loading = this.pictures.pending;
    this.settled = !pending && !loading;
    this.stats = { ...r, drawn: true, pending: pending || loading };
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
    // The size of the drums' own buffers (p5 cuts a framebuffer's size down to whole pixels).
    const dd = press.drumDensity();
    const w = Math.floor(p.width * dd);
    const h = Math.floor(p.height * dd);
    const old = this.plates;
    if (!old || old.width !== w || old.height !== h || old.inks !== press.drums.length)
      this.plates = this.drawing.plates(press.drums.length, w, h);
    const plates = /** @type {NonNullable<Art["plates"]>} */ (this.plates);
    // Top row first, as the drums' own buffers are.
    this.drawing.draw(plates, built.frame, { flipY: true, own: this._own });
    // The print reads the cut mark, and the pinned mark once anything is pinned.
    press.cutUsed = true;
    if (built.anyPinned) press.pinnedUsed = true;
    press.setPlates(plates.textures);
    if (old && old !== plates) old.remove();
    return { batches: built.batches, instances: built.frame.instances.length / ROW, kept: built.kept };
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
