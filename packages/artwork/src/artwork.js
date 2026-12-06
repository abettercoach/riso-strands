// The package's API: place artwork on a press's sheet (or pinned to the screen), move it, and
// draw everything into the drums. Built on the press's public API (ADR-0011).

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
    /** Where it was on the canvas at the last draw (CSS px), for drawing only what changed. @type {number[] | null} */
    this.box = null;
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
    if (moved) this.art.changed(this);
  }

  /**
   * Replaces its artwork (after an edit). Like place(): parsed artwork as it is, anything else
   * parsed now (throws if it doesn't).
   * @param {any} artwork
   * @param {ParseOptions} [options]
   */
  set(artwork, options = {}) {
    this.artwork = ready(artwork, options);
    this.art.changed(this);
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
    // What changed since the last draw, so with masters on the paper only that is drawn again
    // (ADR-0014): placements moved, replaced or placed; boxes of removed ones; or everything.
    /** @type {Set<Placed>} */
    this.touched = new Set();
    /** @type {number[][]} */
    this.gone = [];
    this.full = true;
    this.lastBase = "";
    /** Stats from the last draw. */
    /** @type {{batches: number, instances: number, drawn: boolean, pending: boolean, within?: number[] | null}} */
    this.stats = { batches: 0, instances: 0, drawn: false, pending: false };
    this.renderer = createRenderer(this.p, press);
    this.type = createTypesetter(this.p, options);
    /** @type {(() => void)[]} */
    this.waiting = [];
    /** The last draw finished everything, and nothing has changed since. */
    this.settled = false;
  }

  /**
   * Resolves once the fonts are loaded and a draw has finished every piece of type on screen.
   * Keep calling draw() (each frame) meanwhile.
   * @returns {Promise<void>}
   */
  async ready() {
    await this.type.fontsReady;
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
    this.placed.push(pl);
    this.changed(pl);
    return pl;
  }

  /** @param {Placed} pl */
  unplace(pl) {
    const i = this.placed.indexOf(pl);
    if (i >= 0) this.placed.splice(i, 1);
    // What it covered is drawn again, without it.
    if (pl.box) this.gone.push(pl.box);
    this.changed(pl.box ? null : undefined);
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
    this.changed(undefined);
  }

  /**
   * @param {Placed | null} [pl] What changed: a placement (moved, replaced, placed), nothing more
   *   (null: a removal, its box noted), or anything (undefined: the next draw is a full one).
   */
  changed(pl) {
    this.version++;
    this.settled = false;
    if (pl) this.touched.add(pl);
    else if (pl === undefined) this.full = true;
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
    // With masters on the paper (ADR-0014) the drums hold a region of the paper: drawing it again
    // is needed when the region changes, or (pinned drawing sits where the screen is) the view.
    const region = press._masters ? (press.drumSpace(false, true), press._region) : null;
    const where =
      region && !this.placed.some((/** @type {any} */ pl) => pl.pinned)
        ? [region.at, region.scale, region.w, region.h]
        : [v.x, v.y, v.zoom, region && [region.at, region.scale]];
    const keyNow = () =>
      JSON.stringify([
        this.version,
        this.type.version,
        where,
        p.width,
        p.height,
        press.drumDensity(),
        darkest,
        press.drums.map((/** @type {any} */ d) => d.version),
      ]);
    const key = keyNow();
    if (key === this.lastKey) {
      this.stats.drawn = false;
      return;
    }
    const k = press.pxPerUnit() / press.density();
    // What the type shows: the artwork and the view (not the drums, which this draw changes).
    this.type.frame(
      JSON.stringify([this.version, this.type.version, where, p.width, p.height, press.drumDensity()]),
    );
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
      drumDensity: press.drumDensity(),
      // Drum pixels per drawing unit, for setting type sharp enough for the drums.
      // The region in drawing px: sheet pixels at zoom 1, from the canvas's center.
      area: region
        ? [
            region.at[0] - p.width / 2,
            region.at[1] - p.height / 2,
            region.at[0] - p.width / 2 + region.w / region.scale,
            region.at[1] - p.height / 2 + region.h / region.scale,
          ]
        : undefined,
      devicePx: region
        ? (/** @type {boolean} */ pinned) => {
            const sp = press.drumSpace(pinned);
            return sp.Z * sp.d;
          }
        : undefined,
      text: (o, t, emit, env) => this.type.emitText(o, t, emit, env),
    });
    // With masters on the paper, when only some placements changed (and nothing else: the region
    // or view, type, the darkest ink, other drawing), draw only where they were and are now.
    const base = () =>
      JSON.stringify([
        this.type.version,
        where,
        p.width,
        p.height,
        press.drumDensity(),
        darkest,
        press.drums.map((/** @type {any} */ d) => d.version),
      ]);
    const boxes = this.placed.map(() => /** @type {number[] | null} */ (null));
    for (const it of scene.items) {
      const b = boxes[it.pl];
      const n = it.box;
      boxes[it.pl] = b
        ? [Math.min(b[0], n[0]), Math.min(b[1], n[1]), Math.max(b[2], n[2]), Math.max(b[3], n[3])]
        : [...n];
    }
    /** @type {number[] | null} */
    let within = null;
    if (press._masters && !this.full && this.lastKey !== "" && this.lastBase === base()) {
      let d = /** @type {number[] | null} */ (null);
      const add = (/** @type {number[] | null} */ b) => {
        if (b)
          d = d
            ? [Math.min(d[0], b[0]), Math.min(d[1], b[1]), Math.max(d[2], b[2]), Math.max(d[3], b[3])]
            : [...b];
      };
      for (const b of this.gone) add(b);
      this.placed.forEach((pl, i) => {
        if (this.touched.has(pl)) {
          add(pl.box);
          add(boxes[i]);
        }
      });
      // Canvas px σ to drum px: drawing P = σ / zoom + view − W/2, then s = P·Z + C.
      const { Z, C } = press.drumSpace(false);
      const D = /** @type {number[] | null} */ (d);
      within = D
        ? [0, 1, 2, 3].map((j) => {
            const xy = j % 2;
            const P = D[j] / v.zoom + (xy ? v.y : v.x) * k - (xy ? p.height : p.width) / 2;
            const sv = P * Z + C[xy];
            return j < 2 ? Math.floor(sv) - 1 : Math.ceil(sv) + 1;
          })
        : [0, 0, 0, 0];
    }
    const from = JSON.stringify(press.drums.map((/** @type {any} */ d) => d.version));
    const r = this.renderer.draw(scene, { darkest, atlas: this.type.atlas, within });
    const to = JSON.stringify(press.drums.map((/** @type {any} */ d) => d.version));
    if (press._masters) {
      // Tell the print which rectangle changed, so it makes the masters again only there.
      const prev = press.state.damage;
      if (!within) press.state.damage = null;
      else if (prev && prev.to === from) {
        const a = prev.rect;
        press.state.damage = {
          rect: [
            Math.min(a[0], within[0]),
            Math.min(a[1], within[1]),
            Math.max(a[2], within[2]),
            Math.max(a[3], within[3]),
          ],
          from: prev.from,
          to,
        };
      } else press.state.damage = { rect: within, from, to };
    }
    this.placed.forEach((pl, i) => {
      pl.box = boxes[i];
    });
    this.touched.clear();
    this.gone = [];
    this.full = false;
    this.lastBase = base();
    const pending = this.type.pending;
    this.settled = !pending;
    this.stats = { ...r, drawn: true, pending, within };
    // Type still waiting for the atlas: draw again next frame.
    this.lastKey = pending ? "" : keyNow();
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
    this.settled = false;
  }

  /** Frees the GPU resources and stops listening for fonts. */
  remove() {
    this.waiting = [];
    this.type.remove();
    this.renderer.remove();
  }
}
