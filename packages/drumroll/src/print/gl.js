// Small WebGL2 helpers: programs, textures, and saving the state the engine changes, so it can share
// a context with a library that caches GL state (p5), as three.js's resetState and regl do.

/**
 * @param {WebGL2RenderingContext} gl
 * @param {string} vertex
 * @param {string} fragment
 */
export function program(gl, vertex, fragment) {
  const compile = (/** @type {number} */ type, /** @type {string} */ src) => {
    const sh = /** @type {WebGLShader} */ (gl.createShader(type));
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      const lines = src.split("\n").map((l, k) => `${k + 1}: ${l}`);
      throw new Error(`drumroll: shader didn't compile: ${log}\n${lines.join("\n")}`);
    }
    return sh;
  };
  const prog = /** @type {WebGLProgram} */ (gl.createProgram());
  const vs = compile(gl.VERTEX_SHADER, vertex);
  const fs = compile(gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
    throw new Error(`drumroll: program didn't link: ${gl.getProgramInfoLog(prog)}`);
  /** @type {Map<string, WebGLUniformLocation | null>} */
  const locations = new Map();
  /** @param {string} name */
  const loc = (name) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(prog, name));
    return locations.get(name) ?? null;
  };
  return { program: prog, loc };
}

/**
 * A 2D texture from data (or empty).
 * @param {WebGL2RenderingContext} gl
 * @param {{width: number, height: number, internal: number, format: number, type: number,
 *   data?: ArrayBufferView | null, filter?: number, wrap?: number}} o
 */
export function texture2D(gl, o) {
  const t = /** @type {WebGLTexture} */ (gl.createTexture());
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, o.internal, o.width, o.height, 0, o.format, o.type, o.data ?? null);
  const f = o.filter ?? gl.LINEAR;
  const w = o.wrap ?? gl.CLAMP_TO_EDGE;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, w);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, w);
  return t;
}

/**
 * A render target: an RGBA8 texture and its framebuffer.
 * @param {WebGL2RenderingContext} gl
 * @param {number} width
 * @param {number} height
 * @param {{filter?: number, wrap?: number}} [o]
 */
export function target(gl, width, height, o = {}) {
  const tex = texture2D(gl, {
    width,
    height,
    internal: gl.RGBA8,
    format: gl.RGBA,
    type: gl.UNSIGNED_BYTE,
    ...o,
  });
  const fb = /** @type {WebGLFramebuffer} */ (gl.createFramebuffer());
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  return { tex, fb, width, height };
}

/** Texture units the engine may bind. */
const UNITS = 16;

/**
 * Runs `fn` and puts back the GL state it may change: program, framebuffers, viewport, vertex
 * array, textures on every unit, the uniform buffer, blend/depth/stencil/scissor/cull, colour mask
 * and unpack settings.
 * @template T
 * @param {WebGL2RenderingContext} gl
 * @param {() => T} fn
 * @param {number} [unitsUsed] Texture units `fn` binds, from 0 (default all 16); the active unit
 *   is kept too, since making a texture binds it there.
 * @returns {T}
 */
export function preserving(gl, fn, unitsUsed = UNITS) {
  const active = gl.getParameter(gl.ACTIVE_TEXTURE);
  const list = [...Array(Math.min(unitsUsed, UNITS)).keys()];
  if (!list.includes(active - gl.TEXTURE0)) list.push(active - gl.TEXTURE0);
  /** @type {[WebGLTexture | null, WebGLTexture | null, WebGLSampler | null][]} */
  const units = [];
  for (const u of list) {
    gl.activeTexture(gl.TEXTURE0 + u);
    units.push([
      gl.getParameter(gl.TEXTURE_BINDING_2D),
      gl.getParameter(gl.TEXTURE_BINDING_3D),
      gl.getParameter(gl.SAMPLER_BINDING),
    ]);
  }
  gl.activeTexture(active);
  const saved = {
    program: gl.getParameter(gl.CURRENT_PROGRAM),
    draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
    read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
    viewport: gl.getParameter(gl.VIEWPORT),
    vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    array: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    ubo: gl.getParameter(gl.UNIFORM_BUFFER_BINDING),
    ubo0: gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, 0),
    ubo1: gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, 1),
    blend: gl.isEnabled(gl.BLEND),
    depth: gl.isEnabled(gl.DEPTH_TEST),
    stencil: gl.isEnabled(gl.STENCIL_TEST),
    scissor: gl.isEnabled(gl.SCISSOR_TEST),
    cull: gl.isEnabled(gl.CULL_FACE),
    mask: gl.getParameter(gl.COLOR_WRITEMASK),
    align: gl.getParameter(gl.UNPACK_ALIGNMENT),
    flip: gl.getParameter(gl.UNPACK_FLIP_Y_WEBGL),
    premul: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL),
  };
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  try {
    return fn();
  } finally {
    gl.useProgram(saved.program);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, saved.draw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, saved.read);
    gl.viewport(saved.viewport[0], saved.viewport[1], saved.viewport[2], saved.viewport[3]);
    gl.bindVertexArray(saved.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, saved.array);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, saved.ubo0);
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 1, saved.ubo1);
    gl.bindBuffer(gl.UNIFORM_BUFFER, saved.ubo);
    const on = (/** @type {number} */ cap, /** @type {boolean} */ v) =>
      v ? gl.enable(cap) : gl.disable(cap);
    on(gl.BLEND, saved.blend);
    on(gl.DEPTH_TEST, saved.depth);
    on(gl.STENCIL_TEST, saved.stencil);
    on(gl.SCISSOR_TEST, saved.scissor);
    on(gl.CULL_FACE, saved.cull);
    gl.colorMask(saved.mask[0], saved.mask[1], saved.mask[2], saved.mask[3]);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, saved.align);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, saved.flip);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, saved.premul);
    list.forEach((u, k) => {
      gl.activeTexture(gl.TEXTURE0 + u);
      gl.bindTexture(gl.TEXTURE_2D, units[k][0]);
      gl.bindTexture(gl.TEXTURE_3D, units[k][1]);
      gl.bindSampler(u, units[k][2]);
    });
    gl.activeTexture(active);
  }
}

/**
 * A program built without waiting on it: compiled and linked when start() is called (in idle time,
 * by whoever calls it); where the GPU compiles on its own thread (KHR_parallel_shader_compile)
 * ready() turns true once it has, else at once. finish() then checks it and gives the program.
 * @param {WebGL2RenderingContext} gl
 * @param {string} vertex
 * @param {string} fragment
 */
export function programLater(gl, vertex, fragment) {
  const ext = gl.getExtension("KHR_parallel_shader_compile");
  /** @type {WebGLProgram | null} */
  let prog = null;
  return {
    start() {
      if (prog) return;
      prog = /** @type {WebGLProgram} */ (gl.createProgram());
      for (const [type, src] of /** @type {[number, string][]} */ ([
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, fragment],
      ])) {
        const sh = /** @type {WebGLShader} */ (gl.createShader(type));
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        gl.attachShader(prog, sh);
        gl.deleteShader(sh);
      }
      gl.linkProgram(prog);
    },
    ready() {
      return !!prog && (!ext || !!gl.getProgramParameter(prog, ext.COMPLETION_STATUS_KHR));
    },
    finish() {
      const p = /** @type {WebGLProgram} */ (prog);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(p);
        gl.deleteProgram(p);
        // The same as program() reports, with the shaders' own logs.
        program(gl, vertex, fragment);
        throw new Error(`drumroll: program didn't link: ${log}`);
      }
      /** @type {Map<string, WebGLUniformLocation | null>} */
      const locations = new Map();
      /** @param {string} name */
      const loc = (name) => {
        if (!locations.has(name)) locations.set(name, gl.getUniformLocation(p, name));
        return locations.get(name) ?? null;
      };
      return { program: p, loc };
    },
  };
}
