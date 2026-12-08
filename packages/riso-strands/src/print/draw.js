// Helpers for the shader passes: the print, the bakes and the noise texture.

/**
 * Draws a filter shader over a whole target (or the canvas) as a plane, in device pixels.
 * Writes the shader's output with no blending. p5's filter shader multiplies RGB by alpha, so
 * passes that store data use RGB and leave alpha at 1.
 *
 * With `over`, draws over what the target holds instead, only inside the boxes (canvas px, y down;
 * a framebuffer target), blending the premultiplied output by its alpha: where it's 0, what's
 * there stays.
 * @param {any} p
 * @param {any} shader
 * @param {any} [target] A p5.Framebuffer.
 * @param {any} [tex0] What the filter's own input texture is bound to.
 * @param {number[][]} [over] Boxes [x0, y0, x1, y1].
 * @param {{keep?: boolean}} [opts] `keep`: draw over the whole target without clearing it or
 *   blending (what a stencil test lets through is replaced).
 */
export function drawFilter(p, shader, target, tex0, over, opts = {}) {
  const w = target ? target.width : p.width;
  const h = target ? target.height : p.height;
  const pd = target ? target.density : p.pixelDensity();
  if (target) target.begin();
  p.push();
  if (!over && !opts.keep) p.clear();
  p.noStroke();
  p.resetMatrix();
  p.blendMode(over ? p.BLEND : p.REPLACE);
  p.shader(shader);
  if (tex0) shader.setUniform("tex0", tex0);
  shader.setUniform("canvasSize", [w * pd, h * pd]);
  shader.setUniform("texelSize", [1 / (w * pd), 1 / (h * pd)]);
  if (!over) p.plane(w, h);
  else {
    const gl = p.drawingContext;
    p._renderer._applyBlendMode();
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.SCISSOR_TEST);
    for (const [x0, y0, x1, y1] of over) {
      // A framebuffer's rows are stored top first, so its y is the canvas's.
      const bx = Math.max(0, Math.floor(x0 * pd));
      const by = Math.max(0, Math.floor(y0 * pd));
      const bw = Math.min(w * pd, Math.ceil(x1 * pd)) - bx;
      const bh = Math.min(h * pd, Math.ceil(y1 * pd)) - by;
      if (bw <= 0 || bh <= 0) continue;
      gl.scissor(bx, by, bw, bh);
      p.plane(w, h);
    }
    gl.disable(gl.SCISSOR_TEST);
  }
  p.pop();
  if (target) target.end();
}

/**
 * The texture must wrap. A sketch's textureWrap() call resets every texture, so this is
 * re-applied before each print (a cheap check when nothing changed).
 * @param {any} p
 * @param {any} tex A p5.Image or p5.Framebuffer.
 */
export function repeat(p, tex) {
  const t = p._renderer.getTexture(tex);
  if (t.wrapS !== p.REPEAT || t.wrapT !== p.REPEAT) t.setWrapMode(p.REPEAT, p.REPEAT);
}

/**
 * Sizes a framebuffer to the canvas at a given pixel density. p5's autosizing always uses the
 * canvas's density, so framebuffers drawn at less are kept in step here.
 * @param {any} p
 * @param {any} fb A p5.Framebuffer.
 * @param {number} density
 */
export function fit(p, fb, density) {
  if (fb.width === p.width && fb.height === p.height && fb.density === density) return;
  fb.resize(p.width, p.height);
  fb.pixelDensity(density);
}
