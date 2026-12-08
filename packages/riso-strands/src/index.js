// riso.strands: real-time risograph prints for p5.js 2.x (ADR-0003, ADR-0005). Experimental until
// 1.0: names can still change.
//
// Rules for everything in src/ (AGENTS.md hard rule 3):
// - Never import p5. Work with the p5 instance the sketch passes in.
// - Nothing global except the `riso` namespace (single-file build only).
// - No methods on p5.prototype: in global mode they would become globals.

export { INKS as inks } from "./color/data.js";
export { createPress, PAPERS as papers } from "./press.js";
export { gradient } from "./swatch.js";

/** Screen types, for those who prefer constants to strings. */
export const DOT = "dot";
export const LINE = "line";
export const SOLID = "solid";

/** The library version. */
export const VERSION = "0.3.0-runs.10";
