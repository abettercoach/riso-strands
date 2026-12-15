// Builds drumroll-p5: an ES module for npm, and a single file for the p5 web editor
// and OpenProcessing that exposes the global `riso`. Run from the repo with `just build`.
import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
// Every built file starts with the license notice.
const banner = {
  js: "/*! drumroll | Copyright (c) 2026 Iris | Anti-Capitalist Software License v1.4: LICENSE | parts by others under their own licenses: NOTICE.md */",
};
const common = { entryPoints: ["src/index.js"], bundle: true, target: "es2022", logLevel: "info", banner };
const outputs = [
  { ...common, format: "esm", outfile: "dist/drumroll-p5.esm.js" },
  // src/global.js sets the global `riso` itself, so it can keep a `riso.artwork` loaded first.
  { ...common, entryPoints: ["src/global.js"], format: "iife", outfile: "dist/drumroll-p5.js" },
  {
    ...common,
    entryPoints: ["src/global.js"],
    format: "iife",
    minify: true,
    outfile: "dist/drumroll-p5.min.js",
  },
];

if (watch) {
  for (const o of outputs) await (await context(o)).watch();
} else {
  await Promise.all(outputs.map((o) => build(o)));
}
