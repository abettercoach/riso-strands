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

const MODES = /** @type {const} */ (["cover", "add", "invert"]);

/**
 * @typedef {object} SwatchOptions
 * @property {"cover" | "add" | "invert"} [mode] Default "cover".
 * @property {boolean} [knockout] Clear the drums the swatch doesn't name, under the shape.
 * @property {number} [overlap] How far inks overlap at removed edges, in the press's units.
 * @property {boolean} [pinned] Draw in canvas pixels, with the screen and texture anchored to the
 *   canvas: the view doesn't move or resize it (ADR-0009).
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
    for (const drum of press.drums) {
      const amount = this.amountFor(drum);
      if (amount === undefined) {
        if (this.knockout) drum.write({ ...slot, mode: 0, amount: 0, reach, pinned });
        continue;
      }
      const a = Math.min(1, Math.max(0, amount));
      drum.write({ ...slot, mode, amount: a, reach: mode === 0 && a === 0 ? reach : 0, pinned });
    }
  }
}
