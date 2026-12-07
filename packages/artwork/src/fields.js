// Distance fields, made and kept (ADR-0016). Every field made is kept here, one byte a pixel, the
// least recently used dropped past a cap, so a stamp taken out of the atlas comes back without being
// made again. Fields are made in a worker when the browser allows one (the main thread draws a line's
// coverage, which needs the page's fonts, and the worker runs the distance transform); otherwise, or
// when one is needed at once, on the main thread.

import { coverageOf, field, workerSource } from "./distance.js";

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
  /** @type {Worker | null} */
  let worker = null;
  let noWorker = typeof Worker === "undefined" || typeof Blob === "undefined";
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
      const url = URL.createObjectURL(new Blob([workerSource()], { type: "text/javascript" }));
      worker = new Worker(url);
      URL.revokeObjectURL(url);
      worker.onmessage = (e) => {
        const { id, out, w, h } = e.data;
        const key = sent.get(id);
        sent.delete(id);
        if (key === undefined) return; // cleared meanwhile (fonts changed)
        busy.delete(key);
        keep(key, { w, h, data: out });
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
     * Keeps a field made elsewhere (an MTSDF).
     * @param {string} key @param {Field} f
     */
    set(key, f) {
      keep(key, f);
      stats.made++;
    },
    /** Forgets every field (fonts changed); fields on their way are dropped when they arrive. */
    clear() {
      kept.clear();
      bytes = 0;
      sent.clear();
      busy.clear();
    },
    /** Stops the worker. */
    remove() {
      worker?.terminate();
      worker = null;
    },
  };
}
