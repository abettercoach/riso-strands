// The print shader, as GLSL ES 3.00 for one configuration (ADR-0003; the drumroll ADR).
//
// Per pixel and per ink: misregistration → coverage from the plates → solid detection → dot gain →
// screen → ink-film effects. Then the overprint table mixes the inks' colours (Neugebauer with
// Demichel weights, Yule–Nielsen), shaded by the paper, encoded to sRGB.
//
// The plates are RGBA textures holding channels in this order: per ink its coverage, then (with
// `cut`) the stencil's cut coverage beside it; then (with `pinned`) the pinned mark; then (with runs)
// the run's id. Each run has its own inks (a block of the overprint table), screens' ruling and angle, and
// registration, from the Runs uniform block; the run's id is read at each pixel.
//
// Coordinates: local device pixels, 0 at the target's top-left. Everything that depends on where
// the canvas sits on the sheet is folded into uniforms on the CPU in double precision (place.js).
// The texture effects follow Riso Room's shader and keep its constants, in units of 1/120 inch
// ("texture units", `tu`). Fields that stay put are baked (bakeFragments); fields that boil read the
// tile noise texture, moved each pull (spike 05).

import { NOISE_TILE, SIMPLEX } from "./noise.js";
import { MIN_CELL } from "./place.js";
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
 * @property {((typeof SCREENS)[number] | (typeof SCREENS)[number][])[]} screens One per ink: its kind,
 *   or with runs the kinds its runs use on screen (each pixel screens by its run's, the kind's place
 *   in this list kept with the invert flag in the run's rows: invert + 2 · place).
 * @property {Effect[]} [effects]
 * @property {("edges" | "sheet")[]} [boiling] Static fields that boil, so aren't baked.
 * @property {boolean} [pinned] The plates carry a pinned mark: those pixels' screen and texture are
 *   anchored to the canvas (ADR-0009).
 * @property {boolean} [cut] The plates carry cut coverage per ink (ADR-0016).
 * @property {number} [runs] Above 1, the plates carry a run number (perInk: 16 bits) and each
 *   pixel reads its run's RUN_VEC4 vec4s (one source for any number): in the Runs block after
 *   its header, or with runTexture in the runs texture. Default 1.
 * @property {boolean} [runRows] With runs, some run's rows aren't the press's: each pixel works
 *   out its run's (an own sheet), or reads them (its extras). Else every ink's rows are the
 *   press's, in the Runs block. Default false.
 * @property {boolean} [runTexture] With runs, the runs are in the runs texture: more than the
 *   Runs block holds (blockHolds). Default false.
 * @property {{clip?: false, clipAll?: true, table?: false, fold?: true, pinFetch?: true, tableMath?: false, flat?: true}} [runSplit] Internal, for A/Bs of what the
 *   print's run work costs: no clip reads; every pixel's colour from run 0's table (each the wrong
 *   picture); fold, an own sheet's rows folded on the CPU into two vec4s an ink (mode 3: cos and sin
 *   of the angle, cell, screen shown; the phase) instead of worked out per pixel. clipAll (drawn by
 *   run): the clip read wherever the run's draw reaches, with no test of its edges (the engine's
 *   bands draw it only where the band step said a pixel is near one).
 * @property {boolean} [runDraw] With runs: the print drawn once per run (the engine's runSplit
 *   draws), each run's Draw block its own (its box, depth, number, its clip's reach and edges) and
 *   its Runs block too, its info and rows as one run's are. DRAW_VERTEX draws its box at its depth,
 *   and the depth test keeps the pixels that are its. With the clip, the marks plate is read at the
 *   misregistered spots only where the pixel is within the reach of one of its edges (a count
 *   below 0: everywhere).
 * @property {boolean} [still] The effects' fields don't move from pull to pull (nothing boils), so
 *   they're baked with the still fields: the print reads one texture per four fields instead of the
 *   noise texture per field. Pinned pixels still read the noise texture.
 * @property {boolean} [perInk] One plate per ink, as the artwork passes draw them (draw/): ink i's
 *   coverage in plate i's red, its cut in green; then a marks plate, the pinned mark in its green
 *   and the run in its blue. The other channels are unused (the passes blend with alpha).
 * @property {boolean} [lean] Where none of the edges shows (the wander is shown from a zoom up,
 *   ADR-0013; the ragged edge fades out zoomed far out) their noise fields are read at one point
 *   in place of all over the noise: what's read is multiplied by a strength of 0 either way, and
 *   reading the noise far apart from pixel to pixel is slow (an iPhone, a print zoomed far out:
 *   13 ms to 6). Default true; false reads them all over, for tests and A/Bs.
 */

/** vec4s per run per ink in the Runs block: misregister, phase, phase pinned, cells, angle and flags. */
export const RUN_INK_VEC4 = 5;
/**
 * vec4s per run, with runs: (table depth, the drums it prints with, table x, table y); (its
 * placement's corner in target pixels, cos and sin of its turn); (its size against the press's
 * sheet, how its rows are made: 0 the press's, 1 worked out on its own sheet, 2 read; 1 + where
 * its extras start, 0). Extras: on its own sheet with its own screens, per ink (cell in sheet
 * pixels, cos and sin of the angle, invert + 2 × the kind's place); read, per ink the RUN_INK_VEC4
 * rows of the Runs block.
 */
export const RUN_VEC4 = 3;
/** The Runs block with runs: 16 KiB, the least a WebGL2 uniform block may be. */
export const BLOCK_VEC4 = 1024;
/** Texels a row of the runs texture holds (index i at (i % 2048, i / 2048)). */
export const RUN_TEX_WIDTH = 2048;
/**
 * The Runs block's header with runs: run 0's info and rows (the press's), then (coarsen, fade,
 * 0, 0) and each drum's cell in sheet pixels, four a vec4.
 * @param {number} inks
 */
export const runHeader = (inks) => inks * RUN_INK_VEC4 + 2 + Math.ceil(inks / 4);
/**
 * vec4s of runs and extras the Runs block holds after its header; past that, the runs texture.
 * @param {number} inks
 */
export const blockHolds = (inks) => BLOCK_VEC4 - runHeader(inks);
/** Run numbers the plates can carry: two bytes. */
export const RUN_NUMBERS = 65536;
/** Edges a run's draw tests against for its clip (each two vec4s); more read everywhere. */
export const DRAW_EDGES = 12;
/**
 * A run's Draw block, vec4s: (its box: x0, y0, x1, y1 in target pixels, top row first); (its
 * depth, its number, its clip's reach, its edges' count); its edges, two each (centre, half sizes;
 * cos and sin of the turn, corner radius, 0).
 */
export const DRAW_HEAD = 2 + 2 * DRAW_EDGES;
const DRAW_BLOCK = `layout(std140) uniform Draw { vec4 drawData[${DRAW_HEAD}]; };`;
/**
 * The depth each run's draws are at (clip space z): exact in a float and distinct in a 24-bit
 * depth buffer for every run number. The same uniform reaches gl_Position.z unchanged in the depth
 * step and the print, so both rasterize to the same depth.
 * @param {number} run
 */
export const runDepth = (run) => (run + 1) / 65536 - 1;

/** The vertex shader of a run's draws: its box at its depth (its Draw block), as a strip of four. */
export const DRAW_VERTEX = `#version 300 es
${DRAW_BLOCK}
uniform vec2 uSize;
uniform float uFlipY;
void main() {
  vec4 box = drawData[0];
  vec2 c = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1));
  vec2 q = mix(box.xy, box.zw, c) / uSize * 2.0 - 1.0;
  gl_Position = vec4(q.x, mix(q.y, -q.y, uFlipY), drawData[1].x, 1.0);
}
`;

/**
 * The vertex shader of a run's band as geometry (the engine's rings): for each of its edges (an
 * instance) eight quads, two triangles each, covering every pixel within its reach of that rounded
 * rect: a strip along each straight side, 2 × reach wide, and a square at each corner, from the
 * corner's arc less the reach to the reach past it. More than the pixels within reach (never fewer),
 * at its Draw block's depth.
 */
export const RING_VERTEX = `#version 300 es
${DRAW_BLOCK}
uniform vec2 uSize;
uniform float uFlipY;
void main() {
  vec4 ea = drawData[2 + 2 * gl_InstanceID];
  vec4 eb = drawData[3 + 2 * gl_InstanceID];
  float reach = drawData[1].z;
  int q = gl_VertexID / 6;
  int k = gl_VertexID - q * 6;
  vec2 c = vec2(float(k == 1 || k == 4 || k == 5), float(k == 2 || k == 3 || k == 5));
  vec2 h = ea.zw;
  float r = eb.z;
  vec2 lo;
  vec2 hi;
  if (q < 4) {
    vec2 sg = vec2((q & 1) == 1 ? 1.0 : -1.0, (q & 2) == 2 ? 1.0 : -1.0);
    vec2 a = sg * (h - r - reach);
    vec2 b = sg * (h + reach);
    lo = min(a, b);
    hi = max(a, b);
  } else {
    float sg = (q & 1) == 1 ? 1.0 : -1.0;
    if (q < 6) {
      lo = vec2(sg * h.x - reach, r - h.y);
      hi = vec2(sg * h.x + reach, h.y - r);
    } else {
      lo = vec2(r - h.x, sg * h.y - reach);
      hi = vec2(h.x - r, sg * h.y + reach);
    }
  }
  vec2 l = mix(lo, hi, c);
  vec2 p = ea.xy + vec2(eb.x * l.x - eb.y * l.y, eb.y * l.x + eb.x * l.y);
  vec2 n = p / uSize * 2.0 - 1.0;
  gl_Position = vec4(n.x, mix(n.y, -n.y, uFlipY), drawData[1].x, 1.0);
}
`;
/** Vertices of one edge's ring (RING_VERTEX): eight quads of two triangles. */
export const RING_VERTICES = 48;

/**
 * The depth step's fragment shader: keeps a pixel of a run's box (its depth written) only where
 * the marks plate's run is the run's.
 * @param {{plate: number, comp: string, hi?: string}} run Where the run is (plateLayout's run).
 */
export const runDepthFragment = (run) => `#version 300 es
precision highp float;
uniform sampler2D uMarks;
uniform vec2 uSize;
uniform float uFlipY;
${DRAW_BLOCK}
out vec4 color;
void main() {
  vec2 px = vec2(gl_FragCoord.x, mix(gl_FragCoord.y, uSize.y - gl_FragCoord.y, uFlipY));
  vec4 mk = texelFetch(uMarks, ivec2(px * vec2(textureSize(uMarks, 0)) / uSize), 0);
  int run = int(mk.${run.comp} * 255.0 + 0.5)${run.hi ? ` + (int(mk.${run.hi} * 255.0 + 0.5) << 8)` : ""};
  if (run != int(drawData[1].y + 0.5)) discard;
  color = vec4(0.0);
}
`;

/**
 * The depth step in one draw over the whole target (the engine's depthOnce, a candidate): each
 * pixel's depth is its run's (runDepth's, in window depth: (run + 1) / 131072), the run the marks
 * plate gives it; a run number past the print's runs is the press's.
 * @param {{plate: number, comp: string, hi?: string}} run Where the run is (plateLayout's run).
 */
export const runDepthAllFragment = (run) => `#version 300 es
precision highp float;
uniform sampler2D uMarks;
uniform vec2 uSize;
uniform float uFlipY;
uniform float uRuns;
out vec4 color;
void main() {
  vec2 px = vec2(gl_FragCoord.x, mix(gl_FragCoord.y, uSize.y - gl_FragCoord.y, uFlipY));
  vec4 mk = texelFetch(uMarks, ivec2(px * vec2(textureSize(uMarks, 0)) / uSize), 0);
  int run = int(mk.${run.comp} * 255.0 + 0.5)${run.hi ? ` + (int(mk.${run.hi} * 255.0 + 0.5) << 8)` : ""};
  float r = run < int(uRuns + 0.5) ? float(run) : 0.0;
  gl_FragDepth = (r + 1.0) / 131072.0;
  color = vec4(0.0);
}
`;

/**
 * The depth of a run's pixels near one of its edges, when the print draws those apart (the
 * engine's bands): the other half of clip space from runDepth's, exact and distinct as it is.
 * @param {number} run
 */
export const bandDepth = (run) => (run + 1) / 65536;

/** Whether the pixel at `px` is within the reach of one of its run's edges (its Draw block). */
const nearEdges = () => `  int edges = int(floor(drawData[1].w + 0.5));
  float reach = drawData[1].z;
  bool near = edges < 0;
${Array.from(
  { length: DRAW_EDGES },
  (_, e) => `  if (edges > ${e}) {
    vec4 ea = drawData[${2 + 2 * e}];
    vec4 eb = drawData[${3 + 2 * e}];
    vec2 ed = px - ea.xy;
    vec2 eq = abs(vec2(eb.x * ed.x + eb.y * ed.y, eb.x * ed.y - eb.y * ed.x)) - ea.zw + eb.z;
    if (abs(length(max(eq, 0.0)) + min(max(eq.x, eq.y), 0.0) - eb.z) < reach) near = true;
  }
`,
).join("")}`;

/**
 * The band step's fragment shader (after the depth step): a run's pixel near one of its edges
 * (its Draw block's) gets the run's band depth, so the print draws it with the clip and the rest
 * of the run without.
 * @param {{plate: number, comp: string, hi?: string}} run Where the run is (plateLayout's run).
 */
export const runBandFragment = (run) => `#version 300 es
precision highp float;
uniform sampler2D uMarks;
uniform vec2 uSize;
uniform float uFlipY;
${DRAW_BLOCK}
out vec4 color;
void main() {
  vec2 px = vec2(gl_FragCoord.x, mix(gl_FragCoord.y, uSize.y - gl_FragCoord.y, uFlipY));
  vec4 mk = texelFetch(uMarks, ivec2(px * vec2(textureSize(uMarks, 0)) / uSize), 0);
  int run = int(mk.${run.comp} * 255.0 + 0.5)${run.hi ? ` + (int(mk.${run.hi} * 255.0 + 0.5) << 8)` : ""};
  if (run != int(drawData[1].y + 0.5)) discard;
${nearEdges()}  if (!near) discard;
  color = vec4(0.0);
}
`;

/** A check (tests): 1/255 in red each time a pixel is printed, its run's number in green and blue. */
export const COUNT_FRAGMENT = `#version 300 es
precision highp float;
${DRAW_BLOCK}
out vec4 color;
void main() {
  int run = int(drawData[1].y + 0.5);
  color = vec4(1.0, float(run & 255), float(run >> 8), 0.0) / 255.0;
}
`;

/** The depth step's base: the press's run everywhere. */
export const BASE_DEPTH_FRAGMENT = `#version 300 es
precision highp float;
out vec4 color;
void main() {
  color = vec4(0.0);
}
`;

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
export function plateLayout({ inks, cut = false, pinned = false, runs = 1, perInk = false }) {
  if (perInk)
    return {
      ink: Array.from({ length: inks }, (_, i) => ({ plate: i, comp: "r" })),
      cuts: cut ? Array.from({ length: inks }, (_, i) => ({ plate: i, comp: "g" })) : [],
      pin: pinned ? { plate: inks, comp: "g" } : null,
      run: runs > 1 ? { plate: inks, comp: "b", hi: "a" } : null,
      plates: pinned || runs > 1 ? inks + 1 : inks,
    };
  let n = 0;
  const at = () => {
    const k = n++;
    return { plate: k >> 2, comp: "rgba"[k & 3] };
  };
  // Each ink's cut beside its coverage, so one read fetches both.
  /** @type {{plate: number, comp: string}[]} */
  const ink = [];
  /** @type {{plate: number, comp: string}[]} */
  const cuts = [];
  for (let i = 0; i < inks; i++) {
    ink.push(at());
    if (cut) cuts.push(at());
  }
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
 * One noise field of one ink: `noise(k × s + base + add).ch`, s the sheet position in texture units.
 * @typedef {object} StillField
 * @property {string} name As the print shader names its value.
 * @property {number} ink
 * @property {"wobble" | "streaks" | "drift" | "mottle"} field The pull's field it moves with.
 * @property {number[]} k Scale.
 * @property {number[]} add Added after scaling, in noise units.
 * @property {"r" | "g" | "b"} ch
 */

/** Per ink, each field's base offset on top of the pull's: [× ink, +x, +y] (place.js anchor()). */
const FIELD_STEP = { streaks: [13, 0, 0], drift: [5, 0, 0], mottle: [3, 0, 0], wobble: [9, 0, 0] };

/**
 * The effects' fields that are baked when the print is still, four to a texture (RGBA).
 * @param {ShaderConfig} config
 * @returns {StillField[]}
 */
export function stillFields({ inks, effects = [], still = false }) {
  if (!still) return [];
  const fx = new Set(effects);
  /** @type {StillField[]} */
  const out = [];
  for (let i = 0; i < inks; i++) {
    if (fx.has("edges")) {
      out.push({ name: `wx${i}`, ink: i, field: "wobble", k: [0.15, 0.15], add: [0, 0], ch: "g" });
      out.push({ name: `wy${i}`, ink: i, field: "wobble", k: [0.15, 0.15], add: [17.3, 5.1], ch: "b" });
    }
    if (fx.has("streaks"))
      out.push({ name: `st${i}`, ink: i, field: "streaks", k: [0.04, 0.0015], add: [0, 0], ch: "b" });
    if (fx.has("drift"))
      out.push({ name: `dr${i}`, ink: i, field: "drift", k: [0.003, 0.003], add: [0, 0], ch: "g" });
    if (fx.has("mottle"))
      out.push({ name: `mo${i}`, ink: i, field: "mottle", k: [0.05, 0.05], add: [0, 0], ch: "r" });
  }
  return out;
}

/**
 * The still fields in textures: four to a texture, each ink starting a new one, so an ink reads as
 * few textures as it can.
 * @param {ShaderConfig} config
 * @returns {StillField[][]}
 */
export function stillGroups(config) {
  const fields = stillFields(config);
  /** @type {StillField[][]} */
  const out = [];
  for (let i = 0; i < config.inks; i++) {
    const own = fields.filter((f) => f.ink === i);
    for (let k = 0; k < own.length; k += 4) out.push(own.slice(k, k + 4));
  }
  return out;
}

/**
 * The base offset of a still field, in noise units, before the bake's origin: the pull's field
 * offset plus the ink's step.
 * @param {StillField} f
 * @param {Record<string, number[]>} fields The pull's field offsets (state.fields).
 */
export function stillFieldBase(f, fields) {
  const o = fields[f.field] ?? [0, 0];
  const st = FIELD_STEP[f.field];
  return [o[0] + st[0] * f.ink + st[1] + f.add[0], o[1] + st[2] + f.add[1]];
}

/**
 * The shader that bakes up to four still fields from the noise texture. Per field: uK (scale) and
 * uO (offset at the bake's first texel, wrapped by the caller); uTuB is texture units in bake texels.
 * @param {StillField[]} fields Up to four.
 */
export function stillBakeFragment(fields) {
  const ch = fields.map((f, j) => `texture(uNoise, (s * uK[${j}] + uO[${j}]) / ${lit(NOISE_TILE)}).${f.ch}`);
  while (ch.length < 4) ch.push("0.0");
  return `#version 300 es
precision highp float;
uniform sampler2D uNoise;
uniform float uTuB;
uniform vec2 uK[4];
uniform vec2 uO[4];
out vec4 color;
void main() {
  vec2 s = (floor(gl_FragCoord.xy) + 0.5) / uTuB;
  color = vec4(${ch.join(", ")});
}
`;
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
  for (const s of screens.flat())
    if (!SCREENS.includes(s)) throw new Error(`drumroll: unknown screen "${s}"`);
  if (runs < 2 && screens.some((s) => Array.isArray(s) && s.length > 1))
    throw new Error("drumroll: more than one screen kind per ink needs runs");
  for (const e of effects) if (!EFFECTS.includes(e)) throw new Error(`drumroll: unknown effect "${e}"`);
  const fx = new Set(effects);
  const pinned = !!config.pinned;
  const cut = !!config.cut;
  const split = config.runSplit ?? {};
  const layout = plateLayout(config);
  const drawn = !!layout.run && !!config.runDraw;
  const tex = !!layout.run && !drawn && !!config.runTexture;
  /** The run data's i-th vec4 (an int expression): after the Runs block's header, or in the texture. */
  const R = (/** @type {string} */ i) =>
    tex
      ? `texelFetch(uRuns, ivec2((${i}) & ${RUN_TEX_WIDTH - 1}, (${i}) >> ${Math.log2(RUN_TEX_WIDTH)}), 0)`
      : `runData[${runHeader(n)} + ${i}]`;
  const sheet = fx.has("tooth") || fx.has("paperTexture");
  const fields = bakedFields(config);
  const bakes = Math.ceil(fields.length / 3);
  const groups = stillGroups(config);
  const stillTex = groups.length;
  /** Where each still field sits: texture and channel. */
  const stillAt = new Map(groups.flatMap((g, t) => g.map((f, j) => [f.name, { t, c: "rgba"[j] }])));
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
layout(std140) uniform Runs { vec4 runData[${!layout.run || drawn ? n * RUN_INK_VEC4 + 1 : tex ? runHeader(n) : BLOCK_VEC4}]; };
uniform vec2 uSize;
uniform float uFlipY;
uniform float uSpread;
uniform float uYN;
uniform highp sampler3D uTable;
uniform float uTableDepth;
${layout.run ? `${tex ? "uniform highp sampler2D uRuns;\n" : ""}uniform vec2 uTableSize;\n` : ""}${drawn ? `${DRAW_BLOCK}\n` : ""}`;
  for (let k = 0; k < layout.plates; k++) s += `uniform sampler2D uPlate${k};\n`;
  if (live) s += "uniform sampler2D uNoise;\n";
  for (let k = 0; k < bakes; k++) s += `uniform sampler2D uBake${k};\n`;
  for (let k = 0; k < stillTex; k++) s += `uniform sampler2D uStill${k};\n`;
  if (pinned) for (let k = 0; k < stillTex; k++) s += `uniform sampler2D uStillPin${k};\n`;
  if (bakes > 0 || stillTex > 0) s += "uniform vec3 uBakeXf;\nuniform vec2 uBakeSize;\n";
  const kinds = screens.flat();
  if (kinds.includes("grain")) s += "uniform sampler2D uBlue;\n";
  if (kinds.includes("elliptical")) s += "uniform sampler2D uLut;\n";
  if (kinds.includes("bayer")) s += "uniform sampler2D uBayer;\n";
  if (fx.has("pinholes")) s += "uniform vec3 uPins;\n";
  s += `out vec4 color;
void main() {
  vec2 size = uSize;
  // Pixel centres, local to the target, from its top-left.
  vec2 px = vec2(gl_FragCoord.x, mix(gl_FragCoord.y, size.y - gl_FragCoord.y, uFlipY));
`;
  // The run and the pinned mark from one read of the marks plate's texel (the plates may be
  // drawn smaller than the print).
  const mark = layout.run && layout.pin?.plate === layout.run.plate;
  // Drawn by run, the pin is read as the print without runs reads it (the run is the draw's): one
  // texelFetch for both cost the iPhone's print ~0.2 ms (a probe, pinFetch, reads it so again).
  const pinMark = mark && !(drawn && split.pinFetch !== true);
  if (drawn) {
    const t = `uPlate${/** @type {any} */ (layout.run).plate}`;
    s += `  int run = int(drawData[1].y + 0.5);
  vec4 runInfo = runData[0];
  int inks = int(runInfo.y + 0.5);
  ivec2 marks = textureSize(${t}, 0);
${pinned && pinMark ? `  vec4 mk = texelFetch(${t}, ivec2(px * vec2(marks) / size), 0);\n` : ""}`;
    // Near an edge (its own card's, or one over it) the spot an ink comes from may be another
    // run's; elsewhere it's this run's, and the clip needn't read. Written out edge by edge: every
    // read of the run's block at a fixed place. clipAll: the band step has found the pixels.
    if (split.clip !== false && !split.clipAll) s += nearEdges();
  } else if (layout.run) {
    const t = `uPlate${layout.run.plate}`;
    const { comp, hi } = /** @type {{comp: string, hi?: string}} */ (layout.run);
    s += `  vec4 mk = texelFetch(${t}, ivec2(px * vec2(textureSize(${t}, 0)) / size), 0);
  int run = int(mk.${comp} * 255.0 + 0.5)${hi ? ` + (int(mk.${hi} * 255.0 + 0.5) << 8)` : ""};
  int re = run * ${RUN_VEC4};
  vec4 runInfo = ${R("re")};
  int inks = int(runInfo.y + 0.5);
  ivec2 marks = textureSize(${t}, 0);
`;
    if (config.runRows)
      s += `  vec4 rs1 = ${R("re + 1")};
  vec4 rs2 = ${R("re + 2")};
  int rmode = int(rs2.y + 0.5);
  int roff = int(rs2.z + 0.5) - 1;
`;
  } else
    s += `  const int run = 0;
  int rb = run * ${n * RUN_INK_VEC4 + 1};
  vec4 runInfo = runData[rb];
`;
  if (pinned)
    s += pinMark
      ? `  float pin = step(0.5, mk.${/** @type {any} */ (layout.pin).comp});\n`
      : `  float pin = step(0.5, ${ch(/** @type {any} */ (layout.pin), "px / size")});\n`;
  if (bakes > 0) s += "  vec2 buv = (px * uBakeXf.x + uBakeXf.yz) / uBakeSize;\n";
  for (let k = 0; k < bakes; k++) s += `  vec4 bk${k} = texture(uBake${k}, buv);\n`;
  if (sheet && (boilsSheet || pinned)) s += "  vec2 pu = px / A(tu);\n";
  if (boilsSheet) {
    s += `  float fine = ${nz("pu * 0.6 + A(oSheet).xy", "g")} * 0.5 + ${nz("vec2(pu.x * 0.9, pu.y * 0.09) + A(oSheet).zw", "b")} * 0.5;\n`;
  } else if (sheet) {
    s += `  float fine = ${baked.get("fine")};\n`;
  }
  s += "  float zoom = A(zoom);\n  float tu = A(tu);\n";
  // Lean: 1 where the wander or the ragged edge shows, 0 where its strength is 0. A field's place
  // in the noise is multiplied by it: where nothing shows, every pixel reads the same texel.
  const lean = config.lean !== false && fx.has("edges");
  if (lean) s += "  float won = sign(A(fxWobble));\n  float ron = sign(A(fxEdges));\n";
  // Each ink's rows: the press's in the Runs block; with runRows, the pixel's run's over them.
  const row = !layout.run
    ? (/** @type {number} */ k) => `runData[rb + ${k}]`
    : (/** @type {number} */ k) => `runData[${k}]`;
  const own = layout.run && config.runRows ? { R, head: n * RUN_INK_VEC4 + 1, fold: !!split.fold } : null;
  for (let i = 0; i < n; i++)
    s += inkSource(
      i,
      screens[i],
      fx,
      baked,
      layout,
      pinned,
      cut,
      stillAt,
      lean,
      row,
      split.clip === false ? false : drawn && !split.clipAll ? "near" : true,
      own,
    );
  // A probe (tableMath false): the table's place worked out as without runs (one ink set only).
  s += mixSource(n, !!layout.run && split.tableMath !== false, split.table !== false);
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
 * inks 3 and up pick a block, mixed here with their Demichel weights (table.js). `runs`: the run's
 * table is the 2 × 2 brick at its (x, y, depth) in a texture of `uTableSize` by `uTableDepth`.
 * @param {number} n
 * @param {boolean} runs
 * @param {boolean} [own] The pixel's run's table (false: run 0's, a runSplit A/B).
 */
function mixSource(n, runs, own = true) {
  const blocks = 1 << Math.max(0, n - 3);
  const a = (/** @type {number} */ k) => (k < n ? `a${k}` : "0.0");
  const ti = own ? "runInfo" : "runData[0]";
  let s = runs
    ? `  vec2 txy = (${ti}.zw + vec2(${a(0)}, ${a(1)}) + 0.5) / uTableSize;
  float tbase = ${ti}.x;
  vec3 acc = vec3(0.0);
`
    : `  vec2 txy = (vec2(${a(0)}, ${a(1)}) + 0.5) * 0.5;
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

/**
 * An ink's rows at the pixel's run, over the press's: read from its extras (mode 2), or on its own
 * sheet worked out as place.js onItsSheet does (mode 1): the cell times its size, the angle less
 * its turn, the screen's phase from its corner, the screen shown by the cell. Grain and solid
 * keep their rows there (only the kind's place changes).
 * @param {number} i
 * @param {(typeof SCREENS)[number][]} kinds
 * @param {{R: (i: string) => string, head: number, fold?: boolean}} own
 * @param {(k: number) => string} P
 */
function ownRows(i, kinds, own, P) {
  const { R, head } = own;
  const flat = (/** @type {string} */ k) => k === "grain" || k === "solid";
  const phase = (/** @type {string} */ k) =>
    k === "line"
      ? `vec4(fract(si${i} * q${i}.x + co${i} * q${i}.y), 0.0, 0.0, 0.0)`
      : k === "bayer"
        ? `vec4(fract(q${i}), mod(floor(q${i}), 8.0))`
        : flat(k)
          ? `p1${i}`
          : `vec4(fract(co${i} * q${i}.x - si${i} * q${i}.y), fract(si${i} * q${i}.x + co${i} * q${i}.y), 0.0, 0.0)`;
  let s = `  vec4 p1${i} = ${P(1)};
  vec4 p2${i} = ${P(2)};
  if (rmode == 2) {
    int rb${i} = roff + ${i * RUN_INK_VEC4};
    mr${i} = ${R(`rb${i}`)};
    p1${i} = ${R(`rb${i} + 1`)};
    p2${i} = ${R(`rb${i} + 2`)};
    cs${i} = ${R(`rb${i} + 3`)};
    fl${i} = ${R(`rb${i} + 4`)};
  }${
    own.fold
      ? ` else if (rmode == 3) {
    vec4 fa${i} = ${R(`roff + ${2 * i}`)};
    p1${i} = ${R(`roff + ${2 * i + 1}`)};
    p2${i} = p1${i};
    cs${i} = vec4(fa${i}.z, fa${i}.z, fa${i}.w, fa${i}.w);
    fl${i} = vec4(fa${i}.xy, fl${i}.zw);
  }`
      : ""
  } else if (rmode == 1) {
    vec4 sc${i} = roff >= 0 ? ${R(`roff + ${i}`)} : vec4(runData[${head + 1 + (i >> 2)}].${"xyzw"[i & 3]}, fl${i}.xyw);
`;
  if (kinds.every(flat))
    return `${s}    fl${i}.w = sc${i}.w;
  }
`;
  s += `    float cr${i} = sc${i}.x * rs2.x;
    if (runData[${head}].x > 0.5 && cr${i} < ${lit(MIN_CELL)}) cr${i} *= exp2(ceil(log2(${lit(MIN_CELL)} / cr${i})));
    float co${i} = sc${i}.y * rs1.z + sc${i}.z * rs1.w;
    float si${i} = sc${i}.z * rs1.z - sc${i}.y * rs1.w;
    float sh${i} = runData[${head}].y > 0.5 ? smoothstep(${lit(MIN_CELL * 0.55)}, ${lit(MIN_CELL * 1.1)}, cr${i}) : 1.0;
    vec2 q${i} = -rs1.xy / cr${i};
`;
  if (kinds.length === 1)
    s += `    vec4 pd${i} = ${phase(kinds[0])};
`;
  else {
    s += `    int kd${i} = int(sc${i}.w * 0.5);
    vec4 pd${i} = ${kinds
      .map((k, c) => (c < kinds.length - 1 ? `kd${i} == ${c} ? ${phase(k)} : ` : phase(k)))
      .join("")};
`;
    const g = kinds.indexOf("grain");
    if (g >= 0)
      s += `    if (kd${i} == ${g}) sh${i} = 1.0;
`;
  }
  return `${s}    cs${i} = vec4(cr${i}, cr${i}, sh${i}, sh${i});
    fl${i} = vec4(co${i}, si${i}, fl${i}.z, sc${i}.w);
    p1${i} = pd${i};
    p2${i} = pd${i};
  }
`;
}

// Part of the edges effect: edges wander by a size on the paper (ADR-0013). The separation is read a
// little off from the pixel, by a noise field in texture units. `fxWobble` is the edges' strength
// times how much of the wander this view shows.
const WOBBLE_AMP = 0.6;

/**
 * One ink's coverage, as GLSL statements that define `a<i>`.
 * @param {number} i
 * @param {(typeof SCREENS)[number] | (typeof SCREENS)[number][]} screen One kind, or the kinds
 *   chosen per pixel by the run's code.
 * @param {Set<Effect>} fx
 * @param {Map<string, string>} baked
 * @param {ReturnType<typeof plateLayout>} layout
 * @param {boolean} pinned
 * @param {boolean} cut
 * @param {Map<string, {t: number, c: string}>} stillAt
 * @param {boolean} lean The edges' fields are read at one point where they don't show.
 * @param {(k: number) => string} row The run's k-th vec4.
 * @param {boolean | "near"} [clip] Ink stays on its run's paper (false: a runSplit A/B; "near":
 *   read only where the run's draw found an edge near).
 * @param {{R: (i: string) => string, head: number, fold?: boolean} | null} [own] With runRows: the
 *   pixel's run's rows over the press's (R reads the run data, head is where the header's flags
 *   are; fold, the runSplit A/B).
 */
function inkSource(i, screen, fx, baked, layout, pinned, cut, stillAt, lean, row, clip = true, own = null) {
  const kinds = Array.isArray(screen) ? screen : [screen];
  // Several kinds: the run's code rides on its invert flag (invert + 2 · the kind's place).
  const many = kinds.length > 1;
  const inv = many ? `inv${i}` : `fl${i}.w`;
  const tu = fx.size > 0 || kinds.includes("grain");
  const solid = fx.has("mottle");
  const P = (/** @type {number} */ k) => row(1 + i * RUN_INK_VEC4 + k);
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
${own ? ownRows(i, kinds, own, P) : ""}  float scr${i} = ${pick(`cs${i}.z`, `cs${i}.w`)};${
    many
      ? `
  int kc${i} = int(fl${i}.w * 0.5);
  float inv${i} = fl${i}.w - 2.0 * float(kc${i});`
      : ""
  }
  float cell${i} = ${pick(`cs${i}.x`, `cs${i}.y`)};
  vec4 ph${i} = ${own ? pick(`p1${i}`, `p2${i}`) : pick(P(1), P(2))};
  // Misregistration: this pass's sheet turned about the sheet's centre and shifted; outside the
  // sheet it keeps the shift it has at the edge.
  vec2 mq${i} = clamp(A(sheetQ) + px / zoom, -A(sheetH), A(sheetH));
  vec2 sp${i} = px + (vec2(mr${i}.x * mq${i}.x - mr${i}.y * mq${i}.y, mr${i}.y * mq${i}.x + mr${i}.x * mq${i}.y) - mr${i}.zw) * zoom;
  float in${i} = step(0.0, sp${i}.x) * step(sp${i}.x, size.x) * step(0.0, sp${i}.y) * step(sp${i}.y, size.y);
`;
  // The effects' noise fields: live from the noise texture, or baked when the print is still.
  /** @param {[string, string][]} list name, live expression */
  const fields = (list) => {
    if (!list.length) return "";
    let out = `  float ${list.map(([v]) => v).join(", ")};\n`;
    const assignLive = list.map(([v, e]) => `${v} = ${e};`).join(" ");
    if (!stillAt.size) return `${out}  ${assignLive}\n`;
    const at = (/** @type {string} */ v) => /** @type {{t: number, c: string}} */ (stillAt.get(v));
    const texs = [...new Set(list.map(([v]) => at(v).t))];
    const assign = (/** @type {string} */ sampler, /** @type {string} */ uv) =>
      `vec2 fuv = ${uv}; ${texs.map((t) => `vec4 f${t} = texture(${sampler}${t}, fuv);`).join(" ")} ${list
        .map(([v]) => `${v} = f${at(v).t}.${at(v).c};`)
        .join(" ")}`;
    const assignStill = assign("uStill", `(sp${i} * uBakeXf.x + uBakeXf.yz) / uBakeSize`);
    // Pinned pixels read the fields baked on the canvas (anchored there, at zoom 1).
    const assignPin = assign("uStillPin", `sp${i} / size`);
    out += pinned ? `  if (pin > 0.5) { ${assignPin} } else { ${assignStill} }\n` : `  { ${assignStill} }\n`;
    return out;
  };
  /** @type {[string, string][]} Read before the plate: the wobble moves where it's read. */
  const before = [];
  /** @type {[string, string][]} Read only where the ink is. */
  const after = [];
  if (fx.has("edges")) {
    const won = lean ? " * won" : "";
    before.push([`wx${i}`, nz(`sp${i} / tu * 0.15${won} + A(oWobble[${i}])`, "g")]);
    before.push([`wy${i}`, nz(`sp${i} / tu * 0.15${won} + A(oWobble[${i}]) + vec2(17.3, 5.1)`, "b")]);
  }
  if (fx.has("streaks"))
    after.push([`st${i}`, nz(`sp${i} / tu * vec2(0.04, 0.0015) + A(oStreaks[${i}])`, "b")]);
  if (fx.has("drift")) after.push([`dr${i}`, nz(`sp${i} / tu * 0.003 + A(oDrift[${i}])`, "g")]);
  if (fx.has("mottle")) after.push([`mo${i}`, nz(`sp${i} / tu * 0.05 + A(oMottle[${i}])`, "r")]);
  s += fields(before);
  if (fx.has("edges")) {
    s += `  vec2 wob${i} = vec2(wx${i} - 0.5, wy${i} - 0.5) * A(fxWobble) * ${lit(WOBBLE_AMP * 2)} * tu;
  vec2 uv${i} = (sp${i} + wob${i}) / size;
`;
  } else s += `  vec2 uv${i} = sp${i} / size;\n`;
  s += `  vec4 pl${i} = texture(uPlate${plate.plate}, uv${i});
  float raw${i} = pl${i}.${plate.comp};
`;
  if (layout.run && clip) {
    // Ink stays on its own paper: a drum the pixel's run prints with is read only where the spot
    // it comes from is that run's too (not the card under it, nor past its edge). Drums it doesn't
    // print with (a veil over it) and the press's own pixels aren't clipped.
    const t = `uPlate${layout.run.plate}`;
    const { comp, hi } = /** @type {{comp: string, hi?: string}} */ (layout.run);
    s += `  if (${clip === "near" ? "near && " : ""}raw${i} > 0.0 && (inks & ${1 << i}) != 0) {
    vec4 rk${i} = texelFetch(${t}, clamp(ivec2(uv${i} * vec2(marks)), ivec2(0), marks - 1), 0);
    if (int(rk${i}.${comp} * 255.0 + 0.5)${hi ? ` + (int(rk${i}.${hi} * 255.0 + 0.5) << 8)` : ""} != run) raw${i} = 0.0;
  }
`;
  }
  s += `  // Invert flips the grayscale before screening, as in file prep, and only on the sheet.
  float v${i} = mix(raw${i}, 1.0 - raw${i}, ${inv}) * in${i} * fl${i}.z${layout.run ? "" : " * runInfo.y"};
`;
  if (cut) {
    const c = layout.cuts[i];
    const read = c.plate === plate.plate ? `pl${i}` : `texture(uPlate${c.plate}, uv${i})`;
    s += `  float cutw${i} = ${read}.${c.comp} * in${i};
  float isCut${i} = step(0.02, cutw${i});
  v${i} = mix(v${i}, clamp(v${i} / max(cutw${i}, 0.02), 0.0, 1.0), isCut${i});
`;
  }
  // Where this ink has nothing, it prints nothing: skip its screen and effects.
  s += `  float a${i} = 0.0;
  if (v${i} > 0.0) {
`;
  s += fields(after);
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
  float solid${i} = smoothstep(0.72, 0.98, min(mix(near${i}, 1.0 - near${i}, ${inv}), v${i}));
`;
  }
  s += `  v${i} = clamp(v${i} + uSpread * 4.0 * v${i} * (1.0 - v${i}), 0.0, 1.0);\n`;
  const rag = (/** @type {number} */ k) => (fx.has("edges") ? ` + rag${i} * ${lit(k)}` : "");
  if (fx.has("edges")) {
    const field = baked.get(`rag${i}`) ?? nz(`su${i} * 0.45${lean ? " * ron" : ""} + A(oEdges[${i}])`, "r");
    s += `  float rag${i} = (${field} - 0.5) * A(fxEdges);\n`;
  }
  const rot = `vec2(fl${i}.x * sp${i}.x - fl${i}.y * sp${i}.y, fl${i}.y * sp${i}.x + fl${i}.x * sp${i}.y) / cell${i} + ph${i}.xy`;
  /** The screen of one kind: a${i} from v${i}, then the fade toward the tone. @param {(typeof SCREENS)[number]} kind */
  const screenOf = (kind) => {
    let o = "";
    if (kind === "dot") {
      // Euclidean dot: each pixel gets its rank, the share of the cell a dot covers when its edge
      // reaches this pixel; ink goes where rank < tone, so the inked area equals the tone.
      o += `  vec2 f${i} = fract(${rot}) * 2.0 - 1.0;
  float fa${i} = abs(f${i}.x);
  float fb${i} = abs(f${i}.y);
  float hole${i} = step(1.0, fa${i} + fb${i});
  float s${i} = mix(fa${i} * fa${i} + fb${i} * fb${i}, (1.0 - fa${i}) * (1.0 - fa${i}) + (1.0 - fb${i}) * (1.0 - fb${i}), hole${i});
  float cut${i}a = acos(sqrt(0.5 / max(s${i}, 0.5)));
  float area${i} = 0.7853982 * s${i} - s${i} * cut${i}a + 0.7071068 * sqrt(max(s${i} - 0.5, 0.0));
  float rank${i} = mix(area${i}, 1.0 - area${i}, hole${i});
  float k${i} = max(0.7853982 - cut${i}a, 0.02);
  float aa${i} = k${i} * 2.5 / cell${i};
  a${i} = max(smoothstep(0.0 - aa${i}, aa${i}, v${i} - rank${i}${fx.has("edges") ? ` + rag${i} * 0.2 * k${i}` : ""}) * step(0.004, v${i}), step(0.996, v${i}));
`;
    } else if (kind === "square" || kind === "elliptical") {
      o += `  vec2 f${i} = fract(${rot}) * 2.0 - 1.0;
  float fa${i} = abs(f${i}.x);
  float fb${i} = abs(f${i}.y);
`;
      if (kind === "square") {
        o += `  float spot${i} = fa${i} + fb${i};
  float th${i} = mix(sqrt(2.0 * v${i}), 2.0 - sqrt(2.0 - 2.0 * v${i}), step(0.5, v${i}));
  float slope${i} = 2.8284271 / cell${i};
`;
      } else {
        const E = lit(STRETCH);
        o += `  float ca${i} = 1.0 - fa${i};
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
      o += `  float w${i} = slope${i} * 0.7;
  a${i} = max(smoothstep(0.0 - w${i}, w${i}, th${i} - spot${i}${fx.has("edges") ? ` + rag${i} * 0.05 * cell${i} * slope${i}` : ""}) * step(0.004, v${i}), step(0.996, v${i}));
`;
    } else if (kind === "bayer") {
      // Ordered dither, square to the sheet as a 1-bit master is; each ink's matrix offset.
      o += `  vec2 bc${i} = mod(floor(sp${i} / cell${i} + ph${i}.xy) + ph${i}.zw + vec2(${lit(3 * i)}, ${lit(5 * i)}), 8.0);
  float th${i} = texture(uBayer, (bc${i} + 0.5) / 8.0).r;
  a${i} = step(th${i}, v${i}) * step(0.004, v${i});
`;
    } else if (kind === "line") {
      o += `  float r${i} = (fl${i}.y * sp${i}.x + fl${i}.x * sp${i}.y) / cell${i} + ph${i}.x;
  float f${i} = fract(r${i}) * 2.0 - 1.0;
  float aa${i} = 2.0 / cell${i};
  a${i} = max(smoothstep(0.0 - aa${i}, aa${i}, v${i} - abs(f${i})${rag(0.12)}) * step(0.004, v${i}), step(0.996, v${i}));
`;
    } else if (kind === "grain") {
      // FM grain: a blue-noise threshold, one grain per texture unit.
      o += `  vec4 gr${i} = A(grain);
  vec2 g${i} = mod(floor(su${i} + gr${i}.xy) + gr${i}.zw + vec2(${lit(17 * i)}, ${lit(29 * i)}), 64.0);
  float th${i} = texture(uBlue, (g${i} + 0.5) / 64.0).r;
  a${i} = step(th${i}, v${i} - 0.002${rag(0.03)}) * step(0.004, v${i});
`;
    } else {
      o += `  a${i} = v${i};\n`;
    }
    // Zoomed far out (fade), the screen gives way to the tone it averages to.
    if (kind !== "solid") o += `  a${i} = mix(v${i}, a${i}, scr${i});\n`;
    return o;
  };
  if (!many) s += screenOf(kinds[0]);
  else {
    kinds.forEach((kind, c) => {
      s += `  ${c ? "} else " : ""}if (kc${i} == ${c}) {\n${screenOf(kind)}`;
    });
    s += "  }\n";
  }
  if (cut) s += `  a${i} = mix(a${i}, a${i} * cutw${i}, isCut${i});\n`;
  // The ink film varies; the stencil doesn't. These multiply the screened coverage.
  if (fx.has("streaks"))
    s += `  a${i} = a${i} * clamp(1.0 - A(fxStreaks) * max(st${i} - 0.45, 0.0) * 0.9, 0.0, 1.0);\n`;
  if (fx.has("drift"))
    s += `  a${i} = a${i} * clamp(1.0 - A(fxDrift) * max(0.55 - dr${i}, 0.0) * 0.9, 0.0, 1.0);\n`;
  if (fx.has("mottle"))
    s += `  a${i} = a${i} * (1.0 - A(fxMottle) * solid${i} * smoothstep(0.3, 0.8, mo${i}) * 0.6);\n`;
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
  s += `  a${i} = clamp(a${i}, 0.0, 1.0);
  }
`;
  return s;
}
