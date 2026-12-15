// A placement's run (frame.js): its tint multiplies the ink it puts down (pass 2), and a run the
// print reads gets a number that its paper carries onto the marks plate up to its edge (pass 1 and
// its second step). What the print does with it (its own inks, paper, sheet and registration):
// runs-own.spec.js.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

const SCENE = `
  p.resizeCanvas(300, 200);
  const press = riso.createPress(p, { inks: ["black", "blue", "red"], screens: "dot", units: "px", seed: 3 });
  const art = riso.artwork(press);
  const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
  // A card: its paper (corner 20; the frame doesn't clip, so pass 1 takes it as a paper), and ink
  // in each of the three drums, one shape overprinting.
  const card = (s = 1, paperOnly = false) => doc([{ type: "frame", x: 0, y: 0, w: 150, h: 110, corner: 20, clip: false, items: [
    { type: "rect", x: 0, y: 0, w: 150, h: 110, corner: 20, swatch: "paper", knockout: true },
    ...(paperOnly ? [] : [
      { type: "rect", x: 12, y: 12, w: 90, h: 40, corner: 6, inks: { 0: 1 * s } },
      { type: "ellipse", x: 70, y: 30, w: 66, h: 66, inks: { 1: 0.8 * s } },
      { type: "rect", x: 20, y: 60, w: 110, h: 30, inks: { 2: 0.6 * s, 1: 0.3 * s }, mode: "add" },
    ]),
  ] }]);
  const table = () => art.place(doc([{ type: "rect", x: -300, y: -300, w: 900, h: 800, swatch: "paper", knockout: true }]));
  press.time = 2;
  const gl = p.drawingContext;
  const read = () => {
    const a = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, a);
    return a;
  };
  const print = () => { art.lastKey = ""; art.draw(); press.print(); return read(); };
  const differ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; };
  const fb = gl.createFramebuffer();
  /** The marks plate's run (blue, then alpha as the high byte), by pixel, top row first. */
  const runs = () => {
    const t = art.plates.textures[art.plates.textures.length - 1];
    const { width: w, height: h } = art.plates;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { at: (x, y) => px[(y * w + x) * 4 + 2] + 256 * px[(y * w + x) * 4 + 3], w, h };
  };`;

test("runs: tint 0.4 prints as 0.4 × the ink, and tint 0 as the paper (#181)", async ({ page }) => {
  const r = await sketch(
    page,
    `${SCENE}
     table();
     const a = art.place(card(), { x: 40, y: 30, rotate: 8, run: { tint: 0.4 } });
     art.place(card(), { x: 140, y: 70 });
     const tinted = print();
     const tintedRuns = art.buildFrame().frame.runs;
     a.set(card(0.4));
     a.move({ run: { tint: 1 } });
     const scaled = print();
     a.set(card());
     a.move({ run: { tint: 0 } });
     const none = print();
     a.set(card(1, true));
     a.move({ run: { tint: 1 } });
     const paper = print();
     a.set(card());
     const full = print();
     return { tint: differ(tinted, scaled), zero: differ(none, paper), control: differ(full, scaled), tintedRuns, bytes: full.length };`,
  );
  expect(r.tintedRuns).toBe(true); // the tinted print was the runs variant's
  expect(r.control).toBeGreaterThan(10000); // a full-strength card is another print
  expect(r.tint).toBe(0);
  expect(r.zero).toBe(0);
});

test("runs: a tint change keeps every placement's rows, and redraws", async ({ page }) => {
  const r = await sketch(
    page,
    `${SCENE}
     table();
     const cards = [];
     for (let i = 0; i < 6; i++) cards.push(art.place(card(), { x: -20 + i * 45, y: 10 + (i % 3) * 40, rotate: i * 7, run: { tint: 1, ownSheet: true } }));
     const draw = () => { art.draw(); return { drawn: art.stats.drawn, kept: art.stats.kept }; };
     draw(); art.changed(); draw(); art.moved(); draw(); art.moved(); draw();
     cards[2].move({ run: { tint: 0.5 } });
     const tint = draw();
     // The frame it drew is the one built with nothing kept.
     const a = art.buildFrame();
     art._reuse = false;
     const b = art.buildFrame();
     art._reuse = true;
     const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
     cards[2].move({ run: { tint: 0.5 } });
     const again = draw();
     cards[3].move({ x: cards[3].x + 5 });
     const moved = draw();
     // With runs off, a run changing changes nothing, as before runs.
     art._runs = false; art.changed(); draw();
     cards[2].move({ run: { tint: 0.7 } });
     const off = draw();
     return { tint, again, moved, off, placements: art.placed.length, same: same(a.frame.instances, b.frame.instances) && same(a.frame.place, b.frame.place),
       tints: Array.from(a.frame.place.filter((_, i) => i % 4 === 3)).filter((t) => t !== 1).length };`,
  );
  expect(r.tint).toEqual({ drawn: true, kept: r.placements });
  expect(r.again.drawn).toBe(false); // the same tint again changes nothing
  expect(r.moved).toEqual({ drawn: true, kept: r.placements - 1 });
  expect(r.off.drawn).toBe(false);
  expect(r.same).toBe(true);
  expect(r.tints).toBeGreaterThan(0);
});

test("runs: a paper carries its run up to its rounded edge, under nearer papers' (the corner band)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SCENE}
     table();
     // Back to front: D (a run) under B's corner, B (a run), C (no run) over B's right edge.
     art.place(card(), { x: -60, y: -60, run: { ownSheet: true } });
     art.place(card(), { x: 60, y: 40, run: { ownSheet: true } });
     art.place(card(), { x: 190, y: 70 });
     art.draw();
     const m = runs();
     // Rounded rects, by pixel centre (corner 20).
     const inRect = (x, y, x0, y0) => {
       const qx = Math.abs(x + 0.5 - (x0 + 75)) - (75 - 20), qy = Math.abs(y + 0.5 - (y0 + 55)) - (55 - 20);
       return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 20;
     };
     const numbers = new Set();
     let off = 0, band = 0, near = 0;
     for (let y = 0; y < m.h; y++)
       for (let x = 0; x < m.w; x++) {
         const sd = [inRect(x, y, -60, -60), inRect(x, y, 60, 40), inRect(x, y, 190, 70)];
         if (sd.some((d) => Math.abs(d) < 0.01)) { near++; continue; }
         // The top paper at the pixel's centre: C, else B, else D, else the table.
         const want = sd[2] < 0 ? 0 : sd[1] < 0 ? "B" : sd[0] < 0 ? "D" : 0;
         const got = m.at(x, y);
         if (want === "B" || want === "D") numbers.add(want + got);
         if (sd[1] < 0 && sd[1] > -20 && sd[2] >= 0) band++;
         const ok = want === 0 ? got === 0 : got > 0 && got === m.at(want === "B" ? 135 : 5, want === "B" ? 95 : 5);
         if (!ok) off++;
       }
     return { off, band, near, numbers: [...numbers].sort(), runs: art.stats.runs };`,
  );
  expect(r.runs).toBe(2);
  expect(r.band).toBeGreaterThan(5000); // B's band, inside its edge by less than its corner
  expect(r.off).toBe(0);
  expect(r.numbers.length).toBe(2); // one number for each card with a run
  expect(r.near).toBeLessThan(10);
});

test("runs: numbered runs with the press's registration and nothing shifted print as the press, byte for byte", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SCENE}
     // Nothing moves ink across an edge, so keeping it on its paper changes nothing; each run's
     // rows are read from the runs texture (a registration of its own, the press's values).
     for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
     press.boil.registration = 0;
     press.effects = { ...press.effects, edges: false };
     table();
     const run = { registration: [{}, {}, {}] };
     for (let i = 0; i < 5; i++) art.place(card(), { x: -40 + i * 60, y: 20 + (i % 2) * 50, rotate: i * 11, run });
     art.place(card(), { x: 150, y: 110, scale: 0.6, pinned: true, run });
     const out = [];
     for (const zoom of [2, 1, 0.5, 0.2]) {
       press.view = { x: 20, y: 10, zoom };
       art._runs = true; art.changed();
       const on = print();
       const numbered = art.stats.runs;
       art._runs = false; art.changed();
       const off = print();
       art._runs = true; art.changed();
       const again = print();
       out.push({ zoom, numbered, differ: differ(on, off), again: differ(on, again) });
     }
     return out;`,
  );
  for (const z of r) {
    expect(z.numbered, `zoom ${z.zoom}`).toBeGreaterThan(1);
    expect(z.again, `zoom ${z.zoom}: the same print twice`).toBe(0);
    expect(z.differ, `zoom ${z.zoom}`).toBe(0);
  }
});

test("runs: _runs false prints as if no placement had a run", async ({ page }) => {
  const r = await sketch(
    page,
    `${SCENE}
     table();
     const cards = [];
     for (let i = 0; i < 4; i++) cards.push(art.place(card(), { x: -20 + i * 70, y: 20 + (i % 2) * 40, rotate: i * 9 }));
     const plain = print();
     const plainFrame = art.buildFrame().frame;
     cards.forEach((c, i) => c.move({ run: { tint: 0.3 + 0.2 * i, ownSheet: true } }));
     const runsOn = print();
     art._runs = false; art.changed();
     const off = print();
     const offFrame = art.buildFrame().frame;
     return { off: differ(off, plain), on: differ(runsOn, plain), runs: offFrame.runs, place: offFrame.place.length === plainFrame.place.length };`,
  );
  expect(r.on).toBeGreaterThan(10000); // the tints show
  expect(r.off).toBe(0);
  expect(r.runs).toBe(false);
  expect(r.place).toBe(true);
});

test("runs: 400 on the canvas, each read back at its card, and printed by its own row and table", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SCENE}
     p.resizeCanvas(800, 600);
     table();
     // Three far off the canvas, then 400 cards, 20 by 20, at a quarter size.
     const far = [];
     for (let i = 0; i < 3; i++) far.push(art.place(card(), { x: 9000 + i * 200, y: 0, run: { ownSheet: true } }));
     const cards = [];
     for (let i = 0; i < 400; i++) cards.push(art.place(card(), { x: (i % 20) * 160, y: Math.floor(i / 20) * 120, run: { ownSheet: true } }));
     press.view = { x: 0, y: 0, zoom: 0.25 };
     art.draw();
     const m = runs();
     const built = art.buildFrame();
     // On the canvas: a point inside each card's black rect (card units 30, 25).
     const at = (i) => [Math.floor(((i % 20) * 160 + 30) * 0.25), Math.floor((Math.floor(i / 20) * 120 + 25) * 0.25)];
     const numbers = cards.map((_, i) => m.at(...at(i)));
     const own = cards.filter((c, i) => built.runs[numbers[i]]?.run === c.run).length;
     // The print, each run its own: two in every three with an ink set of their own (every
     // primary white: a table each), the rest as the press's.
     const eng = press.plateEngine();
     const print0 = eng.print;
     const white = (P, k) => (Array.isArray(P[0]) ? P.map((c) => c.map(() => 1 - k * 1e-6)) : Array.from(P, () => 1 - k * 1e-6));
     eng.print = (o) => print0({ ...o, runs: o.runs.map((run, k) => (k === 0 || k % 3 === 0 ? run : { ...run, primaries: white(run.primaries, k) })) });
     const tablesBefore = eng.stats.tables;
     press.print();
     const tables = eng.stats.tables - tablesBefore;
     eng.print = print0;
     const px = new Uint8Array(800 * 600 * 4);
     gl.readPixels(0, 0, 800, 600, gl.RGBA, gl.UNSIGNED_BYTE, px);
     const light = (x, y) => { const o = ((599 - y) * 800 + x) * 4; return px[o] + px[o + 1] + px[o + 2] > 450; };
     let wrong = 0, dark = 0;
     cards.forEach((_, i) => { const n = numbers[i]; const l = light(...at(i)); if (l !== (n % 3 !== 0)) wrong++; if (!l) dark++; });
     return { runs: art.stats.runs, distinct: new Set(numbers).size, own, wrong, dark, tables, farNumbered: far.filter((c) => built.runs.some((e) => e?.run === c.run)).length };`,
  );
  expect(r.runs).toBe(400); // the three off the canvas aren't numbered
  expect(r.farNumbered).toBe(0);
  expect(r.distinct).toBe(400);
  expect(r.own).toBe(400); // each card's plate pixel carries its own run's number
  expect(r.tables).toBe(1); // one texture for every ink set: the press's and 267 white ones
  expect(r.dark).toBeGreaterThan(120);
  expect(r.wrong).toBe(0); // each card printed by its own run's table
});

test("runs: past 255 the run number takes the marks plate's alpha as its high byte", async ({ page }) => {
  const r = await sketch(
    page,
    `${SCENE}
     table();
     for (let i = 0; i < 300; i++) art.place(card(), { x: (i % 20) * 160, y: Math.floor(i / 20) * 120, run: { ownSheet: true } });
     press.view = { x: 0, y: 0, zoom: 0.08 };
     art.draw();
     const m = runs();
     let most = 0;
     for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) most = Math.max(most, m.at(x, y));
     return { runs: art.stats.runs, most };`,
  );
  expect(r.runs).toBe(300);
  expect(r.most).toBe(300);
});

test("runs: the board option is gone, and saying it says what to do", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], units: "px" });
     try { riso.artwork(press, { board: true }); return "made"; } catch (e) { return String(e.message); }`,
  );
  expect(r).toContain("remove it");
});
