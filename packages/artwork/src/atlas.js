// The type atlas (ADR-0016): one texture of stamps, packed in shelves, each written straight into
// it when added. RGBA, not premultiplied (ADR-0018: an MTSDF stamp's alpha is a distance, which a
// canvas's premultiplied alpha would eat into its colour); a gray stamp has all four equal. It holds what's on screen: room is made by distributing the shelf used longest ago (never
// one used this frame) — as a compositor distributes used type back to the case — and the whole
// atlas is cleared only when fonts change.

/**
 * @typedef {object} Shelf
 * @property {number} y
 * @property {number} h
 * @property {number} x Where the next stamp goes.
 * @property {number} last The frame it was last used in.
 * @property {number} epoch Bumped when it's distributed: stamps from before are gone.
 * @property {string[]} keys
 */

/**
 * @typedef {object} Stamp
 * @property {number} u0
 * @property {number} v0
 * @property {number} u1
 * @property {number} v1
 * @property {Shelf} shelf
 * @property {number} epoch
 */

/**
 * @param {any} p
 * @param {number} A The atlas's size in pixels.
 */
export function createAtlas(p, A) {
  const fb = p.createFramebuffer({
    width: A,
    height: A,
    density: 1,
    antialias: false,
    depth: false,
    textureFiltering: p.LINEAR,
  });
  const gl = /** @type {WebGL2RenderingContext} */ (p.drawingContext);
  /** Writes RGBA bytes at (x, y), w × h, into the texture, leaving GL as it was. */
  function put(
    /** @type {number} */ x,
    /** @type {number} */ y,
    /** @type {number} */ w,
    /** @type {number} */ h,
    /** @type {Uint8Array | Uint8ClampedArray} */ data,
  ) {
    const was = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const pre = gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
    const flip = gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL);
    const align = gl.getParameter(gl.UNPACK_ALIGNMENT);
    gl.bindTexture(gl.TEXTURE_2D, fb.color.rawTexture().texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      x,
      y,
      w,
      h,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array(data.buffer, data.byteOffset, w * h * 4),
    );
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, pre);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, align);
    gl.bindTexture(gl.TEXTURE_2D, was);
  }
  /** @type {Map<string, Stamp>} */
  const map = new Map();
  /** @type {Shelf[]} */
  let shelves = [];
  let top = 0;
  let frameNo = 0;
  /** `asked`: stamps asked to be added (whether or not room was made). */
  const stats = { distributed: 0, asked: 0 };

  function clear() {
    map.clear();
    for (const sh of shelves) sh.epoch++;
    shelves = [];
    top = 0;
    put(0, 0, A, A, new Uint8Array(A * A * 4));
  }
  clear();

  /** A shelf with room for pw × ph: one that fits, a new one, or the one used longest ago, distributed. */
  function shelfFor(/** @type {number} */ pw, /** @type {number} */ ph) {
    // Shelves come in heights of 8 px; a stamp takes a shelf at most half again its height.
    const hb = Math.min(A, Math.ceil(ph / 8) * 8);
    /** @type {Shelf | null} */
    let best = null;
    for (const sh of shelves)
      if (sh.h >= ph && sh.h <= Math.max(hb * 1.5, hb + 16) && sh.x + pw <= A && (!best || sh.h < best.h))
        best = sh;
    if (best) return best;
    if (top + hb <= A) {
      const sh = { y: top, h: hb, x: 0, last: frameNo, epoch: 0, keys: [] };
      top += hb;
      shelves.push(sh);
      return sh;
    }
    // No room for a new shelf: any shelf with room, however tall, before distributing one.
    for (const sh of shelves) if (sh.h >= ph && sh.x + pw <= A && (!best || sh.h < best.h)) best = sh;
    if (best) return best;
    /** @type {Shelf | null} */
    let old = null;
    for (const sh of shelves)
      if (
        sh.last < frameNo &&
        sh.h >= ph &&
        (!old || sh.last < old.last || (sh.last === old.last && sh.h < old.h))
      )
        old = sh;
    if (!old) return null;
    for (const k of old.keys) map.delete(k);
    old.keys = [];
    old.x = 0;
    old.epoch++;
    put(0, old.y, A, Math.min(old.h, A - old.y), new Uint8Array(A * Math.min(old.h, A - old.y) * 4));
    stats.distributed++;
    return old;
  }

  return {
    /** The texture, for the shader. */
    img: fb,
    size: A,
    stats,
    /** Starts a frame: shelves used from here on are kept until the next. */
    frame() {
      frameNo++;
    },
    clear,
    /**
     * The stamp for `key`, if it's in the atlas (marked used this frame).
     * @param {string} key
     */
    get(key) {
      const e = map.get(key);
      if (!e) return null;
      e.shelf.last = frameNo;
      return e;
    },
    /**
     * Adds a stamp `w` × `h` px (its texture coordinates; it may end within a pixel) from `dw` × `dh`
     * RGBA bytes, rows top first, with a pixel of nothing around it; null when no room can be made.
     * @param {string} key
     * @param {number} w
     * @param {number} h
     * @param {Uint8Array | Uint8ClampedArray} rgba
     * @param {number} dw
     * @param {number} dh
     * @returns {Stamp | null}
     */
    add(key, w, h, rgba, dw, dh) {
      stats.asked++;
      const pw = Math.min(A, Math.ceil(w) + 2);
      const ph = Math.min(A, Math.ceil(h) + 2);
      const shelf = shelfFor(pw, ph);
      if (!shelf) return null;
      const x = shelf.x + 1;
      const y = shelf.y + 1;
      shelf.x += pw;
      shelf.last = frameNo;
      shelf.keys.push(key);
      // The stamp in a block of nothing a pixel wider each side (what was there may show otherwise).
      const block = new Uint8Array(pw * ph * 4);
      const cw = Math.min(dw, pw - 2);
      for (let r = 0; r < Math.min(dh, ph - 2); r++)
        block.set(rgba.subarray(r * dw * 4, (r * dw + cw) * 4), ((r + 1) * pw + 1) * 4);
      put(x - 1, y - 1, pw, ph, block);
      const e = {
        u0: x / A,
        v0: y / A,
        u1: (x + Math.min(w, pw - 2)) / A,
        v1: (y + Math.min(h, ph - 2)) / A,
        shelf,
        epoch: shelf.epoch,
      };
      map.set(key, e);
      return e;
    },
    /**
     * Marks a stamp handed out earlier as used this frame (it's standing in).
     * @param {Stamp} e
     */
    touch(e) {
      e.shelf.last = frameNo;
    },
    /**
     * Whether a stamp handed out earlier is still there.
     * @param {Stamp} e
     */
    live(e) {
      return e.epoch === e.shelf.epoch;
    },
  };
}
