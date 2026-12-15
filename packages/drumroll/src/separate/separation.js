// A picture's separation on the GPU: the picture into textures of ink amounts, with mipmaps,
// remade only when the picture or the settings change (docs/decisions/NNNN-images.md, decided:
// "separated when its pixels or its settings change, not in every frame").
//
// A style that puts down one ink ("ink") makes one R8 texture, that ink's amount in red: a
// quarter of the memory of RGBA8, and of what each read in the frame moves. Styles of several
// inks (to come) pack them as the print's packed plates do (plateLayout({ inks }) in
// print/shader.js, no cuts): ink i in RGBA8 texture i >> 2, channel "rgba"[i & 3]; 5 or 6 inks
// take a second texture. (The artwork passes' plates are one texture per ink instead, the ink in
// red, because each ink there has its own blend; a separation has no blending and is read whole.)
//
// What every separation on a context needs (its programs, a framebuffer, a vertex array, a
// sampler and a texture for uploads) is made once per context and shared; a separation owns only
// its textures of ink amounts. Several separations of one picture can share its upload: upload it
// once (uploadPicture) and give each the texture.
//
// Orientation and alpha: a picture is uploaded with UNPACK_FLIP_Y_WEBGL and
// UNPACK_PREMULTIPLY_ALPHA_WEBGL off, so the source's first row (and the separation's) is the
// picture's top, and its alpha is straight. A browser keeps a canvas premultiplied, so a canvas's
// straight values are worked back from that (rounded where alpha is low); an ImageBitmap made with
// premultiplyAlpha: "none" arrives exactly. A texture given as the source is read as it is: its
// first row is the top unless `flipY` says it's a GL render (bottom row first).

import { preserving, program } from "../print/gl.js";
import { plateLayout } from "../print/shader.js";
import { SEPARATION_VERTEX, separationFragment } from "./glsl.js";
import { settingsKey, settled } from "./settings.js";

/**
 * A picture to separate: anything WebGL uploads (an ImageBitmap, a canvas, a video, an image,
 * ImageData), or a texture already on this context.
 * @typedef {TexImageSource | {texture: WebGLTexture, width: number, height: number, flipY?: boolean}} SeparationSource
 */

/**
 * What the separations on one context share.
 * @typedef {object} Shared
 * @property {Map<string, ReturnType<typeof program>>} programs By style and plates.
 * @property {WebGLVertexArrayObject} vao
 * @property {WebGLFramebuffer} fb
 * @property {WebGLTexture} source For pictures given as something to upload.
 * @property {WebGLSampler} sampler
 * @property {number} users Separations that have run and aren't disposed.
 */

/** @type {WeakMap<WebGL2RenderingContext, Shared>} */
const shared = new WeakMap();

/** @param {WebGL2RenderingContext} gl */
function sharedOf(gl) {
  let s = shared.get(gl);
  // Objects from before a context was lost are dead: made again.
  if (s && !gl.isSampler(s.sampler)) {
    shared.delete(gl);
    s = undefined;
  }
  if (!s) {
    const sampler = /** @type {WebGLSampler} */ (gl.createSampler());
    // Read texel by texel, and only the first level: a texture given with mipmaps it hasn't
    // made is still complete for this pass.
    gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    s = {
      programs: new Map(),
      vao: /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray()),
      fb: /** @type {WebGLFramebuffer} */ (gl.createFramebuffer()),
      source: /** @type {WebGLTexture} */ (gl.createTexture()),
      sampler,
      users: 0,
    };
    shared.set(gl, s);
  }
  return s;
}

/** @param {WebGL2RenderingContext} gl @param {Shared} s */
function release(gl, s) {
  if (--s.users > 0 || shared.get(gl) !== s) return;
  for (const p of s.programs.values()) gl.deleteProgram(p.program);
  gl.deleteVertexArray(s.vao);
  gl.deleteFramebuffer(s.fb);
  gl.deleteTexture(s.source);
  gl.deleteSampler(s.sampler);
  shared.delete(gl);
}

/** The size of something to upload. @param {any} s @returns {[number, number]} */
function sizeOf(s) {
  return "videoWidth" in s
    ? [s.videoWidth, s.videoHeight]
    : "naturalWidth" in s
      ? [s.naturalWidth, s.naturalHeight]
      : "displayWidth" in s
        ? [s.displayWidth, s.displayHeight]
        : [s.width, s.height];
}

/**
 * Beyond what preserving() keeps: the state a separation changes that the engine's passes don't.
 * @param {WebGL2RenderingContext} gl @param {() => void} fn
 */
function keepingMore(gl, fn) {
  const kept = {
    dither: gl.isEnabled(gl.DITHER),
    discard: gl.isEnabled(gl.RASTERIZER_DISCARD),
    unpack: gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING),
    rowLength: gl.getParameter(gl.UNPACK_ROW_LENGTH),
    skipRows: gl.getParameter(gl.UNPACK_SKIP_ROWS),
    skipPixels: gl.getParameter(gl.UNPACK_SKIP_PIXELS),
  };
  try {
    fn();
  } finally {
    if (kept.dither) gl.enable(gl.DITHER);
    else gl.disable(gl.DITHER);
    if (kept.discard) gl.enable(gl.RASTERIZER_DISCARD);
    else gl.disable(gl.RASTERIZER_DISCARD);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, kept.unpack);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, kept.rowLength);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, kept.skipRows);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, kept.skipPixels);
  }
}

/**
 * Uploads `source` into the bound TEXTURE_2D as RGBA8, straight, top row first. (Inside
 * preserving() and keepingMore().)
 * @param {WebGL2RenderingContext} gl @param {TexImageSource} source
 */
function upload(gl, source) {
  // preserving() has turned off FLIP_Y and PREMULTIPLY_ALPHA; keepingMore() these.
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
  gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
  gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
}

/**
 * A picture uploaded once, to give several separations as their source: a texture of its own
 * (RGBA8, straight, top row first, no mipmaps), which the caller deletes when done.
 * @param {WebGL2RenderingContext} gl
 * @param {TexImageSource} source
 * @returns {{texture: WebGLTexture, width: number, height: number}}
 */
export function uploadPicture(gl, source) {
  const [width, height] = sizeOf(source);
  const texture = /** @type {WebGLTexture} */ (gl.createTexture());
  keepingMore(gl, () =>
    preserving(
      gl,
      () => {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        upload(gl, source);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      },
      1,
    ),
  );
  return { texture, width, height };
}

/**
 * The uniforms of a style of several inks (glsl.js manyInks()): amounts by ink, laid out as vec4s
 * by plate (ink i at plate i >> 2, channel i & 3).
 * @param {WebGL2RenderingContext} gl @param {ReturnType<typeof program>} p @param {any} s settled()
 * @param {number} plates
 * @param {number} inkCount
 */
function manyUniforms(gl, p, s, plates, inkCount) {
  /** Amounts by ink, as `plates` vec4s. @param {number[]} v */
  const packed = (v) => {
    const out = new Float32Array(plates * 4);
    for (let i = 0; i < inkCount; i++) out[i] = v[i];
    return out;
  };
  gl.uniform4f(p.loc("uTone"), s.brightness, s.contrast, +s.invert, 0);
  gl.uniform4fv(p.loc("uDensity[0]"), packed(s.density));
  const zero = new Array(inkCount).fill(0);
  if (s.style === "posterize") {
    gl.uniform1i(p.loc("uBands"), s.bands.length);
    const edges = new Int32Array(8);
    const band = new Float32Array(8 * plates * 4);
    s.bands.forEach((/** @type {any} */ b, /** @type {number} */ i) => {
      edges[i] = s.edges[i];
      band.set(packed(b.amounts), i * plates * 4);
    });
    gl.uniform1iv(p.loc("uEdge[0]"), edges);
    gl.uniform4fv(p.loc("uBand[0]"), band);
  } else {
    gl.uniform1i(p.loc("uBlack"), s.channels.k ? 1 : 0);
    const chan = new Float32Array(4 * plates * 4);
    ["c", "m", "y", "k"].forEach((k, i) => {
      const v = (s.channels[k] ?? zero).map((/** @type {number} */ a) => a * s.strength[k]);
      chan.set(packed(v), i * plates * 4);
    });
    gl.uniform4fv(p.loc("uChan[0]"), chan);
  }
}

/**
 * @param {WebGL2RenderingContext} gl
 */
export function createSeparation(gl) {
  /** The context's shared things, once this has run. @type {Shared | null} */
  let joined = null;
  /** @type {WebGLTexture[]} */
  let textures = [];
  let width = 0;
  let height = 0;
  /** Per ink, where its amount is; null for an ink the style leaves at 0. @type {({plate: number, comp: string} | null)[]} */
  let inks = [];
  let internal = 0;
  /** What the textures were made from. @type {{from: unknown, version: unknown, key: string, flipY: boolean, w: number, h: number} | null} */
  let made = null;

  /**
   * Separates `source` with `settings`, unless that's what the textures already hold: the same
   * source object (or texture), the same `version`, and the same settings. A canvas or video that
   * changes in place is the same object: pass a new `version` (a frame count, the video's time)
   * when its pixels change. If it fails (the context lost, a framebuffer the driver refuses) it
   * throws, and the separation holds nothing: no texture, until a later update succeeds.
   * @param {SeparationSource} source
   * @param {import("./settings.js").SeparationSettings} settings
   * @param {{inks?: number, version?: unknown}} [options] `inks`: how many inks the press has
   *   (default: enough for the settings' inks).
   * @returns {boolean} Whether it ran. False too for a picture with no pixels yet (a video still
   *   loading); it runs on a later call.
   */
  function update(source, settings, options = {}) {
    const inkCount = options.inks ?? Math.max(1, ...(settings?.inks ?? []).map((i) => i + 1));
    const key = settingsKey(settings, inkCount);
    const tex = "texture" in source;
    const s = /** @type {any} */ (source);
    const [w, h] = tex ? [s.width, s.height] : sizeOf(s);
    if (!(w > 0 && h > 0)) return false;
    const from = tex ? s.texture : source;
    const flipY = tex && !!s.flipY;
    if (
      made &&
      made.from === from &&
      made.version === options.version &&
      made.key === key &&
      made.flipY === flipY &&
      made.w === w &&
      made.h === h
    )
      return false;
    const old = textures;
    try {
      keepingMore(gl, () => preserving(gl, () => run(source, tex, w, h, flipY, settings, inkCount), 1));
    } catch (e) {
      for (const t of new Set([...old, ...textures])) gl.deleteTexture(t);
      textures = [];
      width = height = internal = 0;
      inks = [];
      made = null;
      throw e;
    }
    // Textures replaced are deleted once the caller's bindings are back: binding a deleted texture
    // is an error, and deleting a bound one unbinds it.
    for (const t of old) if (!textures.includes(t)) gl.deleteTexture(t);
    made = { from, version: options.version, key, flipY, w, h };
    return true;
  }

  /**
   * @param {SeparationSource} source @param {boolean} tex @param {number} w @param {number} h
   * @param {boolean} flipY @param {import("./settings.js").SeparationSettings} settings
   * @param {number} inkCount
   */
  function run(source, tex, w, h, flipY, settings, inkCount) {
    const s = settled(settings, inkCount);
    const one = s.style === "ink";
    const packed = plateLayout({ inks: inkCount, screens: [] });
    /** @type {{plates: number, ink: ({plate: number, comp: string} | null)[]}} */
    const layout = one
      ? { plates: 1, ink: packed.ink.map((_, i) => (i === s.inks[0] ? { plate: 0, comp: "r" } : null)) }
      : { plates: packed.plates, ink: packed.ink.map((x, i) => (s.inks.includes(i) ? x : null)) };
    const [format, fmt] = one ? [gl.R8, gl.RED] : [gl.RGBA8, gl.RGBA];
    const sh = sharedOf(gl);
    if (joined !== sh) {
      // (A context lost and restored: what was joined is gone with it.)
      joined = sh;
      sh.users++;
      textures = textures.filter((t) => gl.isTexture(t));
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, sh.fb);
    if (w !== width || h !== height || layout.plates !== textures.length || format !== internal) {
      textures = [];
      for (let k = 0; k < layout.plates; k++) {
        const t = /** @type {WebGLTexture} */ (gl.createTexture());
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, fmt, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        textures.push(t);
      }
      width = w;
      height = h;
      internal = format;
    }
    // The framebuffer is shared: this separation's textures go on it for this run.
    for (let k = 0; k < 2; k++)
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0 + k,
        gl.TEXTURE_2D,
        textures[k] ?? null,
        0,
      );
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`drumroll: separation incomplete (${status})`);
    inks = layout.ink;

    // The picture, on unit 0.
    gl.bindSampler(0, sh.sampler);
    if (tex) gl.bindTexture(gl.TEXTURE_2D, /** @type {any} */ (source).texture);
    else {
      gl.bindTexture(gl.TEXTURE_2D, sh.source);
      upload(gl, /** @type {TexImageSource} */ (source));
    }

    gl.drawBuffers(textures.map((_, k) => gl.COLOR_ATTACHMENT0 + k));
    gl.viewport(0, 0, w, h);
    for (const cap of [gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE, gl.DITHER])
      gl.disable(cap);
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.colorMask(true, true, true, true);
    const key = `${s.style}|${layout.plates}`;
    let p = sh.programs.get(key);
    if (!p) {
      p = program(gl, SEPARATION_VERTEX, separationFragment(s.style, layout.plates));
      sh.programs.set(key, p);
    }
    gl.useProgram(p.program);
    gl.uniform1i(p.loc("uSource"), 0);
    gl.uniform1i(p.loc("uFlipY"), +flipY);
    if (s.style === "ink") {
      gl.uniform4f(p.loc("uTone"), s.brightness, s.contrast, +s.invert, s.density);
      const pick = new Float32Array(layout.plates * 4);
      const at = /** @type {{plate: number, comp: string}} */ (layout.ink[/** @type {number} */ (s.inks[0])]);
      pick[at.plate * 4 + "rgba".indexOf(at.comp)] = 1;
      gl.uniform4fv(p.loc("uPick[0]"), pick);
    } else manyUniforms(gl, p, /** @type {any} */ (s), layout.plates, inkCount);
    gl.bindVertexArray(sh.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindSampler(0, null);
    // The picture's upload is let go (a still is uploaded again only when its settings change):
    // what stays on the GPU is the separation.
    if (!tex) {
      gl.bindTexture(gl.TEXTURE_2D, sh.source);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    // Off the shared framebuffer, so it holds no texture of a separation that may be deleted.
    for (let k = 0; k < 2; k++)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, null, 0);
    for (const t of textures) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
  }

  function dispose() {
    for (const t of textures) gl.deleteTexture(t);
    if (joined) release(gl, joined);
    joined = null;
    textures = [];
    width = height = internal = 0;
    inks = [];
    made = null;
  }

  return {
    update,
    dispose,
    /** The first texture of ink amounts, or null before the first update. */
    get texture() {
      return textures[0] ?? null;
    },
    /** Every texture of ink amounts: one R8 for a style of one ink; else RGBA8, one for up to 4
     * inks, two for 5 or 6. */
    get textures() {
      return textures.slice();
    },
    /** Where each ink's amount is: its texture and channel; null for an ink the style leaves at 0. */
    get inks() {
      return inks.slice();
    },
    get width() {
      return width;
    },
    get height() {
      return height;
    },
  };
}
