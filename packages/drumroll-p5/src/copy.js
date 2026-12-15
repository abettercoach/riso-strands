// The press's copy of its print onto the canvas: one triangle and one texture read a pixel, in
// place of p5's image() (which sets up its whole shader and state for one picture; on a phone's
// 3× canvas that is about 0.4 ms a frame). WebGL is left as it was found, so p5, which remembers
// what it has bound, goes on as before.

const VERT = `#version 300 es
out vec2 v;
void main() {
  vec2 c = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  // A framebuffer's first row is the top of its picture, as p5 shows it.
  v = vec2(c.x, 1.0 - c.y);
  gl_Position = vec4(c * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
uniform sampler2D t;
in vec2 v;
out vec4 o;
void main() { o = texture(t, v); }`;

/**
 * @param {WebGL2RenderingContext} gl
 */
export function createCopy(gl) {
  const shader = (/** @type {number} */ type, /** @type {string} */ src) => {
    const s = /** @type {WebGLShader} */ (gl.createShader(type));
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const vs = shader(gl.VERTEX_SHADER, VERT);
  const fs = shader(gl.FRAGMENT_SHADER, FRAG);
  const program = /** @type {WebGLProgram} */ (gl.createProgram());
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(`riso: the copy onto the canvas didn't link: ${gl.getProgramInfoLog(program)}`);
  const t = gl.getUniformLocation(program, "t");
  const vao = gl.createVertexArray();
  return {
    /**
     * Fills what's bound to draw into (its viewport) with the texture, stretched as the texture's
     * own filter says. Over what's there: no blending, and the depth buffer is neither asked nor
     * written.
     * @param {WebGLTexture} texture
     */
    draw(texture) {
      const wasProgram = gl.getParameter(gl.CURRENT_PROGRAM);
      const wasVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      const wasUnit = gl.getParameter(gl.ACTIVE_TEXTURE);
      const depth = gl.isEnabled(gl.DEPTH_TEST);
      const blend = gl.isEnabled(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      const wasTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
      if (depth) gl.disable(gl.DEPTH_TEST);
      if (blend) gl.disable(gl.BLEND);
      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(t, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, wasTexture);
      gl.activeTexture(wasUnit);
      gl.bindVertexArray(wasVao);
      gl.useProgram(wasProgram);
      if (blend) gl.enable(gl.BLEND);
      if (depth) gl.enable(gl.DEPTH_TEST);
    },
    remove() {
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteVertexArray(vao);
    },
  };
}
