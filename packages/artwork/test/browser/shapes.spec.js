// Shapes into drums: amounts, modes, knockout, overlap, clips, placement.
import { expect, test } from "@playwright/test";
import { SETUP, sketch } from "./helpers.js";

test("a rect prints its amount into its drum, with hard edges", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([{ type: "rect", x: 10, y: 10, w: 40, h: 20, inks: { 0: 0.5 } }]));
     art.draw();
     return { in: drumAt(0, 30, 20), out: drumAt(0, 60, 20), edge: drumAt(0, 49, 20), stats: art.stats };`,
  );
  expect(Math.abs(r.in - 128)).toBeLessThanOrEqual(1);
  expect(r.out).toBe(0);
  expect(Math.abs(r.edge - 128)).toBeLessThanOrEqual(1);
  expect(r.stats.instances).toBe(1);
});

test("ellipse, triangle, outline, line and arrow cover what they should", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([
       { type: "ellipse", x: 0, y: 0, w: 40, h: 40, inks: { 0: 1 } },
       { type: "triangle", x: 44, y: 0, w: 40, h: 40, inks: { 0: 1 } },
       { type: "rect", x: 88, y: 0, w: 36, h: 36, stroke: 4, inks: { 0: 1 } },
       { type: "line", points: [4, 50, 120, 50], weight: 4, arrow: "end", inks: { 0: 1 } },
     ]));
     art.draw();
     return {
       ellIn: drumAt(0, 20, 20), ellCorner: drumAt(0, 3, 3),
       triIn: drumAt(0, 64, 30), triCorner: drumAt(0, 46, 2),
       strokeEdge: drumAt(0, 90, 18), strokeHole: drumAt(0, 106, 18),
       line: drumAt(0, 60, 50), offLine: drumAt(0, 60, 56),
       // The head is a triangle: inked beside the shaft near its base, not in the corner of its box.
       arrow: drumAt(0, 104, 55), offArrow: drumAt(0, 118, 56),
     };`,
  );
  expect(r.ellIn).toBe(255);
  expect(r.ellCorner).toBe(0);
  expect(r.triIn).toBe(255);
  expect(r.triCorner).toBe(0);
  expect(r.strokeEdge).toBe(255);
  expect(r.strokeHole).toBe(0);
  expect(r.line).toBe(255);
  expect(r.offLine).toBe(0);
  expect(r.arrow).toBe(255);
  expect(r.offArrow).toBe(0);
});

test("a line toward the canvas's top or left covers only its stroke, not its box", async ({ page }) => {
  // Lines ending left of or above the canvas's center once filled their whole box.
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([
       { type: "line", points: [40, 26, 4, 4], weight: 3, arrow: "end", inks: { 0: 1 } },
       { type: "line", points: [80, 26, 120, 4], weight: 3, inks: { 0: 1 } },
     ]));
     art.draw();
     return { up: drumAt(0, 22, 15), upBox: drumAt(0, 10, 22), right: drumAt(0, 100, 15), rightBox: drumAt(0, 112, 22) };`,
  );
  expect(r.up).toBe(255);
  expect(r.upBox).toBe(0);
  expect(r.right).toBe(255);
  expect(r.rightBox).toBe(0);
});

test("modes: cover replaces, add takes the max, invert flips; order is drawing order", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const under = { type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 0: 0.6 } };
     const at = (mode, amount) => {
       const pl = art.place(doc([under, { type: "rect", x: 40, y: 10, w: 40, h: 40, inks: { 0: amount }, mode }]));
       art.draw();
       const v = drumAt(0, 60, 30);
       pl.remove();
       return v;
     };
     return { cover: at("cover", 0.3), add: at("add", 0.3), addHi: at("add", 0.9), invert: at("invert", 1) };`,
  );
  expect(Math.abs(r.cover - 77)).toBeLessThanOrEqual(1);
  expect(Math.abs(r.add - 153)).toBeLessThanOrEqual(1);
  expect(Math.abs(r.addHi - 230)).toBeLessThanOrEqual(1);
  expect(Math.abs(r.invert - 102)).toBeLessThanOrEqual(1);
});

test("knockout, paper, overlap and holdback", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP('["black", "blue"]')}
     const field = { type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 0: 1, 1: 1 } };
     const dot = (extra) => ({ type: "rect", x: 40, y: 12, w: 40, h: 40, ...extra });
     const at = (o, x, y) => {
       const pl = art.place(doc([field, o], { swatches: {} }));
       art.draw();
       const v = [drumAt(0, x, y), drumAt(1, x, y)];
       pl.remove();
       return v;
     };
     return {
       knockout: at(dot({ inks: { 1: 0.5 }, knockout: true }), 60, 30),
       paper: at(dot({ swatch: "paper" }), 60, 30),
       // Just inside the hole's left edge (x 40): a positive overlap keeps ink there.
       closed: at(dot({ swatch: "paper", overlap: 3 }), 41, 30),
       // Just outside it: a negative overlap opens a gap there.
       gap: at(dot({ swatch: "paper", overlap: -3 }), 38, 30),
       // A rich black: blue held back 3 units from the edge, black to it.
       held: at(dot({ inks: { 0: 1, 1: 0.5 }, holdback: 3, knockout: true }), 41, 30),
       heldIn: at(dot({ inks: { 0: 1, 1: 0.5 }, holdback: 3, knockout: true }), 60, 30),
     };`,
  );
  expect(r.knockout).toEqual([0, 128]);
  expect(r.paper).toEqual([0, 0]);
  expect(r.closed).toEqual([255, 255]);
  expect(r.gap).toEqual([0, 0]);
  expect(r.held[0]).toBe(255);
  expect(r.held[1]).toBe(255);
  expect(r.heldIn).toEqual([255, 128]);
});

test("a knockout fades with the object's gradient", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP('["black", "blue"]')}
     art.place(doc([
       { type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 0: 1 } },
       { type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 1: { from: 1, to: 0 } }, knockout: true },
     ]));
     art.draw();
     return { full: drumAt(0, 2, 32), half: drumAt(0, 64, 32), none: drumAt(0, 125, 32) };`,
  );
  expect(r.full).toBeLessThanOrEqual(8);
  expect(Math.abs(r.half - 128)).toBeLessThanOrEqual(8);
  expect(r.none).toBeGreaterThanOrEqual(247);
});

test("gradients change the amount across the shape's box", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([{ type: "rect", x: 0, y: 0, w: 128, h: 32, inks: { 0: { from: 1, to: 0, angle: 0 } } },
                    { type: "ellipse", x: 32, y: 32, w: 64, h: 32, inks: { 0: { from: 1, to: 0, radial: true } } }]));
     art.draw();
     return { left: drumAt(0, 2, 16), mid: drumAt(0, 64, 16), right: drumAt(0, 125, 16),
              center: drumAt(0, 64, 48), rim: drumAt(0, 33, 48) };`,
  );
  expect(r.left).toBeGreaterThan(245);
  expect(Math.abs(r.mid - 128)).toBeLessThan(6);
  expect(r.right).toBeLessThan(10);
  expect(r.center).toBeGreaterThan(245);
  expect(r.rim).toBeLessThan(16);
});

test("a frame clips its contents, turned and with round corners, and prints its border last", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP('["black", "blue"]')}
     art.place(doc([{ type: "frame", x: 34, y: 2, w: 60, h: 60, corner: 12, border: { width: 2, swatch: "b" },
       items: [{ type: "rect", x: -50, y: -50, w: 200, h: 200, inks: { 0: 1 } }] }],
       { swatches: { b: { inks: { 1: 1 } } } }));
     art.draw();
     return { in: drumAt(0, 64, 32), out: drumAt(0, 20, 32), corner: drumAt(0, 36, 4), border: drumAt(1, 35, 32), borderIn: drumAt(1, 64, 32) };`,
  );
  expect(r.in).toBe(255);
  expect(r.out).toBe(0);
  expect(r.corner).toBe(0);
  expect(r.border).toBe(255);
  expect(r.borderIn).toBe(0);
});

test("placement: position, scale and turn; pinned ignores the view; nothing changed, nothing drawn", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const card = doc([{ type: "frame", w: 20, h: 10, items: [{ type: "rect", x: 0, y: 0, w: 10, h: 10, inks: { 0: 1 } }] }]);
     const pl = art.place(card, { x: 10, y: 10, scale: 2 });
     art.draw();
     const scaled = [drumAt(0, 15, 15), drumAt(0, 35, 15), drumAt(0, 15, 32)];
     art.draw();
     const skipped = !art.stats.drawn;
     pl.move({ rotate: 180 });
     art.draw();
     const turned = [drumAt(0, 15, 15), drumAt(0, 35, 15)];
     press.view.x = 10;
     art.draw();
     const panned = drumAt(0, 30, 15);
     pl.move({ pinned: true, rotate: 0 });
     art.draw();
     const pinned = drumAt(0, 15, 15);
     return { scaled, skipped, turned, panned, pinned };`,
  );
  expect(r.scaled).toEqual([255, 0, 0]);
  expect(r.skipped).toBe(true);
  expect(r.turned).toEqual([0, 255]);
  // Turned, the ink is at x 30–50 on the sheet; panned 10, at 20–40 on the canvas.
  expect(r.panned).toBe(255);
  expect(r.pinned).toBe(255);
});

test("a cut pattern prints strands and gaps", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([{ type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 0: 1 }, pattern: { kind: "lines", angle: 0, spacing: 8, weight: 0.5 } }]));
     art.draw();
     let ink = 0, paper = 0;
     for (let y = 0; y < 64; y++) { const v = drumAt(0, 64, y); if (v > 200) ink++; else if (v < 50) paper++; }
     return { ink, paper };`,
  );
  expect(r.ink).toBeGreaterThan(16);
  expect(r.paper).toBeGreaterThan(16);
});

test("a card converted from the prototype's format places and draws", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP('["black", "black", "black", "black"]')}
     const deck = [{ id: "paper", a: [0, 0, 0, 0] }, { id: "a", a: [1, 0, 0, 0] }, { id: "2h", a: [0, 0.35, 0, 0] }];
     const { artwork } = riso.artwork.fromPrototype({ name: "c", frame: { w: 360, h: 360, r: 8, bw: 2.5, clip: true }, objects: [
       { t: "rect", x: 0, y: 0, w: 360, h: 360, sw: "a", fill: { style: "linear", from: 0.3, to: 1, angle: 90 } },
       { t: "ellipse", x: 87, y: 68, w: 186, h: 224, sw: "2h", ink: [0, 1, 0, 0], fill: { style: "fingerprint", from: 0.8, to: 0, sp: 8.5, wt: 0.6, at: "sw" }, mode: "invert" },
       { t: "ellipse", x: 271, y: 226, w: 22, h: 22, sw: "paper", ko: true, trap: -0.3 },
     ] }, { swatches: deck });
     art.place(artwork, { x: 4, y: 4, scale: 0.15 });
     art.draw();
     return { stats: art.stats, top: drumAt(0, 30, 8), bottom: drumAt(0, 30, 55) };`,
  );
  expect(r.stats.instances).toBe(4);
  expect(r.top).toBeLessThan(r.bottom);
});

test("the minified builds draw the same (the shader callback survives minifying)", async ({ page }) => {
  const body = `${SETUP()}
    art.place(doc([{ type: "rect", x: 10, y: 10, w: 40, h: 20, inks: { 0: 0.5 }, pattern: { kind: "rings" } },
      { type: "group", mask: [{ type: "ellipse", x: 60, y: 0, w: 60, h: 60 }], items: [{ type: "rect", x: 60, y: 0, w: 60, h: 60, inks: { 0: 1 } }] },
      { type: "text", x: 0, y: 30, w: 60, h: 34, text: "Hi", size: 24, inks: { 0: 1 } }]));
    art.draw();
    const fb = press.drum(0).framebuffer; fb.loadPixels();
    return Array.from(fb.pixels).filter((_, i) => i % 4 === 0);`;
  const full = await sketch(page, body);
  const min = await sketch(page, body, { min: true });
  expect(min).toEqual(full);
});

test("place() and set() parse the same way: parsed artwork as it is, else with the limits given", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const big = doc(Array.from({ length: 600 }, (_, i) => ({ type: "rect", x: i % 30, y: Math.floor(i / 30), w: 1, h: 1, inks: { 0: 1 } })));
     const err = (f) => { try { f(); return ""; } catch (e) { return e.message; } };
     const tooMany = err(() => art.place(big));
     const pl = art.place(big, { limits: { objects: 1000 } });
     const setTooMany = err(() => pl.set(big));
     const setLimits = err(() => pl.set(big, { limits: { objects: 1000 } }));
     const parsed = riso.artwork.parse(big, { limits: { objects: 1000 } }).artwork;
     const setParsed = err(() => pl.set(parsed));
     const placeParsed = err(() => art.place(parsed));
     const setBad = err(() => pl.set(doc([{ type: "rect", x: "no" }])));
     return { tooMany, setTooMany, setLimits, setParsed, placeParsed, setBad };`,
  );
  expect(r.tooMany).toContain("more than 512 objects");
  expect(r.setTooMany).toContain("more than 512 objects");
  expect(r.setLimits).toBe("");
  expect(r.setParsed).toBe("");
  expect(r.placeParsed).toBe("");
  expect(r.setBad).toContain("riso.artwork");
});

test("moving to the same place or keeping the same order changes nothing: the draw is skipped", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const a = art.place(doc([{ type: "rect", x: 0, y: 0, w: 10, h: 10, inks: { 0: 1 } }]), { x: 5, y: 5 });
     const b = art.place(doc([{ type: "rect", x: 0, y: 0, w: 10, h: 10, inks: { 0: 1 } }]), { x: 30, y: 5 });
     art.draw();
     const v = art.version;
     a.move({ x: 5, y: 5, scale: 1, rotate: 0 });
     art.order([a, b]);
     art.draw();
     const skipped = !art.stats.drawn && art.version === v;
     a.move({ x: 6 });
     art.draw();
     const moved = art.stats.drawn;
     art.order([b, a]);
     const reordered = art.version > v + 1;
     return { skipped, moved, reordered };`,
  );
  expect(r).toEqual({ skipped: true, moved: true, reordered: true });
});

test("ink and marks drawn in one pass come out the same as in two", async ({ page }) => {
  // Every blend mode (cover, add, invert), knockouts with a gap, a pattern, type, a hairline and a
  // pinned rect, over two drums.
  const r = await sketch(
    page,
    `p.resizeCanvas(400, 240);
     const press = riso.createPress(p, { inks: ["black", "blue"], screens: "dot", effects: false, units: "px" });
     const art = riso.artwork(press);
     art._plates = false; // the drum-by-drum renderer is what this compares
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     art.place(doc([
       { type: "rect", x: 0, y: 0, w: 400, h: 240, inks: { 0: 0.3, 1: 0.2 } },
       { type: "ellipse", x: 20, y: 20, w: 160, h: 120, inks: { 1: 0.8 }, mode: "add" },
       { type: "rect", x: 120, y: 60, w: 160, h: 120, inks: { 0: 1 }, mode: "invert" },
       { type: "rect", x: 220, y: 20, w: 160, h: 90, inks: { 1: 0.7 }, pattern: { kind: "lines", angle: 45, spacing: 8, weight: 0.4 } },
       { type: "text", x: 10, y: 150, w: 220, h: 60, text: "One pass", size: 36, inks: { 0: 1 } },
       { type: "text", x: 200, y: 150, w: 200, h: 60, text: "Gap", size: 40, inks: { 1: 1 }, knockout: true, overlap: -3 },
       { type: "line", points: [10, 230, 390, 230], weight: 0.5, inks: { 0: 1 } },
       { type: "rect", x: 300, y: 120, w: 60, h: 40, swatch: "paper", knockout: true },
     ]));
     art.place(doc([{ type: "rect", x: 0, y: 0, w: 60, h: 30, inks: { 1: 1 } }]), { x: 20, y: 200, pinned: true });
     const tick = () => new Promise((res) => setTimeout(res, 0));
     const layers = () => press.drums.flatMap((d) => [d.framebuffer, d.marks].map((fb) => { fb.loadPixels(); return Array.from(fb.pixels); }));
     return (async () => {
       for (let i = 0; i < 200 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       art.lastKey = ""; art.draw();
       const one = { px: layers(), onePass: art.stats.onePass };
       art.renderer.twoPasses = true;
       art.lastKey = ""; art.draw();
       const two = { px: layers(), onePass: art.stats.onePass };
       let diff = 0, maxd = 0, marked = 0;
       for (let l = 0; l < one.px.length; l++) for (let i = 0; i < one.px[l].length; i++) { const d = Math.abs(one.px[l][i] - two.px[l][i]); if (d) diff++; maxd = Math.max(maxd, d); }
       for (let l = 1; l < two.px.length; l += 2) for (let i = 0; i < two.px[l].length; i += 4) if (two.px[l][i] > 0 || two.px[l][i + 1] > 0) marked++;
       return { diff, maxd, marked, onePass: one.onePass, twoPass: two.onePass, drums: press.drums.length };
     })();`,
  );
  expect(r.onePass).toBe(r.drums); // one pass was used for every drum
  expect(r.twoPass).toBe(0);
  expect(r.marked).toBeGreaterThan(1000);
  expect(r.diff, `differing bytes (max ${r.maxd})`).toBe(0);
});

test("one pass over every ink's plate draws what a pass per drum draws", async ({ page }) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(400, 240);
     const press = riso.createPress(p, { inks: ["black", "blue"], screens: "dot", effects: false, units: "px" });
     const art = riso.artwork(press);
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     art.place(doc([
       { type: "rect", x: 0, y: 0, w: 400, h: 240, inks: { 0: 0.3, 1: 0.2 } },
       { type: "ellipse", x: 20, y: 20, w: 160, h: 120, inks: { 1: 0.8 }, mode: "add" },
       { type: "rect", x: 120, y: 60, w: 160, h: 120, inks: { 0: 1 }, mode: "invert" },
       { type: "rect", x: 220, y: 20, w: 160, h: 90, inks: { 1: 0.7 }, pattern: { kind: "lines", angle: 45, spacing: 8, weight: 0.4 } },
       { type: "text", x: 10, y: 150, w: 220, h: 60, text: "One pass", size: 36, inks: { 0: 1 } },
       { type: "text", x: 200, y: 150, w: 200, h: 60, text: "Gap", size: 40, inks: { 1: 1 }, knockout: true, overlap: -3 },
       { type: "line", points: [10, 230, 390, 230], weight: 0.5, inks: { 0: 1 } },
       { type: "rect", x: 300, y: 120, w: 60, h: 40, swatch: "paper", knockout: true },
     ]));
     art.place(doc([{ type: "rect", x: 0, y: 0, w: 60, h: 30, inks: { 1: 1 } }]), { x: 20, y: 200, pinned: true });
     const tick = () => new Promise((res) => setTimeout(res, 0));
     const layers = () => press.drums.map((d) => [d.framebuffer, d.marks].map((fb) => { fb.loadPixels(); return Array.from(fb.pixels); }));
     return (async () => {
       const out = [], onPlates = [];
       for (const plates of [true, false]) {
         art._plates = plates;
         for (let i = 0; i < 200 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
         art.lastKey = ""; art.draw();
         onPlates.push(press.platesCurrent());
         out.push(layers());
       }
       // Ink and the cut mark, drum by drum; the pinned mark is one for the whole print (on any drum).
       const [a, b] = out;
       let ink = 0, cut = 0, pin = 0, inked = 0, pinned = 0;
       for (let i = 0; i < a[0][0].length; i += 4) {
         let pa = 0, pb = 0;
         for (let d = 0; d < a.length; d++) {
           if (Math.abs(a[d][0][i] - b[d][0][i]) > 2) ink++;
           if (Math.abs(a[d][1][i] - b[d][1][i]) > 2) cut++;
           if (a[d][0][i] > 0) inked++;
           pa = Math.max(pa, a[d][1][i + 1]); pb = Math.max(pb, b[d][1][i + 1]);
         }
         if (pa !== pb) pin++;
         if (pa > 0) pinned++;
       }
       return { ink, cut, pin, inked, pinned, onPlates };
     })();`,
  );
  expect(r.onPlates).toEqual([true, false]);
  expect(r.inked).toBeGreaterThan(100000);
  expect(r.pinned).toBe(1800); // the pinned rect, 60 × 30
  // A pixel or two on the edge of type falls the other way.
  expect(r.ink).toBeLessThanOrEqual(4);
  expect(r.cut).toBeLessThanOrEqual(4);
  expect(r.pin).toBe(0);
});

test("the artwork prints straight from its plates; what a sketch draws into a drum after it prints too", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([{ type: "rect", x: 8, y: 8, w: 40, h: 40, inks: { 0: 1 } }]));
     art.draw();
     press.print();
     // Nothing else wrote to the drum: the print came from the plates, the press's own print never built.
     const direct = press.platesCurrent() && press.printer === null;
     const first = { art: p.get(28, 28)[0], bare: p.get(100, 28)[0] };
     // A sketch draws into the drum, over the artwork.
     press.drum(0).draw(() => { p.noStroke(); p.fill(255); p.rect(90 - 64, 18 - 32, 20, 20); }, { clear: false });
     press.print();
     const both = { art: p.get(28, 28)[0], drawn: p.get(100, 28)[0], direct: press.platesCurrent() };
     // The drum changed, so the artwork draws again, replacing what the drum held.
     art.draw();
     press.print();
     const again = { art: p.get(28, 28)[0], drawn: p.get(100, 28)[0], direct: press.platesCurrent() };
     art.remove();
     return { direct, first, both, again, kept: drumAt(0, 28, 28), gone: press.plates === null };`,
  );
  expect(r.direct).toBe(true);
  expect(r.first.art).toBeLessThan(80);
  expect(r.first.bare).toBeGreaterThan(200);
  expect(r.both.art).toBeLessThan(80);
  expect(r.both.drawn).toBeLessThan(80);
  expect(r.both.direct).toBe(false);
  expect(r.again.art).toBeLessThan(80);
  expect(r.again.drawn).toBeGreaterThan(200);
  expect(r.again.direct).toBe(true);
  // Removed, its plates are freed and the drum keeps the drawing.
  expect(r.gone).toBe(true);
  expect(r.kept).toBe(255);
});

test("printed from plates, nothing is baked, and a field that doesn't boil holds still from pull to pull", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(400, 240);
     const press = riso.createPress(p, { inks: ["black", "blue"], screens: "grain", units: "px" });
     const art = riso.artwork(press);
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     art.place(doc([
       { type: "rect", x: 20, y: 20, w: 200, h: 200, inks: { 0: 1 } },
       { type: "ellipse", x: 120, y: 60, w: 160, h: 150, inks: { 1: 1 } },
     ]));
     // Only the streaks boil: the paper's texture, the tooth and the edges hold still.
     press.boil = { rate: 12, streaks: true, drift: false, pinholes: false, edges: false, tooth: false, paperTexture: false, registration: 0 };
     const read = () => { p.loadPixels(); return Array.from(p.pixels); };
     const pull = (t) => { press.time = t; art.draw(); press.print(); return read(); };
     const a = pull(1), b = pull(1.5), again = pull(1);
     // Bare paper (right of the artwork) and inked paper (inside the rect), pixels that changed.
     const changed = (u, v, x0, y0, x1, y1) => { let n = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = 4 * (y * 400 + x); if (u[i] !== v[i] || u[i + 1] !== v[i + 1] || u[i + 2] !== v[i + 2]) n++; } return n; };
     const textured = new Set(); for (let y = 10; y < 230; y++) for (let x = 300; x < 390; x++) { const i = 4 * (y * 400 + x); textured.add(a[i] * 65536 + a[i + 1] * 256 + a[i + 2]); }
     // The view pans and zooms: still nothing baked.
     for (const [x, y, zoom] of [[40, 10, 1], [40, 10, 2.5], [0, 0, 0.4]]) { press.view = { x, y, zoom }; art.draw(); press.print(); }
     return { fromPlates: press.platesCurrent(), bakes: press.engine.stats.bakes, paper: changed(a, b, 300, 10, 390, 230), ink: changed(a, b, 30, 30, 110, 210), same: changed(a, again, 0, 0, 400, 240), paperColours: textured.size };`,
  );
  expect(r.fromPlates).toBe(true);
  expect(r.bakes).toBe(0);
  expect(r.paperColours).toBeGreaterThan(2); // the paper is textured, not flat
  expect(r.paper).toBe(0);
  expect(r.ink).toBeGreaterThan(500); // the streaks moved
  expect(r.same).toBe(0); // the same pull prints the same
});

test("a paper pass 1 settles isn't drawn again inside its inset, and every plate comes out the same", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(420, 300);
     const press = riso.createPress(p, { inks: ["black", "blue", "red"], screens: "grain", units: "px" });
     const art = riso.artwork(press);
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const gl = p.drawingContext;
     const fb = gl.createFramebuffer();
     const read = () => art.plates.textures.map((t) => {
       gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
       gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
       const px = new Uint8Array(art.plates.width * art.plates.height * 4);
       gl.readPixels(0, 0, art.plates.width, art.plates.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
       gl.bindFramebuffer(gl.FRAMEBUFFER, null);
       return px;
     });
     // The plates with pass 1 settling papers and without: how many bytes differ.
     const compare = () => {
       art._settle = true;
       art.lastKey = "";
       art.draw();
       const built = art.buildFrame();
       const settled = built.settled;
       // A settled paper's depth in pass 2 is behind where pass 1 put it: it fails inside its inset.
       const behind = built.frame.papers.filter((q) => q.pin !== undefined && built.frame.place[2 * q.instance] > q.depth).length;
       const a = read();
       art._settle = false;
       art.lastKey = "";
       art.draw();
       const b = read();
       let differ = 0, set = 0, pinned = 0;
       a.forEach((px, j) => { for (let i = 0; i < px.length; i++) { if (px[i] !== b[j][i]) differ++; if (px[i]) set++; } });
       const marks = a[a.length - 1];
       for (let i = 1; i < marks.length; i += 4) if (marks[i] === 255) pinned++;
       return { settled, behind, differ, set, pinned };
     };
     // A card: its paper (knocked out, as pass 1 takes them), shapes, two more papers on it (a
     // panel to its edges, past the round corners, and one whose overlap holds its edge back, so
     // pass 1 covers more than it clears: the card's own paper shows there), an overprint, an outline.
     const card = (corner, more = {}, under = []) => doc([
       ...under,
       { type: "rect", x: 0, y: 0, w: 150, h: 120, corner, swatch: "paper", knockout: true, ...more },
       { type: "ellipse", x: 15, y: 15, w: 120, h: 90, inks: { 1: 1 } },
       { type: "rect", x: 0, y: 70, w: 150, h: 50, swatch: "paper", knockout: true },
       { type: "rect", x: 0, y: 14, w: 44, h: 44, swatch: "paper", knockout: true, overlap: 3 },
       { type: "rect", x: 10, y: 80, w: 60, h: 20, inks: { 2: 1 }, overprint: true },
       { type: "rect", x: 0, y: 0, w: 150, h: 120, corner, stroke: 3, inks: { 0: 1 } },
     ]);
     // The table, under the view, with square corners: settled (it has no pinned mark to write).
     art.place(doc([
       { type: "rect", x: -40, y: -40, w: 500, h: 380, swatch: "paper", knockout: true },
       { type: "rect", x: 20, y: 20, w: 200, h: 120, inks: { 0: 0.7 } },
       { type: "ellipse", x: 150, y: 90, w: 200, h: 160, inks: { 1: 1, 2: 0.4 } },
     ]));
     // Two pinned cards with round corners, one over the other, and one under the view: settled.
     art.place(card(8), { x: 60, y: 40, rotate: 7, pinned: true });
     art.place(card(8), { x: 120, y: 90, rotate: -5, pinned: true });
     art.place(card(8), { x: 230, y: 30, rotate: 12 });
     // A shadow and a line under the paper: settled, and they aren't drawn under it either.
     const shadow = [
       { type: "rect", x: -6, y: -4, w: 164, h: 132, corner: 9, inks: { 0: 1 } },
       { type: "line", points: [-10, 60, 170, 70], weight: 6, inks: { 2: 1 } },
     ];
     art.place(card(6, {}, shadow), { x: 20, y: 170, rotate: -4, pinned: true });
     // Not settled: pinned with square corners (its inset is its edge); a paper clipped by its
     // frame; a paper marked as cut.
     art.place(card(0), { x: 300, y: 190, rotate: 3, pinned: true });
     art.place(doc([{ type: "frame", x: 0, y: 0, w: 100, h: 80, corner: 10, items: [
       { type: "rect", x: -20, y: -20, w: 140, h: 120, corner: 10, swatch: "paper", knockout: true },
       { type: "ellipse", x: 20, y: 10, w: 100, h: 60, inks: { 2: 1 } },
     ] }]), { x: 150, y: 200, pinned: true });
     art.place(card(6, { stencil: "cut" }), { x: 330, y: 10, rotate: -9, pinned: true });
     const fixed = compare();
     press.view.zoom = 1.3;
     press.view.x = 11;
     press.view.y = -7;
     const zoomed = compare();
     press.view.zoom = 1;
     press.view.x = 0;
     press.view.y = 0;
     // Random piles: corners from square to round, overlaps that move the paper's edge either
     // way, with or without a shadow under the paper, pinned or under a random view, stacked at random.
     let seed = 12345;
     const rnd = () => {
       seed = (seed + 0x6d2b79f5) | 0;
       let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
       t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
       return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
     };
     const pick = (list) => list[Math.floor(rnd() * list.length)];
     let differ = 0, settled = 0, behind = 0, piles = 0;
     for (let round = 0; round < 24; round++) {
       for (const pl of [...art.placed]) pl.remove();
       for (let i = 0; i < 9; i++)
         art.place(card(pick([0, 0.4, 0.5, 1, 2, 8, 40]), { overlap: pick([0, 0, 0.75, 2, -2]) }, rnd() < 0.5 ? shadow : []), {
           x: rnd() * 300, y: rnd() * 200, rotate: (rnd() - 0.5) * 40, scale: 0.6 + rnd() * 0.8, pinned: rnd() < 0.6,
         });
       press.view.zoom = pick([1, 0.8, 1.37]);
       press.view.x = Math.round(rnd() * 20);
       const c = compare();
       differ += c.differ;
       settled += c.settled;
       behind += c.behind;
       piles++;
     }
     return { fixed, zoomed, random: { differ, settled, behind, piles }, density: press.drumDensity(), error: gl.getError() };`,
  );
  expect(r.error).toBe(0);
  expect(r.fixed.differ).toBe(0);
  expect(r.zoomed.differ).toBe(0);
  expect(r.random.differ).toBe(0);
  expect(r.fixed.pinned).toBeGreaterThan(5000); // pinned marks are on the plate, most from pass 1
  expect(r.fixed.set).toBeGreaterThan(50000);
  expect(r.fixed.settled).toBe(5);
  expect(r.fixed.behind).toBe(5);
  expect(r.zoomed.settled).toBe(5);
  expect(r.random.settled).toBeGreaterThan(r.random.piles * 3); // most cards settle; some corners are too square
  expect(r.random.behind).toBe(r.random.settled);
});

test("a paper that clears less than its rect hides nothing it doesn't clear", async ({ page }) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(400, 240);
     const press = riso.createPress(p, { inks: ["black", "blue"], screens: "dot", effects: false, units: "px" });
     const art = riso.artwork(press);
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const paper = (more) => ({ type: "rect", x: 0, y: 0, w: 100, h: 80, swatch: "paper", knockout: true, ...more });
     // Behind: ink everywhere. In front, papers that clear less than their rect: one clipped by
     // its frame, one masked, one with a cut pattern, one held back past its corners.
     art.place(doc([{ type: "rect", x: 0, y: 0, w: 400, h: 240, inks: { 0: 1, 1: 0.5 } }]));
     art.place(doc([{ type: "frame", x: 0, y: 0, w: 80, h: 60, corner: 12, items: [paper({ x: -30, y: -30, w: 140, h: 120 })] }]), { x: 40, y: 40 });
     art.place(doc([{ type: "group", mask: [{ type: "ellipse", x: 10, y: 10, w: 80, h: 60 }], items: [paper()] }]), { x: 200, y: 20 });
     art.place(doc([paper({ pattern: { kind: "lines", angle: 45, spacing: 8, weight: 0.4 } })]), { x: 40, y: 140, pinned: true });
     art.place(doc([paper({ overlap: 10 })]), { x: 220, y: 130, rotate: 10 });
     const layers = () => press.drums.map((d) => [d.framebuffer, d.marks].map((fb) => { fb.loadPixels(); return Array.from(fb.pixels); }));
     const out = [], onPlates = [];
     for (const plates of [true, false]) {
       art._plates = plates;
       art.lastKey = ""; art.draw();
       onPlates.push(press.platesCurrent());
       out.push(layers());
     }
     art._plates = true;
     const [a, b] = out;
     let ink = 0, inked = 0, cleared = 0;
     for (let i = 0; i < a[0][0].length; i += 4)
       for (let d = 0; d < a.length; d++) {
         if (Math.abs(a[d][0][i] - b[d][0][i]) > 2) ink++;
         if (b[d][0][i] > 0) inked++; else cleared++;
       }
     return { ink, inked, cleared, onPlates, papers: art.buildFrame().frame.papers.length };`,
  );
  expect(r.onPlates).toEqual([true, false]);
  expect(r.inked).toBeGreaterThan(150000);
  expect(r.cleared).toBeGreaterThan(8000); // each paper clears some
  expect(r.ink).toBeLessThanOrEqual(8); // a pixel or two on an edge falls the other way
  expect(r.papers).toBe(0); // none of these is drawn into depth
});

test("on a plain canvas (p5's setAttributes: not multisampled, its picture not kept) the print comes out the same", async ({
  page,
}) => {
  const pull = (/** @type {string} */ first) => `${first}
     const press = riso.createPress(p, { inks: ["black", "red"], units: "px", seed: 7 });
     const art = riso.artwork(press);
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", swatches: { paper: { paper: true } }, items });
     art.place(doc([{ type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 1: 0.4 } }]));
     art.place(doc([
       { type: "rect", x: 0, y: 0, w: 60, h: 40, corner: 8, swatch: "paper", knockout: true },
       { type: "ellipse", x: 8, y: 6, w: 30, h: 24, inks: { 0: 1 } },
       { type: "line", points: [6, 34, 54, 12], weight: 3, inks: { 1: 1 } },
     ]), { x: 40, y: 12, rotate: 17 });
     press.time = 0;
     art.draw();
     press.print();
     // Read in the same turn that drew it: after that, a canvas that isn't kept has nothing to read.
     const gl = p.drawingContext;
     gl.bindFramebuffer(gl.FRAMEBUFFER, null);
     const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
     gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
     const at = gl.getContextAttributes();
     return { px: Array.from(px), antialias: at.antialias, kept: at.preserveDrawingBuffer, size: [gl.drawingBufferWidth, gl.drawingBufferHeight], canvases: document.querySelectorAll("canvas").length };`;
  const usual = await sketch(page, pull(""));
  const again = await sketch(page, pull(""));
  const plain = await sketch(
    page,
    pull("p.setAttributes({ antialias: false, preserveDrawingBuffer: false });"),
  );
  // The same press prints the same twice (its seed is set), so a difference is the canvas's.
  expect(
    again.px.filter((/** @type {number} */ v, /** @type {number} */ i) => v !== usual.px[i]).length,
  ).toBe(0);
  expect([usual.kept, plain.antialias, plain.kept]).toEqual([true, false, false]);
  expect(plain.size).toEqual(usual.size);
  expect(plain.canvases).toBe(usual.canvases);
  // Something was printed: ink and paper both.
  const levels = new Set(usual.px.filter((/** @type {number} */ _v, /** @type {number} */ i) => i % 4 === 0));
  expect(levels.size).toBeGreaterThan(8);
  expect(
    plain.px.filter((/** @type {number} */ v, /** @type {number} */ i) => v !== usual.px[i]).length,
  ).toBe(0);
});

test("a drum's ink changing draws again what names inks: a shape follows its ink to its new drum", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP('["black", "red", "blue"]')}
     art.place(doc([
       { type: "rect", x: 10, y: 10, w: 20, h: 20, inks: { red: 1 } },
       { type: "rect", x: 40, y: 10, w: 20, h: 20, inks: { 1: 1 } },
     ]));
     // Read from the plates (reading a drum's own buffer would count as a change to it).
     const gl = p.drawingContext;
     const fb = gl.createFramebuffer();
     const at = (i, x, y) => {
       gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
       gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, art.plates.textures[i], 0);
       const a = new Uint8Array(4);
       gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a); // top row first
       gl.bindFramebuffer(gl.FRAMEBUFFER, null);
       return a[0];
     };
     art.draw();
     art.draw();
     const before = { red1: at(1, 20, 20), red2: at(2, 20, 20), num1: at(1, 50, 20), idle: art.stats.drawn };
     // (Black stays the darkest ink, which the artwork follows anyway.)
     press.drum(1).ink = "blue";
     press.drum(2).ink = "red";
     art.draw();
     const after = { red1: at(1, 20, 20), red2: at(2, 20, 20), num1: at(1, 50, 20), drawn: art.stats.drawn };
     art.draw();
     return { before, after, again: art.stats.drawn };`,
  );
  expect(r.before).toEqual({ red1: 255, red2: 0, num1: 255, idle: false });
  // Red is drum 2 now; a numbered drum stays where it is.
  expect(r.after).toEqual({ red1: 0, red2: 255, num1: 255, drawn: true });
  expect(r.again).toBe(false);
});

test("setting a drum's ink to the ink it has changes nothing: no new version, no draw", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP('["black", "red"]')}
     art.place(doc([{ type: "rect", x: 10, y: 10, w: 20, h: 20, inks: { red: 1 } }]));
     art.draw();
     const d = press.drum(1);
     const v = () => d.version;
     const out = {};
     const v0 = v();
     d.ink = "red";
     out.byName = v() - v0;
     art.draw();
     out.drawn = art.stats.drawn;
     // By value: the first loses the name (what names red no longer finds it); then the same
     // object, and an equal copy, change nothing.
     const ink = JSON.parse(JSON.stringify(d.ink));
     d.ink = ink;
     out.byValue = v() - v0;
     d.ink = ink;
     out.sameObject = v() - v0;
     d.ink = JSON.parse(JSON.stringify(ink));
     out.equalCopy = v() - v0;
     // The control: another ink.
     d.ink = "blue";
     out.other = v() - v0;
     return out;`,
  );
  expect(r).toEqual({ byName: 0, drawn: false, byValue: 1, sameObject: 1, equalCopy: 1, other: 2 });
});
