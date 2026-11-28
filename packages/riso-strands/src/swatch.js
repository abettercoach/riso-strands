// Swatches: a color made of drum amounts. The sketch draws a shape once; the press writes it into
// each drum (ADR-0005).
//
// mode, on the drums the swatch names:
//   cover   drum = mix(drum, amount, mask)
//   add     drum = max(drum, amount × mask)
//   invert  drum = mix(drum, 1 − drum, amount × mask)
// knockout clears the drums it doesn't name under the shape. Where the shape removes ink
// (knocked-out drums, or amount 0 in cover mode) the mask is eroded by `overlap`, so inks overlap a
// little and hide the paper gaps that misregistration opens.

import { fit } from "./print/draw.js";

const MODES = /** @type {const} */ (["cover", "add", "invert"]);

const COMPOSITE = `function () {
  const prev = p.uniformTexture(() => st.prev);
  const mask = p.uniformTexture(() => st.mask);
  const amount = p.uniformFloat(() => st.amount);
  const mode = p.uniformFloat(() => st.mode);
  const reach = p.uniformFloat(() => st.reach);
  p.filterColor.begin();
  const uv = p.filterColor.texCoord;
  const o = p.filterColor.texelSize * reach;
  const d = p.getTexture(prev, uv).r;
  let m = p.getTexture(mask, uv).r;
  m = p.min(m, p.min(p.getTexture(mask, uv + [o.x, 0.0]).r, p.getTexture(mask, uv - [o.x, 0.0]).r));
  m = p.min(m, p.min(p.getTexture(mask, uv + [0.0, o.y]).r, p.getTexture(mask, uv - [0.0, o.y]).r));
  m = p.min(m, p.min(p.getTexture(mask, uv + o * 0.7071).r, p.getTexture(mask, uv - o * 0.7071).r));
  m = p.min(m, p.min(p.getTexture(mask, uv + [o.x, 0.0 - o.y] * 0.7071).r, p.getTexture(mask, uv - [o.x, 0.0 - o.y] * 0.7071).r));
  const cover = p.mix(d, amount, m);
  const add = p.max(d, amount * m);
  const inv = p.mix(d, 1.0 - d, amount * m);
  const v = p.mix(p.mix(cover, add, p.step(0.5, mode)), inv, p.step(1.5, mode));
  p.filterColor.set([v, v, v, 1.0]);
  p.filterColor.end();
}`;

/**
 * @typedef {object} SwatchOptions
 * @property {"cover" | "add" | "invert"} [mode] Default "cover".
 * @property {boolean} [knockout] Clear the drums the swatch doesn't name, under the shape.
 * @property {number} [overlap] How far inks overlap at removed edges, in the press's units.
 */

export class Swatch {
  /**
   * @param {import("./press.js").Press} press
   * @param {Record<string, number>} amounts Ink names or drum indices → 0–1.
   * @param {SwatchOptions} [options]
   */
  constructor(press, amounts, options = {}) {
    for (const key of Object.keys(amounts)) press.drum(/^\d+$/.test(key) ? Number(key) : key);
    const mode = options.mode ?? "cover";
    if (!MODES.includes(mode)) throw new Error(`riso: swatch mode must be one of ${MODES.join(", ")}`);
    this.press = press;
    /** Live: change an amount any time. */
    this.amounts = amounts;
    this.mode = mode;
    this.knockout = options.knockout ?? false;
    this.overlap = options.overlap ?? 0;
  }

  /**
   * The amount for a drum, or undefined if the swatch doesn't name it.
   * @param {import("./press.js").Drum} drum
   */
  amountFor(drum) {
    const a = this.amounts;
    if (drum.inkName !== undefined && drum.inkName in a) return a[drum.inkName];
    if (drum.index in a) return a[drum.index];
    return undefined;
  }

  /**
   * Draws `fn` once and writes the shape into the drums. Inside `fn`, fill is white (the full
   * swatch) and stroke is off; grays draw a partial swatch.
   * @param {() => void} fn
   */
  draw(fn) {
    const press = this.press;
    const p = press.p;
    const c = compositor(press);
    for (const d of press.drums) d.fit();
    fit(p, c.mask, press.drumDensity());
    fit(p, c.prev, press.drumDensity());
    c.mask.begin();
    p.push();
    p.background(0);
    p.noStroke();
    p.fill(255);
    try {
      fn();
    } finally {
      p.pop();
      c.mask.end();
    }
    const reach = (this.overlap * press.pxPerUnit() * press.drumDensity()) / p.pixelDensity();
    for (const drum of press.drums) {
      const amount = this.amountFor(drum);
      if (amount === undefined) {
        if (this.knockout) c.apply(drum, 0, 0, reach);
        continue;
      }
      const mode = MODES.indexOf(this.mode);
      c.apply(drum, amount, mode, mode === 0 && amount === 0 ? reach : 0);
    }
  }
}

/** @type {WeakMap<object, ReturnType<typeof makeCompositor>>} */
const compositors = new WeakMap();

/** @param {import("./press.js").Press} press */
function compositor(press) {
  let c = compositors.get(press);
  if (!c) {
    c = makeCompositor(press);
    compositors.set(press, c);
  }
  return c;
}

/** @param {import("./press.js").Press} press */
function makeCompositor(press) {
  const p = press.p;
  const mask = p.createFramebuffer({ antialias: 4, depth: false });
  const prev = p.createFramebuffer({ antialias: false, depth: false });
  const st = { prev, mask, amount: 0, mode: 0, reach: 0 };
  const shader = p.buildFilterShader(COMPOSITE, { p, st });

  /**
   * @param {import("./press.js").Drum} drum
   * @param {number} amount
   * @param {number} mode
   * @param {number} reach Erosion in device pixels.
   */
  function apply(drum, amount, mode, reach) {
    const fb = drum.framebuffer;
    const w = fb.width;
    const h = fb.height;
    const pd = fb.density;
    prev.begin();
    p.push();
    p.clear();
    p.resetMatrix();
    p.imageMode(p.CENTER);
    p.image(fb, 0, 0, w, h);
    p.pop();
    prev.end();
    Object.assign(st, { amount: Math.min(1, Math.max(0, amount)), mode, reach });
    fb.begin();
    p.push();
    p.noStroke();
    p.resetMatrix();
    p.shader(shader);
    shader.setUniform("tex0", prev);
    shader.setUniform("canvasSize", [w * pd, h * pd]);
    shader.setUniform("texelSize", [1 / (w * pd), 1 / (h * pd)]);
    p.plane(w, h);
    p.pop();
    fb.end();
    drum.touch();
  }

  return { mask, prev, apply };
}
