// Builds the print shader for one configuration and draws it onto the canvas or a framebuffer.
// It draws a plane rather than calling filter(), which copies the canvas twice (ADR-0003).
// The press owns a printer and fills `state` from its live properties.

import { printSource } from "./source.js";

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
 */

/**
 * @param {any} p The p5 instance (WEBGL canvas).
 * @param {import("./source.js").PrintConfig} config
 * @param {PrintState} state Read live by the shader's uniforms.
 */
export function createPrinter(p, config, state) {
  const source = printSource(config);
  const shader = p.buildFilterShader(source, { p, state });

  /**
   * Draws the print. With a target framebuffer, draws into it; otherwise onto the canvas.
   * @param {any} [target]
   */
  function draw(target) {
    const w = target ? target.width : p.width;
    const h = target ? target.height : p.height;
    // The shader works in device pixels.
    const pd = target ? target.density : p.pixelDensity();
    if (target) target.begin();
    p.push();
    p.clear();
    p.noStroke();
    p.resetMatrix();
    p.shader(shader);
    // A filter shader expects these; ours reads only the drums.
    shader.setUniform("tex0", state.drums[0].framebuffer);
    shader.setUniform("canvasSize", [w * pd, h * pd]);
    shader.setUniform("texelSize", [1 / (w * pd), 1 / (h * pd)]);
    p.plane(w, h);
    p.pop();
    if (target) target.end();
  }

  return { shader, source, draw };
}
