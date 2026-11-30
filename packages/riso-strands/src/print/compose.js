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
// Per write, with m its mask (eroded by `reach` where it removes ink) and a its amount:
//   cover   d = mix(d, a, m)
//   add     d = max(d, a·m)
//   invert  d = mix(d, 1 − d, a·m)
//   over    d = mix(d, gray, alpha)    (a direct draw: what was drawn, by its coverage)
//
// The drum's red channel is its coverage. Its green channel marks pinned drawing (ADR-0009): each
// write sets it to 1 (pinned) or 0 (on the sheet) under its mask, so the mark follows whatever was
// drawn last at a pixel, and the print anchors that pixel's screen and texture to the canvas.

import { drawFilter, fit } from "./draw.js";

/** Sheets per press: each holds three swatches or one direct draw. */
const SHEETS = 3;

/**
 * @typedef {object} Write
 * @property {number} sheet
 * @property {number} channel 0–2 for a swatch's mask; 3 for a direct draw.
 * @property {number} mode 0 cover, 1 add, 2 invert (swatches).
 * @property {number} amount
 * @property {number} reach Erosion in device pixels.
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
      sheets[i] = p.createFramebuffer({ antialias: press.antialias, depth: false });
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

  /** The shader for one drum's list of writes. */
  function shaderFor(/** @type {boolean} */ fresh, /** @type {Write[]} */ writes) {
    const key = `${fresh}|${writes.map((w) => `${w.sheet}${w.channel}${w.mode}${w.reach > 0 ? "e" : ""}${w.pinned ? "p" : ""}`)}`;
    let sh = shaders.get(key);
    if (!sh) {
      sh = p.buildFilterShader(source(fresh, writes), { p, st });
      shaders.set(key, sh);
    }
    return sh;
  }

  /** Applies every waiting write, one pass per drum, and frees the sheets. */
  function flush() {
    for (const drum of press.drums) {
      if (!drum.fresh && drum.writes.length === 0) continue;
      drum.fit();
      st.writes = drum.writes;
      const sh = shaderFor(drum.fresh, drum.writes);
      if (drum.fresh) {
        drawFilter(p, sh, drum.current, sheets[0] ?? drum.other);
      } else {
        // The pass reads the drum, so it writes the other buffer and they swap.
        st.prev = drum.current;
        drawFilter(p, sh, drum.other, drum.current);
        drum.swap();
      }
      drum.writes = [];
      drum.fresh = false;
    }
    for (let i = 0; i < use.length; i++) use[i] = "free";
  }

  function remove() {
    for (const s of sheets) s.remove();
  }

  return { take, begin, end, flush, remove };
}

const CH = ["r", "g", "b"];

/**
 * a over b by t, as b·(1 − t) + a·t. Not mix(): GPUs compute that as b + (a − b)·t, so a full
 * cover (t = 1) could land a level off depending on what was underneath.
 */
const over = (/** @type {string} */ b, /** @type {string} */ a, /** @type {string} */ t) =>
  `${b} * (1.0 - ${t}) + ${a} * ${t}`;

/**
 * @param {boolean} fresh Start from a cleared drum instead of reading it.
 * @param {Write[]} writes
 */
function source(fresh, writes) {
  const used = [...new Set(writes.map((w) => w.sheet))];
  let s = "function () {\n";
  if (!fresh) s += "  const prev = p.uniformTexture(() => st.prev);\n";
  for (const i of used) s += `  const sheet${i} = p.uniformTexture(() => st.sheets[${i}]);\n`;
  writes.forEach((w, j) => {
    s += `  const amount${j} = p.uniformFloat(() => st.writes[${j}].amount);\n`;
    if (w.reach > 0) s += `  const reach${j} = p.uniformFloat(() => st.writes[${j}].reach);\n`;
  });
  s += "  p.filterColor.begin();\n  const uv = p.filterColor.texCoord;\n";
  s += fresh
    ? "  let d = 0.0;\n  let f = 0.0;\n"
    : "  const pv = p.getTexture(prev, uv);\n  let d = pv.r;\n  let f = pv.g;\n";
  for (const i of used) s += `  const t${i} = p.getTexture(sheet${i}, uv);\n`;
  writes.forEach((w, j) => {
    if (w.channel === 3) {
      // getTexture un-premultiplies, so this is the drawn gray over the drum by its coverage.
      s += `  d = ${over("d", `t${w.sheet}.r`, `t${w.sheet}.a`)};\n`;
      s += `  f = ${over("f", w.pinned ? "1.0" : "0.0", `t${w.sheet}.a`)};\n`;
      return;
    }
    const c = CH[w.channel];
    s += `  let m${j} = t${w.sheet}.${c};\n`;
    if (w.reach > 0) {
      // Erode: the minimum over a ring of eight taps at the reach.
      s += `  const o${j} = p.filterColor.texelSize * reach${j};\n`;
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
        s += `  m${j} = p.min(m${j}, p.getTexture(sheet${w.sheet}, uv + ${t.replaceAll("o", `o${j}`)}).${c});\n`;
      }
    }
    const a = `amount${j}`;
    if (w.mode === 0) s += `  d = ${over("d", a, `m${j}`)};\n`;
    else if (w.mode === 1) s += `  d = p.max(d, ${a} * m${j});\n`;
    else s += `  d = ${over("d", "(1.0 - d)", `${a} * m${j}`)};\n`;
    s += `  f = ${over("f", w.pinned ? "1.0" : "0.0", `m${j}`)};\n`;
  });
  s += "  p.filterColor.set([d, f, d, 1.0]);\n  p.filterColor.end();\n}";
  return s;
}
