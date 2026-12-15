// Runs a test body in a page with drumroll (bundled from src/ as the global `drumroll`) and a
// WebGL2 context of its own.
import { build } from "esbuild";

/** @type {string | null} */
let bundle = null;

/**
 * Runs `body` as an async function of `(d, gl, read)` in the page: `d` is drumroll, `read(tex, w, h,
 * level)` reads a texture's level as bytes, first row first.
 * @param {import("@playwright/test").Page} page
 * @param {string} body
 */
export async function inPage(page, body) {
  if (!bundle) {
    const out = await build({
      entryPoints: [new URL("../../src/index.js", import.meta.url).pathname],
      bundle: true,
      format: "iife",
      globalName: "drumroll",
      write: false,
    });
    bundle = out.outputFiles[0].text;
  }
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ content: bundle });
  return page.evaluate(async (src) => {
    const gl = /** @type {WebGL2RenderingContext} */ (document.createElement("canvas").getContext("webgl2"));
    const read = (
      /** @type {WebGLTexture} */ tex,
      /** @type {number} */ w,
      /** @type {number} */ h,
      level = 0,
    ) => {
      const before = gl.getParameter(gl.FRAMEBUFFER_BINDING);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, level);
      const a = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a);
      gl.bindFramebuffer(gl.FRAMEBUFFER, before);
      gl.deleteFramebuffer(fb);
      return a;
    };
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    return new AsyncFunction("d", "gl", "read", src)(/** @type {any} */ (window).drumroll, gl, read);
  }, body);
}
