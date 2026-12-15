// Builds the print shader for one configuration and draws it onto the canvas or a framebuffer.
// It draws a plane rather than calling filter(), which copies the canvas twice (ADR-0003).
// The press owns a printer and fills `state` from its live properties.

import { bakeRegion, bakeTransform, place } from "drumroll";
import { drawFilter, repeat } from "./draw.js";
import { bakeSources, printSource } from "./source.js";

/** @typedef {import("drumroll").DrumState & {framebuffer?: any, marks?: any}} DrumState */
/**
 * @typedef {import("drumroll").PrintState & {drums: DrumState[], noise?: any, blue?: any,
 *   elliptical?: any, bayer?: any, bake?: any[]}} PrintState
 */

export { MIN_CELL, place, screenPhase, WOBBLE_SHOWN, wobbleShown } from "drumroll";

/**
 * @param {any} p The p5 instance (WEBGL canvas).
 * @param {import("./source.js").PrintConfig} config
 * @param {PrintState} state Read live by the shader's uniforms.
 */
export function createPrinter(p, config, state) {
  const source = printSource(config);
  const shader = p.buildFilterShader(source, { p, state });
  const bakeShaders = bakeSources(config).map((src) => p.buildFilterShader(src, { p, state }));
  // Still fields are baked in sheet space, at a power-of-two scale at or below the zoom, over the
  // view plus a margin; panning within the margin or zooming within a step reads the same bake.
  const bakes = bakeShaders.map(() =>
    p.createFramebuffer({ width: 1, height: 1, density: 1, antialias: false, depth: false }),
  );
  /** @type {import("drumroll").BakeRegion | null} */
  let baked = null;

  /**
   * Draws the print into a framebuffer at its density, or onto the canvas.
   * @param {any} [target]
   */
  function draw(target) {
    if (state.noise) repeat(p, state.noise);
    const pd = target ? target.density : p.pixelDensity();
    const size = [(target ? target.width : p.width) * pd, (target ? target.height : p.height) * pd];
    place(state, config, size);
    if (bakes.length > 0) bake(size);
    // A filter shader expects tex0; ours reads only the drums.
    drawFilter(p, shader, target, state.drums[0].framebuffer);
  }

  /** Bakes the still fields again when the view leaves the baked area or crosses a zoom step. */
  function bake(/** @type {number[]} */ size) {
    // The baked fields are texture: anchored where the texture is (display.texture).
    const at = { ...state, view: state.textureView ?? state.view };
    const region = bakeRegion(at, size, baked);
    if (region !== baked) {
      state.bakeAt = { tu: region.tu, pu: region.pu };
      for (let k = 0; k < bakes.length; k++) {
        if (bakes[k].width !== region.w || bakes[k].height !== region.h) bakes[k].resize(region.w, region.h);
        drawFilter(p, bakeShaders[k], bakes[k], state.drums[0].framebuffer);
      }
      baked = region;
    }
    state.bake = bakes;
    state.bakeAt = { ...state.bakeAt, ...bakeTransform(at, region) };
  }

  /** Frees the bake framebuffers. */
  function remove() {
    for (const b of bakes) b.remove();
  }

  return { shader, source, draw, remove };
}
