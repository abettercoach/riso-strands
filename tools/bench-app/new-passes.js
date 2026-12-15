// The new passes in a running app: the artwork draw and the print of today's engine, each swapped
// for drumroll's (the artwork passes and the print the phone A/Bs timed), so a phone recording
// times a whole frame with them. phone-record.mjs --passes=new bundles this file and adds it to
// the end of the app's artwork script, ahead of the recorder.
//
// What stays today's, so the recording shows this one change: the scene builder (one placement at
// a time, as the artwork A/B built it), the press's bookkeeping per print, the print landing in
// the press's cache at the press's density, and p5 putting that cache on the canvas. The press
// still keeps its own drums (unused here), so memory use is not what a real build would have.
//
// With ?skip=half on the page, each frame that redraws the artwork runs or skips the artwork
// passes, and runs or skips the print, at random (half the time each), so one recording holds
// frames with and without each pass, side by side: what a pass costs in place is the difference.
// The scene is still built and the copy to the canvas still happens; a skipped pass is made up on
// the next frame, so the picture lags a frame or two and catches up when things stop.
//
// With ?bake=off, the print bakes nothing: the fields that don't boil are read from the noise
// texture on every print, as the ones that boil are, instead of from textures baked around the view.

import { createDrawing, ROW } from "../../packages/drumroll/src/draw/index.js";
import { createEngine } from "../../packages/drumroll/src/index.js";
import { frameBuilder, printConfig } from "../layout-ab/frame.js";

const riso = /** @type {any} */ (globalThis).riso;
/**
 * What ran, for the recorder and for checks: counts since the page loaded, and `ran` for the
 * frame at hand (1 the artwork passes, 2 the print; the recorder reads and clears it). `bakes` and
 * `compiles` are the print's own counters: times it baked its still textures, shaders compiled.
 */
const told = {
  name: "new",
  half: new URLSearchParams(location.search).get("skip") === "half",
  bake: new URLSearchParams(location.search).get("bake") !== "off",
  artworkDraws: 0,
  prints: 0,
  ran: 0,
  bakes: 0,
  compiles: 0,
};
/** @type {any} */ (globalThis).__newPasses = told;

/** @param {any} art */
function swap(art) {
  const press = art.press;
  const p = art.p;
  const gl = /** @type {WebGL2RenderingContext} */ (p.drawingContext);
  const drawing = createDrawing(gl);
  const engine = createEngine(gl);
  const build = frameBuilder(art);
  /** @type {ReturnType<typeof drawing.plates> | null} */
  let plates = null;
  /** The plates hold a drawn frame, and the cache a print: only then can a pass be skipped. */
  let drawn = false;
  let printed = false;
  /** The artwork was asked to redraw since the last print. */
  let redrawn = false;

  const key = () => {
    const v = press.view;
    return JSON.stringify([
      art.version,
      art.type.version,
      v.x,
      v.y,
      v.zoom,
      p.width,
      p.height,
      press.drumDensity(),
      art.darkest(),
      press.drums.map((/** @type {any} */ d) => d.version),
      art.inkSpread,
    ]);
  };

  // The artwork's draw() as artwork.js has it, with the frame and drumroll's passes in place of
  // the scene and the renderer.
  art.draw = () => {
    if (key() === art.lastKey) {
      art.stats.drawn = false;
      return;
    }
    const built = build();
    const dd = press.drumDensity();
    const w = Math.round(p.width * dd);
    const h = Math.round(p.height * dd);
    if (!plates || plates.width !== w || plates.height !== h || plates.inks !== press.drums.length) {
      plates?.remove();
      plates = drawing.plates(press.drums.length, w, h);
      drawn = false;
    }
    const skip = told.half && drawn && Math.random() < 0.5;
    redrawn = true;
    if (!skip) {
      // Top row first, as p5's framebuffers hold today's drums.
      drawing.draw(plates, built.frame, { flipY: true });
      drawn = true;
      told.artworkDraws++;
      told.ran |= 1;
    }
    // As today's renderer leaves the press: the print reads the cut mark, and the pinned mark once
    // anything is pinned; the drums count as changed.
    press.cutUsed = true;
    if (built.anyPinned) press.pinnedUsed = true;
    for (const d of press.drums) d.touch();
    const pending = art.type.pending;
    art.settled = !pending;
    art.stats = { batches: built.batches, instances: built.frame.instances.length / ROW, drawn: true, pending };
    // Skipped: drawn on the next frame.
    art.lastKey = pending || skip ? "" : key();
    if (!pending && art.waiting.length) {
      art.type.fontsReady.then(() => {
        for (const ready of art.waiting.splice(0)) ready();
      });
    }
  };

  // The print: the press decides when (its key) and where (its cache), drumroll does it.
  const print = (/** @type {any} */ cache) => {
    if (!plates) return;
    const skip = told.half && redrawn && printed && Math.random() < 0.5;
    redrawn = false;
    if (skip) {
      // Printed on the next frame.
      press.lastKey = "";
      return;
    }
    const config = printConfig(press);
    engine.print({
      config: told.bake ? config : { ...config, boiling: ["edges", "sheet"] },
      state: press.state,
      runs: [{ drums: press.state.drums, primaries: press.state.P }],
      plates: plates.textures,
      target: { fb: cache.framebuffer, width: cache.width * cache.density, height: cache.height * cache.density },
    });
    printed = true;
    told.prints++;
    told.ran |= 2;
    told.bakes = engine.stats.bakes;
    told.compiles = engine.stats.compiles;
  };
  const ensure = press.ensurePrinter.bind(press);
  press.ensurePrinter = (/** @type {any[]} */ ...args) => {
    ensure(...args);
    press.printer.draw = print;
  };
  if (press.printer) press.printer.draw = print;
}

const make = riso.artwork;
riso.artwork = Object.assign((/** @type {any[]} */ ...args) => {
  const art = make(...args);
  swap(art);
  return art;
}, make);
