// The artwork passes (docs/notes/fresh-architecture.md §4): pass 1 draws each card's paper into
// a depth buffer, nearest card first in depth, so pass 2 skips whatever a later card hides; pass 2
// draws every shape and glyph, in order, into every ink's plate at once. A paper the frame says
// pass 1 settles (its pinned mark written there, its depth in pass 2 behind its own) isn't shaded
// again inside its inset. One plate per ink
// (coverage, cut), then a marks plate (the pinned mark in green, the run in blue): as the
// print's plateLayout({ perInk: true }) reads them. With runs, each instance also carries its
// placement's run and tint, the run takes the marks plate's blue and alpha (16 bits), and a second
// step of pass 1 writes each paper's run up to its edge.
//
// The shader writes (ink · m, cut · m, 0, m) to each plate, so a cover blend (ONE,
// ONE_MINUS_SRC_ALPHA) is d(1 − m) + v·m per channel; the colour mask picks the channels and the
// blend the ink's mode. The plates a draw leaves alone get zeros (uOn), which every blend here
// keeps as it was. The draw buffers stay put for the whole frame: changing them ends the render
// pass, and a tile-based GPU then saves every plate and loads it back (an iPhone at 786 × 1390:
// 0.06 to 0.08 ms a change, and a frame of an app made 35 to 96).
// Masking those plates off per draw instead (OES_draw_buffers_indexed) was tried and taken out: the
// plates came out the same, and on that iPhone a frame of an app was no faster (40 pairs of batches
// drawn in turn: faster in 9; commit 1fb4dfd).

import { preserving, program } from "../print/gl.js";
import {
  LOC,
  PAPER_VERTEX,
  paperFragment,
  RIM_VERTEX,
  rimFragment,
  shapeFragment,
  shapeVertex,
} from "./glsl.js";

/** Floats per instance (packages/artwork/src/scene.js STRIDE). */
export const ROW = 36;
/** Floats per mask shape (scene.js MASK_FLOATS). */
export const MASK_ROW = 15;

/**
 * A group of the plates drawn together: ink plates `from` to `from + plates - 1`, and the marks
 * plate after them if `marks`.
 * @typedef {{from: number, plates: number, marks: boolean}} Group
 */

/**
 * One draw: a range of instances, the inks it writes and how.
 * @typedef {object} Draw
 * @property {number} start First instance.
 * @property {number} count
 * @property {number[]} inks The plates written.
 * @property {number[]} amounts Per plate (all inks), the ink amount; 0 where it knocks out.
 * @property {"cover" | "add" | "invert" | "marks" | "coverInk"} blend "marks" writes only the cut,
 *   "coverInk" only the ink, each as cover.
 * @property {number} grow Drawing px (negative: held back).
 * @property {boolean} alphaRamp A knockout that fades with the shape's gradient.
 * @property {number} px Drawing px per device px here (the antialiasing width).
 * @property {WebGLTexture | null} [image] A placed picture's separation (one channel, mipmapped):
 *   the draw's instances are rects whose tone is read from it at their texture coordinates (8–11).
 *   Drawn by the shaders' image variant; draws without one by the shaders as they were.
 * @property {1 | 2} [packed] The picture separated into several inks: an amount for each, packed
 *   four to an RGBA8 texture as the print packs plates, in this many textures (`image`, and
 *   `image1` for inks 4 and 5).
 * @property {WebGLTexture | null} [image1]
 */

/**
 * @typedef {object} Frame
 * @property {[number, number]} css The canvas, CSS px (drawing coordinates span it, centred).
 * @property {Float32Array} instances ROW floats per instance.
 * @property {Float32Array} place Per instance: its placement's depth (0 near to 1 far) and 1 if
 *   it's pinned (else it's under the view); with `runs`, then its run number and tint.
 * @property {boolean} [runs] Four floats an instance in `place`.
 * @property {boolean} [tint] Pass 2 multiplies each instance's ink by its tint (needs `runs`).
 * @property {boolean} [numbered] Pass 1 writes run numbers in two bytes (the papers' `run`).
 * @property {{start: number, count: number} | null} [rims] With runs: instances (after those the
 *   draws use) that pass 1's second step draws, each a paper at its pass-1 depth, back to front.
 * @property {[number, number, number]} view The press's view: its corner in drawing px, its zoom.
 * @property {Draw[]} draws In order.
 * @property {0 | 1 | 2} [pictures] The texture units its pictures take (one; two when one is
 *   separated into five or six inks), as the frame's maker counted them when it added their draws:
 *   none if it has no picture.
 * @property {{instance: number, run: number, depth?: number, pin?: number}[]} papers Pass 1: each
 *   card's paper (an instance of `instances`), any order. `depth`: its depth in pass 1, when that
 *   isn't the instance's. `pin`: the pinned mark pass 1 writes inside its inset (0 or 1), for a
 *   paper pass 2 doesn't draw there again.
 * @property {Float32Array} masks MASK_ROW floats per mask shape.
 * @property {WebGLTexture | null} atlas
 * @property {number} spread Type's ink spread, drawing px.
 */

/** @param {WebGL2RenderingContext} gl */
export function createDrawing(gl) {
  /** By ink count, form, runs, group and whether it draws pictures. @type {Map<string, ReturnType<typeof program>>} */
  const shapePrograms = new Map();
  /** @type {Map<string, ReturnType<typeof program>>} */
  const paperPrograms = new Map();
  const shapeProgram = (
    /** @type {number} */ n,
    /** @type {boolean} */ own,
    runs = false,
    /** @type {Group} */ g = { from: 0, plates: n, marks: true },
    /** @type {boolean | 1 | 2} */ image = false,
  ) => {
    const key = `${n}|${own}|${runs}|${g.from}|${g.plates}|${g.marks}|${image}`;
    let p = shapePrograms.get(key);
    if (!p) {
      p = program(gl, shapeVertex(own, runs), shapeFragment(n, { own, runs, ...g, image }));
      shapePrograms.set(key, p);
    }
    return p;
  };
  const paperProgram = (/** @type {number} */ n, runs = false) => {
    const key = `${n}|${runs}`;
    let p = paperPrograms.get(key);
    if (!p) {
      p = program(gl, PAPER_VERTEX, paperFragment(n, { runs }));
      paperPrograms.set(key, p);
    }
    return p;
  };
  /** @type {Map<number, ReturnType<typeof program>>} */
  const rimPrograms = new Map();
  const rimProgram = (/** @type {number} */ n) => {
    let p = rimPrograms.get(n);
    if (!p) {
      p = program(gl, RIM_VERTEX, rimFragment(n));
      rimPrograms.set(n, p);
    }
    return p;
  };
  /** Floats an instance in the frame's `place` (drawRange points the attribute by it). */
  let placeStride = 2;

  const vao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());
  const cornerBuf = /** @type {WebGLBuffer} */ (gl.createBuffer());
  const rowBuf = /** @type {WebGLBuffer} */ (gl.createBuffer());
  const depthBuf = /** @type {WebGLBuffer} */ (gl.createBuffer());
  const maskTex = /** @type {WebGLTexture} */ (gl.createTexture());
  const blank = /** @type {WebGLTexture} */ (gl.createTexture());
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuf);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(LOC.corner);
  gl.vertexAttribPointer(LOC.corner, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, rowBuf);
  for (let v = 0; v < 9; v++) {
    gl.enableVertexAttribArray(LOC.row + v);
    gl.vertexAttribPointer(LOC.row + v, 4, gl.FLOAT, false, ROW * 4, v * 16);
    gl.vertexAttribDivisor(LOC.row + v, 1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf);
  gl.enableVertexAttribArray(LOC.depth);
  gl.vertexAttribPointer(LOC.depth, 2, gl.FLOAT, false, 8, 0);
  gl.vertexAttribDivisor(LOC.depth, 1);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  for (const t of [maskTex, blank]) {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  }
  gl.bindTexture(gl.TEXTURE_2D, blank);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  gl.bindTexture(gl.TEXTURE_2D, null);
  let maskRows = 0;
  let rowCap = 0;

  /**
   * A set of plates (one RGBA8 texture per ink, then the marks plate) and their depth buffer,
   * `width` × `height` device px. Drawn in one pass where the GPU takes an output for each; where
   * it takes fewer (WebGL2 promises 4; six drums and the marks need 7), in groups, each its own
   * framebuffer on the same depth: the marks plate with the first inks (passes 1 and 2), then the
   * rest of the inks (pass 2 again, for the draws that reach them).
   * @param {number} inks @param {number} width @param {number} height
   * @param {number} [outputs] Fewer outputs a draw than the GPU takes (2 or more), for tests.
   */
  function plates(inks, width, height, outputs) {
    const gpu = Math.min(gl.getParameter(gl.MAX_DRAW_BUFFERS), gl.getParameter(gl.MAX_COLOR_ATTACHMENTS));
    const most = Math.max(2, Math.min(gpu, outputs || gpu));
    /** @type {Group[]} */
    const groups = [{ from: 0, plates: Math.min(inks, most - 1), marks: true }];
    for (let j = groups[0].plates; j < inks; j += most)
      groups.push({ from: j, plates: Math.min(most, inks - j), marks: false });
    /** @type {WebGLTexture[]} */
    const textures = [];
    for (let j = 0; j <= inks; j++) {
      const t = /** @type {WebGLTexture} */ (gl.createTexture());
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      textures.push(t);
    }
    const depth = /** @type {WebGLRenderbuffer} */ (gl.createRenderbuffer());
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    const fbs = groups.map((g) => {
      const fb = /** @type {WebGLFramebuffer} */ (gl.createFramebuffer());
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      const mine = [...textures.slice(g.from, g.from + g.plates), ...(g.marks ? [textures[inks]] : [])];
      for (let l = 0; l < mine.length; l++)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + l, gl.TEXTURE_2D, mine[l], 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`drumroll: plates incomplete (${status})`);
      return { ...g, fb, outputs: mine.length };
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    return {
      fb: fbs[0].fb,
      groups: fbs,
      asked: outputs || 0,
      inks,
      textures,
      depth,
      width,
      height,
      remove() {
        for (const g of fbs) gl.deleteFramebuffer(g.fb);
        for (const t of textures) gl.deleteTexture(t);
        gl.deleteRenderbuffer(depth);
      },
    };
  }

  /**
   * Draws a frame's artwork into `target` (from plates()), replacing what it held.
   * @param {ReturnType<typeof plates>} target
   * @param {Frame} f
   * @param {{flipY?: boolean, own?: boolean}} [o] `own`: pass 2 by the shaders' own form (each pixel
   *   works out only what its own shape needs): the same plates. Each form's program is made the
   *   first time it draws.
   */
  function draw(target, f, o = {}) {
    const n = target.inks;
    const count = f.instances.length / ROW - (f.rims?.count ?? 0);
    // Beyond what preserving() keeps: the depth and blend state these passes set.
    const kept = {
      depthMask: gl.getParameter(gl.DEPTH_WRITEMASK),
      depthFunc: gl.getParameter(gl.DEPTH_FUNC),
      eqRgb: gl.getParameter(gl.BLEND_EQUATION_RGB),
      eqA: gl.getParameter(gl.BLEND_EQUATION_ALPHA),
      srcRgb: gl.getParameter(gl.BLEND_SRC_RGB),
      dstRgb: gl.getParameter(gl.BLEND_DST_RGB),
      srcA: gl.getParameter(gl.BLEND_SRC_ALPHA),
      dstA: gl.getParameter(gl.BLEND_DST_ALPHA),
    };
    const restore = () => {
      gl.depthMask(kept.depthMask);
      gl.depthFunc(kept.depthFunc);
      gl.blendEquationSeparate(kept.eqRgb, kept.eqA);
      gl.blendFuncSeparate(kept.srcRgb, kept.dstRgb, kept.srcA, kept.dstA);
    };
    return preserving(
      gl,
      () => {
        try {
          return passes();
        } finally {
          restore();
        }
      },
      // Units 2 and 3 hold a picture, when a draw has one.
      2 + (f.pictures ?? 0),
    );

    function passes() {
      placeStride = f.runs ? 4 : 2;
      {
        // Upload: the instances, their depths, the masks.
        gl.bindBuffer(gl.ARRAY_BUFFER, rowBuf);
        if (f.instances.byteLength > rowCap) {
          rowCap = Math.max(f.instances.byteLength, rowCap * 2);
          gl.bufferData(gl.ARRAY_BUFFER, rowCap, gl.DYNAMIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf);
          // Room for four floats an instance (with runs), two without.
          gl.bufferData(gl.ARRAY_BUFFER, (rowCap / ROW) * 4, gl.DYNAMIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, rowBuf);
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.instances);
        gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.place);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        const rows = Math.max(1, Math.ceil(f.masks.length / MASK_ROW));
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        const packed = new Float32Array(rows * 16);
        for (let r = 0; r < f.masks.length / MASK_ROW; r++)
          packed.set(f.masks.subarray(r * MASK_ROW, (r + 1) * MASK_ROW), r * 16);
        if (rows !== maskRows) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, rows, 0, gl.RGBA, gl.FLOAT, packed);
          maskRows = rows;
        } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 4, rows, gl.RGBA, gl.FLOAT, packed);

        gl.viewport(0, 0, target.width, target.height);
        gl.disable(gl.SCISSOR_TEST);
        gl.disable(gl.STENCIL_TEST);
        gl.disable(gl.CULL_FACE);
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        /** Binds a group's framebuffer with every output on. */
        const bind = (/** @type {(typeof target.groups)[number]} */ g) => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, g.fb);
          gl.drawBuffers(Array.from({ length: g.outputs }, (_, l) => gl.COLOR_ATTACHMENT0 + l));
        };
        for (const g of target.groups.slice(1)) {
          bind(g);
          for (let l = 0; l < g.outputs; l++) gl.clearBufferfv(gl.COLOR, l, [0, 0, 0, 0]);
        }
        const first = target.groups[0];
        bind(first);
        for (let l = 0; l < first.outputs; l++) gl.clearBufferfv(gl.COLOR, l, [0, 0, 0, 0]);
        gl.clearBufferfv(gl.DEPTH, 0, [1]);
        gl.bindVertexArray(vao);
        const flip = o.flipY ? -1 : 1;

        // Pass 1: the papers, into depth and the marks plate's run; the pinned mark of the papers
        // it settles (the ink plates, and the mark of the others, get the zeros they hold).
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.disable(gl.BLEND);
        gl.colorMask(true, true, true, !!f.numbered);
        const pp = paperProgram(first.plates, !!f.numbered);
        gl.useProgram(pp.program);
        gl.uniform2f(pp.loc("uCss"), f.css[0], f.css[1]);
        gl.uniform1f(pp.loc("uFlipY"), flip);
        gl.uniform3fv(pp.loc("uView"), f.view);
        let run = -1;
        let pin = -1;
        for (const paper of f.papers) {
          if (paper.run !== run) {
            run = paper.run;
            gl.uniform1f(pp.loc("uRun"), run);
          }
          if ((paper.pin ?? 0) !== pin) {
            pin = paper.pin ?? 0;
            gl.uniform1f(pp.loc("uPin"), pin);
          }
          gl.uniform1f(pp.loc("uDepth"), paper.depth ?? f.place[placeStride * paper.instance]);
          drawRange(paper.instance, 1);
        }
        if (f.rims?.count) {
          // Pass 1's second step: each paper's run up to its edge (glsl.js RIM_VERTEX). Only the
          // run's bytes are written; depth is tested, not written.
          const rp = rimProgram(first.plates);
          gl.useProgram(rp.program);
          gl.uniform2f(rp.loc("uCss"), f.css[0], f.css[1]);
          gl.uniform1f(rp.loc("uFlipY"), flip);
          gl.uniform3fv(rp.loc("uView"), f.view);
          gl.depthMask(false);
          gl.colorMask(false, false, true, true);
          drawRange(f.rims.start, f.rims.count);
        }

        // Pass 2: the shapes, in order; nothing behind a later card's paper. Once a group (the
        // groups after the first take only the draws that reach their inks).
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        for (const g of target.groups) {
          if (g !== first) bind(g);
          shapes(g);
        }
        gl.bindVertexArray(null);
        return { instances: count, draws: f.draws.length, papers: f.papers.length };
      }

      /** Pass 2 into a group of the plates (bound). @param {Group} g */
      function shapes(g) {
        const one = g === target.groups[0] && target.groups.length === 1;
        const plain = shapeProgram(n, !!o.own, !!f.tint, g);
        let sp = plain;
        const flip = o.flipY ? -1 : 1;
        gl.useProgram(sp.program);
        gl.uniform2f(sp.loc("uCss"), f.css[0], f.css[1]);
        gl.uniform1f(sp.loc("uFlipY"), flip);
        gl.uniform3fv(sp.loc("uView"), f.view);
        gl.uniform1f(sp.loc("uSpread"), f.spread);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, f.atlas ?? blank);
        gl.uniform1i(sp.loc("uAtlas"), 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, maskTex);
        gl.uniform1i(sp.loc("uMasks"), 1);
        let blendNow = "";
        let grow = Number.NaN;
        let pxNow = Number.NaN;
        let ramp = -1;
        let inksNow = "";
        let amountsNow = "";
        /** @type {WebGLTexture | null} */
        let imageNow = null;
        /** @type {WebGLTexture | null} */
        let image1Now = null;
        const on = new Float32Array(n + 1).fill(1);
        gl.uniform1fv(sp.loc("uOn[0]"), on);
        for (const d of f.draws) {
          if (d.count === 0) continue;
          if (
            !one &&
            !(g.marks && d.blend !== "add" && d.blend !== "invert") &&
            !d.inks.some((j) => j >= g.from && j < g.from + g.plates)
          )
            continue;
          // A picture's draw takes the image variant; each program holds its own uniforms, so
          // they're all set again on a change of program.
          const want = d.image ? shapeProgram(n, !!o.own, !!f.tint, g, d.packed ?? true) : plain;
          if (want !== sp) {
            sp = want;
            gl.useProgram(sp.program);
            gl.uniform2f(sp.loc("uCss"), f.css[0], f.css[1]);
            gl.uniform1f(sp.loc("uFlipY"), flip);
            gl.uniform3fv(sp.loc("uView"), f.view);
            gl.uniform1f(sp.loc("uSpread"), f.spread);
            gl.uniform1i(sp.loc("uAtlas"), 0);
            gl.uniform1i(sp.loc("uMasks"), 1);
            if (d.image) gl.uniform1i(sp.loc("uImage"), 2);
            if (d.packed === 2) gl.uniform1i(sp.loc("uImage1"), 3);
            grow = pxNow = Number.NaN;
            ramp = -1;
            inksNow = amountsNow = "";
          }
          if (d.image) {
            // Units 2 and 3 are given back only as the frame says it takes them: a picture draw in
            // a frame that doesn't would leave them changed.
            if (!f.pictures || (d.image1 && f.pictures < 2))
              throw new Error(
                "drumroll: a frame with picture draws says how many units they take (frame.pictures)",
              );
            if (d.image !== imageNow) {
              imageNow = d.image;
              gl.activeTexture(gl.TEXTURE2);
              gl.bindTexture(gl.TEXTURE_2D, imageNow);
            }
            if (d.image1 && d.image1 !== image1Now) {
              image1Now = d.image1;
              gl.activeTexture(gl.TEXTURE3);
              gl.bindTexture(gl.TEXTURE_2D, image1Now);
            }
          }
          if (d.blend !== blendNow) {
            blendNow = d.blend;
            if (d.blend === "add") {
              gl.blendEquation(gl.MAX);
              gl.blendFunc(gl.ONE, gl.ONE);
              gl.colorMask(true, false, false, false);
            } else if (d.blend === "invert") {
              gl.blendEquation(gl.FUNC_ADD);
              gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE_MINUS_SRC_COLOR);
              gl.colorMask(true, false, false, false);
            } else {
              gl.blendEquation(gl.FUNC_ADD);
              gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
              gl.colorMask(d.blend !== "marks", d.blend !== "coverInk", false, false);
            }
          }
          // The marks plate takes every draw that writes a cut (all but add's and invert's ink).
          const marks = d.blend !== "add" && d.blend !== "invert";
          const inks = `${d.inks.join()}|${marks}`;
          if (inks !== inksNow) {
            inksNow = inks;
            for (let j = 0; j < n; j++) on[j] = +d.inks.includes(j);
            on[n] = +marks;
            gl.uniform1fv(sp.loc("uOn[0]"), on);
          }
          const amounts = d.amounts.join();
          if (amounts !== amountsNow) {
            amountsNow = amounts;
            gl.uniform1fv(sp.loc("uAmount[0]"), d.amounts);
          }
          if (d.px !== pxNow) {
            pxNow = d.px;
            gl.uniform1f(sp.loc("uPx"), pxNow);
          }
          if (d.grow !== grow) {
            grow = d.grow;
            gl.uniform1f(sp.loc("uGrow"), grow);
          }
          if (+d.alphaRamp !== ramp) {
            ramp = +d.alphaRamp;
            gl.uniform1f(sp.loc("uAlphaRamp"), ramp);
          }
          drawRange(d.start, d.count);
        }
      }
    }
  }

  /** Instances [start, start + count) of the bound buffers. */
  function drawRange(/** @type {number} */ start, /** @type {number} */ count) {
    // Point the per-instance attributes at `start` (WebGL2 has no base instance).
    gl.bindBuffer(gl.ARRAY_BUFFER, rowBuf);
    for (let v = 0; v < 9; v++)
      gl.vertexAttribPointer(LOC.row + v, 4, gl.FLOAT, false, ROW * 4, start * ROW * 4 + v * 16);
    gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf);
    gl.vertexAttribPointer(LOC.depth, placeStride, gl.FLOAT, false, placeStride * 4, start * placeStride * 4);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }

  function remove() {
    for (const p of [...shapePrograms.values(), ...paperPrograms.values(), ...rimPrograms.values()])
      gl.deleteProgram(p.program);
    gl.deleteVertexArray(vao);
    for (const b of [cornerBuf, rowBuf, depthBuf]) gl.deleteBuffer(b);
    gl.deleteTexture(maskTex);
    gl.deleteTexture(blank);
  }

  /**
   * Compiles pass 2's program for plates of `inks` inks in a form ahead of the first draw that
   * uses it (a program's first use otherwise compiles it inside that draw). Changes no GL state
   * but the programs it makes.
   * @param {number} inks @param {{own?: boolean, runs?: boolean, image?: boolean | 1 | 2}} [o]
   */
  function prepare(inks, o = {}) {
    shapeProgram(inks, !!o.own, !!o.runs, { from: 0, plates: inks, marks: true }, o.image ?? false);
  }

  return { plates, draw, prepare, remove };
}
