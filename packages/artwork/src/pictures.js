// The pictures of placed artwork (images draft): each loaded (loadImage, off the frame, two at a
// time) and separated on the artwork's GL context once per set of settings, uploaded once for all
// of them; never in a frame. The decoded picture isn't kept: what stays is its separations, and
// new settings load it again from its src. Held by placements: the same picture placed twice with
// the same settings is one separation; what nothing holds any more is let go.

import { createSeparation, uploadPicture } from "drumroll/separate";
import { loadImage } from "./image.js";
import { DEFAULTS, densityOf, LIMITS, separationKey, shrunk } from "./schema.js";

/** Pictures loading at once. */
const LOADS = 2;

/**
 * A separation's settings as drumroll takes them, worked out from an image object's and its
 * artwork's swatches.
 * @typedef {object} Wanted
 * @property {string} key Equal for equal separations.
 * @property {any} settings drumroll's SeparationSettings.
 * @property {number} inkCount The inks its textures hold: 1 for style "ink" (the draw's swatch
 *   gives the ink), else up to the highest drum it touches.
 * @property {number[] | null} drums Several inks: the drums it touches (null for style "ink").
 * @property {(string | null)[]} [names] Several inks: the ink each drum was reached by, by name
 *   (null where only by number), when it was worked out.
 * @property {string} [swatch] Style "ink": the swatch that gives its ink (not part of the key:
 *   the same picture and settings in another swatch is the same separation).
 *
 * @typedef {object} Separated One picture separated with one set of settings.
 * @property {number} id
 * @property {any} settings drumroll's.
 * @property {number} inkCount
 * @property {number[] | null} drums
 * @property {(string | null)[]} [names]
 * @property {ReturnType<typeof createSeparation> | null} sep Null until it's made.
 * @property {string | null} error Why it couldn't be made (with these settings: the picture may
 *   still be separated with others).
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
 * @property {string | null} error Why it can't be loaded or decoded (then no settings draw it).
 *
 * @typedef {{picture: Picture, separated: Separated, object: any, swatch?: string}[]} Held What a
 *   placement holds: for each image object, its picture and separation (with style "ink", the
 *   swatch it was held for).
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @param {() => void} changed Called when a picture is ready to draw (or failed).
 * @param {(form: true | 1 | 2) => void} [prepare] Called when a picture becomes ready, before
 *   `changed`, for each form of pass 2 it needs (true: one ink; 1 or 2: several inks, in that many
 *   textures): to compile it off the frame.
 * @param {(name: string) => number} [drumOf] A swatch's ink named rather than numbered: its drum,
 *   or -1.
 * @param {() => number} [drumCount] The press's drums: a drum past them is drawn by nothing, and
 *   isn't separated.
 * @param {(drum: number) => string | undefined} [inkAt] The name of the ink on a drum now.
 */
export function createPictures(
  gl,
  changed,
  prepare = () => {},
  drumOf = () => -1,
  drumCount = () => 6,
  inkAt = () => undefined,
) {
  /** By src. @type {Map<string, Picture>} */
  const pictures = new Map();
  /** Pictures an artwork placed past its separation limits, by src: why. @type {Map<string, string>} */
  const refused = new Map();
  /** @type {Picture[]} */
  const queue = [];
  let running = 0;
  let serial = 0;
  let gen = 0;

  /**
   * The one place a separation's textures are deleted. Rows a frame keeps refer to textures, and
   * gen is in what kept rows depend on (frame.js): bumping it here means no row, kept or new, can
   * refer to a texture once it's deleted, whatever path let it go.
   * @param {Separated} sd
   */
  function drop(sd) {
    if (!sd.sep) return;
    sd.sep.dispose();
    sd.sep = null;
    gen++;
  }

  /** What a picture still has to make: settings not separated (nor failed). @param {Picture} pic */
  const missing = (pic) => [...pic.seps.values()].filter((sd) => !sd.sep && !sd.error);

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
    /** The forms of pass 2 what it made needs. @type {Set<true | 1 | 2>} */
    const made = new Set();
    try {
      if (pictures.get(pic.src) !== pic) return;
      if (gl.isContextLost()) throw new Error("riso-strands-artwork: the GL context is lost");
      const up = uploadPicture(gl, bitmap);
      try {
        // A separation that fails fails for its settings: the picture's others are still made.
        for (const sd of missing(pic)) {
          const sep = createSeparation(gl);
          try {
            sep.update(up, sd.settings, { inks: sd.inkCount });
          } catch (e) {
            sep.dispose();
            sd.error = why(e);
            continue;
          }
          sd.sep = sep;
          made.add(sd.drums ? /** @type {1 | 2} */ (sep.textures.length) : true);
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
    if (made.size) {
      for (const form of made)
        try {
          prepare(form);
        } catch {
          // Then the first frame that draws it compiles it.
        }
      gen++;
    }
    changed();
  }

  /**
   * What an image object's separation is, as drumroll takes it. Style "ink" is separated into one
   * amount, the draw's swatch giving the ink; the others into an amount for each drum they touch,
   * each swatch's amounts (a gradient's highest) × its density folded in. Null if it can't be
   * separated (no ink it names is on the press).
   * @param {any} s The object's separation. @param {Record<string, any>} [swatches]
   * @returns {Wanted | null}
   */
  function wanted(s, swatches = {}) {
    const d = DEFAULTS.separation;
    const tones = {
      brightness: s.brightness ?? d.brightness,
      contrast: s.contrast ?? d.contrast,
      invert: s.invert ?? d.invert,
    };
    const density = (/** @type {string} */ id) => densityOf(s, id);
    const drums = drumCount();
    if (s.style === "ink") {
      const settings = { style: "ink", inks: [0], density: density(s.inks?.[0]), ...tones };
      return {
        key: separationKey(s),
        settings,
        inkCount: 1,
        drums: null,
        swatch: s.inks?.[0],
      };
    }
    let top = 0;
    /** @type {(string | null)[]} */
    const names = [];
    /** A swatch's amounts by drum, × its density; null for none. @param {string | null | undefined} id */
    const amounts = (id) => {
      if (typeof id !== "string" || !Object.hasOwn(swatches, id)) return null;
      /** @type {Record<number, number>} */
      const out = {};
      for (const [k, v] of Object.entries(swatches[id]?.inks ?? {})) {
        const drum = /^\d+$/.test(k) ? Number(k) : drumOf(k);
        if (!(drum >= 0 && drum < drums)) continue;
        const a = typeof v === "number" ? v : Math.max(v.from, v.to);
        if (!(a > 0)) continue;
        out[drum] = Math.min(2, a * density(id));
        if (!/^\d+$/.test(k)) names[drum] = k;
        else names[drum] ??= null;
        top = Math.max(top, drum + 1);
      }
      return Object.keys(out).length ? out : null;
    };
    /** @type {any} */
    let settings;
    if (s.style === "posterize")
      settings = {
        style: "posterize",
        bands: s.bands.map((/** @type {any} */ b) => ({ from: b.from, ink: amounts(b.ink) })),
        ...tones,
      };
    else {
      /** @type {Record<string, any>} */
      const channels = {};
      for (const [k, id] of Object.entries(s.channels ?? {})) {
        const to = amounts(/** @type {string} */ (id));
        if (to) channels[k] = to;
      }
      settings = { style: "channels", channels, strength: { ...s.strength }, ...tones };
    }
    if (!top) return null;
    /** @type {number[]} */
    const touched = [];
    const vs =
      s.style === "posterize"
        ? settings.bands.map((/** @type {any} */ b) => b.ink)
        : Object.values(settings.channels);
    for (const v of vs)
      for (const k of Object.keys(v ?? {})) if (!touched.includes(Number(k))) touched.push(Number(k));
    touched.sort((a, b) => a - b);
    // (The names are in the key: one separation is for one placing of named inks on drums.)
    return {
      key: `${top}|${JSON.stringify(settings)}|${JSON.stringify(names)}`,
      settings,
      inkCount: top,
      drums: touched,
      names,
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
    const L = { ...LIMITS, ...limits };
    /** Shared by the pictures this artwork loads first. */
    const budget = { pixels: L.imagePixelsTotal };
    /** The separations this artwork holds, and their pixels × textures (the limits, again). */
    const mine = new Set();
    let pixels = 0;
    for (const o of images(artwork.items)) {
      const im = Object.hasOwn(artwork.images ?? {}, o.image) ? artwork.images[o.image] : null;
      const src = im?.src;
      if (typeof src !== "string" || !o.separation) continue;
      const w = wanted(o.separation, artwork.swatches);
      if (!w) continue;
      // Run time holds no more than the limits, whatever parsing said: past them, an image object
      // isn't separated and draws nothing, and errors() says why.
      const id = `${w.key}|${src}`;
      if (!mine.has(id)) {
        const [pw, ph] = shrunk(Number(im.width) || 0, Number(im.height) || 0, L.imageSide);
        const px = pw * ph * Math.ceil(w.inkCount / 4);
        if (mine.size + 1 > L.separations || pixels + px > L.separationPixels) {
          refused.set(src, "riso-strands-artwork: past the artwork's separation limits");
          continue;
        }
        mine.add(id);
        pixels += px;
      }
      refused.delete(src);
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
      let sd = pic.seps.get(w.key);
      if (!sd) {
        sd = {
          id: ++serial,
          settings: w.settings,
          inkCount: w.inkCount,
          drums: w.drums,
          names: w.names,
          sep: null,
          error: null,
          refs: 0,
        };
        pic.seps.set(w.key, sd);
      }
      pic.refs++;
      sd.refs++;
      held.push({ picture: pic, separated: sd, object: o, swatch: w.swatch });
      want(pic);
    }
    return held;
  }

  /** Lets go of what hold() held; what nothing holds is freed. @param {Held} held */
  function release(held) {
    for (const { picture: pic, separated: sd } of held) {
      if (--sd.refs === 0) {
        drop(sd);
        for (const [k, v] of pic.seps) if (v === sd) pic.seps.delete(k);
      }
      if (--pic.refs === 0 && pictures.get(pic.src) === pic) pictures.delete(pic.src);
    }
  }

  /**
   * An image object's separation, if it's ready to draw: its texture, size and an id that is the
   * same for the same picture and settings. What the placement held for the object when it last
   * held (no settings worked out again here: a scene is built often); until that is ready, the
   * placement's last ready separation of the same picture stands in, if it keeps one.
   * @param {any} o
   * @param {{heldOf: Map<any, Held[number]>, standby: Map<string, Held[number]>}} placement
   * @returns {import("./scene.js").Picture | null}
   */
  function lookup(o, placement) {
    let h = placement.heldOf.get(o);
    if (!h) return null;
    // Not made (loading, or failed): the last ready one stands in.
    if (!h.separated.sep?.texture) h = placement.standby.get(h.picture.src);
    const sd = h?.separated;
    const sep = sd?.sep;
    if (!h || !sd || !sep?.texture) return null;
    /** @type {import("./scene.js").Picture} */
    const out = { id: sd.id, texture: sep.texture, width: sep.width, height: sep.height };
    if (!sd.drums) out.swatch = h.swatch;
    else {
      const t = sep.textures;
      // A drum reached by an ink's name prints only while that ink is still on it (a separation
      // standing by after the press's inks moved): pass 2 reads drum j's amount from channel j, so
      // an ink that moved can't follow, and prints nothing until its new separation is ready.
      const names = sd.names ?? [];
      const still = (/** @type {number} */ j) => names[j] == null || inkAt(j) === names[j];
      out.drums = sd.drums.every(still) ? sd.drums : sd.drums.filter(still);
      if (!out.drums.length) return null;
      out.packed = /** @type {1 | 2} */ (t.length);
      if (t[1]) out.texture1 = t[1];
    }
    return out;
  }

  // A context lost and restored takes every separation with it: each picture is loaded and
  // separated again.
  const canvas = /** @type {any} */ (gl.canvas);
  const restored = () => {
    for (const pic of pictures.values()) {
      for (const sd of pic.seps.values()) {
        drop(sd);
        sd.error = null;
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
    /** Pictures that can't be drawn, or not with some settings, by src: why. */
    errors() {
      /** @type {Record<string, string>} */
      const out = Object.fromEntries(refused);
      for (const [src, p] of pictures) {
        const e = p.error ?? [...p.seps.values()].find((sd) => sd.error)?.error;
        if (e) out[src] = e;
      }
      return out;
    },
    dispose() {
      for (const p of pictures.values()) for (const sd of p.seps.values()) drop(sd);
      pictures.clear();
      queue.length = 0;
      canvas?.removeEventListener?.("webglcontextrestored", restored);
    },
  };
}
