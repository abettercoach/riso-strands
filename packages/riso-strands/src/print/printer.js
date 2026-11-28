// Builds the print shader for one configuration and draws it onto the canvas or a framebuffer.
// It draws a plane rather than calling filter(), which copies the canvas twice (ADR-0003).
// The press owns a printer and fills `state` from its live properties.

import { drawFilter, fit, repeat } from "./draw.js";
import { bakeSources, printSource } from "./source.js";

/**
 * @typedef {object} DrumState Live per-drum values, in device pixels and radians.
 * @property {any} framebuffer A p5.Framebuffer; coverage is its red channel (white = full ink).
 * @property {number[]} offset Misregistration [x, y].
 * @property {number} rotation Misregistration rotation.
 * @property {number} angle Screen angle.
 * @property {number} cell Screen cell size.
 * @property {number} visible 1 or 0.
 * @property {number} invert 1 or 0.
 */

/**
 * @typedef {object} PrintState Everything the shader reads each frame.
 * @property {DrumState[]} drums
 * @property {number[][]} P The 2^N overlap colors, linear sRGB (from neugebauerPrimaries).
 * @property {number} yn Yule–Nielsen n (1.6 for uncoated paper).
 * @property {number} spread Dot gain, 0 = none.
 * @property {number[]} page Page size in device pixels.
 * @property {number[]} origin Where this canvas sits on the page (export tiles).
 * @property {number} [tu] Device pixels per texture unit (1/120 inch). Needed by effects and grain.
 * @property {any} [noise] The noise texture (noise.js), when there are effects.
 * @property {any} [blue] The blue-noise texture, when a drum uses the grain screen.
 * @property {any} [elliptical] The elliptical dot's rank table (screens.js), when a drum uses it.
 * @property {any} [bayer] The 8×8 Bayer matrix, when a drum uses the bayer screen.
 * @property {Record<string, number>} [fx] Effect strengths, 0–1.
 * @property {Record<string, number[]>} [fields] Noise-field offsets for this pull: edges, streaks,
 *   drift, mottle, sheet (tooth and paper texture).
 * @property {{base: number, pull: number, move: number}} [pins] Pinhole seeds for this pull, and
 *   the share of pinholes that move each pull.
 * @property {number[]} [bakeShift] Where the baked fields sit in noise space (from the seed).
 * @property {any[]} [bake] The baked fields (set by the printer).
 */

/**
 * @param {any} p The p5 instance (WEBGL canvas).
 * @param {import("./source.js").PrintConfig} config
 * @param {PrintState} state Read live by the shader's uniforms.
 */
export function createPrinter(p, config, state) {
  const source = printSource(config);
  const shader = p.buildFilterShader(source, { p, state });
  const bakeShaders = bakeSources(config).map((src) => p.buildFilterShader(src, { p, state }));
  // Sized with the canvas, like the drums.
  const bakes = bakeShaders.map(() => p.createFramebuffer({ antialias: false, depth: false }));
  let bakeKey = "";

  /**
   * Draws the print into a framebuffer at its density, or onto the canvas.
   * @param {any} [target]
   */
  function draw(target) {
    if (state.noise) repeat(p, state.noise);
    state.bake = bakes;
    const pd = target ? target.density : p.pixelDensity();
    for (const b of bakes) fit(p, b, pd);
    // Bake again when anything the fields depend on changed: size, scale, position, seed.
    const key = JSON.stringify([p.width, p.height, pd, state.tu, state.origin, state.bakeShift]);
    if (key !== bakeKey) {
      bakeKey = key;
      for (let k = 0; k < bakes.length; k++)
        drawFilter(p, bakeShaders[k], bakes[k], state.drums[0].framebuffer);
    }
    // A filter shader expects tex0; ours reads only the drums.
    drawFilter(p, shader, target, state.drums[0].framebuffer);
  }

  /** Frees the bake framebuffers. */
  function remove() {
    for (const b of bakes) b.remove();
  }

  return { shader, source, draw, remove };
}
