// The artwork package with masters on the paper (ADR-0014): drawn through the press's drum space,
// its shapes, type and pinned cards print where they print with the single pass.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

test("artwork prints in the same place and tone with masters on the paper", async ({ page }) => {
  const r = await sketch(
    page,
    `const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const read = () => {
       const gl = p.drawingContext;
       const a = new Uint8Array(128 * 64 * 4);
       gl.readPixels(0, 0, 128, 64, gl.RGBA, gl.UNSIGNED_BYTE, a);
       return a;
     };
     const run = (masters) => {
       const press = riso.createPress(p, { inks: ["black", "blue"], units: "px", seed: 3, effects: false });
       for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
       press._masters = masters;
       Object.assign(press.view, { zoom: 1.37, x: 4, y: 2 });
       const art = riso.artwork(press);
       art.place(doc([
         { type: "rect", x: 0, y: 0, w: 60, h: 40, inks: { 1: 0.5 } },
         { type: "ellipse", x: 20, y: 6, w: 30, h: 30, inks: { 0: 1 } },
         { type: "text", x: 2, y: 2, w: 60, h: 20, text: "Wg", size: 14, inks: { 0: 1 } },
       ]));
       art.place(doc([
         { type: "rect", x: 90, y: 30, w: 30, h: 20, inks: { 0: 1 } },
         { type: "rect", x: 95, y: 35, w: 10, h: 10, swatch: "paper", knockout: true },
       ]), { pinned: true });
       for (let i = 0; i < 6; i++) art.draw();
       press.print();
       const a = read();
       art.remove();
       press.remove();
       return a;
     };
     const a = run(false);
     const b = run(true);
     // 8×8 block averages: dot edges are cut finer on the paper, but tone and place match.
     let sum = 0, n = 0, max = 0;
     for (let by = 0; by < 64; by += 8) for (let bx = 0; bx < 128; bx += 8) for (let c = 0; c < 3; c++) {
       let sa = 0, sb = 0;
       for (let y = by; y < by + 8; y++) for (let x = bx; x < bx + 8; x++) { sa += a[(y * 128 + x) * 4 + c]; sb += b[(y * 128 + x) * 4 + c]; }
       const d = Math.abs(sa - sb) / 64;
       sum += d; n++; max = Math.max(max, d);
     }
     let ink = 0;
     for (let i = 0; i < b.length; i += 4) if (b[i] < 150) ink++;
     return { mean: sum / n, max, ink };`,
  );
  expect(r.ink).toBeGreaterThan(1000);
  expect(r.mean).toBeLessThanOrEqual(3);
  expect(r.max).toBeLessThanOrEqual(25);
});
