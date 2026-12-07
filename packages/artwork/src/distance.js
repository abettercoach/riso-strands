// Type stamps as signed distance fields (ADR-0016): a stamp's coverage (white type on black) becomes
// the distance to the type's edge, with the edge at 0.5 and `spread` device px each side of it, so
// a stamp enlarges cleanly and the shader can work out coverage at any size. The seeding from
// coverage and the distance transform are adapted from tiny-sdf 2.3.0 (Mapbox; credited in
// NOTICE.md); the stamp here is a whole line drawn by the browser, not one glyph.
//
// tiny-sdf: Copyright (c) 2016-2024 Mapbox, Inc. BSD-2-Clause:
// Redistribution and use in source and binary forms, with or without modification, are permitted
// provided that the following conditions are met: 1. Redistributions of source code must retain the
// above copyright notice, this list of conditions and the following disclaimer. 2. Redistributions
// in binary form must reproduce the above copyright notice, this list of conditions and the
// following disclaimer in the documentation and/or other materials provided with the distribution.
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR
// IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND
// FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
// CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
// DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER
// IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT
// OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

/**
 * Makes the distance transform. Self-contained (no names from outside it), so its source runs as is
 * in a worker (`workerSource`).
 */
export function makeField() {
  const INF = 1e20;
  // Coverage to a signed squared distance from the edge (tiny-sdf's gamma-corrected table).
  const alphaTable = new Float64Array(256);
  for (let i = 0; i < 256; i++) {
    const d = 0.5 - (i / 255) ** (1 / 2.2);
    alphaTable[i] = d * Math.abs(d);
  }
  alphaTable[255] = -INF;

  /**
   * 1D squared distance transform (Felzenszwalb & Huttenlocher), as in tiny-sdf.
   * @param {Float64Array} grid
   * @param {number} offset
   * @param {number} stride
   * @param {number} length
   * @param {Float64Array} f
   * @param {Uint16Array} v
   * @param {Float64Array} z
   */
  function edt1d(grid, offset, stride, length, f, v, z) {
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    f[0] = grid[offset];
    for (let q = 1, k = 0; q < length; q++) {
      const fq = grid[offset + q * stride];
      f[q] = fq;
      const q2 = q * q;
      let s;
      do {
        const r = v[k];
        s = (fq - f[r] + q2 - r * r) / (q - r) / 2;
      } while (s <= z[k] && --k > -1);
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    for (let q = 0, k = 0; q < length; q++) {
      while (z[k + 1] < q) k++;
      const r = v[k];
      const qr = q - r;
      grid[offset + q * stride] = f[r] + qr * qr;
    }
  }

  /**
   * 2D: columns, then rows.
   * @param {Float64Array} data
   * @param {number} w
   * @param {number} h
   * @param {Float64Array} f
   * @param {Uint16Array} v
   * @param {Float64Array} z
   */
  function edt(data, w, h, f, v, z) {
    for (let x = 0; x < w; x++) edt1d(data, x, w, h, f, v, z);
    for (let y = 0; y < h; y++) edt1d(data, y * w, 1, w, f, v, z);
  }

  /**
   * One byte a pixel of coverage in, one byte a pixel of distance out: the edge at 127.5, inside up
   * to 255 and outside down to 0 over `spread` px each way.
   * @param {Uint8ClampedArray} cov
   * @param {number} w
   * @param {number} h
   * @param {number} spread
   */
  return function field(cov, w, h, spread) {
    const n = w * h;
    const outer = new Float64Array(n).fill(INF);
    const inner = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const a = cov[i];
      if (a === 0) continue;
      const t = alphaTable[a];
      outer[i] = Math.max(0, t);
      inner[i] = Math.max(0, -t);
    }
    const m = Math.max(w, h);
    const f = new Float64Array(m);
    const z = new Float64Array(m + 1);
    const v = new Uint16Array(m);
    edt(outer, w, h, f, v, z);
    edt(inner, w, h, f, v, z);
    const out = new Uint8ClampedArray(n);
    const scale = 127.5 / spread;
    for (let i = 0; i < n; i++)
      out[i] = Math.round(127.5 - scale * (Math.sqrt(outer[i]) - Math.sqrt(inner[i])));
    return out;
  };
}

/** The distance transform, on the main thread. */
export const field = makeField();

/** A worker's source: fields made off the main thread, `{ id, cov, w, h, spread }` in, `{ id, out, w, h }` out. */
export function workerSource() {
  return `const field = (${makeField.toString()})();
onmessage = (e) => {
  const { id, cov, w, h, spread } = e.data;
  const out = field(cov, w, h, spread);
  postMessage({ id, out, w, h }, [out.buffer]);
};`;
}

/**
 * Read-back noise a pixel may carry: privacy browsers change some pixels a page reads back from a
 * canvas by a level or two (fingerprinting protection), and the distance field takes any pixel that
 * isn't exactly empty as ink's edge. Coverage this close to empty or full is taken as exactly that;
 * a real edge's antialiasing spans the whole range, so it's untouched.
 */
export const READBACK_NOISE = 2;

/**
 * One byte a pixel (the red channel) of a canvas region, cleared of read-back noise.
 * @param {ImageData} img
 */
export function coverageOf(img) {
  const n = img.width * img.height;
  const out = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) {
    const v = img.data[i * 4];
    out[i] = v <= READBACK_NOISE ? 0 : v >= 255 - READBACK_NOISE ? 255 : v;
  }
  return out;
}

/**
 * A gray stamp's RGBA bytes from one byte a pixel: all four channels the distance (ADR-0018: the
 * shader reads the median of red, green and blue, or alpha when the edge moves).
 * @param {Uint8ClampedArray} one
 * @param {number} w
 * @param {number} h
 */
export function rgbaOf(one, w, h) {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = out[i * 4 + 3] = one[i];
  return out;
}
