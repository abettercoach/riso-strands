// The package's API: place artwork on a press's sheet (or pinned to the screen), move it, and
// draw everything into the drums. Built on the press's public API (ADR-0011).

import { createRenderer } from "./render.js";
import { buildScene } from "./scene.js";
import { parse } from "./schema.js";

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
  }

  /**
   * Moves, scales or turns it.
   * @param {PlaceOptions} options
   */
  move(options) {
    for (const k of /** @type {const} */ (["x", "y", "scale", "rotate", "pinned", "frame"])) {
      if (options[k] !== undefined) /** @type {any} */ (this)[k] = options[k];
    }
    this.art.changed();
  }

  /** Replaces its artwork (after an edit). @param {any} artwork */
  set(artwork) {
    this.artwork = artwork;
    this.art.changed();
  }

  /** Takes it off the press. */
  remove() {
    this.art.unplace(this);
  }
}

export class Art {
  /**
   * @param {any} press A riso.strands press.
   * @param {{defaultFont?: string}} [options]
   */
  constructor(press, options = {}) {
    this.press = press;
    this.p = press.p;
    this.defaultFont = options.defaultFont ?? "sans-serif";
    /** @type {Placed[]} */
    this.placed = [];
    this.version = 0;
    this.lastKey = "";
    /** Stats from the last draw. */
    this.stats = { batches: 0, instances: 0, drawn: false };
    this.renderer = createRenderer(this.p, press);
  }

  /**
   * Places artwork (parsed, or anything `parse()` accepts) on the press. Throws if it doesn't
   * parse; parse untrusted artwork yourself with `{ untrusted: true }` first.
   * @param {any} artwork
   * @param {PlaceOptions} [options]
   */
  place(artwork, options = {}) {
    let a = artwork;
    if (!(a && a.schema === "riso-artwork" && Array.isArray(a.items) && a.__parsed)) {
      const r = parse(artwork);
      if (!r.artwork)
        throw new Error(`riso.artwork: ${r.errors.map((e) => `${e.path}: ${e.message}`).join("; ")}`);
      a = r.artwork;
      Object.defineProperty(a, "__parsed", { value: true });
    }
    const pl = new Placed(this, a, options);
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
    this.placed = [...list.filter((p) => this.placed.includes(p)), ...rest];
    this.changed();
  }

  changed() {
    this.version++;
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
      v.x,
      v.y,
      v.zoom,
      p.width,
      p.height,
      press.drumDensity(),
      darkest,
      press.drums.map((/** @type {any} */ d) => d.version),
    ]);
    if (key === this.lastKey) {
      this.stats.drawn = false;
      return;
    }
    const k = press.pxPerUnit() / press.density();
    const scene = buildScene(this.placed, {
      W: p.width,
      H: p.height,
      k,
      units: press.units,
      view: v,
      drums: press.drums.length,
      darkest,
      drumOf: (/** @type {string} */ name) =>
        press.drums.find((/** @type {any} */ d) => d.inkName === name)?.index ?? -1,
    });
    const r = this.renderer.draw(scene, { darkest });
    this.stats = { ...r, drawn: true };
    this.lastKey = JSON.stringify([
      this.version,
      v.x,
      v.y,
      v.zoom,
      p.width,
      p.height,
      press.drumDensity(),
      darkest,
      press.drums.map((/** @type {any} */ d) => d.version),
    ]);
  }

  /** Frees the GPU resources. */
  remove() {
    this.renderer.remove();
  }
}
