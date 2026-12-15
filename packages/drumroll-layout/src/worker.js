// The worker (ADR-0016, ADR-0018): distance fields from a stamp's coverage, and big glyphs' MTSDF
// stamps from their outlines, made off the main thread. The build bundles this file into a string
// (src/worker-code.js) that fields.js starts as a worker.

import { field } from "./distance.js";
import { mtsdfOf } from "./mtsdf.js";

const scope = /** @type {any} */ (globalThis);
scope.onmessage = (/** @type {MessageEvent} */ e) => {
  const d = e.data;
  if (d.kind === "mtsdf") {
    const f = mtsdfOf(d.commands, d.ppem, d.reach);
    scope.postMessage({ id: d.id, f }, f ? [f.data.buffer] : []);
    return;
  }
  const out = field(d.cov, d.w, d.h, d.spread);
  scope.postMessage({ id: d.id, out, w: d.w, h: d.h }, [out.buffer]);
};
