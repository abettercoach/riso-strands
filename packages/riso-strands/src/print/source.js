// Generates the print shader's p5.strands source for one build configuration (ADR-0003).
//
// The source is a string because the drum count and screen types are compiled in, and p5.strands
// accepts a string as well as a function. It runs in instance mode, so every strands name has the
// `p.` prefix, and it sees only the `p` and `state` passed in as scope: p5.strands rebuilds it
// from source, so it can't see surrounding variables.
//
// Per pixel and per drum: misregistration → coverage from the drum → dot gain → screen.
// Then the 2^N overlap colors are mixed with Demichel weights in Yule–Nielsen space, and encoded to
// sRGB.

/** Screen types; a drum's type is compiled into the shader. */
export const SCREENS = /** @type {const} */ (["dot", "line", "solid"]);

/**
 * @typedef {object} PrintConfig
 * @property {number} drums 1–6.
 * @property {(typeof SCREENS)[number][]} screens One per drum.
 */

/** @param {number} x */
const lit = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/**
 * One drum's coverage, as strands statements that define `a<i>`.
 * @param {number} i
 * @param {(typeof SCREENS)[number]} screen
 */
function drumSource(i, screen) {
  const d = `state.drums[${i}]`;
  let s = `
  const off${i} = p.uniformVector2(() => ${d}.offset);
  const rot${i} = p.uniformFloat(() => ${d}.rotation);
  const vis${i} = p.uniformFloat(() => ${d}.visible);
  const inv${i} = p.uniformFloat(() => ${d}.invert);
  const drum${i} = p.uniformTexture(() => ${d}.framebuffer);
`;
  if (screen !== "solid") {
    s += `  const ang${i} = p.uniformFloat(() => ${d}.angle);
  const cell${i} = p.uniformFloat(() => ${d}.cell);
`;
  }
  // Misregistration: this pass's sheet sits rotated about the page center and shifted.
  s += `  const q${i} = px - page * 0.5;
  const sp${i} = [p.cos(rot${i}) * q${i}.x - p.sin(rot${i}) * q${i}.y, p.sin(rot${i}) * q${i}.x + p.cos(rot${i}) * q${i}.y] + page * 0.5 - off${i};
  const in${i} = p.step(0.0, sp${i}.x) * p.step(sp${i}.x, page.x) * p.step(0.0, sp${i}.y) * p.step(sp${i}.y, page.y);
  const raw${i} = p.getTexture(drum${i}, (sp${i} - origin) / size).r;
  // Invert flips the grayscale before screening, as in file prep, and only on the sheet.
  let v${i} = p.mix(raw${i}, 1.0 - raw${i}, inv${i}) * in${i} * vis${i};
  v${i} = p.clamp(v${i} + spread * 4.0 * v${i} * (1.0 - v${i}), 0.0, 1.0);
`;
  if (screen === "dot") {
    // Amplitude-modulated Euclidean dot: round → checkerboard at 50% → inverted round.
    s += `  const r${i} = [p.cos(ang${i}) * sp${i}.x - p.sin(ang${i}) * sp${i}.y, p.sin(ang${i}) * sp${i}.x + p.cos(ang${i}) * sp${i}.y] / cell${i};
  const f${i} = p.fract(r${i}) * 2.0 - 1.0;
  const fa${i} = p.abs(f${i}.x);
  const fb${i} = p.abs(f${i}.y);
  const spot${i} = p.mix(1.0 - (fa${i} * fa${i} + fb${i} * fb${i}), (fa${i} - 1.0) * (fa${i} - 1.0) + (fb${i} - 1.0) * (fb${i} - 1.0) - 1.0, p.step(1.0, fa${i} + fb${i}));
  const aa${i} = 2.5 / cell${i};
  const a${i} = p.max(p.smoothstep(0.0 - aa${i}, aa${i}, spot${i} - (1.0 - 2.0 * v${i})) * p.step(0.004, v${i}), p.step(0.996, v${i}));
`;
  } else if (screen === "line") {
    s += `  const r${i} = (p.sin(ang${i}) * sp${i}.x + p.cos(ang${i}) * sp${i}.y) / cell${i};
  const f${i} = p.fract(r${i}) * 2.0 - 1.0;
  const aa${i} = 2.0 / cell${i};
  const a${i} = p.max(p.smoothstep(0.0 - aa${i}, aa${i}, v${i} - p.abs(f${i})) * p.step(0.004, v${i}), p.step(0.996, v${i}));
`;
  } else {
    s += `  const a${i} = v${i};\n`;
  }
  return s;
}

/**
 * @param {PrintConfig} config
 * @returns {string} A strands function, as source.
 */
export function printSource({ drums, screens }) {
  if (!(drums >= 1 && drums <= 6)) throw new Error(`riso: 1 to 6 drums, got ${drums}`);
  if (screens.length !== drums) throw new Error("riso: one screen per drum");
  for (const s of screens) if (!SCREENS.includes(s)) throw new Error(`riso: unknown screen "${s}"`);

  let s = `function () {
  const page = p.uniformVector2(() => state.page);
  const origin = p.uniformVector2(() => state.origin);
  const spread = p.uniformFloat(() => state.spread);
  const invN = p.uniformFloat(() => 1 / state.yn);
  const nYN = p.uniformFloat(() => state.yn);
`;
  for (let m = 0; m < 1 << drums; m++) s += `  const P${m} = p.uniformVector3(() => state.P[${m}]);\n`;
  s += `  p.filterColor.begin();
  const size = p.filterColor.canvasSize;
  // Pixel centers in page space, so tiles of an export agree exactly.
  const px = p.floor(p.filterColor.texCoord * size) + 0.5 + origin;
`;
  for (let i = 0; i < drums; i++) s += drumSource(i, screens[i]);
  for (let i = 0; i < drums; i++) s += `  const b${i} = 1.0 - a${i};\n`;
  // Yule–Nielsen modified Neugebauer: Demichel weights over the 2^N overlap colors.
  s += "  const e = [invN, invN, invN];\n  let acc = [0.0, 0.0, 0.0];\n";
  for (let m = 0; m < 1 << drums; m++) {
    const w = Array.from({ length: drums }, (_, i) => (m & (1 << i) ? `a${i}` : `b${i}`)).join(" * ");
    s += `  acc = acc + p.pow(P${m}, e) * (${w});\n`;
  }
  s += `  const lin = p.pow(acc, [nYN, nYN, nYN]);
  const lo = lin * 12.92;
  const hi = p.pow(p.max(lin, [0.0, 0.0, 0.0]), [${lit(1 / 2.4)}, ${lit(1 / 2.4)}, ${lit(1 / 2.4)}]) * 1.055 - 0.055;
  p.filterColor.set([p.mix(lo, hi, p.step([0.0031308, 0.0031308, 0.0031308], lin)), 1.0]);
  p.filterColor.end();
}`;
  return s;
}
