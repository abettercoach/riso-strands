// Builds the artwork package with the coverage map in place of today's test (type is hidden only if
// one later placement's paper covers all four corners of it). The library's source isn't touched: a
// copy is patched and bundled.
// node spikes/13-coverage-map/build-variant.mjs <out dir>   → <out dir>/riso-strands-artwork.js
//
// The cell size can be set in the page before drawing: globalThis.__coverCell = 8 (default 16).

import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const here = new URL("./", import.meta.url).pathname;
const out = process.argv[2] ?? `${here}variant`;
const { build } = createRequire(`${root}package.json`)("esbuild");

mkdirSync(out, { recursive: true });
cpSync(`${root}packages/artwork/src`, `${out}/src`, { recursive: true });
cpSync(`${here}coverage.js`, `${out}/src/coverage.js`);

let scene = readFileSync(`${out}/src/scene.js`, "utf8");
/** @param {string} a @param {string} b */
const swap = (a, b) => {
  if (!scene.includes(a)) throw new Error(`patch point not found: ${a.slice(0, 60)}`);
  scene = scene.replace(a, b);
};
swap('import { ', 'import { createCoverage } from "./coverage.js";\nimport { ');
swap("  const CELL = 128;\n", "");
swap(
  "  const covers = new Map();",
  "  const cov = createCoverage(ctx.W, ctx.H, /** @type {any} */ (globalThis).__coverCell ?? 16);\n  const covers = { size: 0 };",
);
// Each paper quad goes into the map, 1 px inside its edge (antialiasing).
const a = scene.indexOf("        const xs = [q[0], q[2], q[4], q[6]];");
const b = scene.indexOf("            list.push({ pi, q });\n          }") + "            list.push({ pi, q });\n          }".length;
if (a < 0 || b < a) throw new Error("grid insertion not found");
scene = `${scene.slice(0, a)}        const inner = [];
        for (let i = 0; i < 4; i++) {
          const [x, y] = [q[2 * i], q[2 * i + 1]];
          let [nx, ny] = [x, y];
          for (const j of [(i + 1) % 4, (i + 3) % 4]) {
            const dx = q[2 * j] - x;
            const dy = q[2 * j + 1] - y;
            const d = Math.hypot(dx, dy) || 1;
            nx += dx / d;
            ny += dy / d;
          }
          inner.push(nx, ny);
        }
        cov.cover(pi, inner);
        covers.size++;${scene.slice(b)}`;
swap(
  "    if (!covers.size) return false;\n    const P = [];\n    for (let i = 0; i < pts.length; i += 2) P.push(...toCanvas(pts[i], pts[i + 1]));",
  "    if (!covers.size) return false;\n    const P = [];\n    for (let i = 0; i < pts.length; i += 2) P.push(...toCanvas(pts[i], pts[i + 1]));\n    return cov.hidden(placing, P);",
);
// For measuring: how much of each stamped piece shows (globalThis.__vis: cells showing, all cells).
swap(
  "          covered,",
  "          covered,\n          showing: (/** @type {number[]} */ pts) => { const P = []; for (let i = 0; i < pts.length; i += 2) P.push(...toCanvas(pts[i], pts[i + 1])); return cov.showing(placing, P); },",
);
writeFileSync(`${out}/src/scene.js`, scene);
let text = readFileSync(`${out}/src/text.js`, "utf8");
const tp = "      if (!pieces.length) return;\n    }";
if (!text.includes(tp)) throw new Error("text.js patch point not found");
text = text.replace(
  tp,
  `      if (!pieces.length) return;
      if (env.showing) {
        const v = ((/** @type {any} */ (globalThis).__vis ??= [0, 0]));
        for (const { r } of pieces) {
          const [sh, all] = env.showing([...at(r[0], r[1]), ...at(r[2], r[1]), ...at(r[2], r[3]), ...at(r[0], r[3])]);
          v[0] += sh;
          v[1] += all;
        }
      }
    }`,
);
writeFileSync(`${out}/src/text.js`, text);

await build({
  entryPoints: [`${out}/src/index.js`],
  bundle: true,
  target: "es2022",
  format: "iife",
  globalName: "__risoArtwork",
  footer: { js: "(globalThis.riso ??= {}).artwork = __risoArtwork.artwork;" },
  outfile: `${out}/riso-strands-artwork.js`,
  logLevel: "warning",
});
console.log(`${out}/riso-strands-artwork.js`);
