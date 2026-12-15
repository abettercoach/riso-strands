// Builds riso-strands-artwork (ADR-0011): an ES module for npm, and a single file that adds
// `riso.artwork` to the global `riso` (load it after riso-strands.js). Run with `just build`.
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { build, context } from "esbuild";

const watch = process.argv.includes("--watch");
// HarfBuzz and the WOFF2 decoder (ADR-0017) need two changes to bundle. HarfBuzz comes as an ES module that awaits its WebAssembly at the top level, which a
// single-file script can't do: the build swaps that await for a promise the typesetter waits on
// (`ready`), and embeds the WebAssembly.
/** @type {import("esbuild").Plugin} */
const harfbuzz = {
  name: "harfbuzz",
  setup(b) {
    b.onLoad({ filter: /harfbuzzjs[\\/]dist[\\/]index\.mjs$/ }, async (args) => {
      const start = "init(await createHarfBuzz());";
      let js = await readFile(args.path, "utf8");
      if (!js.includes(start)) throw new Error("harfbuzzjs starts up differently now: check build.mjs");
      js = js.replace(
        start,
        'import wasmBinary from "./harfbuzz.wasm";\nexport const ready = createHarfBuzz({ wasmBinary, locateFile: (f) => f }).then(init);',
      );
      return { contents: js, loader: "js", resolveDir: dirname(args.path) };
    });
    // wawoff2's decoder exports itself only under Node; bundled for a browser it must too.
    b.onLoad({ filter: /wawoff2[\\/]build[\\/]decompress_binding\.js$/ }, async (args) => {
      const js = await readFile(args.path, "utf8");
      return { contents: `${js}\n;module.exports = Module;`, loader: "js", resolveDir: dirname(args.path) };
    });
  },
};
// The worker (src/worker.js), bundled on its own and embedded as a string in src/worker-code.js: a
// worker started from a blob can't import the library's modules.
/** @type {import("esbuild").Plugin} */
const worker = {
  name: "worker",
  setup(b) {
    b.onLoad({ filter: /src[\\/]worker-code\.js$/ }, async () => {
      const r = await build({
        entryPoints: ["src/worker.js"],
        bundle: true,
        write: false,
        format: "iife",
        target: "es2022",
        minifyWhitespace: true,
        minifyIdentifiers: true,
      });
      return { contents: `export default ${JSON.stringify(r.outputFiles[0].text)};`, loader: "js" };
    });
  },
};
// Every built file starts with the license notice (ADR-0022).
const banner = {
  js: "/*! riso.strands | Copyright (c) 2026 Iris | Anti-Capitalist Software License v1.4: LICENSE | parts by others under their own licenses: NOTICE.md */",
};
const common = {
  entryPoints: ["src/index.js"],
  banner,
  bundle: true,
  target: "es2022",
  logLevel: "info",
  plugins: [harfbuzz, worker],
  loader: { ".wasm": "binary" },
  // Only HarfBuzz's loader for Node asks for these; never reached in a browser.
  external: ["module", "fs", "path", "url"],
};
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
