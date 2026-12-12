// The new passes in a running app: the artwork draw and the print of today's engine, each swapped
// for drumroll's (the artwork passes and the print the phone A/Bs timed), so a phone recording
// times a whole frame with them. phone-record.mjs --passes=new bundles this file and adds it to
// the end of the app's artwork script, ahead of the recorder.
//
// What stays today's, so the recording shows this one change: the scene builder (one placement at
// a time, as the artwork A/B built it), the press's bookkeeping per print, the print landing in
// the press's cache at the press's density, and p5 putting that cache on the canvas. The press
// still keeps its own drums (unused here), so memory use is not what a real build would have.

import { createDrawing, ROW } from "../../packages/drumroll/src/draw/index.js";
import { createEngine } from "../../packages/drumroll/src/index.js";
import { frameBuilder, printConfig } from "../layout-ab/frame.js";

const riso = /** @type {any} */ (globalThis).riso;
/** What ran, for the recorder and for checks: counts since the page loaded. */
const told = { name: "new", artworkDraws: 0, prints: 0 };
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
    }
    // Top row first, as p5's framebuffers hold today's drums.
    drawing.draw(plates, built.frame, { flipY: true });
    told.artworkDraws++;
    // As today's renderer leaves the press: the print reads the cut mark, and the pinned mark once
    // anything is pinned; the drums count as changed.
    press.cutUsed = true;
    if (built.anyPinned) press.pinnedUsed = true;
    for (const d of press.drums) d.touch();
    const pending = art.type.pending;
    art.settled = !pending;
    art.stats = { batches: built.batches, instances: built.frame.instances.length / ROW, drawn: true, pending };
    art.lastKey = pending ? "" : key();
    if (!pending && art.waiting.length) {
      art.type.fontsReady.then(() => {
        for (const ready of art.waiting.splice(0)) ready();
      });
    }
  };

  // The print: the press decides when (its key) and where (its cache), drumroll does it.
  const print = (/** @type {any} */ cache) => {
    if (!plates) return;
    engine.print({
      config: printConfig(press),
      state: press.state,
      runs: [{ drums: press.state.drums, primaries: press.state.P }],
      plates: plates.textures,
      target: { fb: cache.framebuffer, width: cache.width * cache.density, height: cache.height * cache.density },
    });
    told.prints++;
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
