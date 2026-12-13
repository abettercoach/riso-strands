// Draws a scene into the press's drums: the instances uploaded once to a float texture, grouped
// into batches of the same ink, then one pass per drum that draws every batch inking it, in
// order, with p5's blend modes:
//   cover   BLEND      d·(1 − m) + a·m
//   add     LIGHTEST   max(d, a·m)
//   invert  EXCLUSION  d + a·m·(1 − 2d)
// Then the same batches again into each drum's marks layer (ADR-0016), always covering: red the
// stencil's cut coverage, green pinned (ADR-0009), each following what was drawn last at a pixel.

import { pack } from "./pack.js";
import { MASK_FLOATS, STRIDE } from "./scene.js";
import { buildObjectShader } from "./shader.js";

const GN = 64;
/**
 * The batching's grid of the canvas, kept between calls: per cell, the boxes that touch it. A call
 * leaves it empty, so a frame makes no 4096 arrays of its own.
 * @type {{b: number, x0: number, y0: number, x1: number, y1: number}[][]}
 */
const grid = Array.from({ length: GN * GN }, () => []);
/** The cells a call has put something in. @type {{b: number, x0: number, y0: number, x1: number, y1: number}[][]} */
const touched = [];

/**
 * Groups items into batches of the same ink. An item joins the latest batch of its ink unless
 * something in a later batch overlaps it, so the stacking stays as drawn.
 * @param {import("./scene.js").Item[]} items
 * @param {number} W
 * @param {number} H
 * @param {boolean} [fresh] A grid made for this call, as it was before the kept one (an internal
 *   switch, for A/Bs): the same batches.
 */
export function batch(items, W, H, fresh = false) {
  const gx = GN / Math.max(W, 1);
  const gy = GN / Math.max(H, 1);
  const cells = fresh ? Array.from({ length: GN * GN }, () => []) : grid;
  /** @type {{ink: import("./scene.js").Ink, items: import("./scene.js").Item[]}[]} */
  const batches = [];
  /** @type {Map<string, number>} */
  const last = new Map();
  try {
    for (const it of items) {
      const [x0, y0, x1, y1] = it.box;
      const i0 = clampi(Math.floor(x0 * gx), GN);
      const i1 = clampi(Math.floor(x1 * gx), GN);
      const j0 = clampi(Math.floor(y0 * gy), GN);
      const j1 = clampi(Math.floor(y1 * gy), GN);
      let b = last.get(it.key);
      let blocked = b === undefined;
      for (let j = j0; j <= j1 && !blocked; j++) {
        for (let i = i0; i <= i1 && !blocked; i++) {
          const cell = cells[j * GN + i];
          for (let q = 0; q < cell.length; q++) {
            const r = cell[q];
            if (r.b > /** @type {number} */ (b) && r.x0 < x1 && r.x1 > x0 && r.y0 < y1 && r.y1 > y0) {
              blocked = true;
              break;
            }
          }
        }
      }
      if (blocked) {
        b = batches.length;
        batches.push({ ink: it.ink, items: [] });
        last.set(it.key, b);
      }
      const bi = /** @type {number} */ (b);
      batches[bi].items.push(it);
      const r = { b: bi, x0, y0, x1, y1 };
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const cell = cells[j * GN + i];
          if (!fresh && cell.length === 0) touched.push(cell);
          cell.push(r);
        }
    }
  } finally {
    for (const cell of touched) cell.length = 0;
    touched.length = 0;
  }
  return batches;
}

const clampi = (/** @type {number} */ v, /** @type {number} */ n) => Math.min(n - 1, Math.max(0, v));

/**
 * A batch's amount on one drum, or undefined when it leaves the drum alone. Paper (no ink at all)
 * clears every drum; a knockout clears the drums it doesn't ink.
 * @param {import("./scene.js").Ink} ink
 * @param {number} i
 */
export function amountFor(ink, i) {
  if (ink.amounts.every((v) => !(v > 0))) return 0;
  const a = ink.amounts[i];
  return a > 0 ? a : ink.knockout ? 0 : undefined;
}

/**
 * @param {any} p
 * @param {any} press
 */
export function createRenderer(p, press) {
  const st = {
    data: /** @type {any} */ (null),
    rows: 1,
    first: 0,
    amount: 1,
    grow: 0,
    // How far type's edge moves out (ink spread), drawing px.
    spread: 0,
    px: 1,
    pin: 0,
    atlas: /** @type {any} */ (null),
    masks: /** @type {any} */ (null),
    maskRows: 16,
    // 1 while drawing the marks layer.
    marks: 0,
  };
  const shader = buildObjectShader(p, st);
  // Ink and marks in one pass (#169): the marks layer's texture as a second colour attachment of the
  // drum's framebuffer, the shader's second output, and that output always blended as cover while
  // the ink blends by its mode (OES_draw_buffers_indexed). Where any of that isn't there, two passes.
  const gl = /** @type {WebGL2RenderingContext} */ (p.drawingContext);
  const indexed = typeof gl.drawBuffers === "function" ? gl.getExtension("OES_draw_buffers_indexed") : null;
  const oneIsPossible = !!(indexed && /** @type {any} */ (shader).marksTwo && p._renderer?._applyBlendMode);
  /** Ink textures known to make a complete framebuffer with a marks texture (the check waits on the GPU). */
  const complete = new WeakMap();
  const quad = p.buildGeometry(() => p.plane(1, 1));
  let dataFb = /** @type {any} */ (null);
  let maskFb = /** @type {any} */ (null);
  const blank = p.createFramebuffer({ width: 1, height: 1, density: 1, antialias: false, depth: false });

  /**
   * An 8-bit texture of packed numbers, one per texel, alpha 255 (p5 divides color by alpha).
   * @param {number} w @param {number} h
   */
  function bytes(w, h) {
    const fb = p.createFramebuffer({
      width: w,
      height: h,
      density: 1,
      format: p.UNSIGNED_BYTE,
      textureFiltering: p.NEAREST,
      antialias: false,
      depth: false,
    });
    fb.pixels = new Uint8Array(w * h * 4).fill(255);
    return fb;
  }

  /** @param {Float32Array} masks */
  function uploadMasks(masks) {
    const n = masks.length / MASK_FLOATS;
    const want = 2 ** Math.ceil(Math.log2(Math.max(16, n)));
    if (!maskFb || maskFb.height !== want) {
      maskFb?.remove();
      maskFb = bytes(MASK_FLOATS, want);
    }
    const px = maskFb.pixels;
    for (let i = 0; i < n * MASK_FLOATS; i++) pack(masks[i], px, i * 4);
    if (n > 0) maskFb.updatePixels();
    st.masks = maskFb;
    st.maskRows = want;
  }

  /** @param {number} rows */
  function ensureData(rows) {
    const want = 2 ** Math.ceil(Math.log2(Math.max(64, rows)));
    if (dataFb && dataFb.height === want) return;
    dataFb?.remove();
    dataFb = bytes(STRIDE, want);
    st.data = dataFb;
    st.rows = want;
  }

  /**
   * Draws the scene into every drum (clearing them first).
   * @param {{data: Float32Array, count: number, items: import("./scene.js").Item[], masks: Float32Array}} scene
   * @param {{darkest: number, atlas?: any, inkSpread?: number}} opts inkSpread in drawing (CSS) px.
   */
  function draw(scene, opts) {
    const W = p.width;
    const H = p.height;
    const batches = batch(scene.items, W, H);
    // Lay the instances out in batch order, so each batch is one range.
    ensureData(scene.count);
    const px4 = dataFb.pixels;
    /** @type {{start: number, count: number}[]} */
    const ranges = [];
    let n = 0;
    for (const b of batches) {
      const start = n;
      for (const it of b.items) {
        for (let i = 0; i < it.count; i++) {
          const src = (it.start + i) * STRIDE;
          const dst = (n + i) * STRIDE * 4;
          for (let t = 0; t < STRIDE; t++) pack(scene.data[src + t], px4, dst + t * 4);
        }
        n += it.count;
      }
      ranges.push({ start, count: n - start });
    }
    if (n > 0) dataFb.updatePixels();
    st.atlas = opts.atlas ?? blank;
    uploadMasks(scene.masks);
    const zoom = press.view.zoom;
    const dd = press.drumDensity();
    /** One pass of every batch inking a drum, into its ink or (`marks`) its marks layer. */
    /**
     * A pass of every batch inking a drum into its ink, its marks (`marks`), or both at once
     * (`both`: false if the framebuffer won't take the second attachment, and nothing was drawn).
     */
    const pass = (
      /** @type {any} */ drum,
      /** @type {any} */ fb,
      /** @type {boolean} */ marks,
      /** @type {boolean} */ both = false,
    ) => {
      fb.begin();
      if (both) {
        const mk = drum.marks;
        const ok = mk.width === fb.width && mk.height === fb.height && mk.density === fb.density;
        if (ok)
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, mk.colorTexture, 0);
        let good = ok && complete.get(fb.colorTexture) === mk.colorTexture;
        if (ok && !good) {
          good = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
          if (good) complete.set(fb.colorTexture, mk.colorTexture);
        }
        if (!good) {
          if (ok) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
          fb.end();
          return false;
        }
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      }
      p.push();
      p.background(0);
      p.noStroke();
      p.fill(255);
      st.marks = marks ? 1 : 0;
      p.shader(shader);
      let mode = "";
      let pinnedNow = /** @type {boolean | null} */ (null);
      batches.forEach((b, bi) => {
        const a = amountFor(b.ink, drum.index);
        if (a === undefined || ranges[bi].count === 0) return;
        const want = marks || b.ink.knockout || !(b.ink.amounts[drum.index] > 0) ? "cover" : b.ink.mode;
        if (want !== mode) {
          mode = want;
          p.blendMode(mode === "add" ? p.LIGHTEST : mode === "invert" ? p.EXCLUSION : p.BLEND);
        }
        if (b.ink.pinned !== pinnedNow) {
          pinnedNow = b.ink.pinned;
          p.resetMatrix();
          if (!pinnedNow) press.applyView();
        }
        st.amount = a;
        // Where it takes ink away, overlap shrinks the hole (or, below 0, grows it into a paper
        // gap); a rich black's other inks are held back from its edge.
        const held = b.ink.holdback > 0 && a > 0 && drum.index !== opts.darkest ? b.ink.holdback : 0;
        st.grow = a === 0 && b.ink.overlap ? -b.ink.overlap : -held;
        st.px = 1 / ((pinnedNow ? 1 : zoom) * dd);
        st.spread = opts.inkSpread ?? 0;
        st.pin = pinnedNow ? 1 : 0;
        st.first = ranges[bi].start;
        // p5 reads the uniforms' values when the shader is set, so set it again per batch.
        p.shader(shader);
        if (both) {
          // p5 sets one blend state for every output: issue it now, then the marks output's own.
          p._renderer._applyBlendMode();
          /** @type {any} */ (indexed).blendEquationiOES(1, gl.FUNC_ADD);
          /** @type {any} */ (indexed).blendFunciOES(1, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        }
        p.model(quad, ranges[bi].count);
      });
      p.pop();
      if (both) {
        gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
      }
      fb.end();
      return true;
    };
    // The print reads the cut mark from here on (type is cut by default), and the pinned mark once
    // anything is pinned.
    press.cutUsed = true;
    if (batches.some((b) => b.ink.pinned)) press.pinnedUsed = true;
    let onePass = 0;
    for (const drum of press.drums) {
      if (oneIsPossible && !renderer.twoPasses && pass(drum, drum.framebuffer, false, true)) onePass++;
      else {
        pass(drum, drum.framebuffer, false);
        pass(drum, drum.marks, true);
      }
      drum.touch();
    }
    return { batches: batches.length, instances: n, onePass };
  }

  function remove() {
    dataFb?.remove();
    maskFb?.remove();
    blank.remove();
  }

  const renderer = {
    draw,
    remove,
    shader,
    /** For tests: draw ink and marks in two passes, as where one isn't possible. */
    twoPasses: false,
  };
  return renderer;
}
