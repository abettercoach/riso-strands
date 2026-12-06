// Builds the artwork package with glyph stamps and the coverage map (spike 13): type in a font the
// page gave bytes for is shaped by HarfBuzz and drawn glyph by glyph, each glyph stamped once per
// font, glyph and level and shared by every text; a word a later placement's paper hides, or that's
// off the canvas, isn't set. Other type keeps line stamps. The library's source isn't touched.
// node spikes/14-glyph-stamps/build-variant.mjs <out dir>   → <out dir>/riso-strands-artwork.js

import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const root = new URL("../../", import.meta.url).pathname;
const here = new URL("./", import.meta.url).pathname;
const out = process.argv[2] ?? `${here}variant`;
const { build } = createRequire(`${root}package.json`)("esbuild");

// Spike 13's variant first: the coverage map in the scene.
execFileSync("node", [`${root}spikes/13-coverage-map/build-variant.mjs`, out], { stdio: "ignore" });
cpSync(`${here}glyphs.js`, `${out}/src/glyphs.js`);

let scene = readFileSync(`${out}/src/scene.js`, "utf8");
const sceneAt = "          covered,\n";
if (!scene.includes(sceneAt)) throw new Error("scene patch point not found");
scene = scene.replace(
  sceneAt,
  `${sceneAt}          onCanvas: (/** @type {number[]} */ pts) => {
            let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
            for (let i = 0; i < pts.length; i += 2) {
              const [x, y] = toCanvas(pts[i], pts[i + 1]);
              x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
            }
            return x1 > 0 && y1 > 0 && x0 < ctx.W && y0 < ctx.H;
          },
`,
);
writeFileSync(`${out}/src/scene.js`, scene);

let text = readFileSync(`${out}/src/text.js`, "utf8");
/** @param {string} a @param {string} b */
const swap = (a, b) => {
  if (!text.includes(a)) throw new Error(`text.js patch point not found: ${a.slice(0, 60)}`);
  text = text.replace(a, b);
};
swap('import { imageOf } from "./distance.js";', 'import { imageOf } from "./distance.js";\nimport { createShaper } from "./glyphs.js";');
swap("  function stamp(key, w, h, drawFn, spread, must) {", `  const shaper = createShaper();
  const glyphStats = { set: 0, missing: 0, stoodIn: 0, wordsHidden: 0, wordsOff: 0 };
  /** @type {any} */ (globalThis).__glyphs = { shaper, glyphStats };
  /**
   * A glyph's stamp at a level, or one a level or two below standing in; with its margin in ems.
   * @param {any} f @param {number} gid @param {number} level
   */
  function glyphStamp(f, gid, level) {
    const b = /** @type {number[]} */ (shaper.box(f, gid));
    /** @param {number} lv */
    const keyAt = (lv) => \`g|\${f.key}|\${gid}|\${lv}\`;
    /** @param {number} lv */
    const padOf = (lv) => Math.ceil(lv / 8) + 1;
    /** @param {number} lv @param {boolean} now */
    const at = (lv, now) => {
      const pad = padOf(lv);
      const k = lv / f.upem;
      const e = stamp(
        keyAt(lv),
        (b[2] - b[0]) * lv + 2 * pad,
        (b[3] - b[1]) * lv + 2 * pad,
        (c) => {
          const p = shaper.path(f, gid);
          if (!p) return;
          c.translate(pad - b[0] * lv, pad + b[3] * lv);
          c.scale(k, -k);
          c.fill(p);
        },
        lv / 8,
        now,
      );
      return e ? { e, padE: pad / lv } : null;
    };
    const own = at(level, false);
    if (own || preparing) return own;
    // Standing in: any level in the atlas, nearest first; a field kept at a level below, copied in
    // now; at worst the smallest level, made now (a few hundred pixels).
    const near = LEVELS.filter((l) => l !== level).sort((p, q) => Math.abs(Math.log2(p / level)) - Math.abs(Math.log2(q / level)) || p - q);
    for (const lv of near) {
      const hit = atlas.get(keyAt(lv));
      if (hit) {
        glyphStats.stoodIn++;
        return { e: hit, padE: padOf(lv) / lv };
      }
    }
    for (const lv of near.filter((l) => l < level)) {
      if (!fields.has(keyAt(lv))) continue;
      const got = at(lv, true);
      if (got) {
        glyphStats.stoodIn++;
        return got;
      }
    }
    if (preparing) return null;
    const least = at(LEVELS[0], true);
    if (least) glyphStats.stoodIn++;
    return least;
  }
  function stamp(key, w, h, drawFn, spread, must) {`);
swap("    // The lines' area, not the whole box: a word in a big box", `    // Glyph stamps: the lines shaped into glyphs, each stamped once per font, glyph and level and
    // shared by every text; a word a later placement hides, or off the canvas, isn't set.
    const gf = !outline && shaper.fontFor(st);
    if (gf) {
      const devEm = st.size * dev;
      const level = LEVELS.filter((lv) => lv <= devEm).pop() ?? LEVELS[0];
      const gc = Math.cos(angle);
      const gs = Math.sin(angle);
      /** @param {number} px @param {number} py */
      const gat = (px, py) => {
        const dx = x0 + px * s - cx;
        const dy = y0 + py * s - cy;
        return [cx + gc * dx - gs * dy, cy + gs * dx + gc * dy];
      };
      const ux = st.size * st.sx;
      const uy = st.size * st.sy;
      /** @type {{x: number, y: number, w: number, h: number, e: any}[]} */
      const quads = [];
      for (const l of lines) {
        const shapedLine = shaper.shape(gf, l.text);
        let pen = l.x;
        /** @type {{gid: number, px: number, py: number, b: number[]}[]} */
        let word = [];
        const flush = () => {
          if (!word.length) return;
          let [wx0, wy0, wx1, wy1] = [Infinity, Infinity, -Infinity, -Infinity];
          for (const g of word) {
            wx0 = Math.min(wx0, g.px + g.b[0] * ux);
            wx1 = Math.max(wx1, g.px + g.b[2] * ux);
            wy0 = Math.min(wy0, g.py - g.b[3] * uy);
            wy1 = Math.max(wy1, g.py - g.b[1] * uy);
          }
          const pts = [...gat(wx0, wy0), ...gat(wx1, wy0), ...gat(wx1, wy1), ...gat(wx0, wy1)];
          if (env.onCanvas && !env.onCanvas(pts)) glyphStats.wordsOff++;
          else if (env.covered?.(pts)) glyphStats.wordsHidden++;
          else if (preparing) for (const g of word) glyphStamp(gf, g.gid, level);
          else
            for (const g of preparing ? [] : word) {
              const got = glyphStamp(gf, g.gid, level);
              if (!got) {
                if (!preparing) glyphStats.missing++;
                continue;
              }
              if (!preparing) glyphStats.set++;
              const { e, padE } = got;
              quads.push({
                x: g.px + (g.b[0] - padE) * ux,
                y: g.py - (g.b[3] + padE) * uy,
                w: (g.b[2] - g.b[0] + 2 * padE) * ux,
                h: (g.b[3] - g.b[1] + 2 * padE) * uy,
                e,
              });
            }
          word = [];
        };
        for (const g of shapedLine) {
          const b = shaper.box(gf, g.gid);
          if (!b) flush();
          else word.push({ gid: g.gid, px: pen + g.dx * ux, py: l.y - g.dy * uy, b });
          pen += g.ax * ux + st.tracking;
        }
        flush();
      }
      if (preparing || !quads.length) return;
      for (const part of fillParts) {
        emit.style = styleOf(part);
        emit.item(part.ink, box, () => {
          for (const q of quads)
            emit.push(KIND.glyph, x0 + q.x * s, y0 + q.y * s, q.w * s, q.h * s, 0, 0, 1, q.e.u0, q.e.v0, q.e.u1, q.e.v1);
        });
      }
      return;
    }
    // The lines' area, not the whole box: a word in a big box`);
writeFileSync(`${out}/src/text.js`, text);

await build({
  entryPoints: [`${out}/src/index.js`],
  bundle: true,
  target: "es2022",
  format: "iife",
  globalName: "__risoArtwork",
  footer: { js: "(globalThis.riso ??= {}).artwork = __risoArtwork.artwork;" },
  outfile: `${out}/riso-strands-artwork.js`,
  nodePaths: [`${root}node_modules`],
  logLevel: "warning",
});
console.log(`${out}/riso-strands-artwork.js`);
