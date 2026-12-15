// Distance fields, made and kept (ADR-0016). Every field made is kept here, one byte a pixel, the
// least recently used dropped past a cap, so a stamp taken out of the atlas comes back without being
// made again. Fields are made in a worker when the browser allows one (the main thread draws a line's
// coverage, which needs the page's fonts, and the worker runs the distance transform; a big glyph's
// MTSDF is made there from its outline, ADR-0018); otherwise, or when one is needed at once, on the
// main thread.

import { coverageOf, field } from "./distance.js";
import { mtsdfOf } from "./mtsdf.js";
import workerCode from "./worker-code.js";

/**
 * @typedef {{w: number, h: number, data: Uint8ClampedArray | Uint8Array, rgba?: boolean, box?: number[]}} Field
 *   One byte a pixel, or RGBA (`rgba`, an MTSDF, ADR-0018, with its `box` in ems).
 */

/**
 * @param {{capBytes?: number, onReady?: () => void}} options `onReady`: a field made off the main
 *   thread has arrived.
 */
export function createFields(options = {}) {
  const capBytes = options.capBytes ?? 32e6;
  /** @type {Map<string, Field>} */
  const kept = new Map();
  let bytes = 0;
  /** @type {Map<number, string>} Jobs sent to the worker: id → key. */
  const sent = new Map();
  /** @type {Set<string>} */
  const busy = new Set();
  /** @type {Set<string>} MTSDFs of glyphs with nothing to draw. */
  const none = new Set();
  /** @type {Worker | null} */
  let worker = null;
  let noWorker = !workerCode || typeof Worker === "undefined" || typeof Blob === "undefined";
  let nextId = 0;
  const stats = { made: 0, madeOff: 0 };

  /** @param {string} key @param {Field} f */
  function keep(key, f) {
    const old = kept.get(key);
    if (old) {
      bytes -= old.data.length;
      kept.delete(key);
    }
    kept.set(key, f);
    bytes += f.data.length;
    for (const [k, v] of kept) {
      if (bytes <= capBytes || k === key) break;
      kept.delete(k);
      bytes -= v.data.length;
    }
  }

  function startWorker() {
    if (worker || noWorker) return worker;
    try {
      const url = URL.createObjectURL(new Blob([workerCode], { type: "text/javascript" }));
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = (e) => {
        const { id, out, w, h, f } = e.data;
        const key = sent.get(id);
        sent.delete(id);
        if (key === undefined) return; // cleared meanwhile (fonts changed)
        busy.delete(key);
        if ("f" in e.data) {
          if (f) keep(key, f);
          else none.add(key);
        } else keep(key, { w, h, data: out });
        stats.madeOff++;
        options.onReady?.();
      };
      worker.onerror = () => {
        // A page that forbids workers from blobs: make fields on the main thread from now on.
        noWorker = true;
        worker?.terminate();
        worker = null;
        sent.clear();
        busy.clear();
        options.onReady?.();
      };
    } catch {
      noWorker = true;
      worker = null;
    }
    return worker;
  }

  return {
    stats,
    /** Bytes kept. */
    get bytes() {
      return bytes;
    },
    /**
     * A kept field (marked recently used).
     * @param {string} key
     */
    get(key) {
      const f = kept.get(key);
      if (f) {
        kept.delete(key);
        kept.set(key, f);
      }
      return f;
    },
    /** @param {string} key */
    has(key) {
      return kept.has(key);
    },
    /**
     * Being made off the main thread.
     * @param {string} key
     */
    busy(key) {
      return busy.has(key);
    },
    /**
     * Makes the field for `key` from a stamp's coverage: off the main thread if it can (false: it
     * arrives later, `onReady`), or now (true: kept already).
     * @param {string} key
     * @param {ImageData} img White type on black.
     * @param {number} spread
     * @param {boolean} now
     */
    make(key, img, spread, now) {
      const cov = coverageOf(img);
      const w = img.width;
      const h = img.height;
      if (!now && startWorker()) {
        if (busy.has(key)) return false;
        const id = nextId++;
        sent.set(id, key);
        busy.add(key);
        /** @type {Worker} */ (worker).postMessage({ id, cov, w, h, spread }, [cov.buffer]);
        return false;
      }
      keep(key, { w, h, data: field(cov, w, h, spread) });
      stats.made++;
      return true;
    },
    /**
     * Makes a big glyph's MTSDF from its outline (ADR-0018): off the main thread if it can (false: it
     * arrives later, `onReady`), or now (true: kept already, unless the glyph has nothing to draw).
     * @param {string} key
     * @param {[string, number[]][]} commands The outline in ems, y up.
     * @param {number} ppem
     * @param {number} reach
     * @param {boolean} now
     */
    makeMtsdf(key, commands, ppem, reach, now) {
      if (none.has(key)) return true;
      if (!now && startWorker()) {
        if (busy.has(key)) return false;
        const id = nextId++;
        sent.set(id, key);
        busy.add(key);
        /** @type {Worker} */ (worker).postMessage({ kind: "mtsdf", id, commands, ppem, reach });
        return false;
      }
      const f = mtsdfOf(commands, ppem, reach);
      if (f) keep(key, f);
      else none.add(key);
      stats.made++;
      return true;
    },
    /** Forgets every field (fonts changed); fields on their way are dropped when they arrive. */
    clear() {
      kept.clear();
      bytes = 0;
      sent.clear();
      busy.clear();
      none.clear();
    },
    /** Stops the worker. */
    remove() {
      worker?.terminate();
      worker = null;
    },
  };
}
