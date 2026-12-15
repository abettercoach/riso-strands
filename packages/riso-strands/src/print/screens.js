// Lookup textures for the elliptical dot and the bayer screen, made once per sketch. The tables
// are drumroll's.

import { bayerMatrix, ellipticalSpot, ellipticalThresholds, LUT_SIZE, STRETCH } from "drumroll";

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

export { ellipticalSpot, ellipticalThresholds, LUT_SIZE, STRETCH };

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
    const m = bayerMatrix();
    const img = p.createImage(8, 8);
    img.loadPixels();
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const v = m[y * 8 + x];
        img.pixels.set([v, v, v, 255], 4 * (y * 8 + x));
      }
    }
    img.updatePixels();
    c.bayer = img;
  }
  return c.bayer;
}
