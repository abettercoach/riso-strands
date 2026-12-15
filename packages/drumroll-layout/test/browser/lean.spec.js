// The lean print (the press's `_lean`, drumroll's `lean`): the print it makes is the plain one's,
// byte for byte, at every zoom: where the edges show and where they don't, on the sheet and pinned.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

for (const screens of ["grain", "dot", "line"]) {
  test(`the lean print is the plain print, byte for byte, at every zoom (${screens})`, async ({ page }) => {
    const r = await sketch(
      page,
      `p.resizeCanvas(300, 200);
       const press = riso.createPress(p, { inks: ["black", "blue", "red"], screens: "${screens}", units: "px", seed: 3 });
       const art = riso.artwork(press);
       const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
       // On the sheet: flat ink, tints (their screens show), and soft edges (the ragged edge shows).
       art.place(doc([
         { type: "rect", x: -400, y: -300, w: 1200, h: 900, inks: { 1: 0.35 } },
         { type: "rect", x: 20, y: 20, w: 140, h: 120, corner: 12, inks: { 0: 1 } },
         { type: "ellipse", x: 90, y: 50, w: 150, h: 130, inks: { 2: 0.6 } },
         { type: "ellipse", x: 180, y: 10, w: 90, h: 90, inks: { 0: 0.5, 1: 1 } },
       ]));
       // Pinned to the canvas: the edges show in full here at every zoom.
       art.place(doc([
         { type: "rect", x: 0, y: 0, w: 110, h: 60, corner: 8, inks: { 2: 1 } },
         { type: "ellipse", x: 20, y: 10, w: 60, h: 40, inks: { 0: 0.7 } },
       ]), { x: 180, y: 130, pinned: true });
       press.time = 2;
       const gl = p.drawingContext;
       // How many shaders with the lean factors were made.
       let leanMade = 0;
       const source = gl.shaderSource.bind(gl);
       gl.shaderSource = (sh, src) => { if (src.includes("float won = ")) leanMade++; return source(sh, src); };
       const read = () => {
         const a = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
         gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, a);
         return a;
       };
       const print = (lean) => { press._lean = lean; art.draw(); press.print(); return read(); };
       const out = [];
       let before = null;
       // The wander shows from zoom 0.4 up; the ragged edge has faded out below about 0.125.
       for (const zoom of [3, 1, 0.5, 0.41, 0.39, 0.3, 0.2, 0.12, 0.05]) {
         press.view = { x: 30, y: 20, zoom };
         const a = print(false), b = print(true), c = print(false);
         let differ = 0, control = 0, moved = 0;
         const colours = new Set();
         for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) differ++; if (a[i] !== c[i]) control++; if (before && a[i] !== before[i]) moved++; }
         for (let i = 0; i < a.length; i += 4) colours.add(a[i] * 65536 + a[i + 1] * 256 + a[i + 2]);
         out.push({ zoom, differ, control, moved, colours: colours.size });
         before = a;
       }
       return { out, fromPlates: press.platesCurrent(), leanMade, bytes: gl.drawingBufferWidth * gl.drawingBufferHeight * 4 };`,
    );
    expect(r.fromPlates).toBe(true);
    expect(r.leanMade).toBe(1); // the lean prints were made by the lean shader
    for (const z of r.out) {
      expect(z.control, `zoom ${z.zoom}: the same print twice`).toBe(0);
      expect(z.differ, `zoom ${z.zoom}`).toBe(0);
      expect(z.colours, `zoom ${z.zoom}: a textured print`).toBeGreaterThan(50);
    }
    // The zooms are different prints (the test isn't comparing one picture nine times).
    for (const z of r.out.slice(1)) expect(z.moved, `zoom ${z.zoom}`).toBeGreaterThan(r.bytes / 50);
  });
}
