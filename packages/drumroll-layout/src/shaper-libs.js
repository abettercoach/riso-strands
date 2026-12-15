// What shaping needs (ADR-0017), loaded on first use (shaper.js imports this module dynamically): a
// bundle keeps it in its one file but doesn't run it until a typesetter is made, so the library loads
// where it isn't needed (parsing artwork in Node) without HarfBuzz starting.

export { default as bidiFactory } from "bidi-js";
export * as hb from "harfbuzzjs";
export { default as woff2 } from "wawoff2/build/decompress_binding.js";
