// The pictures of placed artwork (images draft): each loaded once (loadImage, off the frame) and
// separated on the artwork's GL context once per set of settings, when it loads or when artwork
// asking for new settings is placed; never in a frame. Held by placements: the same picture placed
// twice with the same settings is one bitmap and one separation; what nothing holds any more is
// let go.

import { createSeparation } from "drumroll/separate";
import { loadImage } from "./image.js";
import { DEFAULTS } from "./schema.js";

/**
 * @typedef {object} Separated One picture separated with one set of settings.
 * @property {number} id
 * @property {any} settings
 * @property {ReturnType<typeof createSeparation> | null} sep
 * @property {number} refs
 *
 * @typedef {object} Picture
 * @property {"loading" | "ready" | "failed"} state
 * @property {ImageBitmap | null} bitmap
 * @property {Map<string, Separated>} seps By settingsKey().
 * @property {number} refs
 * @property {string} [error]
 *
 * @typedef {{picture: Picture, separated: Separated}[]} Held What a placement holds.
 */

/** The settings a separation depends on (the ink is the draw's, not the separation's). */
const settingsKey = (/** @type {any} */ s) => {
  const d = DEFAULTS.separation;
  return `${s.style}|${s.density ?? d.density}|${s.brightness ?? d.brightness}|${s.contrast ?? d.contrast}|${!!(s.invert ?? d.invert)}`;
};

/**
 * @param {WebGL2RenderingContext} gl
 * @param {() => void} changed Called when a picture is ready to draw (or failed).
 */
export function createPictures(gl, changed) {
  /** By src. @type {Map<string, Picture>} */
  const pictures = new Map();
  /** The settings key of a parsed separation object. @type {WeakMap<object, string>} */
  const keys = new WeakMap();
  let serial = 0;
  let gen = 0;

  const keyOf = (/** @type {any} */ s) => {
    let k = keys.get(s);
    if (k === undefined) {
      k = settingsKey(s);
      keys.set(s, k);
    }
    return k;
  };

  /** @param {Picture} pic @param {Separated} sd */
  function separate(pic, sd) {
    if (sd.sep || !pic.bitmap) return;
    const s = sd.settings;
    const d = DEFAULTS.separation;
    sd.sep = createSeparation(gl);
    sd.sep.update(
      pic.bitmap,
      {
        style: s.style,
        inks: [0],
        density: s.density ?? d.density,
        brightness: s.brightness ?? d.brightness,
        contrast: s.contrast ?? d.contrast,
        invert: s.invert ?? d.invert,
      },
      { inks: 1 },
    );
  }

  /** Every image object in a list, nested ones too. @param {any[]} items @param {any[]} out */
  function images(items, out = []) {
    for (const o of items ?? []) {
      if (o?.type === "image") out.push(o);
      else if (o?.type === "group" || o?.type === "frame") images(o.items, out);
    }
    return out;
  }

  /**
   * Holds the pictures an artwork's image objects place: loads those not loaded, separates with
   * settings not seen yet.
   * @param {any} artwork Parsed.
   * @param {any} [limits] For loading (the artwork's own were checked when it was parsed).
   * @returns {Held}
   */
  function hold(artwork, limits) {
    /** @type {Held} */
    const held = [];
    for (const o of images(artwork.items)) {
      const src = artwork.images?.[o.image]?.src;
      if (typeof src !== "string" || !o.separation) continue;
      let pic = pictures.get(src);
      if (!pic) {
        const p = /** @type {Picture} */ ({ state: "loading", bitmap: null, seps: new Map(), refs: 0 });
        pic = p;
        pictures.set(src, p);
        loadImage(src, limits).then(
          (r) => {
            if (pictures.get(src) !== p) {
              r.bitmap.close();
              return;
            }
            p.bitmap = r.bitmap;
            p.state = "ready";
            for (const sd of p.seps.values()) separate(p, sd);
            gen++;
            changed();
          },
          (e) => {
            p.state = "failed";
            p.error = String(e?.message ?? e);
            if (pictures.get(src) === p) changed();
          },
        );
      }
      const key = keyOf(o.separation);
      let sd = pic.seps.get(key);
      if (!sd) {
        sd = { id: ++serial, settings: o.separation, sep: null, refs: 0 };
        pic.seps.set(key, sd);
        separate(pic, sd);
      }
      pic.refs++;
      sd.refs++;
      held.push({ picture: pic, separated: sd });
    }
    return held;
  }

  /** Lets go of what hold() held; what nothing holds is freed. @param {Held} held */
  function release(held) {
    for (const { picture: pic, separated: sd } of held) {
      if (--sd.refs === 0) {
        sd.sep?.dispose();
        for (const [k, v] of pic.seps) if (v === sd) pic.seps.delete(k);
      }
      if (--pic.refs === 0) {
        pic.bitmap?.close();
        for (const [src, p] of pictures) if (p === pic) pictures.delete(src);
      }
    }
  }

  /**
   * An image object's separation, if it's ready to draw: its texture, size and an id that is the
   * same for the same picture and settings.
   * @param {any} o
   * @param {any} artwork
   * @returns {{id: number, texture: WebGLTexture, width: number, height: number} | null}
   */
  function lookup(o, artwork) {
    const pic = pictures.get(artwork.images?.[o.image]?.src);
    if (pic?.state !== "ready" || !o.separation) return null;
    const sd = pic.seps.get(keyOf(o.separation));
    const sep = sd?.sep;
    if (!sd || !sep?.texture) return null;
    return { id: sd.id, texture: sep.texture, width: sep.width, height: sep.height };
  }

  return {
    hold,
    release,
    lookup,
    /** Bumped when a picture becomes ready: rows kept from before it was drawn no longer hold. */
    get gen() {
      return gen;
    },
    /** A picture held is still loading. */
    get pending() {
      for (const p of pictures.values()) if (p.state === "loading") return true;
      return false;
    },
    /** How many pictures and separations are held (for tests). */
    count() {
      let separations = 0;
      for (const p of pictures.values()) separations += p.seps.size;
      return { pictures: pictures.size, separations };
    },
    /** Pictures that failed to load, by src: why. */
    errors() {
      /** @type {Record<string, string>} */
      const out = {};
      for (const [src, p] of pictures) if (p.state === "failed") out[src] = /** @type {string} */ (p.error);
      return out;
    },
    dispose() {
      for (const p of pictures.values()) {
        p.bitmap?.close();
        for (const sd of p.seps.values()) sd.sep?.dispose();
      }
      pictures.clear();
    },
  };
}
