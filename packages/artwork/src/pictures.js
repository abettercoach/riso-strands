// The pictures of placed artwork (images draft): each loaded (loadImage, off the frame, two at a
// time) and separated on the artwork's GL context once per set of settings, uploaded once for all
// of them; never in a frame. The decoded picture isn't kept: what stays is its separations, and
// new settings load it again from its src. Held by placements: the same picture placed twice with
// the same settings is one separation; what nothing holds any more is let go.

import { createSeparation, uploadPicture } from "drumroll/separate";
import { loadImage } from "./image.js";
import { DEFAULTS, LIMITS, separationKey } from "./schema.js";

/** Pictures loading at once. */
const LOADS = 2;

/**
 * @typedef {object} Separated One picture separated with one set of settings.
 * @property {number} id
 * @property {any} settings
 * @property {ReturnType<typeof createSeparation> | null} sep Null until it's made.
 * @property {number} refs
 *
 * @typedef {object} Picture
 * @property {string} src
 * @property {[number, number] | undefined} size As the artwork that first placed it declares.
 * @property {any} limits
 * @property {{pixels: number} | null} budget Its artwork's pixels of pictures left, for its first load.
 * @property {Map<string, Separated>} seps By separationKey().
 * @property {number} refs
 * @property {boolean} loading Queued or loading.
 * @property {string | null} error Why it can't be drawn.
 *
 * @typedef {{picture: Picture, separated: Separated}[]} Held What a placement holds.
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @param {() => void} changed Called when a picture is ready to draw (or failed).
 * @param {() => void} [prepare] Called when a picture becomes ready, before `changed`: to compile
 *   what drawing it needs off the frame.
 */
export function createPictures(gl, changed, prepare = () => {}) {
  /** By src. @type {Map<string, Picture>} */
  const pictures = new Map();
  /** @type {Picture[]} */
  const queue = [];
  let running = 0;
  let serial = 0;
  let gen = 0;

  /** What a picture still has to make: settings not separated. @param {Picture} pic */
  const missing = (pic) => [...pic.seps.values()].filter((sd) => !sd.sep);

  /** Queues a load if the picture has settings to separate. @param {Picture} pic */
  function want(pic) {
    if (pic.loading || pic.error || !missing(pic).length) return;
    pic.loading = true;
    queue.push(pic);
    pump();
  }

  function pump() {
    while (running < LOADS && queue.length) {
      const pic = /** @type {Picture} */ (queue.shift());
      if (pictures.get(pic.src) !== pic) {
        pic.loading = false;
        continue;
      }
      running++;
      load(pic).finally(() => {
        running--;
        pump();
      });
    }
  }

  /** @param {unknown} e */
  const why = (e) => String(/** @type {any} */ (e)?.message ?? e);

  /** Loads a picture and makes the separations it's missing. Never rejects. @param {Picture} pic */
  async function load(pic) {
    /** @type {ImageBitmap} */
    let bitmap;
    try {
      ({ bitmap } = await loadImage(pic.src, pic.limits, {
        size: pic.size,
        budget: pic.budget ?? undefined,
      }));
    } catch (e) {
      pic.loading = false;
      if (pictures.get(pic.src) !== pic) return;
      pic.error = why(e);
      changed();
      return;
    }
    pic.loading = false;
    // (Its pixels counted once against its artwork's; loading it again for new settings doesn't.)
    pic.budget = null;
    let made = false;
    try {
      if (pictures.get(pic.src) !== pic) return;
      if (gl.isContextLost()) throw new Error("riso-strands-artwork: the GL context is lost");
      const up = uploadPicture(gl, bitmap);
      try {
        for (const sd of missing(pic)) {
          const sep = createSeparation(gl);
          try {
            sep.update(up, settingsOf(sd.settings), { inks: 1 });
          } catch (e) {
            sep.dispose();
            throw e;
          }
          sd.sep = sep;
          made = true;
        }
      } finally {
        gl.deleteTexture(up.texture);
      }
    } catch (e) {
      pic.error = why(e);
    } finally {
      bitmap.close();
    }
    if (pictures.get(pic.src) !== pic) return;
    if (made) {
      try {
        prepare();
      } catch {
        // Then the first frame that draws it compiles it.
      }
      gen++;
    }
    changed();
  }

  /** @param {any} s */
  function settingsOf(s) {
    const d = DEFAULTS.separation;
    return {
      style: s.style,
      inks: [0],
      density: s.density ?? d.density,
      brightness: s.brightness ?? d.brightness,
      contrast: s.contrast ?? d.contrast,
      invert: s.invert ?? d.invert,
    };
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
   * Holds the pictures an artwork's image objects place, as they are now: loads those with
   * settings not separated yet.
   * @param {any} artwork Parsed.
   * @param {any} [limits] For loading (the artwork's own were checked when it was parsed).
   * @returns {Held}
   */
  function hold(artwork, limits) {
    /** @type {Held} */
    const held = [];
    /** Shared by the pictures this artwork loads first. */
    const budget = { pixels: { ...LIMITS, ...limits }.imagePixelsTotal };
    for (const o of images(artwork.items)) {
      const im = Object.hasOwn(artwork.images ?? {}, o.image) ? artwork.images[o.image] : null;
      const src = im?.src;
      if (typeof src !== "string" || !o.separation) continue;
      let pic = pictures.get(src);
      if (!pic) {
        pic = {
          src,
          size: Number.isInteger(im.width) && Number.isInteger(im.height) ? [im.width, im.height] : undefined,
          limits,
          budget,
          seps: new Map(),
          refs: 0,
          loading: false,
          error: null,
        };
        pictures.set(src, pic);
      }
      const key = separationKey(o.separation);
      let sd = pic.seps.get(key);
      if (!sd) {
        sd = { id: ++serial, settings: { ...o.separation }, sep: null, refs: 0 };
        pic.seps.set(key, sd);
      }
      pic.refs++;
      sd.refs++;
      held.push({ picture: pic, separated: sd });
      want(pic);
    }
    return held;
  }

  /** Lets go of what hold() held; what nothing holds is freed. @param {Held} held */
  function release(held) {
    for (const { picture: pic, separated: sd } of held) {
      if (--sd.refs === 0) {
        sd.sep?.dispose();
        sd.sep = null;
        for (const [k, v] of pic.seps) if (v === sd) pic.seps.delete(k);
      }
      if (--pic.refs === 0 && pictures.get(pic.src) === pic) pictures.delete(pic.src);
    }
  }

  /**
   * An image object's separation, if it's ready to draw: its texture, size and an id that is the
   * same for the same picture and settings.
   * Until it's ready, the placement's last ready separation of the same picture stands in, if it
   * keeps one (`standby`, by src).
   * @param {any} o
   * @param {any} artwork
   * @param {Map<string, Held[number]>} [standby]
   * @returns {{id: number, texture: WebGLTexture, width: number, height: number} | null}
   */
  function lookup(o, artwork, standby) {
    if (!o.separation || !Object.hasOwn(artwork.images ?? {}, o.image)) return null;
    const src = artwork.images[o.image]?.src;
    const pic = pictures.get(src);
    if (!pic || pic.error) return null;
    let sd = pic.seps.get(separationKey(o.separation));
    if (!sd?.sep?.texture) sd = standby?.get(src)?.separated;
    const sep = sd?.sep;
    if (!sd || !sep?.texture) return null;
    return { id: sd.id, texture: sep.texture, width: sep.width, height: sep.height };
  }

  // A context lost and restored takes every separation with it: each picture is loaded and
  // separated again.
  const canvas = /** @type {any} */ (gl.canvas);
  const restored = () => {
    for (const pic of pictures.values()) {
      for (const sd of pic.seps.values()) {
        sd.sep?.dispose();
        sd.sep = null;
      }
      pic.error = null;
      want(pic);
    }
    gen++;
    changed();
  };
  canvas?.addEventListener?.("webglcontextrestored", restored);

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
      for (const p of pictures.values()) if (p.loading) return true;
      return false;
    },
    /** How many pictures and separations are held, and how many are loading (for tests). */
    count() {
      let separations = 0;
      for (const p of pictures.values()) separations += p.seps.size;
      return { pictures: pictures.size, separations };
    },
    /** Pictures that can't be drawn, by src: why. */
    errors() {
      /** @type {Record<string, string>} */
      const out = {};
      for (const [src, p] of pictures) if (p.error) out[src] = p.error;
      return out;
    },
    dispose() {
      for (const p of pictures.values()) for (const sd of p.seps.values()) sd.sep?.dispose();
      pictures.clear();
      queue.length = 0;
      canvas?.removeEventListener?.("webglcontextrestored", restored);
    },
  };
}
