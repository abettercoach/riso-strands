// riso-strands-artwork: artwork as data (docs/artwork-schema.md), printed by a riso.strands press
// (ADR-0011). Built on p5 and the press's public API only; never imports p5 or the press.

import { fromPrototype } from "./prototype.js";
import { DEFAULTS, LIMITS, PATTERNS, parse, SCHEMA, VERSION } from "./schema.js";

/**
 * The package's namespace: `riso.artwork` in the single-file build.
 */
export const artwork = { parse, fromPrototype, SCHEMA, VERSION, LIMITS, DEFAULTS, PATTERNS };
export { DEFAULTS, fromPrototype, LIMITS, PATTERNS, parse, SCHEMA, VERSION };
