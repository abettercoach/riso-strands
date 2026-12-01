// Builds riso-strands-artwork (ADR-0011): an ES module for npm, and a single file that adds
// `riso.artwork` to the global `riso` (load it after riso-strands.js). Run with `just build`.
import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const common = { entryPoints: ["src/index.js"], bundle: true, target: "es2022", logLevel: "info" };
const global = {
  ...common,
  format: "iife",
  globalName: "__risoArtwork",
  footer: { js: "(globalThis.riso ??= {}).artwork = __risoArtwork.artwork;" },
};
const outputs = [
  { ...common, format: "esm", outfile: "dist/riso-strands-artwork.esm.js" },
  { ...global, outfile: "dist/riso-strands-artwork.js" },
  // Not syntax minifying: it rewrites if statements in the p5.strands shader callback into && and
  // ?:, which p5.strands doesn't turn into shader branches.
  { ...global, minifyWhitespace: true, minifyIdentifiers: true, outfile: "dist/riso-strands-artwork.min.js" },
];

if (watch) {
  for (const o of outputs) await (await context(o)).watch();
} else {
  await Promise.all(outputs.map((o) => build(o)));
}
