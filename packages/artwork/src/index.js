// riso-strands-artwork: artwork as data (docs/artwork-schema.md), printed by a riso.strands press
// (ADR-0011). Built on p5 and the press's public API only; never imports p5 or the press.

import { Art, Placed } from "./artwork.js";
import { fromPrototype } from "./prototype.js";
import { DEFAULTS, LIMITS, PATTERNS, parse, SCHEMA, VERSION } from "./schema.js";

/**
 * Artwork for a press: `const art = riso.artwork(press)`, then `art.place(artwork, { x, y })` and
 * `art.draw()` before `press.print()`.
 * @param {any} press A riso.strands press.
 * @param {import("./artwork.js").ArtOptions} [options]
 */
function create(press, options) {
  return new Art(press, options);
}

/** `riso.artwork` in the single-file build: call it for a press; its properties parse and convert. */
export const artwork = Object.assign(create, {
  parse,
  fromPrototype,
  SCHEMA,
  VERSION,
  LIMITS,
  DEFAULTS,
  PATTERNS,
});
export { Art, DEFAULTS, fromPrototype, LIMITS, PATTERNS, Placed, parse, SCHEMA, VERSION };
