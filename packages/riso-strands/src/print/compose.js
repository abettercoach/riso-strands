// Writes into the drums: every swatch and drum.draw() of a frame, applied per drum in one pass.
//
// Shapes are drawn once into antialiased scratch buffers ("sheets"). A swatch takes one color
// channel of a sheet (its coverage mask), so three swatches share a sheet. A direct drum.draw()
// takes a whole sheet: what it draws, premultiplied by its coverage in alpha. The writes wait on
// their drum, in call order, until something needs the drum (the print, or reading
// drum.framebuffer). Then each drum gets one pass that applies them all, and the sheets are free.
//
// Why: on a phone, each switch of the GPU's drawing target costs about a millisecond at 2×, more
// than most of the work done in it, so a frame should switch a few times, not once per swatch
// per drum.
//
// Per write, with m its mask (eroded by `reach` where it removes ink, or grown when reach is
// negative) and a its amount (a gradient across an area, ADR-0010, or flat):
//   cover   d = mix(d, a, m)
//   add     d = max(d, a·m)
//   invert  d = mix(d, 1 − d, a·m)
//   over    d = mix(d, gray, alpha)    (a direct draw: what was drawn, by its coverage)
//
// Which sheet and channel, the mode, the amount and the pinned mark are uniforms, so the shader
// depends only on how many writes a drum takes and which of them erode: a handful of shaders
// however swatches are combined (#47).
//
// The drum holds its coverage alone, gray (one separation). A second pass writes its marks layer
// (ADR-0016): green, the pinned mark (ADR-0009), set to 1 (pinned) or 0 (on the sheet) under each
// write's mask, so it follows whatever was drawn last at a pixel and the print anchors that pixel's
// screen and texture to the canvas; red, the stencil's cut mark, which swatches and drum.draw()
// clear under their mask (they're screened).

import { drawFilter, fit } from "./draw.js";

/** Sheets per press: each holds three swatches or one direct draw. */
const SHEETS = 3;

/**
 * A gradient amount across the drum: t from the drum's texture coordinates, then from → to.
 * Linear: t = dot(uv, c.xy) + c.z. Radial: t = length(uv · c.xy + c.zw). Clamped to 0–1.
 * @typedef {object} GradientWrite
 * @property {number} from
 * @property {number} to
 * @property {"linear" | "radial"} kind
 * @property {[number, number, number, number]} c
 */

/**
 * @typedef {object} Write
 * @property {number} sheet
 * @property {number} channel 0–2 for a swatch's mask; 3 for a direct draw.
 * @property {number} mode 0 cover, 1 add, 2 invert (swatches).
 * @property {number} amount
 * @property {GradientWrite} [gradient] Instead of `amount`.
 * @property {number} reach Erosion in device pixels; negative grows the mask instead.
 * @property {boolean} [pinned] Drawn in canvas pixels, its screen and texture anchored to the canvas.
 */

/** @param {any} press */
export function createComposer(press) {
  const p = press.p;
  /** @type {any[]} */
  const sheets = [];
  /** Per sheet: "free", "layer", or the number of channels taken. */
  /** @type {(string | number)[]} */
  const use = [];
  /** @type {Map<string, any>} */
  const shaders = new Map();
  const st = { sheets, /** @type {Write[]} */ writes: [], prev: /** @type {any} */ (null) };

  function sheet(/** @type {number} */ i) {
    if (!sheets[i]) {
      sheets[i] = p.createFramebuffer({ antialias: press.display.antialias, depth: false });
      use[i] = "free";
    }
    fit(p, sheets[i], press.drumDensity());
    return sheets[i];
  }

  /**
   * A free slot: a channel for a swatch, or a whole sheet for a direct draw. When none is left,
   * the drums catch up first, which frees them all.
   * @param {"channel" | "layer"} kind
   */
  function take(kind) {
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < sheets.length; i++) {
        const n = use[i];
        if (kind === "channel" && typeof n === "number" && n < 3) {
          sheet(i);
          use[i] = n + 1;
          return { sheet: i, channel: n };
        }
      }
      for (let i = 0; i < SHEETS; i++) {
        if (!sheets[i] || use[i] === "free") {
          sheet(i);
          use[i] = kind === "layer" ? "layer" : 1;
          return { sheet: i, channel: kind === "layer" ? 3 : 0 };
        }
      }
      flush();
    }
    throw new Error("riso: no free sheet after flushing");
  }

  /**
   * Starts drawing into a slot: a cleared channel (white, no stroke), or a cleared sheet. Sheet
   * drawing gets the press's view; pinned drawing is in canvas pixels.
   * @param {{sheet: number, channel: number}} slot
   * @param {boolean} [pinned]
   */
  function begin(slot, pinned = false) {
    const fb = sheets[slot.sheet];
    const gl = p._renderer.GL;
    fb.begin();
    const c = slot.channel;
    gl.clearColor(0, 0, 0, 0);
    // A sheet's first slot clears all of it: alpha left from a direct draw would otherwise scale
    // the swatch masks (getTexture divides by alpha).
    if (c === 0 || c === 3) gl.clear(gl.COLOR_BUFFER_BIT);
    if (c < 3) {
      gl.colorMask(c === 0, c === 1, c === 2, false);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    p.push();
    if (!pinned) press.applyView();
    if (c < 3) {
      p.noStroke();
      p.fill(255);
    }
  }

  function end() {
    p.pop();
    p._renderer.GL.colorMask(true, true, true, true);
    p._renderer.activeFramebuffer().end();
  }

  /** The shader for one drum's list of writes, for its ink or (`marks`) its marks layer. */
  function shaderFor(/** @type {boolean} */ fresh, /** @type {Write[]} */ writes, marks = false) {
    const key = `${fresh}|${marks}|${writes.map((w) => (w.reach !== 0 ? "e" : "-")).join("")}`;
    let sh = shaders.get(key);
    if (!sh) {
      sh = p.buildFilterShader(source(fresh, writes, marks), { p, st, CHANNEL, MODE, amountUniforms });
      shaders.set(key, sh);
    }
    return sh;
  }

  /** Applies every waiting write, one pass per drum, and frees the sheets. */
  function flush() {
    // Plates standing in for the drums go into the drums' buffers first: writes apply over them.
    press.unpackPlates();
    for (const drum of press.drums) {
      if (!drum.fresh && drum.writes.length === 0) continue;
      drum.fit();
      st.writes = drum.writes;
      const sh = shaderFor(drum.fresh, drum.writes);
      const shm = shaderFor(drum.fresh, drum.writes, true);
      if (drum.fresh) {
        drawFilter(p, sh, drum.current, sheets[0] ?? drum.other);
        drawFilter(p, shm, drum.marksCurrent, sheets[0] ?? drum.marksOther);
      } else {
        // A pass reads the drum (or its marks), so it writes the other buffer and they swap.
        st.prev = drum.current;
        drawFilter(p, sh, drum.other, drum.current);
        drum.swap();
        st.prev = drum.marksCurrent;
        drawFilter(p, shm, drum.marksOther, drum.marksCurrent);
        drum.swapMarks();
      }
      drum.writes = [];
      drum.fresh = false;
    }
    for (let i = 0; i < use.length; i++) use[i] = "free";
  }

  /**
   * The box of what was drawn into a slot, in canvas pixels from the top-left, or null if
   * nothing was. Reads the sheet back from the GPU, which waits for it: about a millisecond or
   * more. For `over: "drawn"` (ADR-0010).
   * @param {{sheet: number, channel: number}} slot
   * @returns {[number, number, number, number] | null}
   */
  function drawnBox(slot) {
    const fb = sheets[slot.sheet];
    fb.loadPixels();
    const px = fb.pixels;
    const w = fb.width * fb.density;
    const h = fb.height * fb.density;
    const c = slot.channel === 3 ? 3 : slot.channel;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (px[(y * w + x) * 4 + c] > 0) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    const k = 1 / fb.density;
    return [x0 * k, y0 * k, (x1 + 1) * k, (y1 + 1) * k];
  }

  function remove() {
    for (const s of sheets) s.remove();
  }

  return { take, begin, end, flush, drawnBox, remove, shaders };
}

/** Picks a write's channel from its sheet: r, g or b for a swatch, alpha for a direct draw. */
const CHANNEL = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
  [0, 0, 0, 1],
];
const MODE = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
];

/**
 * A write's amount as uniforms: [from, to, linear?, radial?], and the gradient's coefficients.
 * @param {Write} w
 */
function amountUniforms(w) {
  const g = w.gradient;
  if (!g) return { a: [w.amount, w.amount, 0, 0], c: [0, 0, 0, 0] };
  return { a: [g.from, g.to, g.kind === "linear" ? 1 : 0, g.kind === "radial" ? 1 : 0], c: g.c };
}

/**
 * a over b by t, as b·(1 − t) + a·t. Not mix(): GPUs compute that as b + (a − b)·t, so a full
 * cover (t = 1) could land a level off depending on what was underneath.
 */
const over = (/** @type {string} */ b, /** @type {string} */ a, /** @type {string} */ t) =>
  `(${b}) * (1.0 - (${t})) + (${a}) * (${t})`;

/**
 * @param {boolean} fresh Start from a cleared drum instead of reading it.
 * @param {Write[]} writes Only how many there are and which erode shape the source.
 * @param {boolean} marks The marks layer's pass instead of the ink's.
 */
function source(fresh, writes, marks) {
  let s = "function () {\n";
  if (!fresh) s += "  const prev = p.uniformTexture(() => st.prev);\n";
  writes.forEach((w, j) => {
    const W = `st.writes[${j}]`;
    s += `  const sheet${j} = p.uniformTexture(() => st.sheets[${W}.sheet]);
  const ch${j} = p.uniformVector4(() => CHANNEL[${W}.channel]);
  const mode${j} = p.uniformVector4(() => MODE[${W}.mode]);
  const amt${j} = p.uniformVector4(() => amountUniforms(${W}).a);
  const grad${j} = p.uniformVector4(() => amountUniforms(${W}).c);
  const pin${j} = p.uniformFloat(() => (${W}.pinned ? 1 : 0));
  const layer${j} = p.uniformFloat(() => (${W}.channel === 3 ? 1 : 0));
`;
    if (w.reach !== 0) {
      s += `  const reach${j} = p.uniformFloat(() => Math.abs(${W}.reach));
  const grow${j} = p.uniformFloat(() => (${W}.reach < 0 ? 1 : 0));
`;
    }
  });
  s += "  p.filterColor.begin();\n  const uv = p.filterColor.texCoord;\n";
  s += fresh
    ? "  let d = 0.0;\n  let f = 0.0;\n  let c = 0.0;\n"
    : "  const pv = p.getTexture(prev, uv);\n  let d = pv.r;\n  let f = pv.g;\n  let c = pv.r;\n";
  writes.forEach((w, j) => {
    // getTexture un-premultiplies, so a direct draw's r is the drawn gray and a its coverage.
    s += `  const t${j} = p.getTexture(sheet${j}, uv);
  let m${j} = p.dot(t${j}, ch${j});
`;
    if (w.reach !== 0) {
      // Erode (or grow): the minimum (maximum) over a ring of eight taps at the reach.
      s += `  const o${j} = p.filterColor.texelSize * reach${j};
  let lo${j} = m${j};
  let hi${j} = m${j};
`;
      const taps = [
        "[o.x, 0.0]",
        "[0.0 - o.x, 0.0]",
        "[0.0, o.y]",
        "[0.0, 0.0 - o.y]",
        "o * 0.7071",
        "o * -0.7071",
        "[o.x, 0.0 - o.y] * 0.7071",
        "[0.0 - o.x, o.y] * 0.7071",
      ];
      for (const t of taps) {
        s += `  const v${j}_${taps.indexOf(t)} = p.dot(p.getTexture(sheet${j}, uv + ${t.replaceAll("o", `o${j}`)}), ch${j});
  lo${j} = p.min(lo${j}, v${j}_${taps.indexOf(t)});
  hi${j} = p.max(hi${j}, v${j}_${taps.indexOf(t)});
`;
      }
      s += `  m${j} = ${over(`lo${j}`, `hi${j}`, `grow${j}`)};\n`;
    }
    if (marks) {
      s += `  f = ${over("f", `pin${j}`, `m${j}`)};\n  c = ${over("c", "0.0", `m${j}`)};\n`;
      return;
    }
    // The amount: flat, or a gradient's t from the texture coordinates.
    s += `  const lin${j} = p.clamp(p.dot(uv, [grad${j}.x, grad${j}.y]) + grad${j}.z, 0.0, 1.0);
  const rad${j} = p.clamp(p.length(uv * [grad${j}.x, grad${j}.y] + [grad${j}.z, grad${j}.w]), 0.0, 1.0);
  const gt${j} = lin${j} * amt${j}.z + rad${j} * amt${j}.w;
  const a${j} = ${over(over(`amt${j}.x`, `amt${j}.y`, `gt${j}`), `t${j}.r`, `layer${j}`)};
  const cover${j} = ${over("d", `a${j}`, `m${j}`)};
  const add${j} = p.max(d, a${j} * m${j});
  const inv${j} = ${over("d", "(1.0 - d)", `a${j} * m${j}`)};
  d = cover${j} * mode${j}.x + add${j} * mode${j}.y + inv${j} * mode${j}.z;
`;
  });
  s += marks ? "  p.filterColor.set([c, f, 0.0, 1.0]);\n" : "  p.filterColor.set([d, d, d, 1.0]);\n";
  s += "  p.filterColor.end();\n}";
  return s;
}
