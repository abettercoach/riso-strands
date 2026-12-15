// Shaping (ADR-0017): a line becomes glyphs, with their advances and offsets in ems, as the font
// has them: ligatures, joined forms, conjuncts, kerning, marks. A line is first split into runs by
// bidi level (the Unicode bidirectional algorithm) and script; each run is shaped by HarfBuzz with
// its own direction and script, and the runs are put in visual order. Outlines and ink boxes are
// read once per glyph. Fonts come as bytes: TrueType or OpenType, or WOFF2, decompressed first
// (HarfBuzz doesn't read WOFF2) with wawoff2, Google's reference decoder. A variable font is set at
// the text's weight and, if it has the axis, its optical size from the text's size, as browsers do
// (font-optical-sizing: auto); its other axes stay at their defaults.

/** @type {any} HarfBuzz, bidi-js and the WOFF2 decoder, once `libs()` has loaded them. */
let hb;
/** @type {any} */
let bidi;
/** @type {any} */
let woff2;
/** @type {Promise<void> | null} */
let loading = null;
/** Loads what shaping needs, once (HarfBuzz's WebAssembly started, the WOFF2 decoder running). */
function libs() {
  loading ??= import("./shaper-libs.js").then(async (m) => {
    await /** @type {any} */ (m.hb).ready;
    await new Promise((resolve) => {
      if (m.woff2.calledRun) resolve(undefined);
      else m.woff2.onRuntimeInitialized = () => resolve(undefined);
    });
    hb = m.hb;
    woff2 = m.woff2;
    bidi = m.bidiFactory();
  });
  return loading;
}
/** Scripts told apart when splitting a line (others are left to HarfBuzz's guess). */
const SCRIPTS = /** @type {[string, RegExp][]} */ (
  [
    "Latin",
    "Greek",
    "Cyrillic",
    "Armenian",
    "Georgian",
    "Arabic",
    "Hebrew",
    "Syriac",
    "Thaana",
    "Devanagari",
    "Bengali",
    "Gurmukhi",
    "Gujarati",
    "Oriya",
    "Tamil",
    "Telugu",
    "Kannada",
    "Malayalam",
    "Sinhala",
    "Thai",
    "Lao",
    "Tibetan",
    "Myanmar",
    "Khmer",
    "Ethiopic",
    "Han",
    "Hiragana",
    "Katakana",
    "Hangul",
  ].map((name) => [name, new RegExp(`\\p{Script=${name}}`, "u")])
);
const NEUTRAL = /[\p{Script=Common}\p{Script=Inherited}]/u;
/** @param {string} ch */
const scriptOf = (ch) => (NEUTRAL.test(ch) ? "" : (SCRIPTS.find(([, re]) => re.test(ch))?.[0] ?? "Other"));

/**
 * A line's runs in visual order: text of one bidi level and one script (neutrals join the run
 * they're in).
 * @param {string} text
 * @returns {{text: string, rtl: boolean}[]}
 */
export function runsOf(text) {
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
 * @typedef {{gid: number, ax: number, dx: number, dy: number}} Glyph Advance and offsets in ems.
 * @typedef {{key: string, font: any, upem: number, skew: number, bold: boolean, paths: Map<number, Path2D | null>, boxes: Map<number, number[] | null>, outlines?: Map<number, [string, number[]][]>}} Font
 *   `skew` and `bold`: the browser's synthesized italic and bold, which glyphs take on (see `match`).
 * @typedef {{key: string, family: string, weight: number, italic: boolean, face: any, upem: number, axes: Record<string, {min: number, max: number}>, instances: Map<string, Font>}} Face
 * @typedef {{weight: number, italic: boolean, bold: boolean, slant: boolean}} Match The face the
 *   browser would use for a style; `bold`, `slant`: the browser would embolden or slant it.
 */

/** Whether bytes are a font HarfBuzz reads (TrueType, OpenType, a collection), not WOFF or WOFF2. */
export function shapeable(/** @type {ArrayBuffer} */ bytes) {
  if (bytes.byteLength < 4) return false;
  const tag = new DataView(bytes).getUint32(0);
  return tag === 0x00010000 || tag === 0x4f54544f || tag === 0x74727565 || tag === 0x74746366; // OTTO, true, ttcf
}

/**
 * A font's bytes as HarfBuzz reads them: as they are (TrueType, OpenType), decompressed (WOFF2), or
 * null (WOFF, or not a font).
 * @param {ArrayBuffer} bytes
 * @returns {Promise<ArrayBuffer | null>}
 */
export async function sfnt(bytes) {
  if (shapeable(bytes)) return bytes;
  if (bytes.byteLength < 4 || new DataView(bytes).getUint32(0) !== 0x774f4632) return null; // wOF2
  await libs();
  const out = woff2.decompress(new Uint8Array(bytes));
  if (!out) return null;
  const copy = new Uint8Array(out.length);
  copy.set(out);
  return shapeable(copy.buffer) ? copy.buffer : null;
}

/**
 * How far the browser's synthesized bold moves a glyph's edge out, in ems, at a text size (px): Skia
 * strokes and fills the outline with a stroke of size × 1/24 at 9 px and below, × 1/32 from 36 px,
 * interpolated between (SkTextFormatParams.h kStdFakeBoldInterpKeys/Values, SkScalerContext.cpp);
 * the edge moves out half that.
 * @param {number} size
 */
export function boldOf(size) {
  const t = Math.min(1, Math.max(0, (size - 9) / (36 - 9)));
  return (1 / 24 + (1 / 32 - 1 / 24) * t) / 2;
}

export function createShaper() {
  /** Shaping loaded: HarfBuzz started (the build loads its WebAssembly; unbundled, it's ready on import). */
  const ready = libs();
  /** @type {Map<string, Face>} */
  const fonts = new Map();
  /** @type {Map<string, Glyph[]>} */
  const shaped = new Map();
  /** @param {string} family @param {number} weight @param {boolean} italic */
  const keyOf = (family, weight, italic) => `${family}|${weight}|${italic ? 1 : 0}`;
  return {
    ready,
    /**
     * Gives the shaper a font's bytes (once HarfBuzz is ready); false if it can't read them.
     * @param {string} family @param {number} weight @param {boolean} italic @param {ArrayBuffer} bytes
     */
    add(family, weight, italic, bytes) {
      if (!shapeable(bytes)) return false;
      const face = new hb.Face(new hb.Blob(bytes), 0);
      const key = keyOf(family, weight, italic);
      fonts.set(key, {
        key,
        family,
        weight,
        italic,
        face,
        upem: face.upem,
        axes: face.getAxisInfos() ?? {},
        instances: new Map(),
      });
      for (const k of shaped.keys()) if (k.startsWith(`${key}\u0000`)) shaped.delete(k);
      return true;
    },
    /**
     * The face of a family the browser would use for a style (CSS Fonts 4, font matching): an italic
     * face for italic if there's one (else an upright one, slanted), then the weight: the one asked
     * for, else by the spec's order (below 400, lighter first; 400–500, up to 500 then lighter; above
     * 500, heavier first). Null if the shaper has no face of the family.
     * @param {{family: string, weight: number, italic: boolean}} st
     * @returns {(Match & {fc: Face}) | null}
     */
    match(st) {
      const faces = [...fonts.values()].filter((f) => f.family === st.family);
      if (!faces.length) return null;
      let pool = faces.filter((f) => f.italic === st.italic);
      const slanted = !pool.length && st.italic;
      if (!pool.length) pool = faces;
      const w = st.weight;
      /** @param {number} fw */
      const rank = (fw) => {
        if (fw === w) return [0, 0];
        if (w >= 400 && w <= 500) {
          if (fw > w && fw <= 500) return [1, fw];
          if (fw < w) return [2, -fw];
          return [3, fw];
        }
        if (w < 400) return fw < w ? [1, -fw] : [2, fw];
        return fw > w ? [1, fw] : [2, -fw];
      };
      const fc = pool.reduce((best, f) => {
        const [a, b] = rank(f.weight);
        const [c, d] = rank(best.weight);
        return a < c || (a === c && b < d) ? f : best;
      });
      // Browsers embolden a bold style set in a face that isn't, and slant an italic one set in an
      // upright face (Blink, css_segmented_font_face.cc: asked for 600 or more and the face under 600;
      // asked for italic and the face upright).
      const bold = w >= 600 && fc.weight < 600;
      return { fc, weight: fc.weight, italic: fc.italic, bold, slant: slanted };
    },
    /**
     * The font for a style, if the shaper has its bytes: the face the browser would use (`match`),
     * slanted and emboldened where the browser would; for a variable font, the instance at that
     * face's weight (what a FontFace of one weight sets) and optical size (the text's size in artwork
     * units, whole), made on first use.
     * @param {{family: string, weight: number, italic: boolean, size: number}} st
     */
    fontFor(st) {
      const m = this.match(st);
      if (!m) return null;
      const fc = m.fc;
      const at = (/** @type {string} */ tag, /** @type {number} */ v) =>
        Math.min(fc.axes[tag].max, Math.max(fc.axes[tag].min, v));
      /** @type {[string, number][]} */
      const vars = [];
      if (fc.axes.wght) vars.push(["wght", at("wght", fc.weight)]);
      if (fc.axes.opsz) vars.push(["opsz", at("opsz", Math.round(st.size))]);
      if (fc.axes.ital && st.italic) vars.push(["ital", at("ital", 1)]);
      const synth = `${m.slant ? "|slant" : ""}${m.bold ? "|bold" : ""}`;
      const key0 = vars.length ? `${fc.key}|${vars.map(([t, v]) => t + v).join(",")}` : fc.key;
      const key = `${key0}${synth}`;
      let f = fc.instances.get(key);
      if (!f) {
        const font = new hb.Font(fc.face);
        if (vars.length) font.setVariations(vars.map(([t, v]) => new hb.Variation(t, v)));
        // Blink's synthesized italic is a skew of a quarter (font_platform_data_mac.mm: setSkewX(-1/4),
        // y down); advances don't change.
        f = {
          key,
          font,
          upem: fc.upem,
          skew: m.slant ? 0.25 : 0,
          bold: m.bold,
          paths: new Map(),
          boxes: new Map(),
        };
        fc.instances.set(key, f);
      }
      return f;
    },
    /**
     * A line shaped: its glyphs in visual order.
     * @param {Font} f
     * @param {string} text
     */
    shape(f, text) {
      const k = `${f.key}\u0000${text}`;
      const done = shaped.get(k);
      if (done) return done;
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
        for (let i = 0; i < infos.length; i++)
          out.push({
            gid: infos[i].codepoint,
            ax: pos[i].xAdvance / f.upem,
            dx: pos[i].xOffset / f.upem,
            dy: pos[i].yOffset / f.upem,
          });
      }
      if (shaped.size > 20000) shaped.clear();
      shaped.set(k, out);
      return out;
    },
    /** @param {Font} f @param {number} gid */
    path(f, gid) {
      let p = f.paths.get(gid);
      if (p === undefined) {
        // In font units, from the outline (slanted if the font is).
        const o = this.outline(f, gid);
        const u = f.upem;
        if (o.length) {
          const q = new Path2D();
          for (const [c, n] of o) {
            if (c === "M") q.moveTo(n[0] * u, n[1] * u);
            else if (c === "L") q.lineTo(n[0] * u, n[1] * u);
            else if (c === "Q") q.quadraticCurveTo(n[0] * u, n[1] * u, n[2] * u, n[3] * u);
            else if (c === "C") q.bezierCurveTo(n[0] * u, n[1] * u, n[2] * u, n[3] * u, n[4] * u, n[5] * u);
            else q.closePath();
          }
          p = q;
        } else p = null;
        f.paths.set(gid, p);
      }
      return p;
    },
    /**
     * A glyph's outline as commands in ems, y up: M, L, Q, C (absolute) and Z.
     * @param {Font} f @param {number} gid
     * @returns {[string, number[]][]}
     */
    outline(f, gid) {
      f.outlines ??= new Map();
      let o = f.outlines.get(gid);
      if (!o) {
        o = [];
        const re = /([MLQCZ])([^MLQCZ]*)/g;
        const d = f.font.glyphToPath(gid);
        for (const m of d.matchAll(re)) {
          const t = m[2].trim();
          const n = t ? t.split(/[\s,]+/).map((/** @type {string} */ v) => Number(v) / f.upem) : [];
          // Slanted: x moves by the skew times the height (y up).
          if (f.skew) for (let i = 0; i + 1 < n.length; i += 2) n[i] += f.skew * n[i + 1];
          o.push([m[1], n]);
        }
        f.outlines.set(gid, o);
      }
      return o;
    },
    /**
     * A glyph's ink box in ems, y up (x0, y0, x1, y1); null for a glyph with no ink (a space).
     * @param {Font} f @param {number} gid
     */
    box(f, gid) {
      let b = f.boxes.get(gid);
      if (b === undefined) {
        const x = f.font.glyphExtents(gid);
        b =
          x && x.width > 0 && x.height !== 0
            ? [
                x.xBearing / f.upem,
                (x.yBearing + x.height) / f.upem,
                (x.xBearing + x.width) / f.upem,
                x.yBearing / f.upem,
              ]
            : null;
        // Slanted: the sheared box (x moves by the skew times the height of its bottom and top).
        if (b && f.skew)
          b = [b[0] + f.skew * Math.min(b[1], b[3]), b[1], b[2] + f.skew * Math.max(b[1], b[3]), b[3]];
        // Emboldened: up to 1/48 em out (see `boldOf`).
        if (b && f.bold) b = [b[0] - 1 / 48, b[1] - 1 / 48, b[2] + 1 / 48, b[3] + 1 / 48];
        f.boxes.set(gid, b);
      }
      return b;
    },
    /** Forgets every font (fonts changed). */
    clear() {
      fonts.clear();
      shaped.clear();
    },
  };
}
