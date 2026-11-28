// Lookup textures for the elliptical dot and the bayer screen, made once per sketch.

/** @type {WeakMap<object, {elliptical?: any, bayer?: any}>} */
const cache = new WeakMap();

/** @param {any} p */
function entry(p) {
  let c = cache.get(p);
  if (!c) {
    c = {};
    cache.set(p, c);
  }
  return c;
}

/**
 * How much faster the elliptical dot's distance grows across its short axis than along its long
 * one (the ellipses are √1.5 ≈ 1.22 times as long as wide). 1.5 makes neighbors chain at 40%
 * and the holes part at 60%, as printers describe the elliptical (chain) dot.
 */
export const STRETCH = 1.5;

/**
 * The elliptical dot's spot value at a point of a quarter cell (x, y in 0–1, the dot's center at
 * 0, 0), 0–1: from the elliptical distances d to the dot's center and c to the hole's (the
 * corner), (d − c) / (d + c). Dots grow as near-ellipses from the center, holes shrink the same
 * way toward the corner, and the value has no jump between them, so the shader can antialias
 * every edge evenly.
 * @param {number} x
 * @param {number} y
 */
export function ellipticalSpot(x, y) {
  const d = Math.sqrt(x * x + y * y * STRETCH);
  const c = Math.sqrt((1 - x) ** 2 + (1 - y) ** 2 * STRETCH);
  return d + c > 0 ? 0.5 + (0.5 * (d - c)) / (d + c) : 0.5;
}

/** Entries in the elliptical dot's threshold table. */
export const LUT_SIZE = 1024;

/**
 * For each tone (k / (LUT_SIZE − 1)), the spot distance below which a cell has exactly that
 * share of ink. Thresholding the spot against it inks the tone's area.
 */
export function ellipticalThresholds() {
  const N = 512;
  const spots = new Float64Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) spots[j * N + i] = ellipticalSpot((i + 0.5) / N, (j + 0.5) / N);
  spots.sort();
  const out = new Float64Array(LUT_SIZE);
  for (let k = 0; k < LUT_SIZE; k++) {
    const q = (k / (LUT_SIZE - 1)) * (spots.length - 1);
    const i = Math.floor(q);
    out[k] = spots[i] + (spots[Math.min(i + 1, spots.length - 1)] - spots[i]) * (q - i);
  }
  out[0] = 0;
  out[LUT_SIZE - 1] = 1;
  return out;
}

/**
 * The elliptical dot's threshold table as a 1024×1 texture, 16 bits per entry: red is the high
 * byte, green the low (8 bits would put the dot's edge on steps). The shader reads texel centers
 * and interpolates itself.
 * @param {any} p
 */
export function ellipticalTexture(p) {
  const c = entry(p);
  if (!c.elliptical) {
    const thresholds = ellipticalThresholds();
    const img = p.createImage(LUT_SIZE, 1);
    img.loadPixels();
    for (let k = 0; k < LUT_SIZE; k++) {
      const v = Math.round(thresholds[k] * 65535);
      img.pixels.set([v >> 8, v & 255, 0, 255], 4 * k);
    }
    img.updatePixels();
    c.elliptical = img;
  }
  return c.elliptical;
}

/**
 * The 8×8 Bayer matrix of ordered dither, thresholds (k + 0.5) / 64 as gray.
 * @param {any} p
 */
export function bayerTexture(p) {
  const c = entry(p);
  if (!c.bayer) {
    // Built by recursion: each level tiles the previous one four times, offset in a 2×2 pattern.
    let m = [[0]];
    for (let n = 1; n < 8; n *= 2) {
      const next = Array.from({ length: 2 * n }, () => new Array(2 * n));
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const v = 4 * m[y][x];
          next[y][x] = v;
          next[y][x + n] = v + 2;
          next[y + n][x] = v + 3;
          next[y + n][x + n] = v + 1;
        }
      }
      m = next;
    }
    const img = p.createImage(8, 8);
    img.loadPixels();
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const v = Math.round(((m[y][x] + 0.5) / 64) * 255);
        img.pixels.set([v, v, v, 255], 4 * (y * 8 + x));
      }
    }
    img.updatePixels();
    c.bayer = img;
  }
  return c.bayer;
}
