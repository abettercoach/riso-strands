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
  bakeFragments,
  blockRuns,
  FULLSCREEN_VERTEX,
  plateLayout,
  printFragment,
  RUN_INK_VEC4,
  RUN_NUMBERS,
  RUN_ROW,
  stillBakeFragment,
  stillFieldBase,
  stillFields,
  stillGroups,
} from "./shader.js";

/** Overprint tables kept, so switching between a few ink sets doesn't rebuild one. */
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
 */

/** @param {WebGL2RenderingContext} gl */
export function createEngine(gl) {
  const vao = gl.createVertexArray();
  /** Work done beyond the print itself, counted (for benches). */
  const stats = { bakes: 0, tables: 0, compiles: 0, blockFull: 0 };
  /** `pending`: a print with runs' own screens waits for its program, the press's screens standing in. */
  const status = { pending: false };
  /** Programs being built in idle time, by fragment. @type {Map<string, ReturnType<typeof programLater>>} */
  const later = new Map();
  const idle = (/** @type {() => void} */ f) =>
    typeof requestIdleCallback === "function" ? requestIdleCallback(f, { timeout: 200 }) : setTimeout(f, 0);
  /** Whether a fragment's program is made; if not, it's started in idle time. */
  const made = (/** @type {string} */ fragment) => {
    if (programs.has(fragment)) return true;
    const l = later.get(fragment);
    if (!l) {
      const lp = programLater(gl, FULLSCREEN_VERTEX, fragment);
      later.set(fragment, lp);
      idle(() => lp.start());
      return false;
    }
    if (!l.ready()) return false;
    later.delete(fragment);
    programs.set(fragment, l.finish());
    stats.compiles++;
    return true;
  };
  /** @type {Map<string, ReturnType<typeof program>>} */
  const programs = new Map();
  const prog = (/** @type {string} */ fragment) => {
    let p = programs.get(fragment);
    if (!p) {
      p = program(gl, FULLSCREEN_VERTEX, fragment);
      stats.compiles++;
      programs.set(fragment, p);
    }
    return p;
  };
  const ubo = gl.createBuffer();
  /** Every run's info and rows (shader.js RUN_ROW), grown as needed. */
  const runTex = { texture: /** @type {WebGLTexture | null} */ (null), width: 0, rows: 0 };
  /**
   * What a shader configuration needs, made once: the print's source, its bakes' sources and
   * layout. Keyed by the configuration; the last configuration seen is checked first.
   * @typedef {{fragment: string, sources: string[], still: import("./shader.js").StillField[],
   *   groups: import("./shader.js").StillField[][], bakeKey: string,
   *   layout: ReturnType<typeof plateLayout>, bound: boolean, units?: number}} Prepared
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
        fragment: printFragment(config),
        sources,
        still,
        groups: stillGroups(config),
        bakeKey: JSON.stringify([sources, still]),
        layout: plateLayout(config),
        bound: false,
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
   * Every run's texels (shader.js RUN_ROW) into the runs texture, grown to hold them.
   * @param {Float32Array} data `count` runs of `stride` RGBA texels.
   * @param {number} count @param {number} stride
   */
  function uploadRuns(data, count, stride) {
    const width = RUN_ROW * stride;
    const rows = Math.ceil(count / RUN_ROW);
    if (!runTex.texture || runTex.width !== width || runTex.rows < rows) {
      if (runTex.texture) gl.deleteTexture(runTex.texture);
      runTex.texture = gl.createTexture();
      runTex.width = width;
      runTex.rows = Math.max(rows, runTex.rows * 2, 4);
      gl.bindTexture(gl.TEXTURE_2D, runTex.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, width, runTex.rows, 0, gl.RGBA, gl.FLOAT, null);
      // Read by texelFetch only; a float texture is complete unfiltered.
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    } else gl.bindTexture(gl.TEXTURE_2D, runTex.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    // One row: only the runs there are.
    const w = rows === 1 ? count * stride : width;
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, rows, gl.RGBA, gl.FLOAT, data.subarray(0, w * rows * 4));
  }

  /**
   * Prints the plates onto the target.
   * @param {PrintOptions} o
   */
  function print(o) {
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
    // runSplit (an A/B's): "press" rows are run 0's from the Runs block, as without own rows;
    // "block" only while the runs fit it.
    const { runSplit: ask, ...asked } = /** @type {any} */ (o.config);
    const base = { ...asked, runs: runs.length > 1 ? 2 : 1 };
    const own = !several || made(prepared({ ...base, screens: wanted, runRows: true }).fragment);
    status.pending = !own;
    /** @type {Map<Run["drums"], Map<string, any>>} */
    const seen = new Map();
    const placed = runs.map((r, k) => {
      const mine = own && r.screens ? r.screens : null;
      const key = mine ? JSON.stringify(mine) : "";
      let by = seen.get(r.drums);
      if (!by) {
        by = new Map();
        seen.set(r.drums, by);
      }
      const at = { drums: n, screens: mine ? kinds[k] : press, pinned: o.config.pinned };
      let st = by.get(key);
      if (!st) {
        const drums = r.drums.map((d, i) =>
          mine?.[i] ? { ...d, cell: mine[i].cell, angle: mine[i].angle } : { ...d },
        );
        st = /** @type {any} */ ({ ...o.state, drums });
        place(st, at, size);
        by.set(key, st);
      }
      return r.frame && (r.ownSheet || r.pivot) ? onItsSheet(st, at, r.frame, r) : st;
    });
    // Any number of runs above one compiles the same source (each pixel reads its run's texels);
    // each ink's rows are the pixel's run's once a run's differ from the press's.
    const rowsAsk = ask?.rows === "block" && runs.length > blockRuns(n) ? undefined : ask?.rows;
    const split = ask && {
      ...(rowsAsk && rowsAsk !== "press" && { rows: rowsAsk }),
      ...(ask.clip === false && { clip: false }),
      ...(ask.table === false && { table: false }),
    };
    if (ask?.rows === "block" && rowsAsk !== "block") stats.blockFull++;
    const config = {
      ...base,
      screens: own ? wanted : press,
      runRows: rowsAsk !== "press" && runs.length > 1 && placed.some((q) => q.drums !== placed[0].drums),
      ...(split && Object.keys(split).length > 0 && { runSplit: split }),
    };
    const block = config.runSplit?.rows === "block" && runs.length > 1;
    // A drum with several kinds: each run's place in the list, with its invert flag.
    const code = (/** @type {number} */ k, /** @type {number} */ i) =>
      own && use[i].length > 1 ? 2 * use[i].indexOf(kinds[k][i]) : 0;
    const prep = prepared(config);
    const p = prog(prep.fragment);
    prep.units ??= samplers(p.program);
    return preserving(
      gl,
      () => {
        const st = placed[0];
        const baked = bake(config, { ...o.state, view: st.textureView ?? o.state.view }, size);
        const tb = tables(runs, o.state.yn ?? 1.6);

        // Per run: its info, then per ink five vec4s. The Runs block holds the press's (run 0);
        // with runs, the runs texture holds them all, a row after another (whole rows).
        const stride = n * RUN_INK_VEC4 + 1;
        const many = runs.length > 1;
        const data = new Float32Array((many ? Math.ceil(runs.length / RUN_ROW) * RUN_ROW : 1) * stride * 4);
        runs.forEach((r, k) => {
          const base = k * stride * 4;
          const [bx, by, bz] = tb.at[k];
          // No runs: (table, tint). Runs: (the table's depth, the drums it prints with, its x, y), in
          // texels.
          data.set(many ? [bz, r.mask ?? 0, bx, by] : [0, r.tint ?? 1, 0, 0], base);
          placed[k].drums.forEach((/** @type {any} */ d, /** @type {number} */ i) => {
            const at = base + (1 + i * RUN_INK_VEC4) * 4;
            data.set(d.misregister, at);
            data.set(d.phase, at + 4);
            data.set(d.phasePin ?? d.phase, at + 8);
            data.set(
              [d.cellShown, d.cellPin ?? d.cellShown, d.screenShown, d.screenPin ?? d.screenShown],
              at + 12,
            );
            data.set([Math.cos(d.angle), Math.sin(d.angle), d.visible, d.invert + code(k, i)], at + 16);
          });
        });
        gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
        if (block) {
          const all = new Float32Array(blockRuns(n) * stride * 4);
          all.set(data.subarray(0, runs.length * stride * 4));
          gl.bufferData(gl.UNIFORM_BUFFER, all, gl.DYNAMIC_DRAW);
        } else {
          gl.bufferData(gl.UNIFORM_BUFFER, many ? data.subarray(0, stride * 4) : data, gl.DYNAMIC_DRAW);
          if (many) uploadRuns(data, runs.length, stride);
        }

        // Make every texture first: making one runs its own program.
        const fixed = {
          uNoise: p.loc("uNoise") !== null ? noise() : null,
          uBlue: p.loc("uBlue") !== null ? blue() : null,
          uLut: p.loc("uLut") !== null ? lut() : null,
          uBayer: p.loc("uBayer") !== null ? bayer() : null,
        };
        gl.useProgram(p.program);
        if (!prep.bound) {
          gl.uniformBlockBinding(p.program, gl.getUniformBlockIndex(p.program, "Runs"), 0);
          prep.bound = true;
        }
        gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);

        const anchor = (/** @type {string} */ name, /** @type {any} */ a) => {
          const u = (/** @type {string} */ f) => p.loc(`${name}.${f}`);
          gl.uniform2fv(u("sheetQ"), a.sheetQ);
          gl.uniform2fv(u("sheetH"), a.sheetH);
          gl.uniform1f(u("zoom"), a.zoom);
          gl.uniform1f(u("tu"), a.tu);
          gl.uniform4fv(u("grain"), a.grain);
          for (const e of [
            "edges",
            "tooth",
            "paperTexture",
            "pinholes",
            "streaks",
            "drift",
            "mottle",
            "wobble",
          ])
            gl.uniform1f(u(`fx${e[0].toUpperCase()}${e.slice(1)}`), a.fx[e] ?? 0);
          for (const f of ["streaks", "drift", "mottle", "wobble", "edges", "reach"]) {
            const key = `o${f[0].toUpperCase()}${f.slice(1)}`;
            for (let i = 0; i < n; i++) gl.uniform2fv(u(`${key}[${i}]`), a[f][i]);
          }
          gl.uniform4fv(u("oSheet"), a.sheet);
          gl.uniform2fv(u("oSheetPh"), a.sheetPh);
          gl.uniform4fv(u("pinAt"), a.pins);
        };
        anchor("uS", st.at);
        if (config.pinned) anchor("uP", st.atPin);
        gl.uniform2f(p.loc("uSize"), size[0], size[1]);
        gl.uniform1f(p.loc("uFlipY"), (o.target.flipY ?? o.target.fb === null) ? 1 : 0);
        gl.uniform1f(p.loc("uSpread"), o.state.spread ?? 0.05);
        gl.uniform1f(p.loc("uYN"), o.state.yn ?? 1.6);
        gl.uniform1f(p.loc("uTableDepth"), tb.depth);
        if (many) gl.uniform2f(p.loc("uTableSize"), tb.size[0], tb.size[1]);
        const pins = o.state.pins ?? { base: 0, pull: 0, move: 0 };
        gl.uniform3f(p.loc("uPins"), pins.base, pins.pull, pins.move);

        let unit = 0;
        const bind = (/** @type {string} */ name, /** @type {WebGLTexture | null} */ t, three = false) => {
          const l = p.loc(name);
          if (l === null) return;
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(three ? gl.TEXTURE_3D : gl.TEXTURE_2D, t);
          gl.bindSampler(unit, null);
          gl.uniform1i(l, unit++);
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
          gl.uniform3fv(p.loc("uBakeXf"), baked.xf);
          gl.uniform2fv(p.loc("uBakeSize"), baked.size);
        }
        if (fixed.uBlue) bind("uBlue", fixed.uBlue);
        if (fixed.uLut) bind("uLut", fixed.uLut);
        if (fixed.uBayer) bind("uBayer", fixed.uBayer);
        gl.useProgram(p.program);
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
    for (const p of programs.values()) gl.deleteProgram(p.program);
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

  return { print, pack, unpack, remove, stats, status };
}
