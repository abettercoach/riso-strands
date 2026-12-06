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

const INF = 1e20;
// Coverage to a signed squared distance from the edge (tiny-sdf's gamma-corrected table).
const alphaTable = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const d = 0.5 - (i / 255) ** (1 / 2.2);
  alphaTable[i] = d * Math.abs(d);
}
alphaTable[255] = -INF;

/**
 * Replaces the coverage in a region of a 2D canvas (white type on black) with its distance field.
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 * @param {number} spread Device px each side of the edge the field reaches before it clamps.
 */
export function toDistanceField(ctx, x, y, w, h, spread = 8) {
  if (w < 1 || h < 1) return;
  const img = ctx.getImageData(x, y, w, h);
  fieldFromPixels(img.data, w, h, spread);
  ctx.putImageData(img, x, y);
}

/**
 * The same, on RGBA pixels in place (no canvas: a worker can run it).
 * @param {Uint8ClampedArray} px
 * @param {number} w
 * @param {number} h
 * @param {number} spread
 */
export function fieldFromPixels(px, w, h, spread = 8) {
  const n = w * h;
  const outer = new Float64Array(n).fill(INF);
  const inner = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = px[i * 4];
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
  // Edge at 127.5; inside up to 255 and outside down to 0 over `spread` px each way.
  const scale = 127.5 / spread;
  for (let i = 0; i < n; i++) {
    const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
    const b = Math.max(0, Math.min(255, Math.round(127.5 - scale * d)));
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = b;
    px[i * 4 + 3] = 255;
  }
}

/**
 * 2D Euclidean squared distance transform (Felzenszwalb & Huttenlocher), as in tiny-sdf.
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
