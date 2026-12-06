// The type atlas (ADR-0016): one 2D canvas of stamps, packed in shelves and uploaded when a stamp is
// added. It holds what's on screen: room is made by distributing the shelf used longest ago (never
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
  const img = p.createImage(A, A);
  const ctx = /** @type {CanvasRenderingContext2D} */ (img.drawingContext ?? img.canvas.getContext("2d"));
  /** @type {Map<string, Stamp>} */
  const map = new Map();
  /** @type {Shelf[]} */
  let shelves = [];
  let top = 0;
  let frameNo = 0;
  const stats = { distributed: 0 };

  function clear() {
    map.clear();
    for (const sh of shelves) sh.epoch++;
    shelves = [];
    top = 0;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, A, A);
    img.setModified(true);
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
    ctx.fillStyle = "#000";
    ctx.fillRect(0, old.y, A, old.h);
    stats.distributed++;
    return old;
  }

  return {
    img,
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
     * Adds a stamp drawn white on black by `draw`, at `w` × `h` pixels, then `finish` on its pixels
     * (x, y, width, height in the atlas); null when no room can be made.
     * @param {string} key
     * @param {number} w
     * @param {number} h
     * @param {(c: CanvasRenderingContext2D) => void} draw
     * @param {(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void} [finish]
     * @returns {Stamp | null}
     */
    add(key, w, h, draw, finish) {
      const pw = Math.min(A, Math.ceil(w) + 2);
      const ph = Math.min(A, Math.ceil(h) + 2);
      const shelf = shelfFor(pw, ph);
      if (!shelf) return null;
      const x = shelf.x + 1;
      const y = shelf.y + 1;
      shelf.x += pw;
      shelf.last = frameNo;
      shelf.keys.push(key);
      ctx.save();
      ctx.fillStyle = "#000";
      ctx.fillRect(x - 1, y - 1, pw, ph);
      ctx.beginPath();
      ctx.rect(x, y, pw - 2, ph - 2);
      ctx.clip();
      ctx.translate(x, y);
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = "#fff";
      draw(ctx);
      ctx.restore();
      finish?.(ctx, x, y, pw - 2, ph - 2);
      img.setModified(true);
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
