// The ink color model (HANDOFF section 2). Plain JS, no p5. The Python reference is
// tools/color-data/gen.py; test/color.test.js checks that they agree.
//
// A riso ink film is a translucent filter on paper. Light goes down through the inks, reflects off
// the paper and comes back up; a small surface reflection `rs` never enters the ink. An ink printed
// onto ink transfers less fully than onto bare paper (`trap`), so print order matters.

import { CIE, INKS } from "./data.js";

/** Surface reflection, fitted to 8 measured two-ink overprints. */
export const RS = 0.035;
/**
 * Ink trapping: how fully an ink transfers onto ink already on the sheet (1 = as onto bare paper),
 * fitted with RS. Not prepress trapping (overlapping colors to hide misregistration).
 */
export const TRAP = 0.7;
/** Number of spectral bands (380–730 nm, 10 nm steps). */
export const BANDS = 36;

/**
 * Looks an ink up by id, or passes an ink object through.
 * @param {import("./data.js").InkName | string | import("./types.js").Ink} ink
 * @returns {import("./types.js").Ink}
 */
export function getInk(ink) {
  if (typeof ink !== "string") return ink;
  const found = INKS[/** @type {import("./data.js").InkName} */ (ink)];
  if (!found) {
    const near = closest(ink, Object.keys(INKS));
    throw new Error(`riso: unknown ink "${ink}".${near ? ` Did you mean "${near}"?` : ""}`);
  }
  return found;
}

/**
 * The name nearest to `word` by edit distance, if it's close enough to be a likely typo.
 * @param {string} word
 * @param {string[]} names
 */
export function closest(word, names) {
  const w = word.toLowerCase();
  let best = "";
  let bestD = Infinity;
  for (const name of names) {
    const n = name.toLowerCase();
    let prev = Array.from({ length: n.length + 1 }, (_, j) => j);
    for (let i = 1; i <= w.length; i++) {
      const row = [i];
      for (let j = 1; j <= n.length; j++) {
        row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (w[i - 1] === n[j - 1] ? 0 : 1));
      }
      prev = row;
    }
    if (prev[n.length] < bestD) {
      bestD = prev[n.length];
      best = name;
    }
  }
  return bestD <= Math.max(2, Math.floor(w.length / 3)) ? best : "";
}

/**
 * The ink film's transmittance (two passes through the film), from a solid and its own sheet's
 * paper.
 * @param {string | import("./types.js").Ink} ink
 * @param {number} [rs]
 * @returns {Float64Array}
 */
export function inkFilm(ink, rs = RS) {
  const { solid, paper } = getInk(ink);
  const T = new Float64Array(BANDS);
  for (let i = 0; i < BANDS; i++) T[i] = (solid[i] - rs) / (paper[i] - rs);
  return T;
}

/**
 * Reflectance of a stack of inks on paper.
 * A lone ink may have T > 1 (a fluorescent ink keeps its glow); in a stack each film is clamped
 * to 1 and only absorbs. That clamp is a stand-in, not a fluorescence model.
 * @param {{film: ArrayLike<number>, density: number}[]} layers In print order, first printed first.
 * @param {ArrayLike<number>} [paper] Paper reflectance; defaults to the reference paper.
 * @param {number} [rs]
 * @param {number} [trap]
 * @returns {Float64Array}
 */
export function overlapSpectrum(layers, paper = CIE.paper, rs = RS, trap = TRAP) {
  const R = new Float64Array(BANDS);
  const alone = layers.length === 1;
  for (let i = 0; i < BANDS; i++) {
    let T = 1;
    for (let k = 0; k < layers.length; k++) {
      const v = layers[k].film[i];
      const t = alone ? Math.max(v, 1e-4) : Math.min(Math.max(v, 1e-4), 1);
      T *= t ** (layers[k].density * (k === 0 ? 1 : trap));
    }
    R[i] = rs + (paper[i] - rs) * T;
  }
  return R;
}

/**
 * CIE XYZ under D65 (2° observer), white Y = 1.
 * @param {ArrayLike<number>} R
 * @returns {[number, number, number]}
 */
export function spectrumToXYZ(R) {
  const W = CIE.W;
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (let i = 0; i < BANDS; i++) {
    X += W[i][0] * R[i];
    Y += W[i][1] * R[i];
    Z += W[i][2] * R[i];
  }
  return [X, Y, Z];
}

/**
 * XYZ to linear sRGB, negatives clipped to 0.
 * @param {ArrayLike<number>} xyz
 * @returns {[number, number, number]}
 */
export function xyzToLinearRGB(xyz) {
  const M = CIE.M;
  /** @param {number[]} m */
  const row = (m) => Math.max(0, m[0] * xyz[0] + m[1] * xyz[1] + m[2] * xyz[2]);
  return [row(M[0]), row(M[1]), row(M[2])];
}

/**
 * @param {ArrayLike<number>} R
 * @returns {[number, number, number]}
 */
export function spectrumToLinearRGB(R) {
  return xyzToLinearRGB(spectrumToXYZ(R));
}

/**
 * One sRGB channel, 0–255, to linear light 0–1.
 * @param {number} v
 */
export function srgb8ToLinear(v) {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * One linear channel, 0–1, to sRGB 0–255 (rounded, clipped).
 * @param {number} v
 */
export function linearToSrgb8(v) {
  const c = Math.min(1, Math.max(0, v));
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
}

let referencePaperRGB = /** @type {[number, number, number] | null} */ (null);

/**
 * Per-channel gain that turns the reference paper into the chosen paper color.
 * (Paper is an RGB gain, not a paper spectrum: HANDOFF 2.4.)
 * @param {ArrayLike<number>} rgb8 Paper color, sRGB 0–255.
 * @returns {[number, number, number]}
 */
export function paperGain(rgb8) {
  referencePaperRGB ??= spectrumToLinearRGB(CIE.paper);
  const ref = referencePaperRGB;
  return [srgb8ToLinear(rgb8[0]) / ref[0], srgb8ToLinear(rgb8[1]) / ref[1], srgb8ToLinear(rgb8[2]) / ref[2]];
}

/**
 * @typedef {object} PrimariesOptions
 * @property {(string | import("./types.js").Ink)[]} inks One per drum.
 * @property {number[]} [density] Per drum, 1 = a normal film. Default 1.
 * @property {number[]} [order] Print order as drum indices, first printed first. Default 0, 1, 2…
 * @property {ArrayLike<number>} [paper] Paper color, sRGB 0–255. Default the reference paper.
 * @property {number} [rs]
 * @property {number} [trap]
 */

/** The most drums the Neugebauer mix supports (ADR-0003: up to 6 in M1). */
export const MAX_DRUMS = 6;

/**
 * The color of every overlap of the drums' inks (the 2^N Neugebauer primaries), in linear sRGB.
 * Entry `mask` is the overlap where drum k is inked if bit k of `mask` is set; entry 0 is paper.
 * @param {PrimariesOptions} options
 * @returns {Float32Array} 3 × 2^N values, RGB per primary.
 */
export function neugebauerPrimaries({ inks, density, order, paper, rs = RS, trap = TRAP }) {
  const n = inks.length;
  if (n < 1 || n > MAX_DRUMS) throw new Error(`riso: 1 to ${MAX_DRUMS} drums, got ${n}`);
  const dens = density ?? inks.map(() => 1);
  const ord = order ?? inks.map((_, i) => i);
  if (ord.length !== n || new Set(ord).size !== n || ord.some((k) => !(k >= 0 && k < n))) {
    throw new Error("riso: order must list each drum index once");
  }
  const films = inks.map((ink) => inkFilm(ink, rs));
  const gain = paper ? paperGain(paper) : [1, 1, 1];
  const out = new Float32Array(3 << n);
  for (let mask = 0; mask < 1 << n; mask++) {
    const layers = ord.filter((k) => mask & (1 << k)).map((k) => ({ film: films[k], density: dens[k] }));
    const rgb = spectrumToLinearRGB(overlapSpectrum(layers, CIE.paper, rs, trap));
    for (let c = 0; c < 3; c++) out[mask * 3 + c] = Math.min(1, rgb[c] * gain[c]);
  }
  return out;
}
