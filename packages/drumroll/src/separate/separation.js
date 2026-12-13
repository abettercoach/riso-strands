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
 * @param {WebGL2RenderingContext} gl
 */
export function createSeparation(gl) {
  /** By style and plates. @type {Map<string, ReturnType<typeof program>>} */
  const programs = new Map();
  /** @type {{vao: WebGLVertexArrayObject, fb: WebGLFramebuffer, source: WebGLTexture, sampler: WebGLSampler} | null} */
  let own = null;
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
   * when its pixels change.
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
    const [w, h] = tex
      ? [s.width, s.height]
      : "videoWidth" in s
        ? [s.videoWidth, s.videoHeight]
        : "naturalWidth" in s
          ? [s.naturalWidth, s.naturalHeight]
          : "displayWidth" in s
            ? [s.displayWidth, s.displayHeight]
            : [s.width, s.height];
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
    keepingMore(() => preserving(gl, () => run(source, tex, w, h, flipY, settings, inkCount), 1));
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
      : packed;
    const [format, fmt] = one ? [gl.R8, gl.RED] : [gl.RGBA8, gl.RGBA];
    if (!own) {
      const sampler = /** @type {WebGLSampler} */ (gl.createSampler());
      // Read texel by texel, and only the first level: a texture given with mipmaps it hasn't
      // made is still complete for this pass.
      gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      own = {
        vao: /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray()),
        fb: /** @type {WebGLFramebuffer} */ (gl.createFramebuffer()),
        source: /** @type {WebGLTexture} */ (gl.createTexture()),
        sampler,
      };
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, own.fb);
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
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, t, 0);
        textures.push(t);
      }
      for (let k = layout.plates; k < 2; k++)
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, gl.TEXTURE_2D, null, 0);
      width = w;
      height = h;
      internal = format;
      const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`drumroll: separation incomplete (${status})`);
    }
    inks = layout.ink;

    // The picture, on unit 0.
    gl.bindSampler(0, own.sampler);
    if (tex) gl.bindTexture(gl.TEXTURE_2D, /** @type {any} */ (source).texture);
    else {
      gl.bindTexture(gl.TEXTURE_2D, own.source);
      // preserving() has turned off FLIP_Y and PREMULTIPLY_ALPHA; keepingMore() these.
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        /** @type {TexImageSource} */ (source),
      );
    }

    gl.drawBuffers(textures.map((_, k) => gl.COLOR_ATTACHMENT0 + k));
    gl.viewport(0, 0, w, h);
    for (const cap of [gl.BLEND, gl.DEPTH_TEST, gl.STENCIL_TEST, gl.SCISSOR_TEST, gl.CULL_FACE, gl.DITHER])
      gl.disable(cap);
    gl.disable(gl.RASTERIZER_DISCARD);
    gl.colorMask(true, true, true, true);
    const key = `${s.style}|${layout.plates}`;
    let p = programs.get(key);
    if (!p) {
      p = program(gl, SEPARATION_VERTEX, separationFragment(s.style, layout.plates));
      programs.set(key, p);
    }
    gl.useProgram(p.program);
    gl.uniform1i(p.loc("uSource"), 0);
    gl.uniform4f(p.loc("uTone"), s.brightness, s.contrast, +s.invert, s.density);
    gl.uniform1i(p.loc("uFlipY"), +flipY);
    const pick = new Float32Array(layout.plates * 4);
    const at = /** @type {{plate: number, comp: string}} */ (layout.ink[s.inks[0]]);
    pick[at.plate * 4 + "rgba".indexOf(at.comp)] = 1;
    gl.uniform4fv(p.loc("uPick[0]"), pick);
    gl.bindVertexArray(own.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindSampler(0, null);
    // The picture's upload is let go (a still is uploaded again only when its settings change):
    // what stays on the GPU is the separation.
    if (!tex) {
      gl.bindTexture(gl.TEXTURE_2D, own.source);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    for (const t of textures) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
  }

  /** Beyond what preserving() keeps: the state this pass changes that the engine's passes don't. */
  function keepingMore(/** @type {() => void} */ fn) {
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

  function dispose() {
    for (const t of textures) gl.deleteTexture(t);
    for (const p of programs.values()) gl.deleteProgram(p.program);
    if (own) {
      gl.deleteVertexArray(own.vao);
      gl.deleteFramebuffer(own.fb);
      gl.deleteTexture(own.source);
      gl.deleteSampler(own.sampler);
    }
    programs.clear();
    own = null;
    textures = [];
    width = height = 0;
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
