// Shaping with HarfBuzz, for glyph stamps: a line of text becomes glyphs (ligatures, joined forms,
// conjuncts as the font has them) with their advances and offsets, in ems. Outlines and extents are
// read once per glyph. Fonts come as bytes: globalThis.__fontFiles, "family|weight|italic" → TTF
// ArrayBuffer; harfbuzzjs as globalThis.hb (loaded by the page). A line is split into runs by bidi
// level (bidi-js, the Unicode bidirectional algorithm) and script, each run shaped with its own
// direction and script, and the runs put in visual order.

import bidiFactory from "bidi-js";

const bidi = bidiFactory();
/** Scripts told apart when splitting a line (others are shaped by HarfBuzz's guess). */
const SCRIPTS = ["Latin", "Greek", "Cyrillic", "Arabic", "Hebrew", "Devanagari", "Bengali", "Thai", "Han", "Hiragana", "Katakana", "Hangul"].map(
  (name) => [name, new RegExp(`\\p{Script=${name}}`, "u")],
);
const NEUTRAL = /[\p{Script=Common}\p{Script=Inherited}]/u;
/** @param {string} ch */
const scriptOf = (ch) => (NEUTRAL.test(ch) ? "" : (SCRIPTS.find(([, re]) => /** @type {RegExp} */ (re).test(ch))?.[0] ?? "Other"));

/**
 * A line's runs in visual order: text of one bidi level and one script (neutrals join the run
 * they're in).
 * @param {string} text
 * @returns {{text: string, rtl: boolean}[]}
 */
function runsOf(text) {
  const { levels } = bidi.getEmbeddingLevels(text);
  /** @type {{text: string, level: number, script: string}[]} */
  const runs = [];
  let i = 0;
  for (const ch of text) {
    const level = levels[i];
    const sc = scriptOf(ch);
    const last = runs[runs.length - 1];
    if (last && last.level === level && (!sc || !last.script || last.script === sc)) {
      last.text += ch;
      if (sc) last.script = sc;
    } else runs.push({ text: ch, level, script: sc });
    i += ch.length;
  }
  // Reverse sequences of runs at each level from the highest down to the lowest odd one.
  const max = Math.max(0, ...runs.map((r) => r.level));
  const minOdd = Math.min(...runs.map((r) => r.level).filter((l) => l % 2), max + 1);
  for (let lv = max; lv >= minOdd; lv--)
    for (let a = 0; a < runs.length; ) {
      if (runs[a].level < lv) {
        a++;
        continue;
      }
      let b = a;
      while (b < runs.length && runs[b].level >= lv) b++;
      runs.splice(a, b - a, ...runs.slice(a, b).reverse());
      a = b;
    }
  return runs.map((r) => ({ text: r.text, rtl: r.level % 2 === 1 }));
}

/**
 * @typedef {{gid: number, ax: number, dx: number, dy: number}} Glyph In ems.
 * @typedef {{key: string, font: any, upem: number, paths: Map<number, Path2D | null>, ext: Map<number, any>}} Font
 */

export function createShaper() {
  /** @type {Map<string, Font | null>} */
  const fonts = new Map();
  /** @type {Map<string, Glyph[]>} */
  const shaped = new Map();
  const stats = { shaped: 0, ms: 0 };
  return {
    stats,
    /**
     * The HarfBuzz font for a style, or null (no bytes for it: type falls back to line stamps).
     * @param {{family: string, weight: number, italic: boolean}} st
     */
    fontFor(st) {
      const k = `${st.family}|${st.weight}|${st.italic ? 1 : 0}`;
      if (fonts.has(k)) return fonts.get(k) ?? null;
      const g = /** @type {any} */ (globalThis);
      const bytes = g.__fontFiles?.get(k);
      /** @type {Font | null} */
      let f = null;
      if (bytes && g.hb) {
        const face = new g.hb.Face(new g.hb.Blob(bytes), 0);
        f = { key: k, font: new g.hb.Font(face), upem: face.upem, paths: new Map(), ext: new Map() };
      }
      fonts.set(k, f);
      return f;
    },
    /**
     * A line shaped: its glyphs in visual order (right-to-left runs come out reversed, as drawn).
     * @param {Font} f
     * @param {string} text
     */
    shape(f, text) {
      const k = `${f.key}\u0000${text}`;
      let g = shaped.get(k);
      if (g) return g;
      const t0 = performance.now();
      const hb = /** @type {any} */ (globalThis).hb;
      /** @type {Glyph[]} */
      const out = [];
      for (const run of runsOf(text)) {
        const buf = new hb.Buffer();
        buf.addText(run.text);
        buf.setDirection(run.rtl ? hb.Direction.RTL : hb.Direction.LTR);
        buf.guessSegmentProperties();
        hb.shape(f.font, buf);
        const infos = buf.getGlyphInfos();
        const pos = buf.getGlyphPositions();
        infos.forEach((/** @type {any} */ inf, /** @type {number} */ i) =>
          out.push({ gid: inf.codepoint, ax: pos[i].xAdvance / f.upem, dx: pos[i].xOffset / f.upem, dy: pos[i].yOffset / f.upem }),
        );
        buf.destroy?.();
      }
      g = out;
      shaped.set(k, /** @type {Glyph[]} */ (g));
      stats.shaped++;
      stats.ms += performance.now() - t0;
      return /** @type {Glyph[]} */ (g);
    },
    /** @param {Font} f @param {number} gid */
    path(f, gid) {
      let p = f.paths.get(gid);
      if (p === undefined) {
        const d = f.font.glyphToPath(gid);
        p = d ? new Path2D(d) : null;
        f.paths.set(gid, p);
      }
      return p;
    },
    /**
     * Ink box in ems, y up: x0, y0 (bottom), x1, y1 (top); null for a glyph with no ink (a space).
     * @param {Font} f @param {number} gid
     */
    box(f, gid) {
      let e = f.ext.get(gid);
      if (e === undefined) {
        const x = f.font.glyphExtents(gid);
        e = x && x.width > 0 && x.height !== 0
          ? [x.xBearing / f.upem, (x.yBearing + x.height) / f.upem, (x.xBearing + x.width) / f.upem, x.yBearing / f.upem]
          : null;
        f.ext.set(gid, e);
      }
      return e;
    },
  };
}
