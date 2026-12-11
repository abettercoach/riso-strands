// The print shader, as GLSL ES 3.00 for one configuration (ADR-0003; the drumroll ADR).
//
// Per pixel and per ink: misregistration → coverage from the plates → solid detection → dot gain →
// screen → ink-film effects. Then the overprint table mixes the inks' colours (Neugebauer with
// Demichel weights, Yule–Nielsen), shaded by the paper, encoded to sRGB.
//
// The plates are RGBA textures holding channels in this order: one per ink, then (with `cut`) the
// stencil's cut coverage per ink, then (with `pinned`) the pinned mark, then (with runs) the run's
// id. Each run has its own inks (a block of the overprint table), screens' ruling and angle, and
// registration, from the Runs uniform block; the run's id is read at each pixel.
//
// Coordinates: local device pixels, 0 at the target's top-left. Everything that depends on where
// the canvas sits on the sheet is folded into uniforms on the CPU in double precision (place.js).
// The texture effects follow Riso Room's shader and keep its constants, in units of 1/120 inch
// ("texture units", `tu`). Fields that stay put are baked (bakeFragments); fields that boil read the
// tile noise texture, moved each pull (spike 05).

import { NOISE_TILE, SIMPLEX } from "./noise.js";
import { LUT_SIZE, SCREENS, STRETCH } from "./screens.js";

/** Texture effects; the ones a print uses are compiled in. */
export const EFFECTS = /** @type {const} */ ([
  "edges",
  "tooth",
  "paperTexture",
  "pinholes",
  "streaks",
  "drift",
  "mottle",
]);

/** @typedef {(typeof EFFECTS)[number]} Effect */

/**
 * @typedef {object} ShaderConfig
 * @property {number} inks 1–6.
 * @property {(typeof SCREENS)[number][]} screens One per ink.
 * @property {Effect[]} [effects]
 * @property {("edges" | "sheet")[]} [boiling] Static fields that boil, so aren't baked.
 * @property {boolean} [pinned] The plates carry a pinned mark: those pixels' screen and texture are
 *   anchored to the canvas (ADR-0009).
 * @property {boolean} [cut] The plates carry cut coverage per ink (ADR-0016).
 * @property {number} [runs] Runs the Runs block holds; above 1 the plates carry a run id. Default 1.
 */

/** vec4s per run per ink in the Runs block: misregister, phase, phase pinned, cells, angle and flags. */
export const RUN_INK_VEC4 = 5;

/** @param {number} x */
const lit = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
/** A noise field: one channel of the noise texture at noise coordinates `at`. */
const nz = (/** @type {string} */ at, /** @type {string} */ ch) =>
  `texture(uNoise, (${at}) / ${lit(NOISE_TILE)}).${ch}`;
/** A per-cell random number in [0, 1). */
const hash = (/** @type {string} */ at) => `fract(sin(dot(${at}, vec2(12.9898, 78.233))) * 43758.5453)`;

/**
 * Where each channel sits in the plates.
 * @param {ShaderConfig} config
 */
export function plateLayout({ inks, cut = false, pinned = false, runs = 1 }) {
  let n = 0;
  const at = () => {
    const k = n++;
    return { plate: k >> 2, comp: "rgba"[k & 3] };
  };
  const ink = Array.from({ length: inks }, at);
  const cuts = cut ? Array.from({ length: inks }, at) : [];
  const pin = pinned ? at() : null;
  const run = runs > 1 ? at() : null;
  return { ink, cuts, pin, run, plates: Math.ceil(n / 4) };
}

/**
 * The fields to bake, as noise() expressions over `pu` (page position in texture units).
 * @param {ShaderConfig} config
 * @returns {{name: string, bake: string}[]}
 */
export function bakedFields({ inks, effects = [], boiling = [] }) {
  const fx = new Set(effects);
  const fine = "noise(pu.x * 0.6, pu.y * 0.6) * 0.5 + noise(pu.x * 0.9 + 31.7, pu.y * 0.09 + 12.9) * 0.5";
  const out = [];
  if (!boiling.includes("sheet")) {
    if (fx.has("tooth") || fx.has("paperTexture")) out.push({ name: "fine", bake: fine });
    // Cloudy formation, for shading only.
    if (fx.has("paperTexture"))
      out.push({ name: "ph", bake: `noise(pu.x * 0.05 + 7.1, pu.y * 0.05 + 43.3) * 0.4 + (${fine}) * 0.6` });
  }
  for (let i = 0; i < inks; i++) {
    if (fx.has("edges") && !boiling.includes("edges"))
      out.push({ name: `rag${i}`, bake: `noise(pu.x * 0.45 + ${lit(7 * i)}, pu.y * 0.45)` });
    if (fx.has("mottle"))
      out.push({ name: `reach${i}`, bake: `noise(pu.x * 0.02 + ${lit(4 * i + 0.5)}, pu.y * 0.02 + 3.7)` });
  }
  return out;
}

/**
 * The bake shaders: one per three fields, one field per colour channel.
 * @param {ShaderConfig} config
 * @returns {string[]}
 */
export function bakeFragments(config) {
  const fields = bakedFields(config);
  const out = [];
  for (let k = 0; k < fields.length; k += 3) {
    const ch = fields.slice(k, k + 3).map((f) => f.bake);
    while (ch.length < 3) ch.push("0.0");
    out.push(`#version 300 es
precision highp float;
uniform float uTu;
uniform vec2 uPu;
out vec4 color;
${SIMPLEX}
void main() {
  vec2 pu = (floor(gl_FragCoord.xy) + 0.5) / uTu + uPu;
  color = vec4(${ch.join(", ")}, 1.0);
}
`);
  }
  return out;
}

/** The vertex shader every pass uses: one triangle over the whole target, no buffers. */
export const FULLSCREEN_VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

/**
 * The print's fragment shader.
 * @param {ShaderConfig} config
 */
export function printFragment(config) {
  const { inks: n, screens, effects = [], boiling = [] } = config;
  const runs = config.runs ?? 1;
  if (!(n >= 1 && n <= 6)) throw new Error(`drumroll: 1 to 6 inks, got ${n}`);
  if (screens.length !== n) throw new Error("drumroll: one screen per ink");
  for (const s of screens) if (!SCREENS.includes(s)) throw new Error(`drumroll: unknown screen "${s}"`);
  for (const e of effects) if (!EFFECTS.includes(e)) throw new Error(`drumroll: unknown effect "${e}"`);
  const fx = new Set(effects);
  const pinned = !!config.pinned;
  const cut = !!config.cut;
  const layout = plateLayout(config);
  const sheet = fx.has("tooth") || fx.has("paperTexture");
  const fields = bakedFields(config);
  const bakes = Math.ceil(fields.length / 3);
  const baked = new Map(fields.map((f, j) => [f.name, `bk${Math.floor(j / 3)}.${"rgb"[j % 3]}`]));
  const boilsSheet = sheet && boiling.includes("sheet");
  const boilsEdges = fx.has("edges") && boiling.includes("edges");
  const live =
    fx.has("streaks") ||
    fx.has("drift") ||
    fx.has("mottle") ||
    fx.has("edges") ||
    boilsSheet ||
    boilsEdges ||
    (pinned && fields.length > 0);
  // Pinned pixels read the still fields from the noise texture (the bakes are in sheet space).
  if (pinned) {
    const alt = (/** @type {string} */ name) => {
      if (name === "fine")
        return `${nz("pu * 0.6 + A(oSheet).xy", "g")} * 0.5 + ${nz("vec2(pu.x * 0.9, pu.y * 0.09) + A(oSheet).zw", "b")} * 0.5`;
      if (name === "ph") return `${nz("pu * 0.05 + A(oSheetPh)", "r")} * 0.4 + fine * 0.6`;
      const i = name.replace(/\D/g, "");
      if (name.startsWith("rag")) return nz(`su${i} * 0.45 + A(oEdges[${i}])`, "r");
      return nz(`su${i} * 0.02 + A(oReach[${i}])`, "g");
    };
    for (const [name, at] of baked) baked.set(name, `(${at} * (1.0 - pin) + (${alt(name)}) * pin)`);
  }
  const ch = (/** @type {{plate: number, comp: string}} */ c, /** @type {string} */ uv) =>
    `texture(uPlate${c.plate}, ${uv}).${c.comp}`;

  let s = `#version 300 es
precision highp float;
precision highp sampler3D;
// Values that depend on where the print is anchored: the sheet through the view (uS), or the canvas
// for pinned drawing (uP).
struct Anchor {
  vec2 sheetQ;
  vec2 sheetH;
  float zoom;
  float tu;
  vec4 grain;
  float fxEdges, fxTooth, fxPaperTexture, fxPinholes, fxStreaks, fxDrift, fxMottle, fxWobble;
  vec2 oStreaks[${n}], oDrift[${n}], oMottle[${n}], oWobble[${n}], oEdges[${n}], oReach[${n}];
  vec4 oSheet;
  vec2 oSheetPh;
  vec4 pinAt;
};
uniform Anchor uS;
${pinned ? "uniform Anchor uP;\n#define A(f) (uS.f * (1.0 - pin) + uP.f * pin)\n" : "#define A(f) (uS.f)\n"}
layout(std140) uniform Runs { vec4 runData[${runs * (n * RUN_INK_VEC4 + 1)}]; };
uniform vec2 uSize;
uniform float uFlipY;
uniform float uSpread;
uniform float uYN;
uniform highp sampler3D uTable;
uniform float uTableDepth;
`;
  for (let k = 0; k < layout.plates; k++) s += `uniform sampler2D uPlate${k};\n`;
  if (live) s += "uniform sampler2D uNoise;\n";
  for (let k = 0; k < bakes; k++) s += `uniform sampler2D uBake${k};\n`;
  if (bakes > 0) s += "uniform vec3 uBakeXf;\nuniform vec2 uBakeSize;\n";
  if (screens.includes("grain")) s += "uniform sampler2D uBlue;\n";
  if (screens.includes("elliptical")) s += "uniform sampler2D uLut;\n";
  if (screens.includes("bayer")) s += "uniform sampler2D uBayer;\n";
  if (fx.has("pinholes")) s += "uniform vec3 uPins;\n";
  s += `out vec4 color;
void main() {
  vec2 size = uSize;
  // Pixel centres, local to the target, from its top-left.
  vec2 px = vec2(gl_FragCoord.x, mix(gl_FragCoord.y, size.y - gl_FragCoord.y, uFlipY));
`;
  if (layout.run)
    s += `  int run = int(texelFetch(uPlate${layout.run.plate}, ivec2(px), 0).${layout.run.comp} * 255.0 + 0.5);\n`;
  else s += "  const int run = 0;\n";
  s += `  int rb = run * ${n * RUN_INK_VEC4 + 1};
  vec4 runInfo = runData[rb];
`;
  if (pinned) s += `  float pin = step(0.5, ${ch(/** @type {any} */ (layout.pin), "px / size")});\n`;
  if (bakes > 0) s += "  vec2 buv = (px * uBakeXf.x + uBakeXf.yz) / uBakeSize;\n";
  for (let k = 0; k < bakes; k++) s += `  vec4 bk${k} = texture(uBake${k}, buv);\n`;
  if (sheet && (boilsSheet || pinned)) s += "  vec2 pu = px / A(tu);\n";
  if (boilsSheet) {
    s += `  float fine = ${nz("pu * 0.6 + A(oSheet).xy", "g")} * 0.5 + ${nz("vec2(pu.x * 0.9, pu.y * 0.09) + A(oSheet).zw", "b")} * 0.5;\n`;
  } else if (sheet) {
    s += `  float fine = ${baked.get("fine")};\n`;
  }
  s += "  float zoom = A(zoom);\n  float tu = A(tu);\n";
  for (let i = 0; i < n; i++) s += inkSource(i, screens[i], fx, baked, layout, pinned, cut);
  s += mixSource(n);
  if (fx.has("paperTexture")) {
    const ph = boilsSheet ? `${nz("pu * 0.05 + A(oSheetPh)", "r")} * 0.4 + fine * 0.6` : baked.get("ph");
    s += `  float ph = ${ph};\n  lin = lin * (1.0 + A(fxPaperTexture) * 0.07 * (ph - 0.5));\n`;
  }
  s += `  vec3 lo = lin * 12.92;
  vec3 hi = pow(max(lin, vec3(0.0)), vec3(${lit(1 / 2.4)})) * 1.055 - 0.055;
  color = vec4(mix(lo, hi, step(vec3(0.0031308), lin)), 1.0);
}
`;
  return s;
}

/**
 * The colour: the overprint table read at the inks' coverages. Inks 0–2 are the table's x, y, z;
 * inks 3 and up pick a block, mixed here with their Demichel weights (table.js).
 * @param {number} n
 */
function mixSource(n) {
  const blocks = 1 << Math.max(0, n - 3);
  const a = (/** @type {number} */ k) => (k < n ? `a${k}` : "0.0");
  let s = `  vec2 txy = (vec2(${a(0)}, ${a(1)}) + 0.5) * 0.5;
  float tbase = runInfo.x * ${lit(2 * blocks)};
  vec3 acc = vec3(0.0);
`;
  for (let b = 0; b < blocks; b++) {
    const w = Array.from({ length: n - 3 }, (_, k) => (b & (1 << k) ? `a${k + 3}` : `(1.0 - a${k + 3})`));
    s += `  acc += texture(uTable, vec3(txy, (tbase + ${lit(2 * b)} + 0.5 + ${a(2)}) / uTableDepth)).rgb${w.length ? ` * ${w.join(" * ")}` : ""};\n`;
  }
  s += "  vec3 lin = pow(acc, vec3(uYN));\n";
  return s;
}

// Part of the edges effect: edges wander by a size on the paper (ADR-0013). The separation is read a
// little off from the pixel, by a noise field in texture units. `fxWobble` is the edges' strength
// times how much of the wander this view shows.
const WOBBLE_AMP = 0.6;

/**
 * One ink's coverage, as GLSL statements that define `a<i>`.
 * @param {number} i
 * @param {(typeof SCREENS)[number]} screen
 * @param {Set<Effect>} fx
 * @param {Map<string, string>} baked
 * @param {ReturnType<typeof plateLayout>} layout
 * @param {boolean} pinned
 * @param {boolean} cut
 */
function inkSource(i, screen, fx, baked, layout, pinned, cut) {
  const tu = fx.size > 0 || screen === "grain";
  const solid = fx.has("mottle");
  const P = (/** @type {number} */ k) => `runData[rb + ${1 + i * RUN_INK_VEC4 + k}]`;
  const plate = layout.ink[i];
  const tex = (/** @type {string} */ uv) => `texture(uPlate${plate.plate}, ${uv}).${plate.comp}`;
  // runData per ink: 0 misregister (cos − 1, sin, offset); 1 phase; 2 phase pinned; 3 (cell, cell
  // pinned, screen shown, screen shown pinned); 4 (cos, sin of the screen angle, visible, invert).
  const pick = (/** @type {string} */ sheetV, /** @type {string} */ pinV) =>
    pinned ? `(${sheetV} * (1.0 - pin) + ${pinV} * pin)` : sheetV;
  let s = `  // Ink ${i}
  vec4 mr${i} = ${P(0)};
  vec4 cs${i} = ${P(3)};
  vec4 fl${i} = ${P(4)};
  float scr${i} = ${pick(`cs${i}.z`, `cs${i}.w`)};
  float cell${i} = ${pick(`cs${i}.x`, `cs${i}.y`)};
  vec4 ph${i} = ${pick(P(1), P(2))};
  // Misregistration: this pass's sheet turned about the sheet's centre and shifted; outside the
  // sheet it keeps the shift it has at the edge.
  vec2 mq${i} = clamp(A(sheetQ) + px / zoom, -A(sheetH), A(sheetH));
  vec2 sp${i} = px + (vec2(mr${i}.x * mq${i}.x - mr${i}.y * mq${i}.y, mr${i}.y * mq${i}.x + mr${i}.x * mq${i}.y) - mr${i}.zw) * zoom;
  float in${i} = step(0.0, sp${i}.x) * step(sp${i}.x, size.x) * step(0.0, sp${i}.y) * step(sp${i}.y, size.y);
`;
  if (fx.has("edges")) {
    s += `  vec2 wq${i} = sp${i} / tu * 0.15 + A(oWobble[${i}]);
  vec2 wob${i} = vec2(${nz(`wq${i}`, "g")} - 0.5, ${nz(`wq${i} + vec2(17.3, 5.1)`, "b")} - 0.5) * A(fxWobble) * ${lit(WOBBLE_AMP * 2)} * tu;
  vec2 uv${i} = (sp${i} + wob${i}) / size;
`;
  } else s += `  vec2 uv${i} = sp${i} / size;\n`;
  s += `  float raw${i} = ${tex(`uv${i}`)};
  // Invert flips the grayscale before screening, as in file prep, and only on the sheet.
  float v${i} = mix(raw${i}, 1.0 - raw${i}, fl${i}.w) * in${i} * fl${i}.z * runInfo.y;
`;
  if (cut) {
    const c = layout.cuts[i];
    s += `  float cutw${i} = texture(uPlate${c.plate}, uv${i}).${c.comp} * in${i};
  float isCut${i} = step(0.02, cutw${i});
  v${i} = mix(v${i}, clamp(v${i} / max(cutw${i}, 0.02), 0.0, 1.0), isCut${i});
`;
  }
  if (tu) s += `  vec2 su${i} = sp${i} / tu;\n`;
  if (solid) {
    const taps = ["+ ox", "- ox", "+ oy", "- oy", "+ od", "- od", "+ oe", "- oe"].map((o) =>
      tex(`uv${i} ${o}${i}`),
    );
    s += `  float reach${i} = (6.0 + 6.0 * ${baked.get(`reach${i}`)}) * tu;
  vec2 ox${i} = vec2(reach${i}, 0.0) / size;
  vec2 oy${i} = vec2(0.0, reach${i}) / size;
  vec2 od${i} = vec2(reach${i} * 0.7071, reach${i} * 0.7071) / size;
  vec2 oe${i} = vec2(reach${i} * 0.7071, 0.0 - reach${i} * 0.7071) / size;
  float near${i} = (${taps.join(" + ")}) * 0.125;
  float solid${i} = smoothstep(0.72, 0.98, min(mix(near${i}, 1.0 - near${i}, fl${i}.w), v${i}));
`;
  }
  s += `  v${i} = clamp(v${i} + uSpread * 4.0 * v${i} * (1.0 - v${i}), 0.0, 1.0);\n`;
  const rag = (/** @type {number} */ k) => (fx.has("edges") ? ` + rag${i} * ${lit(k)}` : "");
  if (fx.has("edges")) {
    const field = baked.get(`rag${i}`) ?? nz(`su${i} * 0.45 + A(oEdges[${i}])`, "r");
    s += `  float rag${i} = (${field} - 0.5) * A(fxEdges);\n`;
  }
  const rot = `vec2(fl${i}.x * sp${i}.x - fl${i}.y * sp${i}.y, fl${i}.y * sp${i}.x + fl${i}.x * sp${i}.y) / cell${i} + ph${i}.xy`;
  if (screen === "dot") {
    // Euclidean dot: each pixel gets its rank, the share of the cell a dot covers when its edge
    // reaches this pixel; ink goes where rank < tone, so the inked area equals the tone.
    s += `  vec2 f${i} = fract(${rot}) * 2.0 - 1.0;
  float fa${i} = abs(f${i}.x);
  float fb${i} = abs(f${i}.y);
  float hole${i} = step(1.0, fa${i} + fb${i});
  float s${i} = mix(fa${i} * fa${i} + fb${i} * fb${i}, (1.0 - fa${i}) * (1.0 - fa${i}) + (1.0 - fb${i}) * (1.0 - fb${i}), hole${i});
  float cut${i}a = acos(sqrt(0.5 / max(s${i}, 0.5)));
  float area${i} = 0.7853982 * s${i} - s${i} * cut${i}a + 0.7071068 * sqrt(max(s${i} - 0.5, 0.0));
  float rank${i} = mix(area${i}, 1.0 - area${i}, hole${i});
  float k${i} = max(0.7853982 - cut${i}a, 0.02);
  float aa${i} = k${i} * 2.5 / cell${i};
  float a${i} = max(smoothstep(0.0 - aa${i}, aa${i}, v${i} - rank${i}${fx.has("edges") ? ` + rag${i} * 0.2 * k${i}` : ""}) * step(0.004, v${i}), step(0.996, v${i}));
`;
  } else if (screen === "square" || screen === "elliptical") {
    s += `  vec2 f${i} = fract(${rot}) * 2.0 - 1.0;
  float fa${i} = abs(f${i}.x);
  float fb${i} = abs(f${i}.y);
`;
    if (screen === "square") {
      s += `  float spot${i} = fa${i} + fb${i};
  float th${i} = mix(sqrt(2.0 * v${i}), 2.0 - sqrt(2.0 - 2.0 * v${i}), step(0.5, v${i}));
  float slope${i} = 2.8284271 / cell${i};
`;
    } else {
      const E = lit(STRETCH);
      s += `  float ca${i} = 1.0 - fa${i};
  float cb${i} = 1.0 - fb${i};
  float d${i} = max(sqrt(fa${i} * fa${i} + fb${i} * fb${i} * ${E}), 0.0001);
  float c${i} = max(sqrt(ca${i} * ca${i} + cb${i} * cb${i} * ${E}), 0.0001);
  float spot${i} = 0.5 + 0.5 * (d${i} - c${i}) / (d${i} + c${i});
  float gx${i} = c${i} * fa${i} / d${i} + d${i} * ca${i} / c${i};
  float gy${i} = (c${i} * fb${i} / d${i} + d${i} * cb${i} / c${i}) * ${E};
  float slope${i} = sqrt(gx${i} * gx${i} + gy${i} * gy${i}) / ((d${i} + c${i}) * (d${i} + c${i})) * 2.0 / cell${i};
  float lq${i} = v${i} * ${lit(LUT_SIZE - 1)};
  float k${i} = min(floor(lq${i}), ${lit(LUT_SIZE - 2)});
  float th${i} = mix(texelFetch(uLut, ivec2(int(k${i}), 0), 0).r, texelFetch(uLut, ivec2(int(k${i}) + 1, 0), 0).r, lq${i} - k${i});
`;
    }
    s += `  float w${i} = slope${i} * 0.7;
  float a${i} = max(smoothstep(0.0 - w${i}, w${i}, th${i} - spot${i}${fx.has("edges") ? ` + rag${i} * 0.05 * cell${i} * slope${i}` : ""}) * step(0.004, v${i}), step(0.996, v${i}));
`;
  } else if (screen === "bayer") {
    // Ordered dither, square to the sheet as a 1-bit master is; each ink's matrix offset.
    s += `  vec2 bc${i} = mod(floor(sp${i} / cell${i} + ph${i}.xy) + ph${i}.zw + vec2(${lit(3 * i)}, ${lit(5 * i)}), 8.0);
  float th${i} = texture(uBayer, (bc${i} + 0.5) / 8.0).r;
  float a${i} = step(th${i}, v${i}) * step(0.004, v${i});
`;
  } else if (screen === "line") {
    s += `  float r${i} = (fl${i}.y * sp${i}.x + fl${i}.x * sp${i}.y) / cell${i} + ph${i}.x;
  float f${i} = fract(r${i}) * 2.0 - 1.0;
  float aa${i} = 2.0 / cell${i};
  float a${i} = max(smoothstep(0.0 - aa${i}, aa${i}, v${i} - abs(f${i})${rag(0.12)}) * step(0.004, v${i}), step(0.996, v${i}));
`;
  } else if (screen === "grain") {
    // FM grain: a blue-noise threshold, one grain per texture unit.
    s += `  vec4 gr${i} = A(grain);
  vec2 g${i} = mod(floor(su${i} + gr${i}.xy) + gr${i}.zw + vec2(${lit(17 * i)}, ${lit(29 * i)}), 64.0);
  float th${i} = texture(uBlue, (g${i} + 0.5) / 64.0).r;
  float a${i} = step(th${i}, v${i} - 0.002${rag(0.03)}) * step(0.004, v${i});
`;
  } else {
    s += `  float a${i} = v${i};\n`;
  }
  // Zoomed far out (fade), the screen gives way to the tone it averages to.
  if (screen !== "solid") s += `  a${i} = mix(v${i}, a${i}, scr${i});\n`;
  if (cut) s += `  a${i} = mix(a${i}, a${i} * cutw${i}, isCut${i});\n`;
  // The ink film varies; the stencil doesn't. These multiply the screened coverage.
  if (fx.has("streaks"))
    s += `  a${i} = a${i} * clamp(1.0 - A(fxStreaks) * max(${nz(`su${i} * vec2(0.04, 0.0015) + A(oStreaks[${i}])`, "b")} - 0.45, 0.0) * 0.9, 0.0, 1.0);\n`;
  if (fx.has("drift"))
    s += `  a${i} = a${i} * clamp(1.0 - A(fxDrift) * max(0.55 - ${nz(`su${i} * 0.003 + A(oDrift[${i}])`, "g")}, 0.0) * 0.9, 0.0, 1.0);\n`;
  if (fx.has("mottle"))
    s += `  a${i} = a${i} * (1.0 - A(fxMottle) * solid${i} * smoothstep(0.3, 0.8, ${nz(`su${i} * 0.05 + A(oMottle[${i}])`, "r")}) * 0.6);\n`;
  if (fx.has("tooth"))
    s += `  a${i} = a${i} * (1.0 - A(fxTooth) * smoothstep(0.72, 0.95, 1.0 - fine) * 0.85);\n`;
  if (fx.has("pinholes")) {
    // Round specks about 0.2 mm across where ink dropped out, a 3% chance per 1.25-unit cell; each
    // pull re-rolls a share of the cells. Cells counted locally (pl), named by their place (pc).
    s += `  vec4 pa${i} = A(pinAt);
  vec2 pl${i} = floor(su${i} * 0.8 + pa${i}.xy);
  vec2 pc${i} = pl${i} + pa${i}.zw;
  float ps${i} = uPins.x + step(${hash(`pc${i} + vec2(5.3, 2.1) + uPins.y * 0.37`)}, uPins.z) * uPins.y;
  float pin${i} = ${hash(`pc${i} + ps${i} * 17.0 + ${lit(101 * i)}`)};
  vec2 pj${i} = vec2(${hash(`pc${i} + vec2(3.1, 7.7) + ps${i}`)}, ${hash(`pc${i} + vec2(9.3, 1.9) + ps${i}`)});
  vec2 pctr${i} = (pl${i} + 0.5 + (pj${i} - 0.5) * 0.5 - pa${i}.xy) / 0.8;
  float speck${i} = clamp((0.45 - length(su${i} - pctr${i})) * tu + 0.5, 0.0, 1.0);
  a${i} = a${i} * (1.0 - A(fxPinholes) * speck${i} * step(pin${i}, 0.03));
`;
  }
  s += `  a${i} = clamp(a${i}, 0.0, 1.0);\n`;
  return s;
}
