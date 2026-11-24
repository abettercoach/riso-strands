// riso.strands: real-time risograph prints for p5.js 2.x (ADR-0003, ADR-0004).
// M0 skeleton. The press API, drums and the print shader arrive in M1.
//
// Rules for everything in src/ (AGENTS.md hard rule 3, spike 01):
// - Never import p5. Work with the p5 instance the sketch passes in.
// - Nothing global except the `riso` namespace (single-file build only).
// - No methods on p5.prototype: in global mode they would become globals.

/** The library version. */
export const VERSION = "0.0.0";
