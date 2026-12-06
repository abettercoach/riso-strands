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
       press.boil.rate = 0;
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

test("panning inside the region draws nothing again and makes no new masters; the print still pans", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const read = () => {
       const gl = p.drawingContext;
       const a = new Uint8Array(128 * 64 * 4);
       gl.readPixels(0, 0, 128, 64, gl.RGBA, gl.UNSIGNED_BYTE, a);
       return a;
     };
     const press = riso.createPress(p, { inks: ["black", "blue"], units: "px", seed: 3, effects: false });
     press.boil.rate = 0;
     for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
     press._masters = true;
     const art = riso.artwork(press);
     art.place(doc([
       { type: "rect", x: 0, y: 0, w: 60, h: 40, inks: { 1: 0.5 } },
       { type: "ellipse", x: 20, y: 6, w: 30, h: 30, inks: { 0: 1 } },
       { type: "text", x: 2, y: 2, w: 60, h: 20, text: "Wg", size: 14, inks: { 0: 1 } },
     ]));
     const frame = (x) => {
       press.view.x = x;
       let drawn = false;
       for (let i = 0; i < 6; i++) {
         art.draw();
         drawn ||= art.stats.drawn;
       }
       press.print();
       return { drawn, renders: press.state.renders, px: read() };
     };
     const a = frame(0);
     const b = frame(3);
     // The print moved 3 px left: compare a's pixel at x + 3 with b's at x.
     let off = 0;
     for (let y = 0; y < 64; y++) for (let x = 0; x < 125; x++) {
       let m = 0;
       for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(a.px[(y * 128 + x + 3) * 4 + c] - b.px[(y * 128 + x) * 4 + c]));
       if (m > 2) off++;
     }
     // Far away: a new region, drawn again.
     const c = frame(400);
     // A pinned placement sits where the screen is: a pan draws again.
     art.place(doc([{ type: "rect", x: 90, y: 30, w: 20, h: 20, inks: { 0: 1 } }]), { pinned: true });
     frame(400);
     const d = frame(402);
     return { drawnAfterPan: b.drawn, sameMasters: b.renders === a.renders, off, farDrawn: c.drawn, newMasters: c.renders > b.renders, pinnedDrawn: d.drawn };`,
  );
  expect(r.drawnAfterPan).toBe(false);
  expect(r.sameMasters).toBe(true);
  expect(r.off).toBe(0);
  expect(r.farDrawn).toBe(true);
  expect(r.newMasters).toBe(true);
  expect(r.pinnedDrawn).toBe(true);
});

test("moving one card draws only where it was and is; the print matches drawing everything", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const read = () => {
       const gl = p.drawingContext;
       const a = new Uint8Array(128 * 64 * 4);
       gl.readPixels(0, 0, 128, 64, gl.RGBA, gl.UNSIGNED_BYTE, a);
       return a;
     };
     const card = (ink) => doc([
       { type: "rect", x: 0, y: 0, w: 30, h: 24, inks: { [ink]: 0.5 } },
       { type: "text", x: 2, y: 2, w: 28, h: 14, text: "Wg", size: 10, inks: { 0: 1 } },
     ]);
     const make = () => {
       const press = riso.createPress(p, { inks: ["black", "blue"], units: "px", seed: 3 });
       press.boil.rate = 0;
       for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
       press._masters = true;
       const art = riso.artwork(press);
       const a = art.place(card(1), { x: 4, y: 4 });
       const b = art.place(card(0), { x: 70, y: 20 });
       return { press, art, a, b };
     };
     const settle = (s) => { for (let i = 0; i < 6; i++) s.art.draw(); s.press.print(); };
     const diff = (x, y) => { let n = 0; for (let i = 0; i < x.length; i += 4) { let m = 0; for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(x[i + c] - y[i + c])); if (m > 2) n++; } return n; };
     // Partial: move card a, then remove card b.
     const s = make();
     settle(s);
     const before = s.press.state.partials ?? 0;
     s.a.move({ x: 20, y: 10 });
     s.art.draw();
     const movedWithin = s.art.stats.within;
     s.press.print();
     const movedPrint = read();
     const partialAfterMove = (s.press.state.partials ?? 0) - before;
     s.b.remove();
     s.art.draw();
     const removedWithin = s.art.stats.within;
     s.press.print();
     const removedPrint = read();
     s.art.order([s.a]);
     // Full, from scratch, at each state.
     const f = make();
     f.a.move({ x: 20, y: 10 });
     settle(f);
     const fullMoved = read();
     f.b.remove();
     settle(f);
     const fullRemoved = read();
     return {
       movedWithin, partialAfterMove, removedWithin,
       movedDiff: diff(movedPrint, fullMoved), removedDiff: diff(removedPrint, fullRemoved),
     };`,
  );
  expect(r.movedWithin).not.toBeNull();
  expect(r.partialAfterMove).toBe(1);
  expect(r.removedWithin).not.toBeNull();
  expect(r.movedDiff).toBe(0);
  expect(r.removedDiff).toBe(0);
});
