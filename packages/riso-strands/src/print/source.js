// Generates the print shader's p5.strands source for one build configuration (ADR-0003).
//
// The source is a string because the drum count, screen types and effects are compiled in, and
// p5.strands accepts a string as well as a function. It runs in instance mode, so every strands
// name has the `p.` prefix, and it sees only the `p` and `state` passed in as scope: p5.strands
// rebuilds it from source, so it can't see surrounding variables.
//
// Per pixel and per drum: misregistration → coverage from the drum → solid detection → dot gain →
// screen → ink-film effects. Then the 2^N overlap colors are mixed with Demichel weights in
// Yule–Nielsen space, shaded by the paper, and encoded to sRGB.
//
// Coordinates: the shader works in local device pixels (0 at the canvas's top-left). Everything that
// depends on where the canvas sits on the sheet (the view, misregistration about the sheet's
// center, screen phases, noise-field offsets) is folded into per-drum uniforms on the CPU in
// double precision, so the print keeps its precision anywhere on the sheet (ADR-0009).
//
// The texture effects follow Riso Room's shader (reference/riso-handoff/riso-room/src/engine.js)
// and keep its constants, which work in units of 1/120 inch ("texture units", `tu`). Its noise()
// calls are too slow to run per pixel on phones, so (spike 05):
// - fields that stay put are baked once per size with the same noise() calls (bakeSources) and
//   read at the pixel's own position;
// - fields that boil are read from a tileable noise texture, moved by an offset each pull.

import { NOISE_TILE } from "./noise.js";
import { LUT_SIZE, STRETCH } from "./screens.js";

/** Screen types; a drum's type is compiled into the shader. */
export const SCREENS = /** @type {const} */ ([
  "dot",
  "square",
  "elliptical",
  "line",
  "grain",
  "bayer",
  "solid",
]);

/** Texture effects; the ones a press uses are compiled into the shader. */
export const EFFECTS = /** @type {const} */ ([
  "edges",
  "tooth",
  "paperTexture",
  "pinholes",
  "streaks",
  "drift",
  "mottle",
]);

/**
 * @typedef {(typeof EFFECTS)[number]} Effect
 * @typedef {object} PrintConfig
 * @property {number} drums 1–6.
 * @property {(typeof SCREENS)[number][]} screens One per drum.
 * @property {Effect[]} [effects] Default none.
 * @property {("edges" | "sheet")[]} [boiling] Static fields that boil, so aren't baked. "sheet"
 *   is the paper's surface (tooth and paper texture).
 * @property {boolean} [pinned] Some drawing is pinned to the canvas (ADR-0009): read the drums'
 *   pinned mark and anchor those pixels' screen and texture to the canvas.
 * @property {boolean} [cut] Some drawing is cut by the stencil (ADR-0016): read the drums' cut
 *   mark, and there screen the tint and take the edge from the drawing's own coverage.
 * @property {boolean} [runs] Some placements are printed as their own runs (the artwork's board,
 *   side line #173; the drums then carry their cut and pinned marks in green and blue): read each pixel's owner from the first drum's marks (blue, a row of
 *   `state.runs.table`), and there put the screens on that placement's sheet: they move, turn and
 *   scale with it.
 */

/** @param {number} x */
const lit = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
/** @param {number} x @param {number} y */
const vec = (x, y) => `[${lit(x)}, ${lit(y)}]`;
/** A noise field: one channel of the noise texture at noise coordinates `at`. */
const nz = (/** @type {string} */ at, /** @type {string} */ ch) =>
  `p.getTexture(noise, (${at}) / ${lit(NOISE_TILE)}).${ch}`;
/** A per-cell random number in [0, 1). */
const hash = (/** @type {string} */ at) => `p.fract(p.sin(p.dot(${at}, [12.9898, 78.233])) * 43758.5453)`;

const FINE = "p.noise(pu.x * 0.6, pu.y * 0.6) * 0.5 + p.noise(pu.x * 0.9 + 31.7, pu.y * 0.09 + 12.9) * 0.5";

/**
 * The fields to bake, as p5 noise() expressions over `pu` (page position in texture units).
 * @param {PrintConfig} config
 * @returns {{name: string, bake: string}[]}
 */
function bakedFields({ drums, effects = [], boiling = [] }) {
  const fx = new Set(effects);
  const out = [];
  if (!boiling.includes("sheet")) {
    if (fx.has("tooth") || fx.has("paperTexture")) out.push({ name: "fine", bake: FINE });
    // Cloudy formation, for shading only.
    if (fx.has("paperTexture")) {
      out.push({
        name: "ph",
        bake: `p.noise(pu.x * 0.05 + 7.1, pu.y * 0.05 + 43.3) * 0.4 + (${FINE}) * 0.6`,
      });
    }
  }
  for (let i = 0; i < drums; i++) {
    if (fx.has("edges") && !boiling.includes("edges")) {
      out.push({ name: `rag${i}`, bake: `p.noise(pu.x * 0.45 + ${lit(7 * i)}, pu.y * 0.45)` });
    }
    if (fx.has("mottle")) {
      out.push({ name: `reach${i}`, bake: `p.noise(pu.x * 0.02 + ${lit(4 * i + 0.5)}, pu.y * 0.02 + 3.7)` });
    }
  }
  return out;
}

/**
 * The bake shaders' sources: one per three fields, one field per color channel.
 * @param {PrintConfig} config
 */
export function bakeSources(config) {
  const fields = bakedFields(config);
  const out = [];
  for (let k = 0; k < fields.length; k += 3) {
    const ch = fields.slice(k, k + 3).map((f) => f.bake);
    while (ch.length < 3) ch.push("0.0");
    out.push(`function () {
  const tu = p.uniformFloat(() => state.bakeAt.tu);
  const puo = p.uniformVector2(() => state.bakeAt.pu);
  p.filterColor.begin();
  const pu = (p.floor(p.filterColor.texCoord * p.filterColor.canvasSize) + 0.5) / tu + puo;
  p.filterColor.set([${ch.join(", ")}, 1.0]);
  p.filterColor.end();
}`);
  }
  return out;
}

/**
 * A uniform that depends on where the print is anchored. With pinned drawing, it's the sheet's
 * value or the canvas's, per pixel (`pin`, 0 or 1). Not mix(): GPUs compute it as x + (y − x)·t,
 * which loses the canvas's value when the sheet's is large.
 * @param {boolean} pinned
 * @param {string} name
 * @param {string} kind p5 uniform kind: Float, Vector2, Vector4.
 * @param {string} sheet Path to the sheet's value.
 * @param {string} canvas Path to the canvas's value.
 */
function anchored(pinned, name, kind, sheet, canvas) {
  if (!pinned) return `  const ${name} = p.uniform${kind}(() => ${sheet});\n`;
  return `  const ${name}S = p.uniform${kind}(() => ${sheet});
  const ${name}P = p.uniform${kind}(() => ${canvas});
  const ${name} = ${name}S * (1.0 - pin) + ${name}P * pin;
`;
}

// Part of the edges effect: edges wander by a size on the paper, as a stencil's cut edge and the
// ink's spread do (ADR-0013). The separation is read a little off from the pixel, by a noise field
// in texture units, so every edge waves by fractions of a millimeter while the screen's dots stay
// on their grid. `fxWobble` (set by the printer) is the edges' strength times how much of the
// wander this view shows.
const WOBBLE_AMP = 0.6; // texture units (1/120 in) at fxWobble 1
/** @param {number} i */
const wobble = (i) => `  const wq${i} = sp${i} / tu * 0.15 + oWobble${i};
  const wob${i} = [${nz(`wq${i}`, "g")} - 0.5, ${nz(`wq${i} + [17.3, 5.1]`, "b")} - 0.5] * fxWobble * ${lit(WOBBLE_AMP * 2)} * tu;
`;

/**
 * Statements defining `v` as a baked field. Pinned pixels read the field live instead (the bakes are
 * in sheet space): only they do, in a branch, so a pixel pays for one or the other, never both.
 * @param {Map<string, string>} baked @param {string} name @param {string} v
 */
const pick = (baked, name, v) => {
  const alt = /** @type {any} */ (baked).alt?.get(name);
  return alt
    ? `  let ${v} = ${baked.get(name)};
  if (pin > 0.5) {
    ${v} = ${alt};
  }
`
    : `  const ${v} = ${baked.get(name)};\n`;
};

/**
 * One drum's coverage, as strands statements that define `a<i>`.
 * @param {number} i
 * @param {(typeof SCREENS)[number]} screen
 * @param {Set<Effect>} fx
 * @param {Map<string, string>} baked Baked field name → where to read it.
 */
function drumSource(i, screen, fx, baked, pinned = false, cut = false, runs = false) {
  const d = `state.drums[${i}]`;
  const tu = fx.size > 0 || screen === "grain";
  const solid = fx.has("mottle");
  let s = `
  const mr${i} = p.uniformVector4(() => ${d}.misregister);
  const vis${i} = p.uniformFloat(() => ${d}.visible);
  const inv${i} = p.uniformFloat(() => ${d}.invert);
${runs ? "" : `  const drum${i} = p.uniformTexture(() => ${d}.framebuffer);\n`}`;
  if (screen !== "solid") s += anchored(pinned, `scr${i}`, "Float", `${d}.screenShown`, `${d}.screenPin`);
  if (screen !== "grain" && screen !== "solid") {
    // The screen angle's cosine and sine: constants for the frame, so worked out once, not per pixel.
    if (screen !== "bayer")
      s += `  const cosA${i} = p.uniformFloat(() => Math.cos(${d}.angle));
  const sinA${i} = p.uniformFloat(() => Math.sin(${d}.angle));
`;
    // The cell on screen, and where the screen's cells fall at this canvas's corner: fractional
    // phase (and for bayer, the whole cell index mod 8). Pinned pixels use the canvas's.
    s += anchored(pinned, `cell${i}`, "Float", `${d}.cellShown`, `${d}.cellPin`);
    s += anchored(pinned, `ph${i}`, "Vector4", `${d}.phase`, `${d}.phasePin`);
  }
  // Misregistration: this pass's sheet sits rotated about the sheet's center and shifted. A rotation
  // is a shift that grows with the distance from the center, (R − I)(S − C): outside the sheet it
  // keeps the shift it has at the edge, so a board with no edge doesn't drift apart far out.
  // A run with its own registration turns about its own corner (its row's origin), not the sheet's center.
  s += `  const mq${i} = ${runs ? `p.mix(p.clamp(sheetQ + px / zoom, sheetH * -1.0, sheetH), (px - [rA.x, rA.y]) / zoom, runReg * owned)` : "p.clamp(sheetQ + px / zoom, sheetH * -1.0, sheetH)"};
  const sp${i} = px + ([mr${i}.x * mq${i}.x - mr${i}.y * mq${i}.y, mr${i}.y * mq${i}.x + mr${i}.x * mq${i}.y] - [mr${i}.z, mr${i}.w]) * zoom;
  const in${i} = p.step(0.0, sp${i}.x) * p.step(sp${i}.x, size.x) * p.step(0.0, sp${i}.y) * p.step(sp${i}.y, size.y);
${fx.has("edges") ? wobble(i) : ""}  const uv${i} = ${fx.has("edges") ? `(sp${i} + wob${i})` : `sp${i}`} / size;
  const raw${i} = p.getTexture(drum${i}, uv${i}).r${runs ? ` * (1.0 - p.mod(p.floor(rC.z / ${lit(2 ** i)}), 2.0) * p.step(0.5, p.abs(p.floor(p.getTexture(mk0, uv${i}).b * 255.0 + 0.5) - row)))` : ""};
${
  runs
    ? `  // A run's inks stay on its own paper: a drum it prints with is read only where the shifted spot
  // is its own (not the card under it, which would bleed in at its edges). Drums it doesn't print
  // with read as the press moves them: an overlay on one, such as a veil, isn't the card's.
`
    : ""
}  // Invert flips the grayscale before screening, as in file prep, and only on the sheet.
  let v${i} = p.mix(raw${i}, 1.0 - raw${i}, inv${i}) * in${i} * vis${i};
`;
  if (cut)
    // Cut by the stencil: the marks' red is the cut drawing's coverage, so the drum's value over it
    // is the tint, screened below; the edge is then the coverage itself (mixed in after the screen).
    s += `  const cutw${i} = p.getTexture(${runs ? `drum${i}, uv${i}).g` : `mk${i}, uv${i}).r`} * in${i};
  const isCut${i} = p.step(0.02, cutw${i});
  v${i} = p.mix(v${i}, p.clamp(v${i} / p.max(cutw${i}, 0.02), 0.0, 1.0), isCut${i});
`;
  // Texture position: local, plus where the canvas sits on the sheet (folded into each field's offset).
  if (tu) s += `  const su${i} = sp${i} / tu;\n`;
  if (solid) {
    // Is this inside a big solid? Eight reads around the pixel, at a reach that wanders, so the
    // edge of the starved area is ragged rather than a straight inset line at print resolution.
    const tap = (/** @type {string} */ o) => `p.getTexture(drum${i}, uv${i} ${o}).r`;
    s += `${pick(baked, `reach${i}`, `reachv${i}`)}  const reach${i} = (6.0 + 6.0 * reachv${i}) * tu;
  const ox${i} = [reach${i}, 0.0] / size;
  const oy${i} = [0.0, reach${i}] / size;
  const od${i} = [reach${i} * 0.7071, reach${i} * 0.7071] / size;
  const oe${i} = [reach${i} * 0.7071, 0.0 - reach${i} * 0.7071] / size;
  const near${i} = (${["+ ox", "- ox", "+ oy", "- oy", "+ od", "- od", "+ oe", "- oe"].map((o) => tap(o + i)).join(" + ")}) * 0.125;
  const solid${i} = p.smoothstep(0.72, 0.98, p.min(p.mix(near${i}, 1.0 - near${i}, inv${i}), v${i}));
`;
  }
  s += `  v${i} = p.clamp(v${i} + spread * 4.0 * v${i} * (1.0 - v${i}), 0.0, 1.0);\n`;
  // Fiber-scale raggedness on every edge.
  const rag = (/** @type {number} */ k) => (fx.has("edges") ? ` + rag${i} * ${lit(k)}` : "");
  if (fx.has("edges")) {
    let n = nz(`su${i} * 0.45 + oEdges${i}`, "r");
    if (baked.has(`rag${i}`)) {
      s += pick(baked, `rag${i}`, `ragv${i}`);
      n = `ragv${i}`;
    }
    s += `  const rag${i} = (${n} - 0.5) * fxEdges;\n`;
  }

  // Printed on its own sheet: the screen in the owner's frame (its turn, its size on screen), with
  // no phase; coarsened or faded by its own size. Grain stays on the sheet.
  const own = runs && screen !== "solid" && screen !== "grain";
  if (own) {
    s += `  const owncell${i} = p.uniformFloat(() => ${d}.cell);
  const ownq${i} = sp${i} - [rA.x, rA.y];
  const spr${i} = p.mix(sp${i}, [rB.x * ownq${i}.x + rB.y * ownq${i}.y, rB.x * ownq${i}.y - rB.y * ownq${i}.x], own);
  let ownco${i} = p.max(owncell${i} * rA.z, 0.01);
  ownco${i} = ownco${i} * p.mix(1.0, p.exp2(p.max(p.ceil(p.log2(runMin / ownco${i})), 0.0)), runCoarsen);
  const cellr${i} = p.mix(cell${i}, ownco${i}, own);
  const phr${i} = ph${i} * (1.0 - own);
  const scrr${i} = p.mix(scr${i}, p.mix(1.0, p.smoothstep(runMin * 0.55, runMin * 1.1, ownco${i}), runFade), own);
`;
  }
  const screenStart = s.length;
  const rot = (/** @type {string} */ v) =>
    `[cosA${i} * ${v}.x - sinA${i} * ${v}.y, sinA${i} * ${v}.x + cosA${i} * ${v}.y] / cell${i} + [ph${i}.x, ph${i}.y]`;
  if (screen === "dot") {
    // Euclidean dot: round dots that touch at 50%, then round holes. Each pixel gets its rank:
    // the share of the cell a dot covers when its edge reaches this pixel. Ink goes where rank <
    // tone, so the inked area equals the tone. (Thresholding the distance instead gives a 25%
    // tone 39% ink and flattens the midtones.) Per quarter cell, a dot of squared radius s covers
    // πs/4, less the part past the cell's diagonal once s > 1/2.
    s += `  const r${i} = ${rot(`sp${i}`)};
  const f${i} = p.fract(r${i}) * 2.0 - 1.0;
  const fa${i} = p.abs(f${i}.x);
  const fb${i} = p.abs(f${i}.y);
  const hole${i} = p.step(1.0, fa${i} + fb${i});
  const s${i} = p.mix(fa${i} * fa${i} + fb${i} * fb${i}, (1.0 - fa${i}) * (1.0 - fa${i}) + (1.0 - fb${i}) * (1.0 - fb${i}), hole${i});
  const cut${i} = p.acos(p.sqrt(0.5 / p.max(s${i}, 0.5)));
  const area${i} = 0.7853982 * s${i} - s${i} * cut${i} + 0.7071068 * p.sqrt(p.max(s${i} - 0.5, 0.0));
  const rank${i} = p.mix(area${i}, 1.0 - area${i}, hole${i});
  // How fast rank changes across the dot's edge (per unit of s), so antialiasing and ragged
  // edges keep the width they had in distance.
  const k${i} = p.max(0.7853982 - cut${i}, 0.02);
  const aa${i} = k${i} * 2.5 / cell${i};
  let a${i} = p.max(p.smoothstep(0.0 - aa${i}, aa${i}, v${i} - rank${i}${fx.has("edges") ? ` + rag${i} * 0.2 * k${i}` : ""}) * p.step(0.004, v${i}), p.step(0.996, v${i}));
`;
  } else if (screen === "square" || screen === "elliptical") {
    // Like the round dot, ink covers exactly the tone's area. Here the spot value has no jumps,
    // and the edge is antialiased by how fast it changes per pixel. Square: diamonds in the cell
    // grid (|x| + |y|), corners meeting at 50% in a checkerboard, then square holes; the
    // threshold is exact. Elliptical: chain dots; the threshold comes from a table (screens.js).
    s += `  const r${i} = ${rot(`sp${i}`)};
  const f${i} = p.fract(r${i}) * 2.0 - 1.0;
  const fa${i} = p.abs(f${i}.x);
  const fb${i} = p.abs(f${i}.y);
`;
    if (screen === "square") {
      s += `  const spot${i} = fa${i} + fb${i};
  const th${i} = p.mix(p.sqrt(2.0 * v${i}), 2.0 - p.sqrt(2.0 - 2.0 * v${i}), p.step(0.5, v${i}));
  // Spot units per device pixel.
  const slope${i} = 2.8284271 / cell${i};
`;
    } else {
      const E = lit(STRETCH);
      const hi = lit((255 * 256) / 65535);
      const lo = lit(255 / 65535);
      s += `  const ca${i} = 1.0 - fa${i};
  const cb${i} = 1.0 - fb${i};
  const d${i} = p.max(p.sqrt(fa${i} * fa${i} + fb${i} * fb${i} * ${E}), 0.0001);
  const c${i} = p.max(p.sqrt(ca${i} * ca${i} + cb${i} * cb${i} * ${E}), 0.0001);
  const spot${i} = 0.5 + 0.5 * (d${i} - c${i}) / (d${i} + c${i});
  // How fast the spot changes per device pixel: |c∇d − d∇c| / (d + c)², with f at 2 / cell per pixel.
  const gx${i} = c${i} * fa${i} / d${i} + d${i} * ca${i} / c${i};
  const gy${i} = (c${i} * fb${i} / d${i} + d${i} * cb${i} / c${i}) * ${E};
  const slope${i} = p.sqrt(gx${i} * gx${i} + gy${i} * gy${i}) / ((d${i} + c${i}) * (d${i} + c${i})) * 2.0 / cell${i};
  const lq${i} = v${i} * ${lit(LUT_SIZE - 1)};
  const k${i} = p.min(p.floor(lq${i}), ${lit(LUT_SIZE - 2)});
  const l0${i} = p.getTexture(lut, [(k${i} + 0.5) / ${lit(LUT_SIZE)}, 0.5]);
  const l1${i} = p.getTexture(lut, [(k${i} + 1.5) / ${lit(LUT_SIZE)}, 0.5]);
  const th${i} = p.mix(l0${i}.r * ${hi} + l0${i}.g * ${lo}, l1${i}.r * ${hi} + l1${i}.g * ${lo}, lq${i} - k${i});
`;
    }
    s += `  const w${i} = slope${i} * 0.7;
  let a${i} = p.max(p.smoothstep(0.0 - w${i}, w${i}, th${i} - spot${i}${fx.has("edges") ? ` + rag${i} * 0.05 * cell${i} * slope${i}` : ""}) * p.step(0.004, v${i}), p.step(0.996, v${i}));
`;
  } else if (screen === "bayer") {
    // Ordered dither: an 8×8 Bayer threshold matrix, one square dither dot per screen cell, so
    // lpi sets how coarse the pattern is. Square to the sheet, as a 1-bit master is: the screen
    // angle doesn't apply, nor ragged edges (dither dots are pixels). Each drum's matrix is
    // offset so overprints don't line up dot for dot.
    s += `  const bc${i} = p.mod(p.floor(sp${i} / cell${i} + [ph${i}.x, ph${i}.y]) + [ph${i}.z, ph${i}.w] + ${vec(3 * i, 5 * i)}, 8.0);
${
  runs
    ? // The matrix in closed form (no lookup texture: runs need the sampler): each bit level adds
      // 2 (x xor y) + y, the finest level weighted most, as bayerTexture builds it.
      `  const bq${i} = [p.mod(p.floor(bc${i}.x / 4.0), 2.0), p.mod(p.floor(bc${i}.y / 4.0), 2.0)];
  const bm${i} = [p.mod(p.floor(bc${i}.x / 2.0), 2.0), p.mod(p.floor(bc${i}.y / 2.0), 2.0)];
  const bf${i} = [p.mod(bc${i}.x, 2.0), p.mod(bc${i}.y, 2.0)];
  const bv${i} = (2.0 * p.abs(bf${i}.x - bf${i}.y) + bf${i}.y) * 16.0 + (2.0 * p.abs(bm${i}.x - bm${i}.y) + bm${i}.y) * 4.0 + 2.0 * p.abs(bq${i}.x - bq${i}.y) + bq${i}.y;
  const th${i} = p.floor((bv${i} + 0.5) / 64.0 * 255.0 + 0.5) / 255.0;`
    : `  const th${i} = p.getTexture(bayer, (bc${i} + 0.5) / 8.0).r;`
}
  let a${i} = p.step(th${i}, v${i}) * p.step(0.004, v${i});
`;
  } else if (screen === "line") {
    s += `  const r${i} = (sinA${i} * sp${i}.x + cosA${i} * sp${i}.y) / cell${i} + ph${i}.x;
  const f${i} = p.fract(r${i}) * 2.0 - 1.0;
  const aa${i} = 2.0 / cell${i};
  let a${i} = p.max(p.smoothstep(0.0 - aa${i}, aa${i}, v${i} - p.abs(f${i})${rag(0.12)}) * p.step(0.004, v${i}), p.step(0.996, v${i}));
`;
  } else if (screen === "grain") {
    // FM grain: a blue-noise threshold, one grain per texture unit, like riso's grain screen.
    s += `  const g${i} = p.mod(p.floor(su${i} + [grain.x, grain.y]) + [grain.z, grain.w] + ${vec(17 * i, 29 * i)}, 64.0);
  const th${i} = p.getTexture(blue, (g${i} + 0.5) / 64.0).r;
  let a${i} = p.step(th${i}, v${i} - 0.002${rag(0.03)}) * p.step(0.004, v${i});
`;
  } else {
    s += `  let a${i} = v${i};\n`;
  }
  // Zoomed far out (view.far "fade"), the screen gives way to the tone it averages to.
  if (screen !== "solid") s += `  a${i} = p.mix(v${i}, a${i}, scr${i});\n`;
  if (own)
    s =
      s.slice(0, screenStart) +
      s
        .slice(screenStart)
        .replace(
          new RegExp(`\\b(sp|cell|ph|scr)${i}\\b`, "g"),
          (_, n) => `${n === "sp" ? "spr" : `${n}r`}${i}`,
        );
  if (cut) s += `  a${i} = p.mix(a${i}, a${i} * cutw${i}, isCut${i});\n`;

  // The ink film varies; the stencil doesn't. So these multiply the screened coverage, and a
  // solid stays solid. Roller streaks run along the feed; density drifts slowly across the sheet.
  if (fx.has("streaks")) {
    s += `  a${i} = a${i} * p.clamp(1.0 - fxStreaks * p.max(${nz(`su${i} * [0.04, 0.0015] + oStreaks${i}`, "b")} - 0.45, 0.0) * 0.9, 0.0, 1.0);\n`;
  }
  if (fx.has("drift")) {
    s += `  a${i} = a${i} * p.clamp(1.0 - fxDrift * p.max(0.55 - ${nz(`su${i} * 0.003 + oDrift${i}`, "g")}, 0.0) * 0.9, 0.0, 1.0);\n`;
  }
  if (fx.has("mottle")) {
    // Ink starvation: mottled, lighter patches inside big solids.
    s += `  a${i} = a${i} * (1.0 - fxMottle * solid${i} * p.smoothstep(0.3, 0.8, ${nz(`su${i} * 0.05 + oMottle${i}`, "r")}) * 0.6);\n`;
  }
  if (fx.has("tooth")) {
    // Ink can't reach the valleys of uncoated paper.
    s += `  a${i} = a${i} * (1.0 - fxTooth * p.smoothstep(0.72, 0.95, 1.0 - fine) * 0.85);\n`;
  }
  if (fx.has("pinholes")) {
    // Round specks about 0.2 mm across where ink dropped out, a 3% chance per 1.25-unit cell.
    // Even across the sheet: in tints most land on paper anyway, so they show in solids, without
    // the eight reads per pixel that finding solids takes.
    // Each pull re-rolls a share (pinMove) of the cells.
    // Cells are counted locally (pl) and named by their place on the sheet (pc), wrapped on the CPU.
    s += `  const pl${i} = p.floor(su${i} * 0.8 + [pinAt.x, pinAt.y]);
  const pc${i} = pl${i} + [pinAt.z, pinAt.w];
  const ps${i} = pinBase + p.step(${hash(`pc${i} + [5.3, 2.1] + pinPull * 0.37`)}, pinMove) * pinPull;
  const pin${i} = ${hash(`pc${i} + ps${i} * 17.0 + ${lit(101 * i)}`)};
  const pj${i} = [${hash(`pc${i} + [3.1, 7.7] + ps${i}`)}, ${hash(`pc${i} + [9.3, 1.9] + ps${i}`)}];
  const pctr${i} = (pl${i} + 0.5 + (pj${i} - 0.5) * 0.5 - [pinAt.x, pinAt.y]) / 0.8;
  const speck${i} = p.clamp((0.45 - p.length(su${i} - pctr${i})) * tu + 0.5, 0.0, 1.0);
  a${i} = a${i} * (1.0 - fxPinholes * speck${i} * p.step(pin${i}, 0.03));
`;
  }
  return s;
}

/**
 * The mark pass of a print of runs: discards every pixel but those whose owner prints in ink set
 * `state.runSet`, so drawn with a stencil write it marks that set's pixels (the print then shades
 * each pixel once, in its own set's pass). Reads the owner (the first drum's marks) and its row's
 * set (the runs table), nothing else.
 * @returns {string} A strands function, as source.
 */
export function markSource() {
  return `function () {
  const mk0 = p.uniformTexture(() => state.drums[0].marks);
  const runs = p.uniformTexture(() => state.runs.table);
  const runW = p.uniformFloat(() => state.runs.table.width);
  const runSet = p.uniformFloat(() => state.runSet ?? 0);
  p.filterColor.begin();
  const size = p.filterColor.canvasSize;
  const px = p.floor(p.filterColor.texCoord * size) + 0.5;
  const row = p.floor(p.getTexture(mk0, px / size).b * 255.0 + 0.5);
  const rowAt = p.max(row, 1.0) * 6.0 - 6.0;
  const t5 = p.getTexture(runs, [(rowAt + 5.5) / runW, 0.5]);
  const set = p.floor(t5.r * 255.0 + 0.5) * p.step(0.5, row);
  if (p.abs(set - runSet) > 0.5) {
    p.discard();
  }
  p.filterColor.set([0.0, 0.0, 0.0, 1.0]);
  p.filterColor.end();
}`;
}

/**
 * @param {PrintConfig} config
 * @returns {string} A strands function, as source.
 */
export function printSource(config) {
  const { drums, screens, effects = [], boiling = [] } = config;
  if (!(drums >= 1 && drums <= 6)) throw new Error(`riso: 1 to 6 drums, got ${drums}`);
  if (screens.length !== drums) throw new Error("riso: one screen per drum");
  for (const s of screens) if (!SCREENS.includes(s)) throw new Error(`riso: unknown screen "${s}"`);
  for (const e of effects) if (!EFFECTS.includes(e)) throw new Error(`riso: unknown effect "${e}"`);
  const fx = new Set(effects);
  const sheet = fx.has("tooth") || fx.has("paperTexture");
  const fields = bakedFields(config);
  const baked = new Map(fields.map((f, j) => [f.name, `bk${Math.floor(j / 3)}.${"rgb"[j % 3]}`]));
  const bakes = Math.ceil(fields.length / 3);
  const boilsSheet = sheet && boiling.includes("sheet");
  const boilsEdges = fx.has("edges") && boiling.includes("edges");
  // The noise texture serves the fields that boil.
  const pinned = !!config.pinned;
  // Pinned pixels read the still fields from the noise texture (the bakes are in sheet space).
  const live =
    fx.has("streaks") ||
    fx.has("drift") ||
    fx.has("mottle") ||
    fx.has("edges") ||
    boilsSheet ||
    boilsEdges ||
    (pinned && fields.length > 0);
  if (pinned) {
    const alt = (/** @type {string} */ name) => {
      if (name === "fine")
        return `${nz("pu * 0.6 + [oSheet.x, oSheet.y]", "g")} * 0.5 + ${nz("[pu.x * 0.9, pu.y * 0.09] + [oSheet.z, oSheet.w]", "b")} * 0.5`;
      if (name === "ph") return `${nz("pu * 0.05 + oSheetPh", "r")} * 0.4 + fine * 0.6`;
      const i = name.replace(/\D/g, "");
      if (name.startsWith("rag")) return nz(`su${i} * 0.45 + oEdges${i}`, "r");
      return nz(`su${i} * 0.02 + oReach${i}`, "g");
    };
    /** @type {any} */ (baked).alt = new Map([...baked.keys()].map((name) => [name, alt(name)]));
  }
  /** @param {string} name @param {string} kind @param {string} path Under state.at / state.atPin. */
  const view = (name, kind, path) => anchored(pinned, name, kind, `state.at.${path}`, `state.atPin.${path}`);

  let s = `function () {
  const spread = p.uniformFloat(() => state.spread);
  const nYN = p.uniformFloat(() => state.yn);
`;
  if (live) s += "  const noise = p.uniformTexture(() => state.noise);\n";
  for (let k = 0; k < bakes; k++) s += `  const bake${k} = p.uniformTexture(() => state.bake[${k}]);\n`;
  // Where this canvas falls in the baked fields: bake pixel = local pixel × xf.x + xf.yz.
  if (bakes > 0)
    s +=
      "  const bxf = p.uniformVector3(() => state.bakeAt.xf);\n  const bsz = p.uniformVector2(() => state.bakeAt.size);\n";
  if (screens.includes("grain")) s += "  const blue = p.uniformTexture(() => state.blue);\n";
  if (screens.includes("elliptical")) s += "  const lut = p.uniformTexture(() => state.elliptical);\n";
  if (screens.includes("bayer") && !config.runs)
    s += "  const bayer = p.uniformTexture(() => state.bayer);\n";
  if (fx.has("pinholes")) {
    s += `  const pinBase = p.uniformFloat(() => state.pins.base);
  const pinPull = p.uniformFloat(() => state.pins.pull);
  const pinMove = p.uniformFloat(() => state.pins.move);
`;
  }
  // Each overlap color raised to 1/n (Yule–Nielsen): constants for the frame, so raised once here,
  // not at every pixel.
  for (let m = 0; m < 1 << drums; m++)
    s += `  const P${m} = p.uniformVector3(() => state.P[${m}].map((c) => c ** (1 / state.yn)));\n`;
  s += `  p.filterColor.begin();
  const size = p.filterColor.canvasSize;
  // Pixel centers, local to the canvas.
  const px = p.floor(p.filterColor.texCoord * size) + 0.5;
`;
  // Each drum's marks layer, one sampler for both of its marks: a GPU has 16 texture units, and
  // five drums with their marks and the print's own textures come close. The artwork's board
  // (runs) also writes each drum's cut and pinned marks into the drum's own green and blue, so the
  // print reads them there and binds only the first drum's marks (its blue holds the owner, its
  // alpha 1: p5's getTexture divides colour by alpha). The first drum is read as the filter's own
  // input (the printer binds it there), one sampler fewer.
  if (config.runs) {
    s += "  const drum0 = p.filterColor.canvasContent;\n";
    for (let i = 1; i < drums; i++)
      s += `  const drum${i} = p.uniformTexture(() => state.drums[${i}].framebuffer);\n`;
    s += "  const mk0 = p.uniformTexture(() => state.drums[0].marks);\n";
  } else if (pinned || config.cut)
    for (let i = 0; i < drums; i++)
      s += `  const mk${i} = p.uniformTexture(() => state.drums[${i}].marks);\n`;
  if (pinned) {
    // Pinned where any drum's last drawing at this pixel was pinned: its marks layer's green.
    s += "  let pin = 0.0;\n";
    for (let i = 0; i < drums; i++)
      s += `  pin = p.max(pin, p.getTexture(${config.runs ? `drum${i}, px / size).b` : `mk${i}, px / size).g`});\n`;
    s += "  pin = p.step(0.5, pin);\n";
  }
  if (config.runs) {
    // The owner: a row of the runs table, 0 for none. Six 8-bit RGB texels a row (float textures
    // can't be rendered to everywhere: not on iPhones), each value in 24-bit fixed point: origin x, y
    // (device px, 1/256 px), size, the turn's cos, sin; then its ink set, whether it's on its own
    // sheet and the drums it prints with (a bit each), a byte each. This pass prints only the pixels
    // whose owner's ink set is this pass's (0: the press's inks).
    s += `  const runs = p.uniformTexture(() => state.runs.table);
  const runSet = p.uniformFloat(() => state.runSet ?? 0);
  const runReg = p.uniformFloat(() => state.runReg ?? 0);
  const runW = p.uniformFloat(() => state.runs.table.width);
  const runMin = p.uniformFloat(() => state.runs.min);
  const runFade = p.uniformFloat(() => state.runs.fade);
  const runCoarsen = p.uniformFloat(() => state.runs.coarsen);
  const row = p.floor(p.getTexture(mk0, px / size).b * 255.0 + 0.5);
  const owned = p.step(0.5, row);
  const rowAt = p.max(row, 1.0) * 6.0 - 6.0;
${[0, 1, 2, 3, 4, 5]
  .map(
    (k) => `  const runt${k} = p.getTexture(runs, [(rowAt + ${lit(k + 0.5)}) / runW, 0.5]);
  const rund${k} = p.floor(runt${k}.r * 255.0 + 0.5) * 65536.0 + p.floor(runt${k}.g * 255.0 + 0.5) * 256.0 + p.floor(runt${k}.b * 255.0 + 0.5);`,
  )
  .join("\n")}
  const rA = [rund0 / 256.0 - 32768.0, rund1 / 256.0 - 32768.0, rund2 / 262144.0, 1.0];
  const rB = [rund3 / 8388608.0 - 1.0, rund4 / 8388608.0 - 1.0, 0.0, 1.0];
  const rC = [p.floor(runt5.r * 255.0 + 0.5), p.floor(runt5.g * 255.0 + 0.5), p.floor(runt5.b * 255.0 + 0.5), 1.0];
  const own = owned * rC.y;
  const mine = 1.0 - p.step(0.5, p.abs(rC.x * owned - runSet));
`;
  }
  // Where the print is anchored: the sheet through the view, or (pinned) the canvas.
  s +=
    view("sheetQ", "Vector2", "sheetQ") + view("sheetH", "Vector2", "sheetH") + view("zoom", "Float", "zoom");
  if (fx.size > 0 || screens.includes("grain")) s += view("tu", "Float", "tu");
  if (screens.includes("grain")) s += view("grain", "Vector4", "grain");
  const cap = (/** @type {string} */ n) => n[0].toUpperCase() + n.slice(1);
  for (const e of EFFECTS) if (fx.has(e)) s += view(`fx${cap(e)}`, "Float", `fx.${e}`);
  if (fx.has("edges")) s += view("fxWobble", "Float", "fx.wobble");
  // Noise-field offsets, per drum: the pull's offset plus where the canvas sits.
  for (const f of ["streaks", "drift", "mottle", "wobble"]) {
    if (!fx.has(/** @type {Effect} */ (f === "wobble" ? "edges" : f))) continue;
    for (let i = 0; i < drums; i++) s += view(`o${cap(f)}${i}`, "Vector2", `${f}[${i}]`);
  }
  if (boilsEdges || (pinned && fx.has("edges")))
    for (let i = 0; i < drums; i++) s += view(`oEdges${i}`, "Vector2", `edges[${i}]`);
  if (pinned && fx.has("mottle"))
    for (let i = 0; i < drums; i++) s += view(`oReach${i}`, "Vector2", `reach[${i}]`);
  if (boilsSheet || (pinned && sheet))
    s += view("oSheet", "Vector4", "sheet") + view("oSheetPh", "Vector2", "sheetPh");
  if (fx.has("pinholes")) s += view("pinAt", "Vector4", "pins");
  if (bakes > 0) s += "  const buv = (px * bxf.x + [bxf.y, bxf.z]) / bsz;\n";
  for (let k = 0; k < bakes; k++) s += `  const bk${k} = p.getTexture(bake${k}, buv);\n`;
  // The sheet's surface: fiber-scale relief (tooth) and cloudy formation (shading only).
  if (sheet && (boilsSheet || pinned)) s += "  const pu = px / tu;\n";
  if (boilsSheet) {
    s += `  const fine = ${nz("pu * 0.6 + [oSheet.x, oSheet.y]", "g")} * 0.5 + ${nz("[pu.x * 0.9, pu.y * 0.09] + [oSheet.z, oSheet.w]", "b")} * 0.5;
`;
  } else if (sheet) {
    s += pick(baked, "fine", "fine");
  }
  for (let i = 0; i < drums; i++)
    s += drumSource(i, screens[i], fx, baked, pinned, !!config.cut, !!config.runs);
  for (let i = 0; i < drums; i++) s += `  const b${i} = 1.0 - a${i};\n`;
  // Yule–Nielsen modified Neugebauer: Demichel weights over the 2^N overlap colors.
  s += "  let acc = [0.0, 0.0, 0.0];\n";
  for (let m = 0; m < 1 << drums; m++) {
    const w = Array.from({ length: drums }, (_, i) => (m & (1 << i) ? `a${i}` : `b${i}`)).join(" * ");
    s += `  acc = acc + P${m} * (${w});\n`;
  }
  s += "  let lin = p.pow(acc, [nYN, nYN, nYN]);\n";
  if (fx.has("paperTexture")) {
    if (!boilsSheet) s += pick(baked, "ph", "phv");
    const ph = boilsSheet ? `${nz("pu * 0.05 + oSheetPh", "r")} * 0.4 + fine * 0.6` : "phv";
    s += `  const ph = ${ph};
  lin = lin * (1.0 + fxPaperTexture * 0.07 * (ph - 0.5));
`;
  }
  s += `  const lo = lin * 12.92;
  const hi = p.pow(p.max(lin, [0.0, 0.0, 0.0]), [${lit(1 / 2.4)}, ${lit(1 / 2.4)}, ${lit(1 / 2.4)}]) * 1.055 - 0.055;
  p.filterColor.set([p.mix(lo, hi, p.step([0.0031308, 0.0031308, 0.0031308], lin)), ${config.runs ? "mine" : "1.0"}]);
  p.filterColor.end();
}`;
  return s;
}
