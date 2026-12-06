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
 * @property {"all" | "print" | number} [part] One pass (the default); the print pass, inking the
 *   masters in `state.masters`; or, for drum i, its master pass (ADR-0014).
 * @property {"paper" | "canvas"} [screenAnchor] With the masters: where tint dots sit (ADR-0014).
 *   "canvas": the print screens the tone with dots fixed to the canvas; solids and their edges
 *   still come from the master on the paper. Amplitude screens only (not grain or solid).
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
 * One drum's coverage, as strands statements that define `a<i>`.
 * @param {number} i
 * @param {(typeof SCREENS)[number]} screen
 * @param {Set<Effect>} fx
 * @param {Map<string, string>} baked Baked field name → where to read it.
 * @param {boolean} [pinned]
 * @param {"all" | "master" | "print"} [part] All of it (one pass); the master only: the cut edge
 *   and the screen (ADR-0014); or the inking only, reading the master from `state.masters`.
 */
function drumSource(i, screen, fx, baked, pinned = false, part = "all", anchor = "paper") {
  const d = `state.drums[${i}]`;
  // Tint dots fixed to the canvas, screened in the print pass (ADR-0014).
  const onCanvas = anchor === "canvas" && screen !== "grain" && screen !== "solid";
  const tu = fx.size > 0 || screen === "grain";
  const solid = fx.has("mottle");
  let s = `
  const mr${i} = p.uniformVector4(() => ${d}.misregister);
  const vis${i} = p.uniformFloat(() => ${d}.visible);
  const inv${i} = p.uniformFloat(() => ${d}.invert);
  const drum${i} = p.uniformTexture(() => ${d}.framebuffer);
`;
  if (part === "print" && onCanvas) {
    // The canvas's screen: as pinned drawing's, at the ruling's own size, never faded.
    s += `  const scr${i} = p.uniformFloat(() => ${d}.screenPin);\n`;
    if (screen !== "bayer") s += `  const ang${i} = p.uniformFloat(() => ${d}.angle);\n`;
    s += `  const cell${i} = p.uniformFloat(() => ${d}.cellPin);\n`;
    s += `  const ph${i} = p.uniformVector4(() => ${d}.phasePin);\n`;
  } else {
    if (screen !== "solid") s += anchored(pinned, `scr${i}`, "Float", `${d}.screenShown`, `${d}.screenPin`);
    if (screen !== "grain" && screen !== "solid") {
      if (screen !== "bayer") s += `  const ang${i} = p.uniformFloat(() => ${d}.angle);\n`;
      // The cell on screen, and where the screen's cells fall at this canvas's corner: fractional
      // phase (and for bayer, the whole cell index mod 8). Pinned pixels use the canvas's.
      s += anchored(pinned, `cell${i}`, "Float", `${d}.cellShown`, `${d}.cellPin`);
      s += anchored(pinned, `ph${i}`, "Vector4", `${d}.phase`, `${d}.phasePin`);
    }
  }
  // Misregistration: this pass's sheet sits rotated about the sheet's center and shifted. A rotation
  // is a shift that grows with the distance from the center, (R − I)(S − C): outside the sheet it
  // keeps the shift it has at the edge, so a board with no edge doesn't drift apart far out.
  s += `  const mq${i} = p.clamp(sheetQ + px / zoom, sheetH * -1.0, sheetH);
  const sp${i} = px + ([mr${i}.x * mq${i}.x - mr${i}.y * mq${i}.y, mr${i}.y * mq${i}.x + mr${i}.x * mq${i}.y] - [mr${i}.z, mr${i}.w]) * zoom;
  const in${i} = p.step(0.0, sp${i}.x) * p.step(sp${i}.x, size.x) * p.step(0.0, sp${i}.y) * p.step(sp${i}.y, size.y);
`;
  if (part !== "print")
    s += `${fx.has("edges") ? wobble(i) : ""}  const uv${i} = ${fx.has("edges") ? `(sp${i} + wob${i})` : `sp${i}`} / size;
  const raw${i} = p.getTexture(drum${i}, uv${i}).r;
  // Invert flips the grayscale before screening, as in file prep, and only on the sheet.
  let v${i} = p.mix(raw${i}, 1.0 - raw${i}, inv${i}) * in${i} * vis${i};
`;
  // Texture position: local, plus where the canvas sits on the sheet (folded into each field's offset).
  if (tu) s += `  const su${i} = sp${i} / tu;\n`;
  if (part === "print") {
    // The master pass made the master (R) and, for mottle, the solid mask (B), on the paper; the
    // print reads it where this drum's pass lands, misregistered (ADR-0014).
    s += `  const muv${i} = (sp${i} * mAt.x + [mAt.y, mAt.z]) / mSize;
  const mt${i} = p.getTexture(master${i}, muv${i});
`;
    if (!onCanvas) {
      s += `  let a${i} = mt${i}.r;\n`;
      if (solid) s += `  const solid${i} = mt${i}.b;\n`;
      return s + inkSource(i, fx);
    }
    // On the canvas: the tone (B) screened with dots fixed to the canvas; near full ink (full on
    // the master's tone within a pixel and a half), the master's cut edge from the paper instead.
    const tap = (/** @type {string} */ o) => `p.getTexture(master${i}, muv${i} + ${o} / mSize).b`;
    s += `  let v${i} = mt${i}.b;
  const full${i} = p.max(p.max(${tap("[1.5, 0.0]")}, ${tap("[-1.5, 0.0]")}), p.max(${tap("[0.0, 1.5]")}, ${tap("[0.0, -1.5]")}));
  const onPaper${i} = p.smoothstep(0.9, 0.98, p.max(full${i}, v${i}));
`;
    s += screenSource(i, screen, fx, { edges: false, pos: "px" });
    s += `  a${i} = p.mix(a${i}, mt${i}.r, onPaper${i});\n`;
    if (solid) s += `  const solid${i} = p.smoothstep(0.72, 0.98, v${i});\n`;
    return s + inkSource(i, fx);
  }
  if (solid) {
    // Is this inside a big solid? Eight reads around the pixel, at a reach that wanders, so the
    // edge of the starved area is ragged rather than a straight inset line at print resolution.
    const tap = (/** @type {string} */ o) => `p.getTexture(drum${i}, uv${i} ${o}).r`;
    s += `  const reach${i} = (6.0 + 6.0 * ${baked.get(`reach${i}`)}) * tu;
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
  if (fx.has("edges")) {
    const n = baked.get(`rag${i}`) ?? nz(`su${i} * 0.45 + oEdges${i}`, "r");
    s += `  const rag${i} = (${n} - 0.5) * fxEdges;\n`;
  }

  s += screenSource(i, screen, fx);
  return part === "master" ? s : s + inkSource(i, fx);
}

/**
 * One drum's screen: strands statements that turn its tone `v<i>` into coverage `a<i>`, then fade
 * to tone where the screen is too small (`scr<i>`). Uses `cell<i>`, `ph<i>`, `ang<i>` and, with
 * edges, `rag<i>`.
 * @param {number} i
 * @param {(typeof SCREENS)[number]} screen
 * @param {Set<Effect>} fx
 * @param {{edges?: boolean, pos?: string}} [opts] Ragged edges (default: with the edges effect);
 *   the pixel position the screen is read at (default `sp<i>`).
 */
function screenSource(i, screen, fx, opts = {}) {
  const edges = opts.edges ?? fx.has("edges");
  const pos = opts.pos ?? `sp${i}`;
  const rag = (/** @type {number} */ k) => (edges ? ` + rag${i} * ${lit(k)}` : "");
  let s = "";
  const rot = (/** @type {string} */ v) =>
    `[p.cos(ang${i}) * ${v}.x - p.sin(ang${i}) * ${v}.y, p.sin(ang${i}) * ${v}.x + p.cos(ang${i}) * ${v}.y] / cell${i} + [ph${i}.x, ph${i}.y]`;
  if (screen === "dot") {
    // Euclidean dot: round dots that touch at 50%, then round holes. Each pixel gets its rank:
    // the share of the cell a dot covers when its edge reaches this pixel. Ink goes where rank <
    // tone, so the inked area equals the tone. (Thresholding the distance instead gives a 25%
    // tone 39% ink and flattens the midtones.) Per quarter cell, a dot of squared radius s covers
    // πs/4, less the part past the cell's diagonal once s > 1/2.
    s += `  const r${i} = ${rot(`${pos}`)};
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
  let a${i} = p.max(p.smoothstep(0.0 - aa${i}, aa${i}, v${i} - rank${i}${edges ? ` + rag${i} * 0.2 * k${i}` : ""}) * p.step(0.004, v${i}), p.step(0.996, v${i}));
`;
  } else if (screen === "square" || screen === "elliptical") {
    // Like the round dot, ink covers exactly the tone's area. Here the spot value has no jumps,
    // and the edge is antialiased by how fast it changes per pixel. Square: diamonds in the cell
    // grid (|x| + |y|), corners meeting at 50% in a checkerboard, then square holes; the
    // threshold is exact. Elliptical: chain dots; the threshold comes from a table (screens.js).
    s += `  const r${i} = ${rot(`${pos}`)};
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
  let a${i} = p.max(p.smoothstep(0.0 - w${i}, w${i}, th${i} - spot${i}${edges ? ` + rag${i} * 0.05 * cell${i} * slope${i}` : ""}) * p.step(0.004, v${i}), p.step(0.996, v${i}));
`;
  } else if (screen === "bayer") {
    // Ordered dither: an 8×8 Bayer threshold matrix, one square dither dot per screen cell, so
    // lpi sets how coarse the pattern is. Square to the sheet, as a 1-bit master is: the screen
    // angle doesn't apply, nor ragged edges (dither dots are pixels). Each drum's matrix is
    // offset so overprints don't line up dot for dot.
    s += `  const bc${i} = p.mod(p.floor(${pos} / cell${i} + [ph${i}.x, ph${i}.y]) + [ph${i}.z, ph${i}.w] + ${vec(3 * i, 5 * i)}, 8.0);
  const th${i} = p.getTexture(bayer, (bc${i} + 0.5) / 8.0).r;
  let a${i} = p.step(th${i}, v${i}) * p.step(0.004, v${i});
`;
  } else if (screen === "line") {
    s += `  const r${i} = (p.sin(ang${i}) * ${pos}.x + p.cos(ang${i}) * ${pos}.y) / cell${i} + ph${i}.x;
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
  return s;
}

/**
 * One drum's ink film and paper on its master `a<i>`: strands statements.
 * @param {number} i
 * @param {Set<Effect>} fx
 */
function inkSource(i, fx) {
  let s = "";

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
    for (const [name, at] of baked) baked.set(name, `(${at} * (1.0 - pin) + (${alt(name)}) * pin)`);
  }
  /** @param {string} name @param {string} kind @param {string} path Under state.at / state.atPin. */
  const view = (name, kind, path) => anchored(pinned, name, kind, `state.at.${path}`, `state.atPin.${path}`);

  let s = `function () {
  const spread = p.uniformFloat(() => state.spread);
  const invN = p.uniformFloat(() => 1 / state.yn);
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
  if (screens.includes("bayer")) s += "  const bayer = p.uniformTexture(() => state.bayer);\n";
  if (fx.has("pinholes")) {
    s += `  const pinBase = p.uniformFloat(() => state.pins.base);
  const pinPull = p.uniformFloat(() => state.pins.pull);
  const pinMove = p.uniformFloat(() => state.pins.move);
`;
  }
  for (let m = 0; m < 1 << drums; m++) s += `  const P${m} = p.uniformVector3(() => state.P[${m}]);\n`;
  s += `  p.filterColor.begin();
  const size = p.filterColor.canvasSize;
  // Pixel centers, local to the canvas.
  const px = p.floor(p.filterColor.texCoord * size) + 0.5;
`;
  const printPart = config.part === "print";
  if (printPart) {
    s +=
      "  const mAt = p.uniformVector3(() => state.masterAt);\n  const mSize = p.uniformVector2(() => state.masterSize);\n";
    for (let i = 0; i < drums; i++)
      s += `  const master${i} = p.uniformTexture(() => state.masters[${i}]);\n`;
  }
  if (pinned && printPart) {
    // Pinned where any drum's master carries the pinned mark (G) at this pixel.
    s += "  let pin = 0.0;\n";
    for (let i = 0; i < drums; i++)
      s += `  pin = p.max(pin, p.getTexture(master${i}, (px * mAt.x + [mAt.y, mAt.z]) / mSize).g);\n`;
    s += "  pin = p.step(0.5, pin);\n";
  } else if (pinned) {
    // Pinned where any drum's last drawing at this pixel was pinned: its green channel above its
    // blue (the pinned mark). Gray written straight into a drum has them equal, so it isn't.
    s += "  let pin = 0.0;\n";
    for (let i = 0; i < drums; i++) {
      s += `  const pd${i} = p.uniformTexture(() => state.drums[${i}].framebuffer);
  const pv${i} = p.getTexture(pd${i}, px / size);
  pin = p.max(pin, pv${i}.g - pv${i}.b);
`;
    }
    s += "  pin = p.step(0.5, pin);\n";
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
    s += `  const fine = ${baked.get("fine")};\n`;
  }
  const part = config.part ?? "all";
  if (typeof part === "number") {
    // The master pass for one drum: its master (R) and, for mottle, its solid mask (B).
    const i = part;
    s += drumSource(i, screens[i], fx, baked, pinned, "master");
    // The pinned mark (green above blue) goes along in G for the print; B is the solid mask, or
    // with tint dots on the canvas the tone for the print to screen.
    const onCanvas = config.screenAnchor === "canvas" && screens[i] !== "grain" && screens[i] !== "solid";
    const b = onCanvas ? `v${i}` : fx.has("mottle") ? `solid${i}` : "0.0";
    s += `  const pmk${i} = p.getTexture(drum${i}, px / size);
  p.filterColor.set([a${i}, p.clamp(pmk${i}.g - pmk${i}.b, 0.0, 1.0), ${b}, 1.0]);
  p.filterColor.end();
}`;
    return s;
  }
  for (let i = 0; i < drums; i++)
    s += drumSource(i, screens[i], fx, baked, pinned, part, config.screenAnchor);
  for (let i = 0; i < drums; i++) s += `  const b${i} = 1.0 - a${i};\n`;
  // Yule–Nielsen modified Neugebauer: Demichel weights over the 2^N overlap colors.
  s += "  const e = [invN, invN, invN];\n  let acc = [0.0, 0.0, 0.0];\n";
  for (let m = 0; m < 1 << drums; m++) {
    const w = Array.from({ length: drums }, (_, i) => (m & (1 << i) ? `a${i}` : `b${i}`)).join(" * ");
    s += `  acc = acc + p.pow(P${m}, e) * (${w});\n`;
  }
  s += "  let lin = p.pow(acc, [nYN, nYN, nYN]);\n";
  if (fx.has("paperTexture")) {
    const ph = boilsSheet ? `${nz("pu * 0.05 + oSheetPh", "r")} * 0.4 + fine * 0.6` : baked.get("ph");
    s += `  const ph = ${ph};
  lin = lin * (1.0 + fxPaperTexture * 0.07 * (ph - 0.5));
`;
  }
  s += `  const lo = lin * 12.92;
  const hi = p.pow(p.max(lin, [0.0, 0.0, 0.0]), [${lit(1 / 2.4)}, ${lit(1 / 2.4)}, ${lit(1 / 2.4)}]) * 1.055 - 0.055;
  p.filterColor.set([p.mix(lo, hi, p.step([0.0031308, 0.0031308, 0.0031308], lin)), 1.0]);
  p.filterColor.end();
}`;
  return s;
}
