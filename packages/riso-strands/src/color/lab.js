// CIELAB and ΔE2000, for checking colors against measurements and in tests.

import { CIE } from "./data.js";
import { spectrumToXYZ } from "./model.js";

let whiteXYZ = /** @type {[number, number, number] | null} */ (null);

/** D65 white of the CIE tables (a perfect reflector), scaled to Y = 1 exactly. */
export function white() {
  if (!whiteXYZ) {
    const [X, Y, Z] = spectrumToXYZ(CIE.W.map(() => 1));
    whiteXYZ = [X / Y, 1, Z / Y];
  }
  return whiteXYZ;
}

/**
 * @param {ArrayLike<number>} xyz
 * @param {ArrayLike<number>} [wp] White point XYZ. Default: the D65 white of the CIE tables.
 * @returns {[number, number, number]}
 */
export function xyzToLab(xyz, wp = white()) {
  /** @param {number} t */
  const f = (t) => (t > (6 / 29) ** 3 ? Math.cbrt(t) : t / (3 * (6 / 29) ** 2) + 4 / 29);
  const fx = f(xyz[0] / wp[0]);
  const fy = f(xyz[1] / wp[1]);
  const fz = f(xyz[2] / wp[2]);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/**
 * @param {ArrayLike<number>} R Reflectance spectrum (36 bands).
 */
export function spectrumToLab(R) {
  return xyzToLab(spectrumToXYZ(R));
}

/**
 * CIEDE2000 color difference (Sharma, Wu and Dalal 2005).
 * @param {ArrayLike<number>} lab1
 * @param {ArrayLike<number>} lab2
 */
export function deltaE2000(lab1, lab2) {
  const L1 = lab1[0],
    a1 = lab1[1],
    b1 = lab1[2];
  const L2 = lab2[0],
    a2 = lab2[1],
    b2 = lab2[2];
  const rad = Math.PI / 180;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cm7 = ((C1 + C2) / 2) ** 7;
  const G = 0.5 * (1 - Math.sqrt(Cm7 / (Cm7 + 25 ** 7)));
  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  /** @param {number} b @param {number} a */
  const hue = (b, a) => (b === 0 && a === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360);
  const h1p = hue(b1, a1p);
  const h2p = hue(b2, a2p);
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    dhp = h2p - h1p;
    if (dhp > 180) dhp -= 360;
    else if (dhp < -180) dhp += 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * rad);
  const Lpm = (L1 + L2) / 2;
  const Cpm = (C1p + C2p) / 2;
  let hpm = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) > 180) hpm += h1p + h2p < 360 ? 360 : -360;
    hpm /= 2;
  }
  const T =
    1 -
    0.17 * Math.cos((hpm - 30) * rad) +
    0.24 * Math.cos(2 * hpm * rad) +
    0.32 * Math.cos((3 * hpm + 6) * rad) -
    0.2 * Math.cos((4 * hpm - 63) * rad);
  const dTheta = 30 * Math.exp(-(((hpm - 275) / 25) ** 2));
  const Cpm7 = Cpm ** 7;
  const RC = 2 * Math.sqrt(Cpm7 / (Cpm7 + 25 ** 7));
  const SL = 1 + (0.015 * (Lpm - 50) ** 2) / Math.sqrt(20 + (Lpm - 50) ** 2);
  const SC = 1 + 0.045 * Cpm;
  const SH = 1 + 0.015 * Cpm * T;
  const RT = -Math.sin(2 * dTheta * rad) * RC;
  return Math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH));
}
