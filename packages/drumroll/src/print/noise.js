// Noise for the texture effects (spike 05): a tileable noise texture for the fields that boil, and
// simplex noise for baking the fields that stay put.

/** Texels per side of the noise texture. */
export const NOISE_SIZE = 512;
/** Noise units per tile: shader code divides noise coordinates by this. */
export const NOISE_TILE = 64;

// Periodic gradient noise, three octaves (lattice periods 64, 128 and 256 per tile, weights 1,
// 0.5, 0.25). Its raw SD is 0.247 (measured on the CPU, ±0.5% between seeds). It is rescaled to
// the bakes' simplex noise (mean 0.5, SD 0.207), so thresholds tuned in Riso Room keep their look.
const GAIN = 0.207 / 0.247;

/** @param {number} x */
const lit = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** One channel of the tile noise, as GLSL statements that define `n<c>`. */
function channel(/** @type {number} */ c) {
  let s = `  float n${c} = 0.0;\n`;
  for (let o = 0; o < 3; o++) {
    const n = NOISE_TILE << o;
    s += `  {
    vec2 f = t * ${lit(n / NOISE_SIZE)};
    vec2 i = floor(f);
    vec2 u = f - i;
    vec2 w = u * u * u * (u * (u * 6.0 - 15.0) + 10.0);
`;
    // A random unit gradient at each corner of the cell, wrapped so the tile repeats.
    const corner = (/** @type {number} */ dx, /** @type {number} */ dy) => `    float g${dx}${dy};
    {
      vec2 k = mod(i + vec2(${lit(dx)}, ${lit(dy)}), ${lit(n)}) + vec2(${lit(c * 311.7 + o * 71.3)}, ${lit(c * 113.1 + o * 29.9)});
      float h = fract(sin(dot(k, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
      g${dx}${dy} = cos(h) * (u.x - ${lit(dx)}) + sin(h) * (u.y - ${lit(dy)});
    }
`;
    s += corner(0, 0) + corner(1, 0) + corner(0, 1) + corner(1, 1);
    s += `    n${c} += mix(mix(g00, g10, w.x), mix(g01, g11, w.x), w.y) * ${lit(1 / (1 << o))};
  }
`;
  }
  return s;
}

/** Fragment shader that draws the noise texture: three independent fields, one per channel. */
export const TILE_NOISE_FRAGMENT = `#version 300 es
precision highp float;
out vec4 color;
void main() {
  vec2 t = floor(gl_FragCoord.xy) + 0.5;
${[0, 1, 2].map(channel).join("")}  color = vec4(${[0, 1, 2].map((c) => `0.5 + n${c} * ${GAIN}`).join(", ")}, 1.0);
}
`;

// Simplex noise as p5.strands' noise() computes it, so baked fields keep their look: Stefan
// Gustavson's webgl-noise (noise3D.glsl, MIT, https://github.com/stegu/webgl-noise), summed over
// four octaves halving in strength (p5's default noiseDetail), mapped to 0–1.
export const SIMPLEX = `vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float simplex(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float noise(float x, float y) {
  vec3 st = vec3(x, y, 0.0);
  float result = 0.0;
  float amplitude = 1.0;
  float frequency = 1.0;
  for (int i = 0; i < 4; i++) {
    result += amplitude * simplex(st * frequency);
    frequency *= 2.0;
    amplitude *= 0.5;
  }
  return (result + 1.0) * 0.5;
}
`;
