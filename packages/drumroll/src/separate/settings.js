// Separating (prepress: colour separation; docs/decisions/NNNN-images.md): a picture into an amount
// of each ink per pixel. The settings, and the JS reference the GPU pass is tested against.
//
// Styles: "ink" (a greyscale picture in one ink), "posterize" (tone bands, each one ink solid or
// nothing) and "channels" (C, M, Y and K each sent to an ink). "match" is to come as one more case
// of STYLES, separatePixel() and the shader (glsl.js). Every formula here is provisional, to be
// settled with the owner.

import { MAX_DRUMS } from "../color/model.js";

/** Styles this version separates. */
export const STYLES = /** @type {const} */ (["ink", "posterize", "channels"]);
/** Bands a posterized picture may have. */
export const MAX_BANDS = 8;
/** The process channels, in order. */
export const CHANNELS = /** @type {const} */ (["c", "m", "y", "k"]);

/**
 * Where something goes: a drum's index, or amounts by drum index (0–2 each); null for nothing.
 * @typedef {number | null | Record<number, number>} InkTarget
 */

/**
 * How to separate a picture. Names are proposed (the images draft).
 * @typedef {object} SeparationSettings
 * @property {"ink" | "posterize" | "channels"} style
 * @property {number[]} [inks] "ink": the plate (drum index) written, `inks[0]`.
 * @property {{from: number, ink: InkTarget}[]} [bands] "posterize": at most 8, sorted by `from`
 *   (0–1, the first 0); a pixel whose tone (0 black to 1 white) is at or above a band's `from` and
 *   below the next one's gets that band's ink.
 * @property {Partial<Record<"c" | "m" | "y" | "k", InkTarget>>} [channels] "channels": where each
 *   goes; black is taken out of the other three only when `k` goes somewhere.
 * @property {Partial<Record<"c" | "m" | "y" | "k", number>>} [strength] "channels": 0–2, default 1.
 * @property {number | Record<number, number>} [density] 0–2, default 1: each ink's amount is
 *   multiplied by it last (one number for all, or by drum index), then clamped to 0–1.
 * @property {number} [brightness] -1 to 1, default 0 (unchanged).
 * @property {number} [contrast] -1 to 1, default 0 (unchanged).
 * @property {boolean} [invert] A negative, default false.
 */

/**
 * @param {string} k @param {unknown} v @param {number} lo @param {number} hi
 * @returns {number}
 */
const range = (k, v, lo, hi) => {
  if (!(typeof v === "number" && v >= lo && v <= hi))
    throw new RangeError(`drumroll: separation ${k} ${v} isn't within ${lo}–${hi}`);
  return v;
};

/**
 * Amounts by drum, for `inkCount` drums.
 * @param {string} k @param {InkTarget | undefined} t @param {number} inkCount
 * @returns {number[] | null} Null for nothing.
 */
function target(k, t, inkCount) {
  if (t === null || t === undefined) return null;
  const out = new Array(inkCount).fill(0);
  const set = (/** @type {number} */ d, /** @type {number} */ a) => {
    if (!Number.isInteger(d) || d < 0 || d >= inkCount)
      throw new RangeError(`drumroll: separation ${k}: ink ${d} isn't one of the ${inkCount} inks`);
    out[d] = range(`${k} amount`, a, 0, 2);
  };
  if (typeof t === "number") set(t, 1);
  else for (const [d, a] of Object.entries(t)) set(Number(d), a);
  return out;
}

/**
 * The settings with defaults filled in, checked against the number of inks; throws on anything
 * out of range. "ink" keeps the shape it always had (one ink, one density).
 * @param {SeparationSettings} s
 * @param {number} inkCount
 */
export function settled(s, inkCount) {
  if (!STYLES.includes(s?.style))
    throw new Error(`drumroll: unknown separation style "${s?.style}" (${STYLES.join(", ")})`);
  // Pass 2 reads a picture's inks for at most MAX_DRUMS drums: a texture past them nothing reads.
  if (s.style !== "ink" && !(Number.isInteger(inkCount) && inkCount >= 1 && inkCount <= MAX_DRUMS))
    throw new RangeError(
      `drumroll: a separation of several inks holds 1 to ${MAX_DRUMS} inks, got ${inkCount}`,
    );
  const tones = {
    brightness: range("brightness", s.brightness ?? 0, -1, 1),
    contrast: range("contrast", s.contrast ?? 0, -1, 1),
    invert: !!s.invert,
  };
  const dens = s.density ?? 1;
  /** @param {number} d */
  const densityOf = (d) =>
    range("density", typeof dens === "number" ? dens : Object.hasOwn(dens, d) ? dens[d] : 1, 0, 2);
  if (typeof dens === "object")
    for (const d of Object.keys(dens))
      if (!(Number(d) >= 0 && Number(d) < inkCount))
        throw new RangeError(`drumroll: separation density for ink ${d}, which isn't one of the ${inkCount}`);
  if (s.style === "ink") {
    const ink = /** @type {number} */ (s.inks?.[0]);
    if (!Number.isInteger(ink) || ink < 0 || ink >= inkCount)
      throw new RangeError(`drumroll: separation ink ${ink} isn't one of the ${inkCount} inks`);
    return { style: s.style, inks: [ink], density: densityOf(ink), ...tones };
  }
  const density = Array.from({ length: inkCount }, (_, d) => densityOf(d));
  if (s.style === "posterize") {
    const b = s.bands;
    if (!Array.isArray(b) || b.length < 1 || b.length > MAX_BANDS)
      throw new RangeError(`drumroll: separation bands: 1 to ${MAX_BANDS} of them`);
    const bands = b.map((band, i) => {
      const from = range(`bands[${i}].from`, band?.from, 0, 1);
      if (i === 0 && from !== 0) throw new RangeError("drumroll: separation bands: the first starts at 0");
      if (i > 0 && !(from > b[i - 1].from))
        throw new RangeError("drumroll: separation bands: sorted by from, each above the last");
      return { from, amounts: target(`bands[${i}]`, band.ink, inkCount) ?? new Array(inkCount).fill(0) };
    });
    return {
      style: s.style,
      bands,
      edges: bands.map((x) => edge(x.from, tones)),
      density,
      ...tones,
      inks: touched(bands.map((x) => x.amounts)),
    };
  }
  const ch = s.channels ?? {};
  for (const k of Object.keys(ch))
    if (!CHANNELS.includes(/** @type {any} */ (k)))
      throw new RangeError(`drumroll: separation channel "${k}"`);
  /** @type {Record<string, number[] | null>} */
  const channels = {};
  /** @type {Record<string, number>} */
  const strength = {};
  for (const k of CHANNELS) {
    channels[k] = target(`channels.${k}`, ch[k], inkCount);
    strength[k] = range(`strength.${k}`, s.strength?.[k] ?? 1, 0, 2);
  }
  if (CHANNELS.every((k) => !channels[k]))
    throw new RangeError("drumroll: separation channels: none goes anywhere");
  return {
    style: s.style,
    channels,
    strength,
    density,
    ...tones,
    inks: touched(CHANNELS.map((k) => channels[k])),
  };
}

/** The drums any of these amounts put ink on. @param {(number[] | null)[]} vs */
function touched(vs) {
  /** @type {number[]} */
  const out = [];
  for (const v of vs) for (const [d, a] of (v ?? []).entries()) if (a > 0 && !out.includes(d)) out.push(d);
  return out.sort((a, b) => a - b);
}

const clamp01 = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));

/**
 * The tone of a value, 0 black to 1 white, after the tone settings. Provisional formulas, to be
 * settled with the owner: brightness adds (v + b), contrast scales about mid grey
 * ((v − 0.5)(1 + c) + 0.5, so −1 is flat grey and 1 doubles the slope), each clamped to 0–1; then
 * invert. The shader's tone() is the same arithmetic.
 * @param {number} v @param {{brightness: number, contrast: number, invert: boolean}} s
 */
export function tone(v, s) {
  let t = clamp01(v + s.brightness);
  t = clamp01((t - 0.5) * (1 + s.contrast) + 0.5);
  return s.invert ? 1 - t : t;
}

/**
 * A posterized pixel's luma as a whole number, exactly: 2126 r + 7152 g + 722 b over its 8-bit
 * channels, put over white by its 8-bit alpha (a · luma + (255 − a) · 2550000). 0 is black,
 * LUMA_WHITE white. Whole numbers below 2^31, so the shader works it out exactly in ints.
 * @param {number} r @param {number} g @param {number} b @param {number} a 0–255 each.
 */
export const exactLuma = (r, g, b, a) => a * (2126 * r + 7152 * g + 722 * b) + (255 - a) * 2550000;
export const LUMA_WHITE = 255 * 2550000;

/**
 * Where a band starts, on exactLuma's scale (provisional rule, so a posterized picture's layers
 * are the same on every device): a pixel is in the band when tone(luma / LUMA_WHITE) ≥ `from`, in
 * double precision. tone() never falls as luma rises (or never rises, inverted), so that holds
 * from one whole number on: the edge, found once here; the reference and the shader then compare
 * whole numbers. Not inverted: luma ≥ edge is in the band (LUMA_WHITE + 1: never); inverted:
 * luma ≤ edge (−1: never).
 * @param {number} from @param {{brightness: number, contrast: number, invert: boolean}} t
 */
export function edge(from, t) {
  const inBand = (/** @type {number} */ l) => tone(l / LUMA_WHITE, t) >= from;
  // The first whole number in the band (not inverted) or the first past it (inverted).
  let lo = 0;
  let hi = LUMA_WHITE + 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (inBand(mid) !== t.invert) hi = mid;
    else lo = mid + 1;
  }
  return t.invert ? lo - 1 : lo;
}

/**
 * One pixel's ink amounts: the reference for the GPU pass. Each style first puts the pixel over
 * white by its straight alpha.
 *
 * "ink": the Rec. 709 luma of the sRGB-encoded values (not linearised), then tone(); the amount
 * (1 − tone) × density, clamped to 0–1, goes to `inks[0]`.
 *
 * "posterize": the same tone, then the band it falls in (at or above its `from`, below the next
 * band's): that band's amounts × each ink's density, clamped. The tone is compared at the pixel's
 * exact luma with each band's edge(), as whole numbers: the channels are taken as 8-bit.
 *
 * "channels" (provisional; the simplest conversion that holds up): tone() on each of r, g and b
 * (encoded values), then c = 1 − r, m = 1 − g, y = 1 − b; when `k` goes somewhere, k = min(c, m, y)
 * is taken out of all three (all of the grey goes to black), else k = 0 and nothing is taken out.
 * Each channel × its strength, sent to its amounts; the inks' sums × density, clamped.
 * @param {ArrayLike<number>} rgba Four numbers 0–1, straight (not premultiplied) alpha.
 * @param {SeparationSettings} settings
 * @param {number} inkCount
 * @returns {number[]} One amount 0–1 per ink.
 */
export function separatePixel(rgba, settings, inkCount) {
  const s = /** @type {any} */ (settled(settings, inkCount));
  const out = new Array(inkCount).fill(0);
  const a = rgba[3];
  const over = (/** @type {number} */ v) => a * v + (1 - a);
  if (s.style === "channels") {
    const c0 = 1 - tone(over(rgba[0]), s);
    const m0 = 1 - tone(over(rgba[1]), s);
    const y0 = 1 - tone(over(rgba[2]), s);
    const k = s.channels.k ? Math.min(c0, m0, y0) : 0;
    const v = { c: c0 - k, m: m0 - k, y: y0 - k, k };
    for (const ch of CHANNELS) {
      const to = s.channels[ch];
      if (to) for (let d = 0; d < inkCount; d++) out[d] += v[ch] * s.strength[ch] * to[d];
    }
    return out.map((x, d) => clamp01(x * s.density[d]));
  }
  const luma = 0.2126 * rgba[0] + 0.7152 * rgba[1] + 0.0722 * rgba[2];
  const t = tone(over(luma), s);
  if (s.style === "ink") {
    out[s.inks[0]] = clamp01((1 - t) * s.density);
    return out;
  }
  const [R, G, B, A] = Array.from(rgba, (v) => Math.round(clamp01(v) * 255));
  const l = exactLuma(R, G, B, A);
  let b = 0;
  for (let i = 1; i < s.bands.length; i++) if (s.invert ? l <= s.edges[i] : l >= s.edges[i]) b = i;
  return s.bands[b].amounts.map((/** @type {number} */ x, /** @type {number} */ d) =>
    clamp01(x * s.density[d]),
  );
}

/** A key that changes when the separation would: settings with defaults, and the ink count. */
export function settingsKey(/** @type {SeparationSettings} */ settings, /** @type {number} */ inkCount) {
  const s = /** @type {any} */ (settled(settings, inkCount));
  if (s.style === "ink")
    return `${inkCount}|${s.style}|${s.inks.join()}|${s.density}|${s.brightness}|${s.contrast}|${+s.invert}`;
  return `${inkCount}|${JSON.stringify(s)}`;
}
