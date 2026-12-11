// The overprint colours as a table a GPU filters in hardware.
//
// Neugebauer's mix with Demichel weights is multilinear interpolation between the 2^N overprint
// colours (the primaries): with coverages a_k, primary m gets the weight Π (bit k of m ? a_k : 1 − a_k).
// For three inks that is exactly what trilinear filtering of a 2 × 2 × 2 3D texture computes at the
// point (a0, a1, a2). So inks 0–2 are the texture's x, y and z, and inks 3 to N − 1 pick one of
// 2^(N−3) blocks stacked along z, which the shader mixes with their own Demichel weights: one
// filtered read for up to three inks, two for four, eight for six, instead of 2^N terms per pixel.
//
// Values are stored as the primaries to the power 1/n, so the mix is the Yule–Nielsen one: the
// shader raises the result to n. Blocks of several ink sets (one per run) stack further along z.

/** Yule–Nielsen n the print uses (ADR-0003). */
export const YN = 1.6;

/**
 * @typedef {object} OverprintTable
 * @property {number} inks N, the inks the table mixes.
 * @property {number} blocks 2^max(0, N − 3): 2 × 2 × 2 blocks, stacked along z.
 * @property {Float32Array} data RGBA texels, 8 per block, x fastest: a 2 × 2 × (2 · blocks) 3D texture.
 */

/**
 * The table for one ink set.
 * @param {ArrayLike<number>} primaries 3 × 2^N linear RGB (`neugebauerPrimaries`): entry `mask`
 *   is the overprint of the inks whose bits are set in `mask`.
 * @param {number} [yn]
 * @returns {OverprintTable}
 */
export function overprintTable(primaries, yn = YN) {
  const count = primaries.length / 3;
  const inks = Math.log2(count);
  if (!Number.isInteger(inks) || inks < 1 || inks > 6)
    throw new Error("drumroll: 3 × 2^N primaries, N from 1 to 6");
  const blocks = 1 << Math.max(0, inks - 3);
  const data = new Float32Array(blocks * 8 * 4);
  const all = count - 1;
  for (let t = 0; t < blocks * 8; t++) {
    // Texel t is (x, y, z within its block, block) = bits 0, 1, 2 and the rest: the ink mask, with
    // bits for inks the set doesn't have dropped (fewer than three inks repeat along that axis).
    const mask = t & all;
    for (let c = 0; c < 3; c++) data[t * 4 + c] = primaries[mask * 3 + c] ** (1 / yn);
    data[t * 4 + 3] = 1;
  }
  return { inks, blocks, data };
}

/**
 * What the print shader computes from the table at one pixel, on the CPU: a reference for tests.
 * `weightBits` rounds the filter's weights as a GPU's texture unit does (many use 8 bits); leave it
 * out for exact weights.
 * @param {OverprintTable} table
 * @param {ArrayLike<number>} coverage One per ink, 0–1.
 * @param {{ yn?: number, weightBits?: number }} [options]
 * @returns {[number, number, number]} Linear RGB.
 */
export function sampleOverprintTable(table, coverage, { yn = YN, weightBits } = {}) {
  const q = weightBits
    ? (/** @type {number} */ w) => Math.round(w * 2 ** weightBits) / 2 ** weightBits
    : (/** @type {number} */ w) => w;
  const a = [0, 1, 2].map((k) => (k < table.inks ? q(coverage[k]) : 0));
  const acc = [0, 0, 0];
  for (let b = 0; b < table.blocks; b++) {
    // The block's own weight, in the shader's full precision: inks 3 and up.
    let wb = 1;
    for (let k = 3; k < table.inks; k++) wb *= b & (1 << (k - 3)) ? coverage[k] : 1 - coverage[k];
    if (wb === 0) continue;
    for (let corner = 0; corner < 8; corner++) {
      let w = wb;
      for (let k = 0; k < 3; k++) w *= corner & (1 << k) ? a[k] : 1 - a[k];
      const t = (b * 8 + corner) * 4;
      for (let c = 0; c < 3; c++) acc[c] += w * table.data[t + c];
    }
  }
  return [acc[0] ** yn, acc[1] ** yn, acc[2] ** yn];
}

/**
 * The Yule–Nielsen modified Neugebauer mix as today's print shader computes it: every primary
 * weighted by its Demichel weight. The reference the table is checked against.
 * @param {ArrayLike<number>} primaries 3 × 2^N linear RGB.
 * @param {ArrayLike<number>} coverage One per ink, 0–1.
 * @param {number} [yn]
 * @returns {[number, number, number]}
 */
export function demichelMix(primaries, coverage, yn = YN) {
  const count = primaries.length / 3;
  const inks = Math.log2(count);
  const acc = [0, 0, 0];
  for (let m = 0; m < count; m++) {
    let w = 1;
    for (let k = 0; k < inks; k++) w *= m & (1 << k) ? coverage[k] : 1 - coverage[k];
    for (let c = 0; c < 3; c++) acc[c] += w * primaries[m * 3 + c] ** (1 / yn);
  }
  return [acc[0] ** yn, acc[1] ** yn, acc[2] ** yn];
}
