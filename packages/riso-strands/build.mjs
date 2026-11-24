// Builds riso.strands (ADR-0004): an ES module for npm, and a single file for the p5 web editor
// and OpenProcessing that exposes the global `riso`. Run from the repo with `just build`.
import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
const common = { entryPoints: ["src/index.js"], bundle: true, target: "es2022", logLevel: "info" };
const outputs = [
  { ...common, format: "esm", outfile: "dist/riso-strands.esm.js" },
  { ...common, format: "iife", globalName: "riso", outfile: "dist/riso-strands.js" },
  { ...common, format: "iife", globalName: "riso", minify: true, outfile: "dist/riso-strands.min.js" },
];

if (watch) {
  for (const o of outputs) await (await context(o)).watch();
} else {
  await Promise.all(outputs.map((o) => build(o)));
}
