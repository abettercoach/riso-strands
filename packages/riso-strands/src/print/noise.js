// Textures for the print's texture effects and grain screen, made once per sketch.
//
// Effects that boil read a tileable noise texture, shifted each pull, instead of computing noise
// per pixel: one texture read replaces a four-octave simplex noise. The texture is generated on
// the GPU; on the CPU it took 15.6 s on an iPhone 15 (spike 05).

import { BLUE_NOISE } from "./blue-noise.js";
import { drawFilter, repeat } from "./draw.js";

/** Texels per tile side. */
const SIZE = 512;
/** Noise units per tile: shader code divides noise coordinates by this. */
export const NOISE_TILE = 64;

// Periodic gradient noise, three octaves (lattice periods 64, 128 and 256 per tile, weights 1,
// 0.5, 0.25). Its raw SD is 0.247 (measured on the CPU, ±0.5% between seeds). It is rescaled to
// p5.strands' noise() (measured on the GPU: mean 0.5, SD 0.207), so thresholds tuned against
// that in Riso Room keep their look.
const GAIN = 0.207 / 0.247;

/** @param {number} x */
const lit = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** One channel's noise, as strands statements that add to `n<c>`. */
function channelSource(/** @type {number} */ c) {
  let s = `  let n${c} = 0.0;\n`;
  for (let o = 0; o < 3; o++) {
    const n = NOISE_TILE << o;
    const v = `${c}${o}`;
    s += `  const f${v} = t * ${lit(n / SIZE)};
  const i${v} = p.floor(f${v});
  const u${v} = f${v} - i${v};
  const w${v} = u${v} * u${v} * u${v} * (u${v} * (u${v} * 6.0 - 15.0) + 10.0);
`;
    // A random unit gradient at each corner of the cell, wrapped so the tile repeats.
    const corner = (/** @type {number} */ dx, /** @type {number} */ dy) => {
      const k = `${v}${dx}${dy}`;
      return `  const k${k} = p.mod(i${v} + [${lit(dx)}, ${lit(dy)}], ${lit(n)}) + [${lit(c * 311.7 + o * 71.3)}, ${lit(c * 113.1 + o * 29.9)}];
  const h${k} = p.fract(p.sin(p.dot(k${k}, [12.9898, 78.233])) * 43758.5453) * 6.2831853;
  const g${k} = p.cos(h${k}) * (u${v}.x - ${lit(dx)}) + p.sin(h${k}) * (u${v}.y - ${lit(dy)});
`;
    };
    s += corner(0, 0) + corner(1, 0) + corner(0, 1) + corner(1, 1);
    s += `  const top${v} = p.mix(g${v}00, g${v}10, w${v}.x);
  const bot${v} = p.mix(g${v}01, g${v}11, w${v}.x);
  n${c} = n${c} + p.mix(top${v}, bot${v}, w${v}.y) * ${lit(1 / (1 << o))};
`;
  }
  return s;
}

const NOISE_SOURCE = `function () {
  p.filterColor.begin();
  const t = p.floor(p.filterColor.texCoord * ${lit(SIZE)}) + 0.5;
${[0, 1, 2].map(channelSource).join("")}  p.filterColor.set([${[0, 1, 2].map((c) => `0.5 + n${c} * ${GAIN}`).join(", ")}, 1.0]);
  p.filterColor.end();
}`;

/** @type {WeakMap<object, {noise?: any, blue?: any}>} */
const cache = new WeakMap();

/** @param {any} p */
function entry(p) {
  const c = cache.get(p) ?? {};
  cache.set(p, c);
  return c;
}

/**
 * The noise texture: three independent noise fields, one per channel (RGB), tiling every
 * NOISE_TILE noise units. Shared by every press on the sketch.
 * @param {any} p
 */
export function noiseTexture(p) {
  const c = entry(p);
  if (!c.noise) {
    const fb = p.createFramebuffer({ width: SIZE, height: SIZE, density: 1, antialias: false, depth: false });
    drawFilter(p, p.buildFilterShader(NOISE_SOURCE, { p }), fb);
    c.noise = fb;
  }
  repeat(p, c.noise);
  return c.noise;
}

/**
 * The grain screen's 64×64 blue-noise threshold map (precomputed: blue-noise.js).
 * @param {any} p
 */
export function blueNoiseTexture(p) {
  const c = entry(p);
  if (!c.blue) {
    const bytes = atob(BLUE_NOISE);
    const img = p.createImage(64, 64);
    img.loadPixels();
    for (let k = 0; k < 64 * 64; k++) {
      const v = bytes.charCodeAt(k);
      img.pixels.set([v, v, v, 255], 4 * k);
    }
    img.updatePixels();
    c.blue = img;
  }
  return c.blue;
}
