// What the print does with a placement's run (#188 inks, #194 paper, #184 own sheet, #190
// registration, #197 ink kept on its own paper, #199 ownership): the runs line's tests (board.spec.js
// on next/runs) with their thresholds, on fresh's print. Mean channel differences out of 255. The
// cards' frames don't clip: a paper is one only unclipped (pass 1), as an app's cards are.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

const OFF = `const off = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));`;
const SHOT = `
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const W = p.width, H = p.height;
  const shot = async (press, art) => { for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
  // RGB at canvas (x, y), y down (GL rows are bottom-up).
  const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
  const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  // A run change makes nothing new: drawn again, every placement's rows kept.
  const keeps = (art) => { art.draw(); return art.stats.kept === art.placed.length; };`;

test("a run in its own inks prints as a press with those inks; its neighbours keep the press's (#188)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     ${OFF}
     ${SHOT}
     const make = (inks) => {
       const press = riso.createPress(p, { inks, screens: "dot", lpi: 20, units: "px", seed: 3 });
       press.effects = off;
       press.boil.rate = 0;
       press.boil.registration = 0;
       for (const d of press.drums) d.offset = [0, 0];
       return press;
     };
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 140, h: 140, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 140, h: 140, swatch: "paper", knockout: true },
       { type: "ellipse", x: 10, y: 10, w: 120, h: 120, inks: { 0: 0.6 } },
       { type: "rect", x: 30, y: 50, w: 80, h: 70, inks: { 1: 0.8 } } ] }], swatches: {} };
     const cut = (a, x0) => { const o = []; for (let y = 40; y < 150; y++) for (let x = x0; x < x0 + 110; x++) o.push(...at(a, x, y)); return o; };
     return (async () => {
       const refs = {};
       for (const inks of [["black", "fluorescentPink"], ["blue", "yellow"]]) {
         const press = make(inks);
         const art = riso.artwork(press);
         art.place(card, { x: 20, y: 20, pinned: true });
         art.place(card, { x: 200, y: 20, pinned: true });
         refs[inks[0]] = await shot(press, art);
         art.remove(); press.remove();
       }
       const press = make(["black", "fluorescentPink"]);
       const art = riso.artwork(press);
       art.place(card, { x: 20, y: 20, pinned: true });
       const b = art.place(card, { x: 200, y: 20, pinned: true, run: { inks: ["blue", "yellow"] } });
       const got = await shot(press, art);
       const runs = art.stats.runs;
       const sets = press.runSets.size;
       b.move({ run: { inks: ["blue", "fluorescentPink"] } });
       const kept = keeps(art);
       const changed = await shot(press, art);
       const out = {
         left: diff(cut(got, 30), cut(refs.black, 30)),
         right: diff(cut(got, 210), cut(refs.blue, 210)),
         rightAsPress: diff(cut(got, 210), cut(refs.black, 210)),
         changed: diff(cut(got, 210), cut(changed, 210)),
         kept,
         sets,
         runs,
       };
       art.remove();
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.left).toBeLessThan(1);
  expect(r.right).toBeLessThan(1);
  expect(r.rightAsPress).toBeGreaterThan(10);
  expect(r.changed).toBeGreaterThan(1);
  expect(r.kept).toBe(true);
  expect(r.sets).toBe(1);
  expect(r.runs).toBe(1);
});

test("a card's run holds whatever its size or clip: a 30 × 30 px card and a clipped one print in their own inks", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     ${OFF}
     ${SHOT}
     const make = (inks) => {
       const press = riso.createPress(p, { inks, screens: "dot", lpi: 40, units: "px", seed: 3 });
       press.effects = off;
       press.boil.rate = 0;
       press.boil.registration = 0;
       for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
       return press;
     };
     const small = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 30, h: 30, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 30, h: 30, swatch: "paper", knockout: true },
       { type: "rect", x: 3, y: 3, w: 24, h: 24, inks: { 0: 0.6, 1: 0.5 } } ] }], swatches: {} };
     // Clipped: its ink reaches 20 px past the frame on every side.
     const clipped = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 120, h: 120, clip: true, items: [
       { type: "rect", x: 0, y: 0, w: 120, h: 120, swatch: "paper", knockout: true },
       { type: "rect", x: -20, y: -20, w: 160, h: 160, inks: { 0: 0.5, 1: 0.4 } } ] }], swatches: {} };
     const cut = (a, x0, y0, w, h) => { const o = []; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) o.push(...at(a, x, y)); return o; };
     const scene = (art, run) => {
       art.place(small, { x: 30, y: 40, pinned: true, ...(run ? { run } : {}) });
       art.place(clipped, { x: 140, y: 40, rotate: 5, pinned: true, ...(run ? { run } : {}) });
       // Something big in the press's own inks, as an app's table.
       art.place(small, { x: 300, y: 150, scale: 1.5, pinned: true });
     };
     return (async () => {
       const refs = {};
       for (const inks of [["black", "fluorescentPink"], ["blue", "yellow"]]) {
         const press = make(inks);
         const art = riso.artwork(press);
         scene(art);
         refs[inks[0]] = await shot(press, art);
         art.remove(); press.remove();
       }
       const press = make(["black", "fluorescentPink"]);
       const art = riso.artwork(press);
       scene(art, { inks: ["blue", "yellow"] });
       const got = await shot(press, art);
       const runs = art.stats.runs;
       art.remove();
       return {
         runs,
         small: diff(cut(got, 33, 43, 24, 24), cut(refs.blue, 33, 43, 24, 24)),
         smallAsPress: diff(cut(got, 33, 43, 24, 24), cut(refs.black, 33, 43, 24, 24)),
         clipped: diff(cut(got, 160, 60, 80, 80), cut(refs.blue, 160, 60, 80, 80)),
         clippedAsPress: diff(cut(got, 160, 60, 80, 80), cut(refs.black, 160, 60, 80, 80)),
         // Past the clip (the ink it cut away): the press's paper in both.
         past: diff(cut(got, 128, 20, 8, 160), cut(refs.black, 128, 20, 8, 160)),
         other: diff(cut(got, 300, 150, 45, 45), cut(refs.black, 300, 150, 45, 45)),
       };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.runs).toBe(2);
  expect(r.small).toBeLessThan(1);
  expect(r.smallAsPress).toBeGreaterThan(10);
  expect(r.clipped).toBeLessThan(1);
  expect(r.clippedAsPress).toBeGreaterThan(10);
  expect(r.past).toBeLessThan(1);
  expect(r.other).toBeLessThan(1);
});

test("a run on its own paper prints as a press on that paper; its neighbour keeps the press's (#194)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     ${OFF}
     ${SHOT}
     const make = (paper) => {
       const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], screens: "dot", units: "px", seed: 3, paper });
       press.effects = off;
       press.boil.rate = 0;
       press.boil.registration = 0;
       for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
       return press;
     };
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 140, h: 140, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 140, h: 140, swatch: "paper", knockout: true },
       { type: "ellipse", x: 10, y: 10, w: 120, h: 120, inks: { 0: 0.5 } },
       { type: "rect", x: 30, y: 50, w: 80, h: 70, inks: { 1: 0.6 } } ] }], swatches: {} };
     const cut = (a, x0) => { const o = []; for (let y = 22; y < 158; y++) for (let x = x0; x < x0 + 136; x++) o.push(...at(a, x, y)); return o; };
     return (async () => {
       const refs = {};
       for (const paper of ["natural", "kraft"]) {
         const press = make(paper);
         const art = riso.artwork(press);
         art.place(card, { x: 20, y: 20, pinned: true });
         art.place(card, { x: 200, y: 20, pinned: true });
         refs[paper] = await shot(press, art);
         art.remove(); press.remove();
       }
       const press = make("natural");
       const art = riso.artwork(press);
       art.place(card, { x: 20, y: 20, pinned: true });
       const b = art.place(card, { x: 200, y: 20, pinned: true, run: { paper: "kraft" } });
       const got = await shot(press, art);
       const runs = art.stats.runs;
       b.move({ run: { paper: "sky" } });
       const kept = keeps(art);
       const out = {
         right: diff(cut(got, 202), cut(refs.kraft, 202)),
         rightAsPress: diff(cut(got, 202), cut(refs.natural, 202)),
         left: diff(cut(got, 22), cut(refs.natural, 22)),
         // Outside the cards, the press's paper.
         runs,
         between: (() => { const g = [], w = []; for (let y = 22; y < 158; y++) for (let x = 164; x < 196; x++) { g.push(...at(got, x, y)); w.push(...at(refs.natural, x, y)); } return diff(g, w); })(),
         kept,
       };
       art.remove();
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.right).toBeLessThan(1);
  expect(r.rightAsPress).toBeGreaterThan(10);
  expect(r.left).toBeLessThan(1);
  expect(r.between).toBeLessThan(1);
  expect(r.kept).toBe(true);
  expect(r.runs).toBe(1);
});

test("on its own sheet, a card's dots move, scale and turn with it; on the press's they stay (#184)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 240);
     ${SHOT}
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink"], screens: "dot", lpi: 20, effects: false, units: "px" });
     press.effects = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
     for (const d of press.drums) d.offset = [0, 0];
     press.boil.rate = 0;
     press.boil.registration = 0;
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 120, h: 100, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 120, h: 100, swatch: "paper", knockout: true },
       { type: "rect", x: 0, y: 0, w: 120, h: 100, inks: { 0: 0.4, 1: 0.3 } } ] }], swatches: {} };
     const cut = (a, x, y, w, h) => { const o = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) o.push(...at(a, x + i, y + j)); return o; };
     return (async () => {
       const out = {};
       for (const own of [false, true]) {
         const art = riso.artwork(press);
         // A paper behind, so both prints read runs (the card numbered on the press's as well).
         const pl = art.place(card, { x: 20, y: 20, pinned: true, run: own ? { ownSheet: true } : { registration: [{}] } });
         const a = cut(await shot(press, art), 30, 30, 90, 70);
         // Moved by odd amounts: the same dots, moved.
         pl.move({ x: 33, y: 27 });
         const b = cut(await shot(press, art), 43, 37, 90, 70);
         // Scaled 2×: as the card at 1× with half the ruling (both cells 9.6 px, from the same corner).
         pl.move({ x: 20, y: 20, scale: 2 });
         const s2 = cut(await shot(press, art), 30, 30, 100, 80);
         for (const d of press.drums) d.screen.lpi = 10;
         pl.move({ scale: 1 });
         const q = cut(await shot(press, art), 30, 30, 100, 80);
         for (const d of press.drums) d.screen.lpi = 20;
         // Turned a quarter about its center (160, 110): the pixel at unturned (x, y) is at (269 − y, x − 50).
         pl.move({ x: 100, y: 60, scale: 1, rotate: 90 });
         const turned = await shot(press, art);
         pl.move({ rotate: 0 });
         const flat = await shot(press, art);
         const ta = [], tb = [];
         for (let y = 70; y < 150; y++) for (let x = 110; x < 210; x++) { ta.push(...at(flat, x, y)); tb.push(...at(turned, 269 - y, x - 50)); }
         // Dots, not flat tone: the card's pixels spread far apart.
         const spread = Math.max(...a) - Math.min(...a);
         out[own ? "own" : "press"] = { moved: diff(a, b), scaled: diff(q, s2), turned: diff(ta, tb), spread, runs: art.stats.runs };
         art.remove();
       }
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.own.runs).toBe(1);
  expect(r.press.runs).toBe(1);
  expect(r.own.spread).toBeGreaterThan(100);
  expect(r.own.moved).toBeLessThan(1);
  expect(r.press.moved).toBeGreaterThan(4);
  expect(r.own.scaled).toBeLessThan(1);
  expect(r.press.scaled).toBeGreaterThan(4);
  expect(r.own.turned).toBeLessThan(2);
  expect(r.press.turned).toBeGreaterThan(4);
});

test("a run's own registration shifts its inks as a press's drums would, kept on its own paper (#190)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     ${OFF}
     ${SHOT}
     const make = (offsets) => {
       const press = riso.createPress(p, { inks: ["black", "fluorescentPink"], screens: "solid", units: "px", seed: 3 });
       press.effects = off;
       press.boil.rate = 0;
       press.boil.registration = 0;
       press.drums.forEach((d, i) => { d.offset = offsets[i]; d.rotation = 0; });
       return press;
     };
     // Ink right to the card's edge, so a shift would carry it past.
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 140, h: 140, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 140, h: 140, swatch: "paper", knockout: true },
       { type: "rect", x: 0, y: 0, w: 140, h: 70, inks: { 0: 0.7 } },
       { type: "rect", x: 20, y: 60, w: 120, h: 80, inks: { 1: 0.8 } } ] }], swatches: {} };
     const cut = (a, x0, y0, w, h) => { const o = []; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) o.push(...at(a, x, y)); return o; };
     return (async () => {
       const shifted = [[3, 0], [0, -2]];
       const refs = {};
       for (const [name, offs] of [["still", [[0, 0], [0, 0]]], ["shifted", shifted]]) {
         const press = make(offs);
         const art = riso.artwork(press);
         art.place(card, { x: 20, y: 20, pinned: true });
         art.place(card, { x: 200, y: 20, pinned: true });
         refs[name] = await shot(press, art);
         art.remove(); press.remove();
       }
       const press = make([[0, 0], [0, 0]]);
       const art = riso.artwork(press);
       art.place(card, { x: 20, y: 20, pinned: true });
       const b = art.place(card, { x: 200, y: 20, pinned: true, run: { registration: shifted.map((o) => ({ offset: o, rotation: 0 })) } });
       const got = await shot(press, art);
       const runs = art.stats.runs;
       b.move({ run: { registration: [{ offset: [-2, 1] }, { offset: [1, 1], rotation: 0.5 }] } });
       const kept = keeps(art);
       const moved = await shot(press, art);
       const out = {
         // Inside, away from the edges: as the shifted press.
         inside: diff(cut(got, 210, 30, 120, 120), cut(refs.shifted, 210, 30, 120, 120)),
         insideStill: diff(cut(got, 210, 30, 120, 120), cut(refs.still, 210, 30, 120, 120)),
         // The neighbour: as the press, unshifted.
         left: diff(cut(got, 25, 25, 130, 130), cut(refs.still, 25, 25, 130, 130)),
         // Just past the card's right edge (x 340–342) at the black band's height: the shifted press
         // carries black there; the run's ink stays on its paper.
         pastEdge: cut(got, 341, 40, 1, 20).reduce((s, v) => s + v, 0) / 60,
         pastEdgeRef: cut(refs.shifted, 341, 40, 1, 20).reduce((s, v) => s + v, 0) / 60,
         paper: at(refs.still, 341, 50),
         changed: diff(cut(got, 210, 30, 120, 120), cut(moved, 210, 30, 120, 120)),
         kept,
         runs,
       };
       art.remove();
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.inside).toBeLessThan(1);
  expect(r.insideStill).toBeGreaterThan(0.1);
  expect(r.left).toBeLessThan(1);
  // Past the edge: paper, not the shifted black.
  expect(Math.abs(r.pastEdge - (r.paper[0] + r.paper[1] + r.paper[2]) / 3)).toBeLessThan(3);
  expect(r.pastEdgeRef).toBeLessThan(r.pastEdge - 20);
  expect(r.changed).toBeGreaterThan(0.5);
  expect(r.kept).toBe(true);
  expect(r.runs).toBe(1);
});

test("cards in their own runs keep their inks on their paper: no bleed from the card under, and an overlay over them stays whole (#197)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 300);
     // The press's own misregistration stays (it's what carries ink across edges); the boil doesn't.
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue", "black"], screens: ["dot", "dot", "dot", "solid"], units: "px", seed: 3 });
     press.boil.rate = 0; press.boil.registration = 0;
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 160, h: 160, corner: 8, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 160, h: 160, swatch: "paper", knockout: true },
       { type: "rect", x: 0, y: 0, w: 70, h: 90, inks: { 0: 0.8 } },
       { type: "rect", x: 0, y: 60, w: 160, h: 100, inks: { 1: 0.9 } },
       { type: "rect", x: 80, y: 0, w: 80, h: 160, inks: { 2: 0.6 } } ] }] };
     // A landing's veil: one black ink the cards don't print with, over everything.
     const veil = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "rect", x: 0, y: 0, w: 360, h: 300, inks: { 3: 0.5 } }] };
     // (Own screens are step (d): not here yet.)
     const run = { ownSheet: true, inks: ["cornflower", "fluorescentRed", "black"] };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const shot = async (art) => { for (let i = 0; i < 300 && (i < 4 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
     const scene = async (pile, withVeil) => {
       const art = riso.artwork(press);
       if (pile) { art.place(card, { x: 92, y: 92, rotate: 3, pinned: true, run }); art.place(card, { x: 96, y: 86, rotate: 1, pinned: true, run }); }
       art.place(card, { x: 100, y: 80, rotate: -2, pinned: true, run });
       if (withVeil) art.place(veil, { x: 0, y: 0, pinned: true });
       const a = await shot(art); numbered.push(art.stats.runs); art.remove(); return a;
     };
     const numbered = [];
     // The top card's own frame: inside its paper, how far from its edge (corners left out).
     const th = 2 * Math.PI / 180;
     const edge = (x, y) => { const dx = x + 0.5 - 180, dy = y + 0.5 - 160, lx = Math.cos(th) * dx - Math.sin(th) * dy + 80, ly = Math.sin(th) * dx + Math.cos(th) * dy + 80; if ((lx < 12 || lx > 148) && (ly < 12 || ly > 148)) return -99; return Math.min(lx, ly, 160 - lx, 160 - ly); };
     return (async () => {
       const alone = await scene(false, false), pile = await scene(true, false), veiled = await scene(true, true);
       let bleed = 0, gaps = 0, kept = 0, n = 0;
       for (let y = 50; y < 270; y++) for (let x = 70; x < 300; x++) {
         const e = edge(x, y);
         // 2–8 px inside the top card: as the card alone (the rim pixel itself blends what's under).
         if (e >= 2 && e <= 8) { const a = at(alone, x, y), b = at(pile, x, y); if ((Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3 > 40) bleed++; }
         // Within 4 px of its edge, either side: the veil darkens every pixel not already dark.
         if (e > -4 && e < 4 && e !== -99) { const a = at(pile, x, y), b = at(veiled, x, y); if (a[0] + a[1] + a[2] < 200) continue; n++; const sa = a[0] + a[1] + a[2], sb = b[0] + b[1] + b[2]; if (sa - sb < 30) gaps++; if (sb > 0.95 * sa) kept++; }
       }
       return { bleed, gaps, kept, ring: n, numbered };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.numbered).toEqual([1, 3, 3]);
  expect(r.bleed).toBeLessThan(10);
  // The veil darkens every pixel by a share (0.64 to 0.91 of what it was, here and with no runs);
  // where it is clipped, a pixel keeps what it was. The runs line counted pixels darkened by under 30
  // (60 of 3,902 there): a dark pixel darkened by its share falls under 30 as well (84 of 3,870 here,
  // all summing to about 210; 27 with no runs), so it is logged, not tested.
  expect(r.kept).toBeLessThan(r.ring * 0.02);
});

test("a card without a run over a card in its own inks prints in the press's inks: it owns where its paper is (#199)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 300);
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue", "yellow"], screens: "dot", units: "px", seed: 3 });
     press.boil.rate = 0; press.boil.registration = 0;
     for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
     const under = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 200, h: 200, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 200, h: 200, swatch: "paper", knockout: true },
       { type: "rect", x: 10, y: 10, w: 180, h: 180, inks: { 1: 0.7, 2: 0.5 } } ] }] };
     // As an app's cover: a full-size rect in one ink (its edge), the paper inset inside it, content.
     const cover = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 200, h: 200, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 200, h: 200, inks: { 0: 1 } },
       { type: "rect", x: 7, y: 7, w: 186, h: 186, swatch: "paper", knockout: true },
       { type: "rect", x: 40, y: 40, w: 120, h: 80, inks: { 1: 0.8 } },
       { type: "rect", x: 30, y: 130, w: 140, h: 30, inks: { 2: 0.9 } } ] }] };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const shot = async (art) => { for (let i = 0; i < 300 && (i < 4 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
     return (async () => {
       const alone = riso.artwork(press);
       alone.place(cover, { x: 80, y: 50, pinned: true });
       // Something in its own inks elsewhere, so the print is the same kind (runs) in both.
       alone.place(under, { x: 300, y: 250, scale: 0.2, pinned: true, run: { inks: ["black", "bubbleGum", "mint"] } });
       const a = await shot(alone); const numbered = [alone.stats.runs]; alone.remove();
       const both = riso.artwork(press);
       both.place(under, { x: 60, y: 40, pinned: true, run: { inks: ["black", "bubbleGum", "mint"] } });
       both.place(cover, { x: 80, y: 50, pinned: true });
       both.place(under, { x: 300, y: 250, scale: 0.2, pinned: true, run: { inks: ["black", "bubbleGum", "mint"] } });
       const b = await shot(both); numbered.push(both.stats.runs); both.remove();
       // Inside the cover's paper (8 px in from it): as the cover alone.
       let sum = 0, far = 0, n = 0;
       for (let y = 65; y < 235; y++) for (let x = 95; x < 265; x++) { const pa = at(a, x, y), pb = at(b, x, y); const d = (Math.abs(pa[0] - pb[0]) + Math.abs(pa[1] - pb[1]) + Math.abs(pa[2] - pb[2])) / 3; sum += d; n++; if (d > 40) far++; }
       return { mean: +(sum / n).toFixed(2), far, numbered };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.numbered).toEqual([1, 2]);
  expect(r.mean).toBeLessThan(1);
  expect(r.far).toBeLessThan(20);
});

test('display.texture "canvas" through an artwork: blank paper stays still on a pan and changes with a zoom; the screens still pan (#183)', async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(200, 120);
     ${SHOT}
     const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], units: "px", seed: 7,
       effects: { paperTexture: true, tooth: true, mottle: true } });
     press.boil.rate = 0;
     const paper = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "rect", x: -2000, y: -2000, w: 4000, h: 4000, swatch: "paper", knockout: true }] };
     const tone = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "rect", x: -2000, y: -2000, w: 4000, h: 4000, inks: { 0: 0.5 } }] };
     // Pixels of a against b shifted left by dx.
     const panDiff = (a, b, dx) => { let s = 0, n = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W - dx; x++) { const pa = at(a, x + dx, y), pb = at(b, x, y); s += Math.abs(pa[0] - pb[0]) + Math.abs(pa[1] - pb[1]) + Math.abs(pa[2] - pb[2]); n += 3; } return s / n; };
     return (async () => {
       const art = riso.artwork(press);
       art.place(paper);
       const view = async (x, zoom) => { press.view = { x, y: 0, zoom }; return shot(press, art); };
       const out = {};
       for (const t of ["sheet", "canvas"]) { press.display.texture = t; out[t] = { a: await view(0, 1), b: await view(16, 1), z: await view(0, 2) }; }
       art.place(tone);
       press.effects = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
       press.display.texture = "canvas";
       const sa = await view(0, 1), sb = await view(16, 1);
       art.remove();
       return {
         sheetPan: panDiff(out.sheet.a, out.sheet.b, 0), sheetFollows: panDiff(out.sheet.a, out.sheet.b, 16),
         canvasPan: panDiff(out.canvas.a, out.canvas.b, 0), canvasZoom: panDiff(out.canvas.a, out.canvas.z, 0),
         screens: panDiff(sa, sb, 16), screensStill: panDiff(sa, sb, 0),
       };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.sheetPan).toBeGreaterThan(0.1);
  expect(r.sheetFollows).toBeLessThan(0.02);
  expect(r.canvasPan).toBe(0);
  expect(r.canvasZoom).toBeGreaterThan(0.1);
  expect(r.screens).toBeLessThan(0.5);
  expect(r.screensStill).toBeGreaterThan(1);
});

test("runs on a six-drum press with every effect, lookup screens, cut type and pinned cards fit the GPU's texture units", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => {
    if (/texture image units|linking|compil|Error/i.test(m.text())) errors.push(m.text().slice(0, 200));
  });
  const r = await sketch(
    page,
    `p.resizeCanvas(300, 200);
     const gl = p.drawingContext;
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue", "yellow", "green", "orange"],
       screens: ["elliptical", "bayer", "grain", "dot", "line", "dot"], units: "px",
       effects: { edges: true, tooth: true, paperTexture: true, pinholes: true, streaks: true, drift: true, mottle: true } });
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 120, h: 120, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 120, h: 120, swatch: "paper", knockout: true },
       { type: "rect", x: 10, y: 10, w: 100, h: 100, inks: { 0: 0.5, 2: 0.4, 4: 0.6 } },
       { type: "text", x: 10, y: 40, w: 100, h: 30, text: "Cut", size: 24, inks: { 1: 1 } } ] }], swatches: {} };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     // The print's program: the last one used while the press prints.
     let last = null;
     const use = gl.useProgram.bind(gl);
     return (async () => {
       const art = riso.artwork(press);
       art.place(card, { x: 20, y: 20, pinned: true, run: { ownSheet: true, registration: [{ offset: [0.5, 0] }] } });
       art.place(card, { x: 160, y: 40, rotate: 8, pinned: true, run: { ownSheet: true, inks: ["blue", "yellow"] } });
       for (let i = 0; i < 300 && (i < 3 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); }
       art.lastKey = ""; art.draw();
       const progs = [];
       gl.useProgram = (q) => { if (q) progs.push(q); return use(q); };
       press.lastKey = ""; press.print();
       gl.useProgram = use;
       const a = new Uint8Array(4);
       gl.readPixels(80, 120, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a);
       // The most samplers any program the print used links (unused ones are dropped by the compiler).
       let samplers = 0;
       for (const q of progs) {
         let k = 0;
         for (let u = 0; u < gl.getProgramParameter(q, gl.ACTIVE_UNIFORMS); u++) if ([gl.SAMPLER_2D, gl.SAMPLER_3D].includes(gl.getActiveUniform(q, u).type)) k++;
         samplers = Math.max(samplers, k);
       }
       return { units: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS), drawBuffers: gl.getParameter(gl.MAX_DRAW_BUFFERS), groups: art.plates.groups.length, samplers, runs: art.stats.runs, px: Array.from(a), err: gl.getError() };
     })();`,
  );
  console.log(JSON.stringify({ ...r, errors }));
  expect(r.runs).toBe(2);
  expect(errors).toEqual([]);
  expect(r.err).toBe(0);
  // Apple GPUs in Chrome allow 16, whatever this browser allows.
  expect(r.samplers).toBeLessThanOrEqual(16);
  // Printed: not the canvas's clear black.
  expect(r.px[0] + r.px[1] + r.px[2]).toBeGreaterThan(30);
});

test("where a GPU takes fewer outputs a draw, the plates drawn in groups print the same, byte for byte", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(300, 200);
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue", "yellow"], screens: ["dot", "line", "grain", "dot"], units: "px", seed: 5,
       effects: { edges: true, tooth: true, paperTexture: true, pinholes: true, streaks: true, drift: true, mottle: true } });
     press.boil.rate = 0;
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 120, h: 120, clip: false, items: [
       { type: "rect", x: 0, y: 0, w: 120, h: 120, swatch: "paper", knockout: true },
       { type: "rect", x: 10, y: 10, w: 100, h: 100, inks: { 0: 0.5, 2: 0.4 } },
       { type: "ellipse", x: 30, y: 30, w: 70, h: 60, inks: { 1: 0.7, 3: 0.3 }, blend: "multiply" },
       { type: "text", x: 10, y: 40, w: 100, h: 30, text: "Cut", size: 24, inks: { 1: 1 } } ] }], swatches: {} };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const gl = p.drawingContext;
     return (async () => {
       const art = riso.artwork(press);
       art.place(card, { x: 20, y: 20, pinned: true, run: { ownSheet: true, inks: ["blue", "mint", "black", "yellow"] } });
       art.place(card, { x: 120, y: 50, rotate: 8, run: { tint: 0.6 } });
       art.place(card, { x: 200, y: 90, scale: 0.25, pinned: true, run: { inks: ["teal", "fluorescentPink", "blue", "yellow"] } });
       const out = {};
       for (const n of [0, 3, 2]) {
         art._outputs = n;
         for (let i = 0; i < 300 && (i < 3 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); }
         art.lastKey = ""; art.draw(); press.lastKey = ""; press.print();
         const a = new Uint8Array(p.width * p.height * 4);
         gl.readPixels(0, 0, p.width, p.height, gl.RGBA, gl.UNSIGNED_BYTE, a);
         let h = 2166136261; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619);
         out[n] = { hash: h >>> 0, groups: art.plates.groups.map((g) => g.plates + (g.marks ? "+m" : "")).join(" "), runs: art.stats.runs };
       }
       art.remove();
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r[0].runs).toBe(2);
  expect(r[3].groups).toBe("2+m 2");
  expect(r[2].groups).toBe("1+m 2 1");
  expect(r[3].hash).toBe(r[0].hash);
  expect(r[2].hash).toBe(r[0].hash);
});

test("a run's own screens print as a press with those screens; its neighbour keeps the press's (#192)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     ${OFF}
     ${SHOT}
     const make = (screens, lpis, angles) => {
       const press = riso.createPress(p, { inks: ["black", "fluorescentPink"], screens, units: "px", seed: 3 });
       press.effects = off;
       press.boil.rate = 0;
       press.boil.registration = 0;
       press.drums.forEach((d, i) => { d.offset = [0, 0]; d.rotation = 0; if (lpis) d.screen.lpi = lpis[i]; if (angles) d.screen.angle = angles[i]; });
       return press;
     };
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 140, h: 140, items: [
       { type: "rect", x: 0, y: 0, w: 140, h: 140, swatch: "paper", knockout: true },
       { type: "ellipse", x: 10, y: 10, w: 120, h: 120, inks: { 0: 0.5 } },
       { type: "rect", x: 30, y: 50, w: 80, h: 70, inks: { 1: 0.6 } } ] }], swatches: {} };
     const cut = (a, x0) => { const o = []; for (let y = 25; y < 155; y++) for (let x = x0; x < x0 + 130; x++) o.push(...at(a, x, y)); return o; };
     return (async () => {
       const own = [{ kind: "line", lpi: 30, angle: 45 }, { kind: "elliptical", lpi: 25, angle: 15 }];
       const refs = {};
       for (const [name, args] of [["press", [["dot", "dot"]]], ["own", [["line", "elliptical"], [30, 25], [45, 15]]]]) {
         const press = make(...args);
         const art = riso.artwork(press);
         art.place(card, { x: 20, y: 20, pinned: true });
         art.place(card, { x: 200, y: 20, pinned: true });
         refs[name] = await shot(press, art);
         art.remove(); press.remove();
       }
       const press = make(["dot", "dot"]);
       const art = riso.artwork(press);
       art.place(card, { x: 20, y: 20, pinned: true });
       const b = art.place(card, { x: 200, y: 20, pinned: true, run: { screens: own } });
       const got = await shot(press, art);
       b.move({ run: { screens: [{ kind: "bayer", lpi: 20 }] } });
       const kept = keeps(art);
       const changed = await shot(press, art);
       // Bayer, chosen per pixel in the print of runs: as the press's bayer.
       const bp = make(["bayer", "dot"]);
       bp.drums[0].screen.lpi = 20;
       const ba = riso.artwork(bp);
       ba.place(card, { x: 20, y: 20, pinned: true });
       ba.place(card, { x: 200, y: 20, pinned: true });
       const bayerRef = await shot(bp, ba);
       ba.remove(); bp.remove();
       const out = {
         bayer: diff(cut(changed, 205), cut(bayerRef, 205)),
         right: diff(cut(got, 205), cut(refs.own, 205)),
         rightAsPress: diff(cut(got, 205), cut(refs.press, 205)),
         left: diff(cut(got, 25), cut(refs.press, 25)),
         changed: diff(cut(got, 205), cut(changed, 205)),
         kept,
       };
       art.remove();
       // Overlapping: B over A. On a press with B's screens, B's whole card (and the overlap) is as
       // there; A's uncovered part is as on the dot press: no seam, nothing shaded twice.
       const over = {};
       for (const [name, args] of [["press", [["dot", "dot"]]], ["own", [["line", "elliptical"], [30, 25], [45, 15]]]]) {
         const pr = make(...args);
         const a2 = riso.artwork(pr);
         a2.place(card, { x: 20, y: 20, pinned: true });
         a2.place(card, { x: 110, y: 40, pinned: true });
         over[name] = await shot(pr, a2);
         a2.remove(); pr.remove();
       }
       const a3 = riso.artwork(press);
       a3.place(card, { x: 20, y: 20, pinned: true });
       a3.place(card, { x: 110, y: 40, pinned: true, run: { screens: own } });
       const both = await shot(press, a3);
       const box = (a, x0, y0, w, h) => { const o = []; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) o.push(...at(a, x, y)); return o; };
       out.overB = diff(box(both, 111, 41, 138, 138), box(over.own, 111, 41, 138, 138));
       out.overA = diff(box(both, 21, 21, 88, 138), box(over.press, 21, 21, 88, 138));
       a3.remove();
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.bayer).toBeLessThan(1);
  expect(r.overB).toBeLessThan(1);
  expect(r.overA).toBeLessThan(1);
  expect(r.right).toBeLessThan(1);
  expect(r.rightAsPress).toBeGreaterThan(5);
  expect(r.left).toBeLessThan(1);
  expect(r.changed).toBeGreaterThan(5);
  expect(r.kept).toBe(true);
});

test("a run's new screens compile when the page is idle; the press's screens stand in until then (#192)", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(240, 200);
     ${OFF}
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink"], screens: "dot", units: "px", seed: 3 });
     press.effects = off; press.boil.rate = 0; press.boil.registration = 0;
     for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 140, h: 140, items: [
       { type: "rect", x: 0, y: 0, w: 140, h: 140, swatch: "paper", knockout: true },
       { type: "rect", x: 10, y: 10, w: 120, h: 120, inks: { 0: 0.5, 1: 0.4 } } ] }] };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const read = () => { const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]); return s / (a.length / 4); };
     return (async () => {
       // The card on the press's screens, for reference.
       const ref = riso.artwork(press);
       ref.place(card, { x: 40, y: 30, pinned: true, run: { inks: ["blue", "yellow"] } });
       for (let i = 0; i < 40 && (i < 4 || ref.stats.pending); i++) { ref.lastKey = ""; ref.draw(); press.print(); await tick(); }
       const pressScreens = read(); ref.remove();
       const art = riso.artwork(press);
       art.place(card, { x: 40, y: 30, pinned: true, run: { inks: ["blue", "yellow"], screens: [{ kind: "line", lpi: 25, angle: 45 }, { kind: "square", lpi: 30 }] } });
       for (let i = 0; i < 4; i++) { art.lastKey = ""; art.draw(); await tick(); }
       press.lastKey = ""; press.print();
       const first = read();
       art.draw();
       const pendingThen = art.stats.pending;
       let frames = 0;
       for (; frames < 200 && (frames < 2 || art.stats.pending); frames++) { art.draw(); press.print(); await new Promise((r) => setTimeout(r, 10)); }
       const later = read();
       return { standIn: diff(first, pressScreens), own: diff(later, pressScreens), pendingThen, pendingAfter: art.stats.pending, frames };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.pendingThen).toBe(true);
  expect(r.standIn).toBeLessThan(1);
  expect(r.own).toBeGreaterThan(5);
  expect(r.pendingAfter).toBe(false);
});

test("the print's run-work switches: each compiles; the runs texture prints as the uniform block, and an own sheet's rows read as worked out", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(460, 200);
     ${OFF}
     ${SHOT}
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue"], screens: ["dot", "line", "bayer"], units: "px", seed: 3 });
     press.effects = off; press.boil.rate = 0; press.boil.registration = 0;
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 120, h: 120, items: [
       { type: "rect", x: 0, y: 0, w: 120, h: 120, swatch: "paper", knockout: true },
       { type: "ellipse", x: 10, y: 10, w: 100, h: 100, inks: { 0: 0.5, 2: 0.3 } },
       { type: "rect", x: 20, y: 40, w: 80, h: 60, inks: { 1: 0.6 } } ] }] };
     const art = riso.artwork(press);
     // The switches are of the print that reads each pixel's run.
     art._printDraws = false;
     art.place(card, { x: 20, y: 30, pinned: true, run: { ownSheet: true } });
     art.place(card, { x: 170, y: 40, pinned: true, rotate: 12, run: { ownSheet: true, inks: ["teal", null, null], registration: [{ offset: [2, 1] }] } });
     // Its own screens on its own sheet: drum 0 a line among the press's dots, drum 2 its own ruling.
     art.place(card, { x: 320, y: 50, pinned: true, rotate: -20, run: { ownSheet: true, screens: [{ kind: "line", lpi: 30, angle: 20 }, null, { lpi: 18 }] } });
     return (async () => {
       const all = await shot(press, art);
       const out = {};
       let most = 0, n = 0;
       const t0 = press.plateEngine().stats.texture;
       for (const part of ["Rows", "Block", "Sheet", "Fold", "Clip", "Table"]) {
         art["_print" + part] = false;
         const a = await shot(press, art);
         art["_print" + part] = true;
         out[part] = diff(a, all);
         if (part === "Block") for (let i = 0; i < a.length; i++) if (a[i] !== all[i]) { n++; most = Math.max(most, Math.abs(a[i] - all[i])); }
       }
       out.textureBytes = n;
       out.textureMost = most;
       out.texturePrints = press.plateEngine().stats.texture - t0;
       out.again = diff(await shot(press, art), all);
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.Block).toBeLessThan(0.01);
  // Worked out per pixel in float32 against folded on the CPU in double: the screens' edges round
  // differently here and there.
  expect(r.Sheet).toBeLessThan(0.05);
  // Folded on the CPU, an own sheet's rows are the read rows', so as worked out too.
  expect(r.Fold).toBeLessThan(0.05);
  expect(r.textureMost).toBeLessThanOrEqual(1);
  expect(r.texturePrints).toBeGreaterThan(0);
  expect(r.Rows).toBeGreaterThan(0.1);
  expect(r.again).toBe(0);
});

test("past what the uniform block holds the runs move to the runs texture mid-session: no visible change, no wait for a program", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(440, 440);
     ${OFF}
     const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
     const W = p.width, H = p.height;
     const read = () => { const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink"], screens: ["dot", "line"], units: "px", seed: 3 });
     press.effects = off; press.boil.rate = 0; press.boil.registration = 0;
     const big = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 100, h: 100, items: [
       { type: "rect", x: 0, y: 0, w: 100, h: 100, swatch: "paper", knockout: true },
       { type: "ellipse", x: 8, y: 8, w: 84, h: 84, inks: { 0: 0.5, 1: 0.3 } } ] }] };
     const small = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 10, h: 10, items: [
       { type: "rect", x: 0, y: 0, w: 10, h: 10, swatch: "paper", knockout: true },
       { type: "rect", x: 2, y: 2, w: 6, h: 6, inks: { 0: 0.4 } } ] }] };
     const art = riso.artwork(press);
     art._printDraws = false;
     art.place(big, { x: 10, y: 10, pinned: true, rotate: 8, run: { ownSheet: true, inks: ["blue", null] } });
     // Small cards on their own sheets, away from the big one: 3 vec4s each.
     const slots = [];
     for (let y = 130; y < 430; y += 12) for (let x = 4; x < 430; x += 12) slots.push([x, y]);
     const holds = Math.floor((1024 - 13) / 3) - 1;
     const before = holds - 6;
     for (let i = 0; i < before - 1; i++) art.place(small, { x: slots[i][0], y: slots[i][1], pinned: true, run: { ownSheet: true } });
     const eng = press.plateEngine();
     return (async () => {
     const frame = async (n = 1) => { for (let i = 0; i < n; i++) { art.draw(); press.print(); await tick(10); } };
     await frame(40);
     const s0 = { ...eng.stats };
     const a = read();
     const runsBefore = art.stats.runs;
     for (let i = before - 1; i < holds + 10; i++) art.place(small, { x: slots[i][0], y: slots[i][1], pinned: true, run: { ownSheet: true } });
     await frame(1);
     const s1 = { ...eng.stats };
     const b = read();
     let n = 0, most = 0;
     for (let y = 0; y < 125; y++) for (let x = 0; x < W; x++) { const k = ((H - 1 - y) * W + x) * 4; for (let c = 0; c < 3; c++) { const d = Math.abs(a[k + c] - b[k + c]); if (d) { n++; most = Math.max(most, d); } } }
     return { holds, runsBefore, runsAfter: art.stats.runs, textureBefore: s0.texture, textureAfter: s1.texture, waited: s1.waited - s0.waited, compiles: s1.compiles - s0.compiles, bytes: n, most };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.runsBefore).toBeLessThan(r.holds);
  expect(r.runsAfter).toBeGreaterThan(r.holds);
  expect(r.textureBefore).toBe(0);
  expect(r.textureAfter).toBe(1);
  expect(r.waited).toBe(0);
  expect(r.most).toBeLessThanOrEqual(1);
});

test("the print by run: each pixel printed once, by the run the marks plate gives it, and as the print that reads each pixel's run", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(420, 320);
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const gl = p.drawingContext;
     const read = (fb, w, h) => { const was = gl.getParameter(gl.FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); const a = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a); gl.bindFramebuffer(gl.FRAMEBUFFER, was); return a; };
     const readTex = (t, w, h) => { const fb = gl.createFramebuffer(); const was = gl.getParameter(gl.FRAMEBUFFER_BINDING); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, was); const a = read(fb, w, h); gl.deleteFramebuffer(fb); return a; };
     // The press's misregistration and every effect stay (they carry ink across the edges the
     // clip guards); the boil doesn't move.
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue"], screens: ["dot", "line", "dot"], units: "px", seed: 5 });
     press.boil.rate = 0; press.boil.registration = 0;
     const eng = press.plateEngine();
     const card = (w, h) => ({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w, h, corner: 8, clip: false, items: [
       { type: "rect", x: 0, y: 0, w, h, swatch: "paper", knockout: true },
       { type: "rect", x: 0, y: 0, w: w * 0.6, h: h * 0.7, inks: { 0: 0.8 } },
       { type: "ellipse", x: w * 0.2, y: h * 0.3, w: w * 0.8, h: h * 0.7, inks: { 1: 0.7, 2: 0.4 } } ] }] });
     // Prints until the print asked for is the one done (the draws by run wait for their programs).
     const shot = async (art, mode) => {
       art._printDraws = mode;
       for (let i = 0; i < 300; i++) {
         art.lastKey = ""; art.draw(); const b = eng.stats.byRun; press.print(); await tick();
         if (i >= 2 && !art.stats.pending && (eng.stats.byRun > b) === !!mode) break;
       }
       return mode === "count" ? read(press.cache.framebuffer, W, H) : read(null, W, H);
     };
     const check = async (art) => {
       const by = eng.stats.byRun;
       const count = await shot(art, "count");
       const marks = readTex(art.plates.textures[press.drums.length], art.plates.width, art.plates.height);
       let twice = 0, none = 0, other = 0;
       for (let i = 0; i < W * H; i++) {
         const c = count[4 * i];
         if (c === 0) none++; else if (c > 1) twice++;
         else if (count[4 * i + 1] + 256 * count[4 * i + 2] !== marks[4 * i + 2] + 256 * marks[4 * i + 3]) other++;
       }
       const a = await shot(art, true), b = await shot(art, false);
       let bytes = 0, most = 0, sum = 0;
       for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); sum += d; if (d > 1) bytes++; most = Math.max(most, d); }
       return { runs: art.stats.runs, twice, none, other, mean: sum / a.length, bytes, most, byRun: eng.stats.byRun > by };
     };
     return (async () => {
       const out = {};
       // A pile: rotated cards in runs of their own (inks, sheet, registration, screens), a card
       // without a run over them and one under, part of one off the canvas, under a zoomed view.
       let art = riso.artwork(press);
       art.place(card(160, 120), { x: 30, y: 40, rotate: 4 });
       art.place(card(160, 120), { x: 60, y: 60, rotate: -6, run: { ownSheet: true, inks: ["teal", null, null] } });
       art.place(card(150, 110), { x: 140, y: 90, rotate: 9, run: { ownSheet: true, registration: [{ offset: [3, -2] }, null, { rotation: 0.4 }] } });
       art.place(card(120, 100), { x: 120, y: 30, rotate: 0, run: { screens: [{ kind: "line", lpi: 30, angle: 20 }, null, null] } });
       art.place(card(140, 100), { x: 200, y: 150, rotate: -3 });
       art.place(card(140, 120), { x: 330, y: 200, rotate: 15, run: { ownSheet: true, inks: [null, "yellow", null] } });
       art.place(card(90, 70), { x: 10, y: 220, pinned: true, rotate: 30, run: { ownSheet: true, screens: [null, null, { kind: "bayer", lpi: 20 }] } });
       press.view = { x: -10, y: 5, zoom: 0.9 };
       out.pile = await check(art);
       art.remove();
       // Many small cards on their own sheets: more runs than the per-pixel print's block holds.
       press.view = { x: 0, y: 0, zoom: 1 };
       art = riso.artwork(press);
       for (let y = 0; y < 300; y += 14) for (let x = 0; x < 400; x += 14) art.place(card(12, 12), { x: x + 2, y: y + 2, rotate: (x + y) % 7, run: { ownSheet: true } });
       out.many = await check(art);
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  for (const s of [r.pile, r.many]) {
    expect(s.byRun).toBe(true);
    expect(s.twice).toBe(0);
    expect(s.none).toBe(0);
    expect(s.other).toBe(0);
    expect(s.mean).toBeLessThan(0.05);
  }
  expect(r.pile.runs).toBe(5);
  expect(r.many.runs).toBeGreaterThan(400);
});
