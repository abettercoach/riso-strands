// The package's API: place artwork on a press's sheet (or pinned to the screen), move it, and
// draw everything into the drums. Built on the press's public API (ADR-0011).

import { createBoard } from "./board.js";
import { boundsOf, hitTest, inside, placementFrame } from "./hit.js";
import { createRenderer } from "./render.js";
import { buildScene } from "./scene.js";
import { PARSED, parse } from "./schema.js";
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
 * @property {Run} [run] Printed as its own run (side line, #173, #175).
 */

/**
 * @typedef {object} Run
 * @property {number} [tint] 0–1: every ink amount multiplied, as printing it with less ink (a
 *   fade; never opacity: the paper stays). Default 1. On the board, changing it makes nothing new.
 * @property {string[]} [inks] Printed in its own inks: `inks[i]` on drum i, by name (the press's
 *   where it names none). The same separations, printed in these inks: changing them makes nothing
 *   new. Where it meets other placements, a pixel is printed in the inks of the top one covering
 *   at least half of it. With the board only, for now.
 * @property {{offset?: number[], rotation?: number}[]} [registration] Its own registration, as
 *   separate prints have: per drum, how far its ink sits off (`offset`, [x, y] in the press's
 *   units) and turned (`rotation`, degrees, about the placement's corner), the press's drum's where
 *   it names none. Its ink stays on its own paper. Changing it makes nothing new. Board only, for now.
 * @property {{kind?: string, lpi?: number, angle?: number}[]} [screens] Its own screens, per drum:
 *   the kind (as the press's `screens`: "dot", "line", "elliptical", …), ruling (`lpi`) and angle
 *   (degrees), the press's where it names none. Each kind combination in use is a print variant,
 *   compiled when it first appears. Changing them makes nothing new. Board only, for now.
 * @property {string | number[]} [paper] Printed on its own paper: a name from `riso.papers`, or
 *   [r, g, b] 0–255, as the press takes; the press's if none. Where it shows (its paper, knockouts, between dots) and
 *   under its inks (their overprints are measured on it). Changing it makes nothing new. Board only.
 * @property {boolean} [ownSheet] Printed on its own sheet: the screens sit on it, so its dots move,
 *   turn and scale with it (dragged, turned or zoomed), as a card printed on its own would. With
 *   the board only, for now. Default false: the press's screens.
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
   * @param {PlaceOptions} options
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
    if (options.run)
      for (const [k, v] of Object.entries(options.run))
        if (JSON.stringify(/** @type {any} */ (this.run)[k]) !== JSON.stringify(v)) {
          /** @type {any} */ (this.run)[k] = v;
          moved = true;
        }
    // Moving to where it is changes nothing, so the next draw can be skipped.
    if (moved) this.art.changed();
  }

  /**
   * Replaces its artwork (after an edit). Like place(): parsed artwork as it is, anything else
   * parsed now (throws if it doesn't).
   * @param {any} artwork
   * @param {ParseOptions} [options]
   */
  set(artwork, options = {}) {
    this.artwork = ready(artwork, options);
    this.art.type.prepare(this.artwork);
    this.art.changed();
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
 * @property {boolean | {budgetMB?: number, makeMs?: number}} [board] Side line (#173): keep each
 *   placement as separations and composite them every frame, instead of drawing every shape every
 *   frame. `budgetMB` (default 256) bounds what's kept; `makeMs` (default 8) what's made a frame.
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
    /** @type {Record<string, any> & {drawn: boolean, pending: boolean}} */
    this.stats = { batches: 0, instances: 0, drawn: false, pending: false };
    this.renderer = createRenderer(this.p, press);
    /** How far ink spreads past the edge of type, in the press's units (0 or more). */
    this.inkSpread = options.inkSpread ?? 0;
    this.type = createTypesetter(this.p, options);
    this.type.watch(() => this.placed.map((pl) => pl.artwork));
    /** @type {(() => void)[]} */
    this.waiting = [];
    /** The last draw finished everything, and nothing has changed since. */
    this.settled = false;
    /**
     * The board (side line, #173): placements kept as separations and composited each frame,
     * instead of every shape drawn every frame. `board: true` or `{ budgetMB, makeMs }`.
     */
    this.board = options.board ? createBoard(this, options.board === true ? {} : options.board) : null;
  }

  /**
   * Draws placements into the drums as they are (every shape, every drum): the whole frame, or one
   * placement into scratch drums for the board (`transparent`: the marks' alpha keeps coverage).
   * @param {Placed[] | any[]} list
   * @param {{transparent?: boolean}} [o]
   */
  render(list, o = {}) {
    const press = this.press;
    const p = this.p;
    const v = press.view;
    const darkest = this.darkest();
    const k = press.pxPerUnit() / press.density();
    const scene = buildScene(list, {
      W: p.width,
      H: p.height,
      k,
      units: press.units,
      view: v,
      drums: press.drums.length,
      darkest,
      drumOf: (/** @type {string} */ name) =>
        press.drums.find((/** @type {any} */ d) => d.inkName === name)?.index ?? -1,
      drumDensity: press.drumDensity(),
      text: (ob, t, emit, env) => this.type.emitText(ob, t, emit, env),
    });
    // Drawing is in CSS px at zoom 1, pinned or not.
    const spread = Math.max(0, Number(this.inkSpread) || 0) * k;
    return this.renderer.draw(scene, {
      darkest,
      atlas: this.type.atlas,
      inkSpread: spread,
      transparent: !!o.transparent,
    });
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
    this.changed();
    return pl;
  }

  /** @param {Placed} pl */
  unplace(pl) {
    const i = this.placed.indexOf(pl);
    if (i >= 0) this.placed.splice(i, 1);
    this.changed();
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
    this.changed();
  }

  changed() {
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
    const key = JSON.stringify([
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
    ]);
    if (key === this.lastKey) {
      this.stats.drawn = false;
      return;
    }
    this.type.frame();
    const r = this.board ? this.board.draw(this.placed) : this.render(this.placed);
    const pending = this.type.pending || (this.board?.pending ?? false);
    this.settled = !pending;
    this.stats = { ...r, drawn: true, pending };
    // Type still waiting for the atlas: draw again next frame.
    this.lastKey = pending
      ? ""
      : JSON.stringify([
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
        ]);
    if (!pending && this.waiting.length) {
      this.type.fontsReady.then(() => {
        for (const w of this.waiting.splice(0)) w();
      });
    }
  }

  /**
   * Sets all type again, as if a font had just loaded. Fonts the page loads (a stylesheet,
   * `FontFace`) are noticed by themselves as they finish loading; call this after anything else
   * that changes how a font measures or draws.
   */
  fontsChanged() {
    this.type.fontsChanged();
    this.board?.clear();
    this.settled = false;
  }

  /** Frees the GPU resources and stops listening for fonts. */
  remove() {
    this.waiting = [];
    this.type.remove();
    this.board?.remove();
    this.renderer.remove();
  }
}
