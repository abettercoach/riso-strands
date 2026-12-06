// Swatches: a color made of drum amounts. The sketch draws a shape once; the press writes it into
// each drum (ADR-0005).
//
// mode, on the drums the swatch names:
//   cover   drum = mix(drum, amount, mask)
//   add     drum = max(drum, amount × mask)
//   invert  drum = mix(drum, 1 − drum, amount × mask)
// knockout clears the drums it doesn't name under the shape. Where the shape removes ink
// (knocked-out drums, or amount 0 in cover mode) the mask is eroded by `overlap`, so inks overlap a
// little and hide the paper gaps that misregistration opens; a negative overlap grows it instead,
// opening a paper gap.
//
// An amount can be a gradient (ADR-0010): riso.gradient(from, to, { angle | radial }), across the
// swatch's `over` area.

const MODES = /** @type {const} */ (["cover", "add", "invert"]);

/**
 * An ink amount that changes across an area (ADR-0010).
 * @typedef {object} Gradient
 * @property {number} from Amount at the start, 0–1.
 * @property {number} to Amount at the end, 0–1.
 * @property {number} angle Degrees: 0 left to right, 90 top to bottom (linear).
 * @property {boolean} radial From the center of the area out to its edge.
 */

/**
 * A gradient amount for a swatch: `press.swatch({ blue: riso.gradient(1, 0, { angle: 90 }) })`.
 * @param {number} from Amount at the start, 0–1.
 * @param {number} to Amount at the end, 0–1.
 * @param {{angle?: number, radial?: boolean}} [options]
 * @returns {Gradient}
 */
export function gradient(from, to, options = {}) {
  if (!Number.isFinite(from) || !Number.isFinite(to))
    throw new Error("riso: gradient(from, to) takes two numbers");
  return Object.freeze({
    from: clamp01(from),
    to: clamp01(to),
    angle: options.angle ?? 0,
    radial: !!options.radial,
  });
}

const clamp01 = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));

/** @param {unknown} v @returns {v is Gradient} */
const isGradient = (v) => typeof v === "object" && v !== null && "from" in v && "to" in v;

/**
 * @typedef {object} SwatchOptions
 * @property {"cover" | "add" | "invert"} [mode] Default "cover".
 * @property {boolean} [knockout] Clear the drums the swatch doesn't name, under the shape.
 * @property {number} [overlap] How far inks overlap at removed edges, in the press's units;
 *   negative opens a paper gap.
 * @property {[number, number, number, number] | "drawn"} [over] The area gradients run across:
 *   [x, y, w, h] in the coordinates you draw in (canvas pixels for a pinned swatch); omitted, the
 *   sheet (the canvas, pinned); "drawn", the box of what draw() drew, read back from the GPU (a
 *   millisecond or more per draw: for drawing made once, not every frame).
 * @property {boolean} [pinned] Draw in canvas pixels, with the screen and texture anchored to the
 *   canvas: the view doesn't move or resize it (ADR-0009).
 */

export class Swatch {
  /**
   * @param {import("./press.js").Press} press
   * @param {Record<string, number | Gradient>} amounts Ink names or drum indices → 0–1, or gradients.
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
    /** Live: the area gradients run across. */
    this.over = options.over;
    /** Live: draw in canvas pixels, anchored to the canvas. */
    this.pinned = options.pinned ?? false;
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
    const c = press.composer;
    const pinned = this.pinned;
    if (pinned) press.pinnedUsed = true;
    const slot = c.take("channel");
    c.begin(slot, pinned);
    try {
      fn();
    } finally {
      c.end();
    }
    // In drum pixels; sheet drawing is scaled by the view's zoom.
    const zoom = pinned ? 1 : press.view.zoom;
    const reach = (this.overlap * zoom * press.pxPerUnit() * press.drumDensity()) / press.density();
    const mode = MODES.indexOf(this.mode);
    /** @type {((g: Gradient) => import("./print/compose.js").GradientWrite) | null} */
    let toWrite = null;
    for (const drum of press.drums) {
      const amount = this.amountFor(drum);
      if (amount === undefined) {
        if (this.knockout) drum.write({ ...slot, mode: 0, amount: 0, reach, pinned });
        continue;
      }
      if (isGradient(amount)) {
        toWrite ??= this.gradientMap(slot);
        const g = toWrite(amount);
        const none = mode === 0 && g.from === 0 && g.to === 0;
        drum.write({ ...slot, mode, amount: 0, gradient: g, reach: none ? reach : 0, pinned });
        continue;
      }
      const a = clamp01(amount);
      drum.write({ ...slot, mode, amount: a, reach: mode === 0 && a === 0 ? reach : 0, pinned });
    }
  }

  /**
   * Turns gradients over this swatch's area into coefficients on the drum's texture coordinates.
   * @param {{sheet: number, channel: number}} slot
   * @returns {(g: Gradient) => import("./print/compose.js").GradientWrite}
   */
  gradientMap(slot) {
    const press = this.press;
    const p = press.p;
    const W = p.width;
    const H = p.height;
    const pinned = this.pinned;
    // Drawing coordinates P (WEBGL: origin at the canvas center) to canvas pixels s from the
    // top-left: s = P·Z + C (the press's view, unless pinned).
    const k = press.pxPerUnit() / press.density();
    const v = press.view;
    const Z = pinned ? 1 : v.zoom;
    const C = pinned ? [W / 2, H / 2] : [(W / 2 - v.x * k) * Z, (H / 2 - v.y * k) * Z];
    /** @type {[number, number, number, number]} */
    let box;
    const over = this.over;
    if (over === "drawn") {
      const b = press.composer.drawnBox(slot);
      box = b
        ? [(b[0] - C[0]) / Z, (b[1] - C[1]) / Z, (b[2] - b[0]) / Z, (b[3] - b[1]) / Z]
        : [-W / 2, -H / 2, W, H];
    } else if (over) {
      box = over;
    } else if (pinned) {
      box = [-W / 2, -H / 2, W, H];
    } else {
      const sheet = press.sheet ?? [W / k, H / k];
      box = [-W / 2, -H / 2, sheet[0] * k, sheet[1] * k];
    }
    // P from the drum's texture coordinates uv (v down, as the canvas): P = uv·(W, H)/Z − C/Z.
    const ax = W / Z;
    const bx = -C[0] / Z;
    const ay = H / Z;
    const by = -C[1] / Z;
    const [x, y, w, h] = box;
    return (g) => {
      if (g.radial) {
        const hx = Math.max(Math.abs(w) / 2, 1e-9);
        const hy = Math.max(Math.abs(h) / 2, 1e-9);
        const cx = x + w / 2;
        const cy = y + h / 2;
        return {
          from: g.from,
          to: g.to,
          kind: "radial",
          c: [ax / hx, ay / hy, (bx - cx) / hx, (by - cy) / hy],
        };
      }
      const t = (g.angle * Math.PI) / 180;
      const dx = Math.cos(t);
      const dy = Math.sin(t);
      const proj = [
        x * dx + y * dy,
        (x + w) * dx + y * dy,
        x * dx + (y + h) * dy,
        (x + w) * dx + (y + h) * dy,
      ];
      const lo = Math.min(...proj);
      const L = Math.max(Math.max(...proj) - lo, 1e-9);
      return {
        from: g.from,
        to: g.to,
        kind: "linear",
        c: [(dx * ax) / L, (dy * ay) / L, (dx * bx + dy * by - lo) / L, 0],
      };
    };
  }
}
