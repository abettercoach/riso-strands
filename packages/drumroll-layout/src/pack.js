// Numbers packed into 8-bit RGB texels, so the instance data works on every device: p5 makes
// float textures only where EXT_color_buffer_float and EXT_float_blend both exist. Each number
// takes one texel: a sign, a 6-bit exponent (0 means zero) and a 17-bit mantissa, about five
// significant digits (1/16 px at 10,000 px from the origin). The shader's `dec` undoes it.

/**
 * Writes v into out[o..o+2].
 * @param {number} v
 * @param {Uint8Array} out
 * @param {number} o
 */
export function pack(v, out, o) {
  const a = Math.abs(v);
  if (!(a >= 2 ** -31) || !Number.isFinite(v)) {
    out[o] = out[o + 1] = out[o + 2] = 0;
    return;
  }
  let e = Math.floor(Math.log2(a));
  let m = Math.round((a / 2 ** e - 1) * 131072);
  if (m >= 131072) {
    m = 0;
    e++;
  } else if (m < 0) {
    m += 131072;
    e--;
  }
  const E = Math.min(63, e + 32);
  if (E !== e + 32) m = 131071;
  out[o] = (v < 0 ? 128 : 0) + E * 2 + (m >> 16);
  out[o + 1] = (m >> 8) & 255;
  out[o + 2] = m & 255;
}

/** The inverse, as the shader computes it (for tests). @param {ArrayLike<number>} b @param {number} o */
export function unpack(b, o) {
  const s = b[o] >= 128 ? 1 : 0;
  const r = b[o] - 128 * s;
  const E = Math.floor(r / 2);
  if (E === 0) return 0;
  const m = (r - 2 * E) * 65536 + b[o + 1] * 256 + b[o + 2];
  return (1 + m / 131072) * 2 ** (E - 32) * (1 - 2 * s);
}
