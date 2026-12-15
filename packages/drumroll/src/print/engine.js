// The print engine: one WebGL2 context, its own programs and textures, and one pass that prints the
// plates onto a target (the drumroll ADR). It shares the context politely: every call puts back the
// GL state it changed.

import { overprintTable } from "../color/table.js";
import { BLUE_NOISE } from "./blue-noise.js";
import { preserving, program, programLater, target, texture2D } from "./gl.js";
import { NOISE_SIZE, NOISE_TILE, TILE_NOISE_FRAGMENT } from "./noise.js";
import { bakeRegion, bakeTransform, onItsSheet, place, wrap } from "./place.js";
import { bayerMatrix, ellipticalTable, LUT_SIZE, SCREENS } from "./screens.js";
import {
  BASE_DEPTH_FRAGMENT,
  BLOCK_VEC4,
  bakeFragments,
  bandDepth,
  blockHolds,
  COUNT_FRAGMENT,
  DRAW_EDGES,
  DRAW_HEAD,
  DRAW_VERTEX,
  FULLSCREEN_VERTEX,
  plateLayout,
  printFragment,
  RING_VERTEX,
  RING_VERTICES,
  RUN_INK_VEC4,
  RUN_NUMBERS,
  RUN_TEX_WIDTH,
  RUN_VEC4,
  runBandFragment,
  runDepth,
  runDepthAllFragment,
  runDepthFragment,
  runHeader,
  stillBakeFragment,
  stillFieldBase,
  stillFields,
  stillGroups,
} from "./shader.js";

/**
 * An ink's five rows of the Runs block, as place.js left its drum.
 * @param {Float32Array} to
 * @param {number} at
 * @param {any} d
 * @param {number} c The kind's code (shader.js): 2 × its place among the drum's kinds.
 */
function rows(to, at, d, c) {
  to.set(d.misregister, at);
  to.set(d.phase, at + 4);
  to.set(d.phasePin ?? d.phase, at + 8);
  to.set([d.cellShown, d.cellPin ?? d.cellShown, d.screenShown, d.screenPin ?? d.screenShown], at + 12);
  to.set([Math.cos(d.angle), Math.sin(d.angle), d.visible, d.invert + c], at + 16);
}

/** The check of the draws by run (runSplit draws "count"): see printDraws. */
/**
 * A probe: the print fragment writing a constant colour at its end. Its work is all still written
 * (so its uniforms, blocks and samplers are all in use, and set and bound as before), but nothing
 * reads it, so the GPU's compiler drops it.
 * @param {string} source
 */
const flat = (source) =>
  `${source.slice(0, source.lastIndexOf("}"))}  color = vec4(0.5, 0.5, 0.5, 1.0);\n}\n`;

/** Overprint tables kept, so switching between a few ink sets doesn't rebuild one. */
/** The anchors' effect amounts and per-ink offsets, as the print's uniforms name them. */
const FX_NAMES = ["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle", "wobble"];
const OFFSET_NAMES = ["streaks", "drift", "mottle", "wobble", "edges", "reach"];
const TABLES_KEPT = 4;
/** Sets of baked fields kept, one per shader configuration. */
const BAKES_KEPT = 3;

/**
 * @typedef {object} Run One ink set and its screens and registration (the drumroll ADR).
 * @property {import("./place.js").DrumState[]} drums One per ink: screen, registration, visible, invert.
 * @property {ArrayLike<number> | number[][]} primaries The 2^N overprint colours (neugebauerPrimaries).
 * @property {number} [tint] Every ink amount multiplied, 0–1. Default 1. (One run only: with runs,
 *   the artwork's pass 2 tints.)
 * @property {import("./place.js").RunFrame} [frame] Where its placement is, for `ownSheet` and `pivot`.
 * @property {boolean} [ownSheet] Its screens sit on its placement (place.js onItsSheet).
 * @property {boolean} [pivot] Its drums turn about its placement's corner.
 * @property {number} [mask] The drums it prints with, a bit each: where it owns a pixel, such a
 *   drum is read only where the misregistered spot it comes from is its own too.
 * @property {({kind?: (typeof import("./screens.js").SCREENS)[number], cell: number, angle: number} | null | undefined)[]} [screens]
 *   Its own screens, per drum where it has one (sheet pixels, radians; the press's kind where it
 *   names none). A kind the print hasn't compiled with prints the press's screens until it has.
 */

/**
 * @typedef {object} PrintOptions
 * @property {import("./shader.js").ShaderConfig} config What to compile: inks, screens, effects,
 *   what boils, pinned, cut. `runs` is taken from `runs.length` (any number above 1 compiles the
 *   same source).
 * @property {Omit<import("./place.js").PrintState, "drums" | "P">} state The view, sheet, texture
 *   units, effect strengths and this pull's fields.
 * @property {Run[]} runs At least one; the plates' run numbers (two bytes) index them. A run given
 *   more than once (the same object) is placed once.
 * @property {WebGLTexture[]} plates RGBA textures, channels as plateLayout(config) says, top row first.
 * @property {{fb: WebGLFramebuffer | null, width: number, height: number, flipY?: boolean}} target
 *   `fb` null is the canvas (bottom row first, so flipped).
 * @property {{renderbuffer: WebGLRenderbuffer, width: number, height: number}} [depth] The plates'
 *   depth buffer, for the print's draws by run (config.runSplit draws; the target's size). The
 *   print leaves each pixel's run's depth in it.
 */

/** @param {WebGL2RenderingContext} gl */
export function createEngine(gl) {
  const vao = gl.createVertexArray();
  /**
   * Work done beyond the print itself, counted (for benches). `waited`: programs a print had to
   * wait for (compiled when first used, not ready in idle time); `texture`: prints whose runs were
   * past the Runs block; `byRun`: prints drawn once per run (runSplit draws); `near`: in the last of
   * those, the runs whose clip read only near their edges.
   */
  const stats = { bakes: 0, tables: 0, compiles: 0, waited: 0, texture: 0, byRun: 0, near: 0, bands: 0 };
  /**
   * A bench's timing of the print's parts (ms summed over prints), while `timing.on`: before the
   * draws by run, their programs, each run's rows, the tables, the bakes, the runs' entries, the
   * GL calls. @type {{on: boolean, prints: number, ms: Record<string, number>}}
   */
  const timing = { on: false, prints: 0, ms: {} };
  const clock = () => (timing.on ? performance.now() : 0);
  const spent = (/** @type {string} */ part, /** @type {number} */ t0) => {
    if (timing.on) timing.ms[part] = (timing.ms[part] ?? 0) + performance.now() - t0;
  };
  /** `pending`: a print with runs' own screens waits for its program, the press's screens standing in. */
  const status = { pending: false };
  /**
   * Programs being built in idle time, by vertex shader then fragment shader (each source string
   * kept as it was made, so a lookup hashes it once and compares it by identity).
   * @type {Map<string, Map<string, ReturnType<typeof programLater>>>}
   */
  const later = new Map();
  const idle = (/** @type {() => void} */ f) =>
    typeof requestIdleCallback === "function" ? requestIdleCallback(f, { timeout: 200 }) : setTimeout(f, 0);
  /**
   * A map's entries for one vertex shader.
   * @template T
   * @param {Map<string, Map<string, T>>} m
   * @param {string} vertex
   */
  const byVertex = (m, vertex) => {
    let inner = m.get(vertex);
    if (!inner) {
      inner = new Map();
      m.set(vertex, inner);
    }
    return inner;
  };
  /** Whether a fragment's program is made; if not, it's started in idle time. */
  const made = (/** @type {string} */ fragment, vertex = FULLSCREEN_VERTEX) => {
    const ps = byVertex(programs, vertex);
    if (ps.has(fragment)) return true;
    const ls = byVertex(later, vertex);
    const l = ls.get(fragment);
    if (!l) {
      const lp = programLater(gl, vertex, fragment);
      ls.set(fragment, lp);
      idle(() => lp.start());
      return false;
    }
    if (!l.ready()) return false;
    ls.delete(fragment);
    ps.set(fragment, l.finish());
    stats.compiles++;
    return true;
  };
  /** By vertex shader, then fragment shader. @type {Map<string, Map<string, ReturnType<typeof program>>>} */
  const programs = new Map();
  /** The runSplit keys probe's keys (printDraws). @type {Map<string, true>} */
  const legacyKeys = new Map();
  const prog = (/** @type {string} */ fragment, vertex = FULLSCREEN_VERTEX) => {
    const ps = byVertex(programs, vertex);
    let p = ps.get(fragment);
    if (!p) {
      const ls = byVertex(later, vertex);
      const l = ls.get(fragment);
      if (l) {
        if (!l.ready()) stats.waited++;
        l.start();
        ls.delete(fragment);
        p = l.finish();
      } else {
        p = program(gl, vertex, fragment);
        stats.waited++;
      }
      stats.compiles++;
      ps.set(fragment, p);
    }
    return p;
  };
  const ubo = gl.createBuffer();
  /** The runs past the Runs block (shader.js RUN_TEX_WIDTH), grown as needed. */
  const runTex = { texture: /** @type {WebGLTexture | null} */ (null), rows: 0 };
  /** The Runs block's data, kept for the next print. */
  let blockData = new Float32Array(0);
  /**
   * What a shader configuration needs, made once: the print's source, its bakes' sources and
   * layout. Keyed by the configuration; the last configuration seen is checked first.
   * @typedef {{fragment: string, sources: string[], still: import("./shader.js").StillField[],
   *   groups: import("./shader.js").StillField[][], bakeKey: string,
   *   layout: ReturnType<typeof plateLayout>, bound: boolean, id: number, units?: number}} Prepared
   */
  /** @type {Map<string, Prepared>} */
  const preparedCache = new Map();
  /** @type {{config: object | null, prep: Prepared | null}} */
  const lastPrepared = { config: null, prep: null };
  /** Texture units a program's samplers take (the print binds them from unit 0). */
  function samplers(/** @type {WebGLProgram} */ program) {
    let n = 0;
    const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let k = 0; k < count; k++) {
      const u = gl.getActiveUniform(program, k);
      if (u && (u.type === gl.SAMPLER_2D || u.type === gl.SAMPLER_3D)) n += u.size;
    }
    return n;
  }
  /** @param {import("./shader.js").ShaderConfig} config */
  function prepared(config) {
    if (config === lastPrepared.config && lastPrepared.prep) return lastPrepared.prep;
    const key = JSON.stringify(config);
    let prep = preparedCache.get(key);
    if (!prep) {
      const sources = bakeFragments(config);
      const still = stillFields(config);
      prep = {
        fragment: /** @type {any} */ (config).runSplit?.flat
          ? flat(printFragment(config))
          : printFragment(config),
        sources,
        still,
        groups: stillGroups(config),
        bakeKey: JSON.stringify([sources, still]),
        layout: plateLayout(config),
        bound: false,
        id: preparedCache.size,
      };
      preparedCache.set(key, prep);
    }
    lastPrepared.config = config;
    lastPrepared.prep = prep;
    return prep;
  }
  /** @type {Record<string, WebGLTexture>} */
  const tex = {};
  /**
   * @typedef {{region: import("./place.js").BakeRegion | null, key: string, targets: ReturnType<typeof target>[],
   *   still: ReturnType<typeof target>[], pin: ReturnType<typeof target>[], pinKey: string}} BakeSet
   */
  /** Baked fields per shader configuration, the most recently used last. @type {Map<string, BakeSet>} */
  const bakeCache = new Map();
  /** Overprint tables by their ink colours, the most recently used last. */
  /** @type {Map<string, {texture: WebGLTexture, size: number[], depth: number, bricks: number[][]}>} */
  const tableCache = new Map();

  /** Draws one fullscreen triangle into `fb` with program `p`. */
  const pass = (
    /** @type {WebGLFramebuffer | null} */ fb,
    /** @type {number} */ w,
    /** @type {number} */ h,
  ) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.CULL_FACE);
    gl.colorMask(true, true, true, true);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  function noise() {
    if (!tex.noise) {
      const t = target(gl, NOISE_SIZE, NOISE_SIZE, { wrap: gl.REPEAT });
      gl.useProgram(prog(TILE_NOISE_FRAGMENT).program);
      pass(t.fb, NOISE_SIZE, NOISE_SIZE);
      gl.deleteFramebuffer(t.fb);
      tex.noise = t.tex;
    }
    return tex.noise;
  }
  function blue() {
    tex.blue ??= texture2D(gl, {
      width: 64,
      height: 64,
      internal: gl.R8,
      format: gl.RED,
      type: gl.UNSIGNED_BYTE,
      data: Uint8Array.from(atob(BLUE_NOISE), (c) => c.charCodeAt(0)),
      filter: gl.NEAREST,
    });
    return tex.blue;
  }
  function bayer() {
    tex.bayer ??= texture2D(gl, {
      width: 8,
      height: 8,
      internal: gl.R8,
      format: gl.RED,
      type: gl.UNSIGNED_BYTE,
      data: bayerMatrix(),
      filter: gl.NEAREST,
    });
    return tex.bayer;
  }
  function lut() {
    tex.lut ??= texture2D(gl, {
      width: LUT_SIZE,
      height: 1,
      internal: gl.R32F,
      format: gl.RED,
      type: gl.FLOAT,
      data: ellipticalTable(),
      filter: gl.NEAREST,
    });
    return tex.lut;
  }

  /** Bakes the still fields when the view leaves the baked area or crosses a zoom step. */
  function bake(
    /** @type {import("./shader.js").ShaderConfig} */ config,
    /** @type {any} */ state,
    /** @type {number[]} */ size,
  ) {
    const { sources, still, groups, bakeKey: ckey } = prepared(config);
    if (sources.length === 0 && still.length === 0) return null;
    // Still fields are baked from the noise texture: make it before any bake program runs.
    const noiseTex = still.length ? noise() : null;
    let e = bakeCache.get(ckey);
    if (e) bakeCache.delete(ckey);
    else {
      e = { region: null, key: "", targets: [], still: [], pin: [], pinKey: "" };
      if (bakeCache.size >= BAKES_KEPT) {
        const [oldest, old] = /** @type {[string, BakeSet]} */ (bakeCache.entries().next().value);
        for (const t of [...old.targets, ...old.still, ...old.pin]) {
          gl.deleteTexture(t.tex);
          gl.deleteFramebuffer(t.fb);
        }
        bakeCache.delete(oldest);
      }
    }
    bakeCache.set(ckey, e);
    const entry = e;
    /** @param {ReturnType<typeof target>[]} list @param {number} k @param {number} w @param {number} h */
    const fit = (list, k, w, h) => {
      let t = list[k];
      if (!t || t.width !== w || t.height !== h) {
        if (t) {
          gl.deleteTexture(t.tex);
          gl.deleteFramebuffer(t.fb);
        }
        t = list[k] = target(gl, w, h);
      }
      return t;
    };
    /** Bakes the still fields with s = s0 + texel / tuB into `list`. */
    const bakeStill = (
      /** @type {ReturnType<typeof target>[]} */ list,
      /** @type {number[]} */ s0,
      /** @type {number} */ tuB,
      /** @type {number} */ w,
      /** @type {number} */ h,
    ) => {
      for (const [k, group] of groups.entries()) {
        const t = fit(list, k, w, h);
        const p = prog(stillBakeFragment(group));
        gl.useProgram(p.program);
        const K = new Float32Array(8);
        const O = new Float32Array(8);
        group.forEach((f, j) => {
          const base = stillFieldBase(f, state.fields ?? {});
          K.set(f.k, j * 2);
          O.set(
            [wrap(f.k[0] * s0[0] + base[0], NOISE_TILE), wrap(f.k[1] * s0[1] + base[1], NOISE_TILE)],
            j * 2,
          );
        });
        gl.uniform2fv(p.loc("uK[0]"), K);
        gl.uniform2fv(p.loc("uO[0]"), O);
        gl.uniform1f(p.loc("uTuB"), tuB);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, noiseTex);
        gl.bindSampler(0, null);
        gl.uniform1i(p.loc("uNoise"), 0);
        pass(t.fb, w, h);
      }
    };
    const tuS = state.tu ?? 1;
    const fieldsKey = still.length ? JSON.stringify(state.fields) : "";
    const region = bakeRegion(state, size, fieldsKey === entry.key ? entry.region : null);
    if (region !== entry.region || fieldsKey !== entry.key) {
      sources.forEach((src, k) => {
        const t = fit(entry.targets, k, region.w, region.h);
        const p = prog(src);
        gl.useProgram(p.program);
        gl.uniform1f(p.loc("uTu"), region.tu);
        gl.uniform2f(p.loc("uPu"), region.pu[0], region.pu[1]);
        pass(t.fb, region.w, region.h);
      });
      // From the bake's first texel, in texture units on the sheet.
      bakeStill(entry.still, [region.from[0] / tuS, region.from[1] / tuS], region.tu, region.w, region.h);
      entry.region = region;
      entry.key = fieldsKey;
      stats.bakes++;
    }
    // Pinned pixels: the canvas at zoom 1 from its corner, so a bake the canvas's size.
    if (config.pinned && still.length) {
      const pinKey = JSON.stringify([size, tuS, fieldsKey]);
      if (pinKey !== entry.pinKey) {
        bakeStill(entry.pin, [0, 0], tuS, size[0], size[1]);
        entry.pinKey = pinKey;
        stats.bakes++;
      }
    }
    return { entry, ...bakeTransform(state, region) };
  }

  /**
   * The overprint tables of the runs' ink sets, each once, in one 3D texture: one table alone as
   * it is (2 × 2 × 2·blocks), more as 2 × 2 bricks side by side, then row on row, then stacked,
   * as many as there are. Each run's brick: `at` (its x, y and depth in texels).
   */
  function tables(/** @type {Run[]} */ runs, /** @type {number} */ yn) {
    /** @type {Map<string, number>} */
    const sets = new Map();
    /** @type {Map<Run["primaries"], number>} */
    const known = new Map();
    /** @type {number[][]} */
    const flat = [];
    const setOf = runs.map((r) => {
      const was = known.get(r.primaries);
      if (was !== undefined) return was;
      const f = Array.isArray(r.primaries[0])
        ? /** @type {number[][]} */ (r.primaries).flat()
        : Array.from(/** @type {ArrayLike<number>} */ (r.primaries));
      const k = f.join(",");
      if (!sets.has(k)) {
        sets.set(k, flat.length);
        flat.push(f);
      }
      const i = /** @type {number} */ (sets.get(k));
      known.set(r.primaries, i);
      return i;
    });
    const key = `${yn}|${[...sets.keys()].join("|")}`;
    let t = tableCache.get(key);
    if (t) {
      // Most recently used last.
      tableCache.delete(key);
      tableCache.set(key, t);
    } else {
      const parts = flat.map((p) => overprintTable(p, yn));
      const layers = 2 * parts[0].blocks;
      const most = /** @type {number} */ (gl.getParameter(gl.MAX_3D_TEXTURE_SIZE));
      const side = Math.floor(most / 2);
      const cols = Math.min(parts.length, side);
      const rows = Math.min(Math.ceil(parts.length / cols), side);
      const stack = Math.ceil(parts.length / (cols * rows));
      const [W, H, depth] = [2 * cols, 2 * rows, layers * stack];
      if (depth > most)
        throw new Error(`drumroll: ${parts.length} ink sets are more than this GPU's tables hold`);
      const data = new Float32Array(W * H * depth * 4);
      const brick = (/** @type {number} */ k) => {
        const z = Math.floor(k / (cols * rows));
        const r = k % (cols * rows);
        return [2 * (r % cols), 2 * Math.floor(r / cols), z * layers];
      };
      parts.forEach((part, k) => {
        const [bx, by, bz] = brick(k);
        for (let i = 0; i < layers * 4; i++) {
          const x = bx + (i & 1);
          const y = by + ((i >> 1) & 1);
          const z = bz + (i >> 2);
          data.set(part.data.subarray(i * 4, i * 4 + 4), ((z * H + y) * W + x) * 4);
        }
      });
      const texture = /** @type {WebGLTexture} */ (gl.createTexture());
      gl.bindTexture(gl.TEXTURE_3D, texture);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, W, H, depth, 0, gl.RGBA, gl.FLOAT, data);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
        gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
      t = { texture, size: [W, H], depth, bricks: parts.map((_, k) => brick(k)) };
      tableCache.set(key, t);
      if (tableCache.size > TABLES_KEPT) {
        const [oldest, old] = /** @type {[string, {texture: WebGLTexture}]} */ (
          tableCache.entries().next().value
        );
        gl.deleteTexture(old.texture);
        tableCache.delete(oldest);
      }
      stats.tables++;
    }
    const made = t;
    return { ...made, at: setOf.map((k) => made.bricks[k]) };
  }

  /**
   * The runs and their extras into the runs texture, grown to hold them.
   * @param {Float32Array} data `count` RGBA texels.
   * @param {number} count
   */
  function uploadRuns(data, count) {
    const width = RUN_TEX_WIDTH;
    const rows = Math.ceil(count / width);
    if (!runTex.texture || runTex.rows < rows) {
      if (runTex.texture) gl.deleteTexture(runTex.texture);
      runTex.texture = gl.createTexture();
      runTex.rows = Math.max(rows, runTex.rows * 2, 1);
      gl.bindTexture(gl.TEXTURE_2D, runTex.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, runTex.rows, 0, gl.RGBA, gl.FLOAT, null);
      // Read by texelFetch only; a float texture is complete unfiltered.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    } else gl.bindTexture(gl.TEXTURE_2D, runTex.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    // One row: only the texels there are.
    const w = rows === 1 ? count : width;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, rows, gl.RGBA, gl.FLOAT, data.subarray(0, w * rows * 4));
  }

  /** Each print program's uniforms as last sent (setup). @type {WeakMap<WebGLProgram, Map<string, number[]>>} */
  const uniformsHeld = new WeakMap();
  /** A probe (runSplit held false): every uniform sent each time, as before the cache. */
  let sendAll = false;
  /**
   * Sets a print program's uniforms and binds its textures (all but the Runs block's buffer).
   * @param {ReturnType<typeof program>} p
   * @param {Prepared} prep
   * @param {PrintOptions} o
   * @param {any} st The press's drums placed (place.js).
   * @param {number[]} size
   * @param {ReturnType<typeof bake>} baked
   * @param {ReturnType<typeof tables>} tb
   * @param {boolean} many
   */
  function setup(p, prep, o, st, size, baked, tb, many) {
    // A uniform is sent only when its value isn't the one the program holds already (a program
    // keeps its uniforms; only this sets the print programs'). The print by run sets up a program
    // per kind set and band, ~110 uniforms each, most of them the same every frame.
    let held = uniformsHeld.get(p.program);
    if (!held) {
      held = new Map();
      uniformsHeld.set(p.program, held);
    }
    const kept = held;
    const put = (
      /** @type {string} */ name,
      /** @type {ArrayLike<number>} */ v,
      /** @type {(l: WebGLUniformLocation) => void} */ send,
    ) => {
      const l = p.loc(name);
      if (l === null) return;
      const was = sendAll ? undefined : kept.get(name);
      if (was && was.length === v.length) {
        let same = true;
        for (let i = 0; i < v.length && same; i++) same = was[i] === v[i];
        if (same) return;
      }
      kept.set(name, Array.from(v));
      send(l);
    };
    const f1 = (/** @type {string} */ name, /** @type {number} */ x) =>
      put(name, [x], (l) => gl.uniform1f(l, x));
    const fv = (/** @type {string} */ name, /** @type {Float32List} */ v, /** @type {number} */ n) =>
      put(name, v, (l) =>
        n === 2 ? gl.uniform2fv(l, v) : n === 3 ? gl.uniform3fv(l, v) : gl.uniform4fv(l, v),
      );
    // Make every texture first: making one runs its own program.
    const fixed = {
      uNoise: p.loc("uNoise") !== null ? noise() : null,
      uBlue: p.loc("uBlue") !== null ? blue() : null,
      uLut: p.loc("uLut") !== null ? lut() : null,
      uBayer: p.loc("uBayer") !== null ? bayer() : null,
    };
    gl.useProgram(p.program);
    if (!prep.bound) {
      const i = gl.getUniformBlockIndex(p.program, "Runs");
      if (i !== gl.INVALID_INDEX) gl.uniformBlockBinding(p.program, i, 0);
      prep.bound = true;
    }

    const anchor = (/** @type {string} */ name, /** @type {any} */ a) => {
      fv(`${name}.sheetQ`, a.sheetQ, 2);
      fv(`${name}.sheetH`, a.sheetH, 2);
      f1(`${name}.zoom`, a.zoom);
      f1(`${name}.tu`, a.tu);
      fv(`${name}.grain`, a.grain, 4);
      for (const e of FX_NAMES) f1(`${name}.fx${e[0].toUpperCase()}${e.slice(1)}`, a.fx[e] ?? 0);
      for (const f of OFFSET_NAMES) {
        const key = `${name}.o${f[0].toUpperCase()}${f.slice(1)}`;
        for (let i = 0; i < o.config.inks; i++) fv(`${key}[${i}]`, a[f][i], 2);
      }
      fv(`${name}.oSheet`, a.sheet, 4);
      fv(`${name}.oSheetPh`, a.sheetPh, 2);
      fv(`${name}.pinAt`, a.pins, 4);
    };
    anchor("uS", st.at);
    if (o.config.pinned) anchor("uP", st.atPin);
    fv("uSize", size, 2);
    f1("uFlipY", (o.target.flipY ?? o.target.fb === null) ? 1 : 0);
    f1("uSpread", o.state.spread ?? 0.05);
    f1("uYN", o.state.yn ?? 1.6);
    f1("uTableDepth", tb.depth);
    if (many) fv("uTableSize", tb.size, 2);
    const pins = o.state.pins ?? { base: 0, pull: 0, move: 0 };
    fv("uPins", [pins.base, pins.pull, pins.move], 3);

    let unit = 0;
    const bind = (/** @type {string} */ name, /** @type {WebGLTexture | null} */ t, three = false) => {
      const l = p.loc(name);
      if (l === null) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(three ? gl.TEXTURE_3D : gl.TEXTURE_2D, t);
      gl.bindSampler(unit, null);
      const u = unit++;
      put(name, [u], () => gl.uniform1i(l, u));
    };
    bind("uTable", tb.texture, true);
    if (many) bind("uRuns", runTex.texture);
    const layout = prep.layout;
    for (let k = 0; k < layout.plates; k++) bind(`uPlate${k}`, o.plates[k]);
    if (fixed.uNoise) bind("uNoise", fixed.uNoise);
    if (baked) {
      for (const [k, t] of baked.entry.targets.entries()) bind(`uBake${k}`, t.tex);
      for (const [k, t] of baked.entry.still.entries()) bind(`uStill${k}`, t.tex);
      for (const [k, t] of baked.entry.pin.entries()) bind(`uStillPin${k}`, t.tex);
      fv("uBakeXf", baked.xf, 3);
      fv("uBakeSize", baked.size, 2);
    }
    if (fixed.uBlue) bind("uBlue", fixed.uBlue);
    if (fixed.uLut) bind("uLut", fixed.uLut);
    if (fixed.uBayer) bind("uBayer", fixed.uBayer);
    gl.useProgram(p.program);
  }

  /** Each run's Draw and Runs blocks for the draws by run, kept for the next print. */
  const drawUbo = gl.createBuffer();
  let drawData = new Float32Array(0);
  /** @type {number} */
  let uboAlign = 0;
  /** Programs whose Runs block is bound to binding 0 and Draw block to 1. @type {WeakSet<WebGLProgram>} */
  const boundRuns = new WeakSet();
  const bindRuns = (/** @type {WebGLProgram} */ pr) => {
    if (boundRuns.has(pr)) return;
    ["Runs", "Draw"].forEach((name, at) => {
      const i = gl.getUniformBlockIndex(pr, name);
      if (i !== gl.INVALID_INDEX) gl.uniformBlockBinding(pr, i, at);
    });
    boundRuns.add(pr);
  };

  /**
   * The print drawn once per run (runSplit draws): no run data per pixel. First the depth step:
   * the press's run everywhere at its depth, then each run's box at its own where the marks plate
   * says the run is, into the plates' depth buffer; then each run's box again, printed where the
   * depth is its (EQUAL), its Runs block its own range of one buffer (its box, depth, number, its
   * clip's reach and edges, its info and rows), its kinds compiled in. Each pixel is printed once,
   * by the run the marks plate gives it. False (nothing printed) until every program it takes is
   * made (in idle time). With bands (runSplit bands, a candidate), each kind set has two programs:
   * one without the clip, one with it read wherever it's drawn; a band step gives a run's pixels
   * near one of its edges its band depth, and the print draws the run without the clip at its
   * depth and with it at its band depth (a run whose clip reads everywhere, with it at its depth).
   * @param {PrintOptions} o
   * @param {any} c What print() worked out: the size, each run's kinds, the base configuration,
   *   the runSplit, placeOf, the press's drums placed.
   */
  function printDraws(o, c) {
    const { size, kinds, base, ask, placeOf, st0 } = c;
    const runs = o.runs;
    const n = o.config.inks;
    const clip = ask.clip !== false;
    const count = ask.draws === "count";
    const bands = !!ask.bands && clip && !count;
    // A candidate (runSplit rings): the band step as geometry round each known edge, drawn with the
    // depth step's fragment, in place of the band fragment's edge tests over the run's box.
    const rings = bands && !!ask.rings;
    // A probe (runSplit keys false): each program looked up as before, by its vertex and fragment
    // shaders joined into a new string, and the draws sorted by their fragment shaders' text (the
    // same programs and the same picture; what the old lookups cost in a JavaScript engine).
    const legacy = ask.keys === false;
    sendAll = ask.held === false;
    /** @type {Map<string, true>} */
    const joined = legacyKeys;
    const look = (/** @type {string} */ f, /** @type {string} */ v) => {
      if (legacy && !joined.get(v + f)) joined.set(v + f, true);
    };
    const ready1 = (/** @type {string} */ f, /** @type {string} */ v) => {
      look(f, v);
      return made(f, v);
    };
    const t0 = clock();
    // Probes (a bench's variants, one difference each): every run with the press's rows or the
    // press's table brick; run 0's program as one full-screen draw, no depth step; the depth step
    // alone.
    const probe = ask.probe ?? "";
    // A candidate (runSplit invalidate): what the target and the depth buffer held is dropped before
    // the print (every pixel is printed, and the depth step writes every pixel's depth), and the
    // depth after it (the artwork clears it before its next use), so a tiled GPU neither loads them
    // nor stores the depth.
    const drop = !!ask.invalidate && !probe && !count;
    // A candidate (runSplit depthOnce): the depth step as one draw over the whole target, each
    // pixel's depth its run's from the marks plate, in place of the press's depth everywhere and
    // then each run's box with a test of its number.
    const once = !!ask.depthOnce && !count;
    const vertex = DRAW_VERTEX;
    /** @type {Map<string, Prepared>} */
    const byKinds = new Map();
    // The shader's own probes: the pin read and the table's place as without runs; every print
    // fragment a constant colour.
    const shaderSplit = {
      ...(!clip && { clip: false }),
      ...(ask.pinFetch === false && { pinFetch: false }),
      ...(ask.tableMath === false && { tableMath: false }),
      ...(ask.flat && { flat: true }),
    };
    const runsPrep = (/** @type {number} */ k, /** @type {any} */ more = null) => {
      const split = { ...shaderSplit, ...more };
      return prepared({
        ...base,
        screens: kinds[k],
        runDraw: true,
        ...(Object.keys(split).length > 0 && { runSplit: split }),
      });
    };
    // With bands: each kind set's program without the clip (preps) and with it everywhere (clips).
    /** @type {Map<string, Prepared>} */
    const clipKinds = new Map();
    const clips = !bands
      ? []
      : runs.map((_, k) => {
          const key = kinds[k].join();
          let pr = clipKinds.get(key);
          if (!pr) {
            pr = runsPrep(k, { clipAll: true });
            clipKinds.set(key, pr);
          }
          return pr;
        });
    const preps = runs.map((_, k) => {
      // A probe (v0): every run's draw with the print without runs' own program.
      const key = ask.v0 ? "v0" : kinds[k].join();
      let pr = byKinds.get(key);
      if (!pr) {
        pr = ask.v0 ? prepared({ ...base, runs: 1 }) : runsPrep(k, bands ? { clip: false } : null);
        byKinds.set(key, pr);
      }
      return pr;
    });
    const run = /** @type {{plate: number, comp: string, hi?: string}} */ (runsPrep(0).layout.run);
    const depthFragment = runDepthFragment(run);
    const depthAllFragment = once ? runDepthAllFragment(run) : "";
    const bandFragment = runBandFragment(run);
    const frags = [
      ...new Set([...preps, ...clips].map((pr) => pr.fragment)),
      depthFragment,
      BASE_DEPTH_FRAGMENT,
    ];
    if (count) frags.push(COUNT_FRAGMENT);
    if (bands && !rings) frags.push(bandFragment);
    // Every one asked for, so they're all built in the same idle time.
    const ready = frags.map((f) => ready1(f, vertex));
    if (rings) ready.push(ready1(depthFragment, RING_VERTEX));
    if (once) ready.push(ready1(depthAllFragment, vertex));
    if (!ready.every(Boolean)) return false;
    for (const pr of [...byKinds.values(), ...clipKinds.values()])
      pr.units ??= samplers(prog(pr.fragment, vertex).program);
    spent("programs", t0);
    stats.byRun++;
    stats.near = 0;
    stats.bands = 0;

    // Each run's rows: the press's, or on its own sheet, with its own registration or its own
    // screens, as place.js makes them.
    const drumsOf = (/** @type {Run} */ r, /** @type {number} */ k) => {
      if (k === 0 || probe === "pressRows") return st0.drums;
      const mine = r.screens ?? null;
      const stk = placeOf(r, k, mine);
      const q =
        r.frame && (r.ownSheet || r.pivot)
          ? onItsSheet(stk, { drums: n, screens: kinds[k], pinned: o.config.pinned }, r.frame, r)
          : stk;
      return q.drums;
    };
    // Each run's Draw block, then its Runs block, each where a binding may start.
    uboAlign ||= gl.getParameter(gl.UNIFORM_BUFFER_OFFSET_ALIGNMENT);
    const up = (/** @type {number} */ b) => Math.ceil(b / uboAlign) * uboAlign;
    const drawBytes = DRAW_HEAD * 16;
    const runBytes = (1 + n * RUN_INK_VEC4) * 16;
    const stride = up(up(drawBytes) + runBytes);
    // With bands, room for a second entry per run (its band, at its band depth).
    const slots = runs.length * (bands ? 2 : 1);
    if (drawData.length < (slots * stride) / 4) drawData = new Float32Array((slots * stride) / 4);
    const data = drawData;
    // How far a misregistered spot may be from its pixel, target pixels: the turn about the
    // sheet's centre at its farthest, the shift, the edges' wander, a pixel's rounding either way.
    const anchors = [st0.at, ...(o.config.pinned ? [st0.atPin] : [])];
    const reachOf = (/** @type {any[]} */ drums, /** @type {number} */ mask) => {
      let m = 0;
      for (const a of anchors) {
        const far = Math.hypot(a.sheetH[0], a.sheetH[1]);
        const wob = 0.85 * Math.abs(a.fx.wobble ?? 0) * a.tu;
        drums.forEach((d, i) => {
          if (!(mask & (1 << i))) return;
          const r = d.misregister;
          m = Math.max(m, (Math.hypot(r[0], r[1]) * far + Math.hypot(r[2], r[3])) * a.zoom + wob);
        });
      }
      return m + 3;
    };

    return (
      preserving(
        gl,
        () => {
          let t1 = clock();
          const baked = bake(base, { ...o.state, view: st0.textureView ?? o.state.view }, size);
          spent("bakes", t1);
          t1 = clock();
          // A probe (tableTex false): the press's own table, its brick for every run.
          const tb =
            ask.tableTex === false
              ? (() => {
                  const one = tables([runs[0]], o.state.yn ?? 1.6);
                  return { ...one, at: runs.map(() => one.at[0]) };
                })()
              : tables(runs, o.state.yn ?? 1.6);
          spent("tables", t1);
          t1 = clock();
          let rowsMs = 0;
          // What the print draws, [program, entry] pairs; with bands, each band's entry after the
          // runs'.
          /** @type {[Prepared, number][]} */
          const draws = [];
          /** @type {number[]} */
          const banded = [];
          /** Each band's edges (rings: its instances). @type {number[]} */
          const bandEdges = [];
          runs.forEach((r, k) => {
            const at = (k * stride) / 4;
            const f = /** @type {any} */ (r.frame);
            data.set(k === 0 || !f?.box ? [0, 0, size[0], size[1]] : f.box, at);
            const tr = clock();
            const drums = drumsOf(r, k);
            if (timing.on) rowsMs += performance.now() - tr;
            const reach = clip && r.mask ? reachOf(drums, r.mask) : 0;
            const list = f?.edges;
            const known =
              ask.edges !== false && !!list && list.length <= DRAW_EDGES && reach <= (f.margin ?? 0);
            if (known && r.mask) stats.near++;
            data.set([runDepth(k), k, reach, known ? list.length : -1], at + 4);
            if (known)
              list.forEach((/** @type {number[]} */ q, /** @type {number} */ j) => {
                data.set(q, at + 8 + j * 8);
                data[at + 8 + j * 8 + 7] = 0;
              });
            const [bx, by, bz] = tb.at[probe === "pressTable" ? 0 : k];
            const info = at + up(drawBytes) / 4;
            // The print without runs reads its run's info as (0, tint, 0, 0).
            data.set(ask.v0 ? [0, 1, 0, 0] : [bz, r.mask ?? 0, bx, by], info);
            drums.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
              rows(data, info + (1 + i * RUN_INK_VEC4) * 4, d, 0);
            });
            if (!bands || !r.mask) draws.push([preps[k], k]);
            else if (!known) draws.push([clips[k], k]);
            else {
              draws.push([preps[k], k]);
              if (list.length > 0) {
                // Its band: the same entry at its band depth.
                const b = runs.length + banded.length;
                data.copyWithin((b * stride) / 4, at, at + stride / 4);
                data[(b * stride) / 4 + 4] = bandDepth(k);
                banded.push(b);
                bandEdges.push(list.length);
                draws.push([clips[k], b]);
              }
            }
          });
          stats.bands = banded.length;
          spent("entries", t1);
          if (timing.on) {
            timing.ms.rows = (timing.ms.rows ?? 0) + rowsMs;
            timing.ms.entries -= rowsMs;
          }
          t1 = clock();
          gl.bindBuffer(gl.UNIFORM_BUFFER, drawUbo);
          gl.bufferData(
            gl.UNIFORM_BUFFER,
            data.subarray(0, ((runs.length + banded.length) * stride) / 4),
            gl.DYNAMIC_DRAW,
          );
          const range = (/** @type {number} */ k) => {
            gl.bindBufferRange(gl.UNIFORM_BUFFER, 1, drawUbo, k * stride, drawBytes);
            gl.bindBufferRange(gl.UNIFORM_BUFFER, 0, drawUbo, k * stride + up(drawBytes), runBytes);
          };

          const kept = { mask: gl.getParameter(gl.DEPTH_WRITEMASK), func: gl.getParameter(gl.DEPTH_FUNC) };
          gl.bindFramebuffer(gl.FRAMEBUFFER, /** @type {WebGLFramebuffer} */ (o.target.fb));
          gl.framebufferRenderbuffer(
            gl.FRAMEBUFFER,
            gl.DEPTH_ATTACHMENT,
            gl.RENDERBUFFER,
            o.depth?.renderbuffer ?? null,
          );
          if (drop) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
          try {
            gl.viewport(0, 0, size[0], size[1]);
            gl.disable(gl.BLEND);
            gl.disable(gl.STENCIL_TEST);
            gl.disable(gl.SCISSOR_TEST);
            gl.disable(gl.CULL_FACE);
            gl.bindVertexArray(vao);
            gl.enable(gl.DEPTH_TEST);
            const flip = (o.target.flipY ?? false) ? 1 : 0;
            const use = (/** @type {ReturnType<typeof program>} */ p) => {
              gl.useProgram(p.program);
              bindRuns(p.program);
              gl.uniform2f(p.loc("uSize"), size[0], size[1]);
              gl.uniform1f(p.loc("uFlipY"), flip);
            };
            // The depth step.
            if (probe !== "one") {
              gl.colorMask(false, false, false, false);
              gl.depthMask(true);
              gl.depthFunc(gl.ALWAYS);
              gl.activeTexture(gl.TEXTURE0);
              gl.bindTexture(gl.TEXTURE_2D, o.plates[run.plate]);
              gl.bindSampler(0, null);
              if (once) {
                look(depthAllFragment, vertex);
                const ap = prog(depthAllFragment, vertex);
                use(ap);
                gl.uniform1i(ap.loc("uMarks"), 0);
                gl.uniform1f(ap.loc("uRuns"), runs.length);
                range(0);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              } else {
                look(BASE_DEPTH_FRAGMENT, vertex);
                use(prog(BASE_DEPTH_FRAGMENT, vertex));
                range(0);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              }
              look(depthFragment, vertex);
              const dp = prog(depthFragment, vertex);
              use(dp);
              gl.uniform1i(dp.loc("uMarks"), 0);
              if (!once)
                for (let k = 1; k < runs.length; k++) {
                  range(k);
                  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                }
              // The band step: a run's pixels near one of its edges at its band depth.
              if (banded.length > 0) {
                look(rings ? depthFragment : bandFragment, rings ? RING_VERTEX : vertex);
                const bp = rings ? prog(depthFragment, RING_VERTEX) : prog(bandFragment, vertex);
                use(bp);
                gl.uniform1i(bp.loc("uMarks"), 0);
                banded.forEach((b, j) => {
                  range(b);
                  if (rings) gl.drawArraysInstanced(gl.TRIANGLES, 0, RING_VERTICES, bandEdges[j]);
                  else gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                });
              }
              if (probe === "depthOnly") return;
            } else gl.disable(gl.DEPTH_TEST);
            // The print, a run at a time (those with the same kinds together).
            gl.colorMask(true, true, true, true);
            gl.depthMask(false);
            gl.depthFunc(gl.EQUAL);
            if (count) {
              // A check (tests): each pixel adds 1/255 to red each time it's printed, and its run's
              // number to green and blue.
              gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0]);
              gl.enable(gl.BLEND);
              gl.blendEquation(gl.FUNC_ADD);
              gl.blendFunc(gl.ONE, gl.ONE);
              use(prog(COUNT_FRAGMENT, vertex));
              for (let k = 0; k < runs.length; k++) {
                range(k);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              }
              return;
            }
            // Those with the same program together (the order otherwise changes nothing: each pixel
            // is printed once).
            const order = (probe === "one" ? draws.slice(0, 1) : draws).sort(
              legacy
                ? ([pa, a], [pb, b]) =>
                    pa.fragment < pb.fragment ? -1 : pa.fragment > pb.fragment ? 1 : a - b
                : ([pa, a], [pb, b]) => pa.id - pb.id || a - b,
            );
            /** @type {ReturnType<typeof program> | null} */
            let now = null;
            for (const [pr, k] of order) {
              look(pr.fragment, vertex);
              const p = prog(pr.fragment, vertex);
              if (p !== now) {
                now = p;
                setup(p, pr, o, st0, size, baked, tb, true);
                bindRuns(p.program);
              }
              range(k);
              gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }
          } finally {
            gl.depthMask(kept.mask);
            gl.depthFunc(kept.func);
            if (drop) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
            gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, null);
            spent("gl", t1);
          }
        },
        Math.max(...[...byKinds.values(), ...clipKinds.values()].map((pr) => pr.units ?? 16)),
      ) ?? true
    );
  }

  /**
   * Prints the plates onto the target.
   * @param {PrintOptions} o
   */
  function print(o) {
    const tp = clock();
    if (timing.on) timing.prints++;
    const runs = o.runs;
    // Past two bytes a run number can't be drawn into the plates: 65,535 placements with their own
    // run, all on the canvas at once.
    if (runs.length < 1 || runs.length > RUN_NUMBERS)
      throw new Error(`drumroll: 1 to ${RUN_NUMBERS} runs, got ${runs.length}`);
    const n = o.config.inks;
    const size = [o.target.width, o.target.height];
    // Where the print sits, per set of drums (screens and registration; the view is shared), then
    // per run where its placement is.
    const press = /** @type {(typeof import("./screens.js").SCREENS)[number][]} */ (o.config.screens);
    // Runs' own screens: per drum the kinds in use (the press's first), several only where runs on
    // screen differ. Until that print's program is made (in idle time), the press's stand in.
    const kindsOf = (/** @type {Run} */ r) => press.map((k, i) => r.screens?.[i]?.kind ?? k);
    const kinds = runs.length > 1 ? runs.map(kindsOf) : [press];
    const use = press.map((k, i) => [
      k,
      ...SCREENS.filter((s) => s !== k && kinds.some((ks) => ks[i] === s)),
    ]);
    const wanted = use.map((u) => (u.length > 1 ? u : u[0]));
    const several = use.some((u) => u.length > 1);
    // runSplit (an A/B's): rows "press" leaves every run's rows the press's; "texture" puts the
    // runs in the runs texture however few; "read" reads an own sheet's rows as place.js makes
    // them instead of working them out per pixel; fold folds them on the CPU into two vec4s an ink
    // (mode 3; with its own screens, read).
    const { runSplit: ask, ...asked } = /** @type {any} */ (o.config);
    const many = runs.length > 1;
    const base = { ...asked, runs: many ? 2 : 1 };
    const own = !several || made(prepared({ ...base, screens: wanted, runRows: true }).fragment);
    status.pending = !own;
    /** @type {Map<Run["drums"], Map<string, any>>} */
    const seen = new Map();
    /** A run's drums placed (its own screens' cell and angle in), before its own sheet. */
    const placeOf = (/** @type {Run} */ r, /** @type {number} */ k, /** @type {any} */ mine) => {
      const key = mine ? JSON.stringify(mine) : "";
      let by = seen.get(r.drums);
      if (!by) {
        by = new Map();
        seen.set(r.drums, by);
      }
      let st = by.get(key);
      if (!st) {
        const drums = r.drums.map((d, i) =>
          mine?.[i] ? { ...d, cell: mine[i].cell, angle: mine[i].angle } : { ...d },
        );
        st = /** @type {any} */ ({ ...o.state, drums });
        place(st, { drums: n, screens: mine ? kinds[k] : press, pinned: o.config.pinned }, size);
        by.set(key, st);
      }
      return st;
    };
    const st0 = placeOf(runs[0], 0, null);
    spent("before", tp);
    if (
      many &&
      ask?.draws &&
      o.depth &&
      o.target.fb &&
      o.depth.width === size[0] &&
      o.depth.height === size[1] &&
      printDraws(o, { size, kinds, base, ask, placeOf, st0 })
    ) {
      status.pending = false;
      return;
    }
    // How each run's rows are made (shader.js RUN_VEC4): 0 the press's; 1 on its own sheet, worked
    // out per pixel from its corner, turn and size; 2 read, as place.js makes them (its own
    // registration, or its own screens on the press's sheet).
    const mineOf = (/** @type {Run} */ r) => (own && r.screens ? r.screens : null);
    const modes = runs.map((r, k) => {
      if (!many || k === 0 || ask?.rows === "press") return 0;
      if (r.pivot || r.drums !== runs[0].drums || (mineOf(r) && !(r.ownSheet && r.frame))) return 2;
      if (!(r.ownSheet && r.frame)) return 0;
      return ask?.rows === "read" || (ask?.fold && mineOf(r)) ? 2 : ask?.fold ? 3 : 1;
    });
    // A drum with several kinds: each run's place in the list, with its invert flag.
    const code = (/** @type {number} */ k, /** @type {number} */ i) =>
      own && use[i].length > 1 ? 2 * use[i].indexOf(kinds[k][i]) : 0;
    // The runs' vec4s, then their extras.
    let count = many ? runs.length * RUN_VEC4 : 0;
    const extra = runs.map((r, k) => {
      const at = count;
      if (modes[k] === 2) count += n * RUN_INK_VEC4;
      else if (modes[k] === 3) count += 2 * n;
      else if (modes[k] === 1 && mineOf(r)) count += n;
      else return -1;
      return at;
    });
    const header = runHeader(n);
    const texture = many && (count > blockHolds(n) || ask?.rows === "texture");
    const split = ask && {
      ...(ask.clip === false && { clip: false }),
      ...(ask.table === false && { table: false }),
      ...(ask.fold && modes.includes(3) && { fold: true }),
      ...(ask.flat && { flat: true }),
    };
    const config = {
      ...base,
      screens: own ? wanted : press,
      runRows: modes.some((m) => m > 0),
      ...(texture && { runTexture: true }),
      ...(split && Object.keys(split).length > 0 && { runSplit: split }),
    };
    // Past the Runs block the print reads the runs texture, another program: made in idle time
    // while the runs fit, so crossing over doesn't wait for it.
    if (many && !texture) made(prepared({ ...config, runTexture: true }).fragment);
    if (texture) stats.texture++;
    const prep = prepared(config);
    const p = prog(prep.fragment);
    prep.units ??= samplers(p.program);
    return preserving(
      gl,
      () => {
        const st = st0;
        const baked = bake(config, { ...o.state, view: st.textureView ?? o.state.view }, size);
        const tb = tables(runs, o.state.yn ?? 1.6);

        // The Runs block: run 0's info, then its rows per ink (five vec4s); with runs, the header's
        // flags and cells and (while they fit) the runs and extras.
        const stride = n * RUN_INK_VEC4 + 1;
        const size4 = !many ? stride : texture ? header : BLOCK_VEC4;
        if (blockData.length !== size4 * 4) blockData = new Float32Array(size4 * 4);
        const block = blockData;
        const [bx0, by0, bz0] = tb.at[0];
        block.set(many ? [bz0, runs[0].mask ?? 0, bx0, by0] : [0, runs[0].tint ?? 1, 0, 0], 0);
        st.drums.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
          rows(block, (1 + i * RUN_INK_VEC4) * 4, d, code(0, i));
        });
        if (many) {
          const mode = st.view?.zoomedOut ?? o.state.view?.zoomedOut ?? "fade";
          block.set([mode === "coarsen" ? 1 : 0, mode === "fade" ? 1 : 0, 0, 0], stride * 4);
          st.drums.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
            block[(stride + 1) * 4 + i] = d.cell;
          });
          const data = texture
            ? new Float32Array(
                (count > RUN_TEX_WIDTH ? Math.ceil(count / RUN_TEX_WIDTH) * RUN_TEX_WIDTH : count) * 4,
              )
            : block.subarray(header * 4);
          runs.forEach((r, k) => {
            const at = k * RUN_VEC4 * 4;
            const [bx, by, bz] = tb.at[k];
            const f = r.frame;
            data.set([bz, r.mask ?? 0, bx, by], at);
            data.set(
              f ? [f.corner[0], f.corner[1], Math.cos(f.turn), Math.sin(f.turn)] : [0, 0, 1, 0],
              at + 4,
            );
            data.set([f ? f.scale : 1, modes[k], extra[k] + 1, 0], at + 8);
            if (modes[k] === 3) {
              const q = onItsSheet(
                placeOf(r, k, null),
                { drums: n, screens: press, pinned: o.config.pinned },
                /** @type {any} */ (r.frame),
                r,
              );
              q.drums.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
                const at4 = (extra[k] + 2 * i) * 4;
                data.set([Math.cos(d.angle), Math.sin(d.angle), d.cellShown, d.screenShown], at4);
                data.set(d.phase, at4 + 4);
              });
            } else if (modes[k] === 2) {
              const mine = mineOf(r);
              const stk = placeOf(r, k, mine);
              const q =
                r.frame && (r.ownSheet || r.pivot)
                  ? onItsSheet(
                      stk,
                      { drums: n, screens: mine ? kinds[k] : press, pinned: o.config.pinned },
                      r.frame,
                      r,
                    )
                  : stk;
              q.drums.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
                rows(data, (extra[k] + i * RUN_INK_VEC4) * 4, d, code(k, i));
              });
            } else if (extra[k] >= 0) {
              const mine = /** @type {any[]} */ (mineOf(r));
              st.drums.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
                const m = mine[i];
                const a = m ? m.angle : d.angle;
                data.set(
                  [m ? m.cell : d.cell, Math.cos(a), Math.sin(a), d.invert + code(k, i)],
                  (extra[k] + i) * 4,
                );
              });
            }
          });
          if (texture) uploadRuns(data, count);
        }
        gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
        gl.bufferData(gl.UNIFORM_BUFFER, block, gl.DYNAMIC_DRAW);
        setup(p, prep, o, st, size, baked, tb, many);
        gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);
        pass(o.target.fb, size[0], size[1]);
      },
      prep.units,
    );
  }

  /**
   * Packs single channels of other textures into plates: for each plate channel, the maximum of its
   * sources (e.g. the pinned mark of every drum), read texel for texel. Returns new plate textures
   * (reused across calls of the same size).
   * @param {{tex: WebGLTexture, comp: string}[][]} channels Sources per channel, in plate order.
   * @param {number} width
   * @param {number} height
   */
  function pack(channels, width, height) {
    const units = Math.max(
      ...Array.from(
        { length: Math.ceil(channels.length / 4) },
        (_, k) =>
          new Set(
            channels
              .slice(k * 4, k * 4 + 4)
              .flat()
              .map((c) => c.tex),
          ).size,
      ),
    );
    return preserving(
      gl,
      () => {
        const plates = [];
        for (let k = 0; k * 4 < channels.length; k++) {
          const chans = channels.slice(k * 4, k * 4 + 4);
          const srcs = [...new Set(chans.flat().map((c) => c.tex))];
          const expr = (/** @type {{tex: WebGLTexture, comp: string}[] | undefined} */ c) =>
            c?.length
              ? c
                  .map((s) => `texelFetch(uSrc${srcs.indexOf(s.tex)}, q, 0).${s.comp}`)
                  .reduce((a, b) => `max(${a}, ${b})`)
              : "0.0";
          const frag = `#version 300 es
precision highp float;
${srcs.map((_, j) => `uniform sampler2D uSrc${j};`).join("\n")}
out vec4 color;
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  color = vec4(${[0, 1, 2, 3].map((j) => expr(chans[j])).join(", ")});
}
`;
          const key = `plate${k}`;
          let t = packed[key];
          if (!t || t.width !== width || t.height !== height) {
            if (t) {
              gl.deleteTexture(t.tex);
              gl.deleteFramebuffer(t.fb);
            }
            t = packed[key] = target(gl, width, height);
          }
          const p = prog(frag);
          gl.useProgram(p.program);
          srcs.forEach((s, j) => {
            gl.activeTexture(gl.TEXTURE0 + j);
            gl.bindTexture(gl.TEXTURE_2D, s);
            gl.bindSampler(j, null);
            gl.uniform1i(p.loc(`uSrc${j}`), j);
          });
          pass(t.fb, width, height);
          plates.push(t.tex);
        }
        return plates;
      },
      units,
    );
  }
  /** @type {Record<string, ReturnType<typeof target>>} */
  const packed = {};

  /**
   * Unpacks plate channels into a buffer of another layout (a drum of its own, say): each of the
   * four channels written is one channel of a texture, or a number. The textures may be another
   * size than the buffer.
   * @param {{fb: WebGLFramebuffer | null, width: number, height: number}} to
   * @param {({tex: WebGLTexture, comp: string} | number)[]} channels Red, green, blue, alpha.
   */
  function unpack(to, channels) {
    /** @type {WebGLTexture[]} */
    const srcs = [];
    const expr = channels.map((c) => {
      if (typeof c === "number") return c.toFixed(4);
      if (!srcs.includes(c.tex)) srcs.push(c.tex);
      return `texture(uSrc${srcs.indexOf(c.tex)}, uv).${c.comp}`;
    });
    const frag = `#version 300 es
precision highp float;
${srcs.map((_, j) => `uniform sampler2D uSrc${j};`).join("\n")}
uniform vec2 uSize;
out vec4 color;
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  color = vec4(${expr.join(", ")});
}
`;
    preserving(
      gl,
      () => {
        const p = prog(frag);
        gl.useProgram(p.program);
        srcs.forEach((s, j) => {
          gl.activeTexture(gl.TEXTURE0 + j);
          gl.bindTexture(gl.TEXTURE_2D, s);
          gl.bindSampler(j, null);
          gl.uniform1i(p.loc(`uSrc${j}`), j);
        });
        gl.uniform2f(p.loc("uSize"), to.width, to.height);
        pass(to.fb, to.width, to.height);
      },
      Math.max(1, srcs.length),
    );
  }

  /** Frees every GL object the engine made. */
  function remove() {
    for (const ps of programs.values()) for (const p of ps.values()) gl.deleteProgram(p.program);
    for (const t of Object.values(tex)) gl.deleteTexture(t);
    for (const t of [
      ...[...bakeCache.values()].flatMap((b) => [...b.targets, ...b.still, ...b.pin]),
      ...Object.values(packed),
    ]) {
      gl.deleteTexture(t.tex);
      gl.deleteFramebuffer(t.fb);
    }
    for (const t of tableCache.values()) gl.deleteTexture(t.texture);
    if (runTex.texture) gl.deleteTexture(runTex.texture);
    gl.deleteBuffer(ubo);
    gl.deleteVertexArray(vao);
  }

  return { print, pack, unpack, remove, stats, status, timing };
}
