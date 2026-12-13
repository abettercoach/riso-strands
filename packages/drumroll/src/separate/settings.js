// Separating (prepress: colour separation; docs/decisions/NNNN-images.md): a picture into an amount
// of each ink per pixel. The settings, and the JS reference the GPU pass is tested against.
//
// Only the style "ink" so far: a greyscale picture printed in one ink. "posterize", "channels" and
// "match" are to come as more cases of STYLES, separatePixel() and the shader's style() (glsl.js).

/** Styles this version separates. */
export const STYLES = /** @type {const} */ (["ink"]);

/**
 * How to separate a picture. Names are proposed (the images draft).
 * @typedef {object} SeparationSettings
 * @property {"ink"} style
 * @property {number[]} inks The plates (drum indices) written; "ink" uses `inks[0]`.
 * @property {number} [density] 0–2, default 1: the ink amount's multiplier, applied last.
 * @property {number} [brightness] -1 to 1, default 0 (unchanged).
 * @property {number} [contrast] -1 to 1, default 0 (unchanged).
 * @property {boolean} [invert] A negative, default false.
 */

/**
 * The settings with defaults filled in, checked against the number of inks; throws on anything
 * out of range.
 * @param {SeparationSettings} s
 * @param {number} inkCount
 */
export function settled(s, inkCount) {
  if (!STYLES.includes(s?.style))
    throw new Error(`drumroll: unknown separation style "${s?.style}" (${STYLES.join(", ")})`);
  const ink = s.inks?.[0];
  if (!Number.isInteger(ink) || ink < 0 || ink >= inkCount)
    throw new RangeError(`drumroll: separation ink ${ink} isn't one of the ${inkCount} inks`);
  const range = (
    /** @type {string} */ k,
    /** @type {number} */ v,
    /** @type {number} */ lo,
    /** @type {number} */ hi,
  ) => {
    if (!(typeof v === "number" && v >= lo && v <= hi))
      throw new RangeError(`drumroll: separation ${k} ${v} isn't within ${lo}–${hi}`);
    return v;
  };
  return {
    style: s.style,
    inks: [ink],
    density: range("density", s.density ?? 1, 0, 2),
    brightness: range("brightness", s.brightness ?? 0, -1, 1),
    contrast: range("contrast", s.contrast ?? 0, -1, 1),
    invert: !!s.invert,
  };
}

const clamp01 = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));

/**
 * The tone of a pixel, 0 black to 1 white, after the tone settings. Provisional formulas, to be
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
 * One pixel's ink amounts: the reference for the GPU pass.
 * "ink": the Rec. 709 luma of the sRGB-encoded values (not linearised), over white by straight
 * alpha, then tone(); the amount (1 − tone) × density, clamped to 0–1, goes to `inks[0]`.
 * @param {ArrayLike<number>} rgba Four numbers 0–1, straight (not premultiplied) alpha.
 * @param {SeparationSettings} settings
 * @param {number} inkCount
 * @returns {number[]} One amount 0–1 per ink.
 */
export function separatePixel(rgba, settings, inkCount) {
  const s = settled(settings, inkCount);
  const out = new Array(inkCount).fill(0);
  const luma = 0.2126 * rgba[0] + 0.7152 * rgba[1] + 0.0722 * rgba[2];
  const v = rgba[3] * luma + (1 - rgba[3]);
  out[s.inks[0]] = clamp01((1 - tone(v, s)) * s.density);
  return out;
}

/** A key that changes when the separation would: settings with defaults, and the ink count. */
export function settingsKey(/** @type {SeparationSettings} */ settings, /** @type {number} */ inkCount) {
  const s = settled(settings, inkCount);
  return `${inkCount}|${s.style}|${s.inks.join()}|${s.density}|${s.brightness}|${s.contrast}|${+s.invert}`;
}
