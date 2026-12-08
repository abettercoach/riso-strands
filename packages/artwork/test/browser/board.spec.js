// The board (#174): each placement kept as separations and composited every frame must print what
// drawing every shape every frame prints.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

/** A card: paper filling a rounded frame, a pattern, an ellipse in two inks, a word, a border. */
const CARD = `(tilt) => ({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 160, h: 120, corner: 10, border: { width: 2, swatch: "ink" }, items: [
  { type: "rect", x: 0, y: 0, w: 160, h: 120, swatch: "paper", knockout: true },
  { type: "rect", x: 10, y: 10, w: 140, h: 50, inks: { 1: 0.8 }, pattern: { kind: "lines", angle: 30 + tilt, spacing: 6, weight: 0.4 } },
  { type: "ellipse", x: 90, y: 50, w: 60, h: 60, inks: { 0: 0.6, 2: 0.7 } },
  { type: "text", x: 10, y: 70, w: 140, h: 40, text: "Values", size: 26, inks: { 0: 1 } },
] }], swatches: { ink: { inks: { 0: 1 } } } })`;

/** Places the scene on `art`, draws until nothing is pending, returns every drum and marks layer. */
const SCENE = `
  const card = ${CARD};
  const placeAll = (art) => {
    art.place(card(0), { x: 20, y: 20, pinned: true });
    art.place(card(7), { x: 120, y: 60, rotate: 7, pinned: true });
    art.place(card(-12), { x: 230, y: 30, rotate: -12, scale: 1.2, pinned: true });
    // A stack: the bottom card entirely under the top one.
    art.place(card(3), { x: 40, y: 160, pinned: true });
    art.place(card(5), { x: 36, y: 156, scale: 1.1, pinned: true });
    // On the sheet, through a zoomed view.
    art.place(card(-4), { x: 150, y: 120, rotate: -4 });
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const read = () => press.drums.flatMap((d) => [d.framebuffer, d.marks].map((f) => { f.loadPixels(); return Array.from(f.pixels); }));
  const run = async (art) => {
    placeAll(art);
    for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); await tick(); }
    return read();
  };`;

test("the board prints what drawing every shape prints: turned, stacked, overlapping, on the sheet", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(420, 320);
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue"], screens: "solid", effects: false, units: "px" });
     for (const d of press.drums) d.offset = [0, 0];
     press.view.zoom = 1.3; press.view.x = 20; press.view.y = 10;
     ${SCENE}
     return (async () => {
       const classic = riso.artwork(press);
       const want = await run(classic);
       classic.remove();
       const boarded = riso.artwork(press, { board: true });
       const got = await run(boarded);
       const W = p.width, H = p.height;
       // Edges of turned, scaled or zoomed cards are resampled (exact at rest is #177): compare
       // after a 3 × 3 blur, which tolerates that but not a card missing, moved, flipped or out of order.
       const blur = (a) => { const o = new Float32Array(W * H); for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += a[((y + dy) * W + x + dx) * 4]; o[y * W + x] = s / 9; } return o; };
       const out = { layers: [], card1: [], stats: boarded.board.stats };
       for (let l = 0; l < want.length; l++) {
         const bw = blur(want[l]), bg = blur(got[l]);
         let sum = 0, far = 0;
         for (let i = 0; i < W * H; i++) { const d = Math.abs(bw[i] - bg[i]); sum += d; if (d > 64) far++; }
         out.layers.push({ mean: +(sum / (W * H)).toFixed(3), far: +(100 * far / (W * H)).toFixed(3) });
       }
       // The pinned mark (marks' green), which anchors the screens and texture to the screen: the
       // same pixels pinned, give or take resampled edges.
       out.pinned = [];
       for (let l = 1; l < want.length; l += 2) {
         let wrong = 0;
         for (let i = 0; i < W * H; i++) if ((want[l][i * 4 + 1] > 127) !== (got[l][i * 4 + 1] > 127)) wrong++;
         out.pinned.push(+(100 * wrong / (W * H)).toFixed(3));
       }
       // The first card, unturned on whole pixels and overlapped by nothing there: as drawn.
       for (let l = 0; l < want.length; l += 2) {
         let sum = 0, n = 0;
         for (let y = 16; y < 100; y++) for (let x = 16; x < 118; x++) { const i = (y * W + x) * 4; sum += Math.abs(want[l][i] - got[l][i]); n++; }
         out.card1.push(+(sum / n).toFixed(3));
       }
       return out;
     })();`,
  );
  console.log(JSON.stringify({ layers: r.layers, card1: r.card1, pinned: r.pinned }));
  for (const m of r.card1) expect(m).toBeLessThan(0.5);
  for (const w of r.pinned) expect(w).toBeLessThan(0.5);
  for (const l of r.layers) {
    expect(l.mean).toBeLessThan(3);
    expect(l.far).toBeLessThan(0.5);
  }
  expect(r.stats.made).toBeGreaterThan(0);
});

test("a run's tint: less ink on both paths alike, no new separations, 0 prints paper", async ({ page }) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(420, 320);
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue"], screens: "solid", effects: false, units: "px" });
     for (const d of press.drums) d.offset = [0, 0];
     const card = ${CARD};
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const settle = async (art) => { for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); await tick(); } };
     // The first card's drums, where it's unturned on whole pixels.
     const area = () => press.drums.map((d) => { d.framebuffer.loadPixels(); const px = d.framebuffer.pixels, W = p.width; let s = 0, n = 0; for (let y = 16; y < 100; y++) for (let x = 16; x < 118; x++) { s += px[(y * W + x) * 4]; n++; } return s / n; });
     return (async () => {
       const out = {};
       for (const board of [false, true]) {
         const art = riso.artwork(press, board ? { board: true } : {});
         const a = art.place(card(0), { x: 20, y: 20, pinned: true });
         art.place(card(7), { x: 150, y: 60, rotate: 7, pinned: true, run: { tint: 0.5 } });
         await settle(art);
         const full = area();
         a.move({ run: { tint: 0.4 } });
         await settle(art);
         const made = board ? art.board.stats.made : 0;
         const tinted = area();
         a.move({ run: { tint: 0 } });
         await settle(art);
         const none = area();
         a.move({ run: { tint: 0.7 } });
         await settle(art);
         out[board ? "board" : "classic"] = { full, tinted, none, newTiles: board ? art.board.stats.made - made : 0 };
         art.remove();
       }
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  for (const k of ["classic", "board"]) {
    r[k].full.forEach((v, i) => {
      expect(Math.abs(r[k].tinted[i] - 0.4 * v)).toBeLessThan(1);
      expect(r[k].none[i]).toBeLessThan(0.5);
    });
  }
  r.board.tinted.forEach((v, i) => {
    expect(Math.abs(v - r.classic.tinted[i])).toBeLessThan(0.5);
  });
  expect(r.board.newTiles).toBe(0);
});

test("on its own sheet, a card's dots move, scale and turn with it; on the press's they stay", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 240);
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink"], screens: "dot", lpi: 20, effects: false, units: "px" });
     press.effects = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
     for (const d of press.drums) d.offset = [0, 0];
     press.boil.rate = 0;
     press.boil.registration = 0;
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 120, h: 100, items: [
       { type: "rect", x: 0, y: 0, w: 120, h: 100, swatch: "paper", knockout: true },
       { type: "rect", x: 0, y: 0, w: 120, h: 100, inks: { 0: 0.4, 1: 0.3 } } ] }], swatches: {} };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const shot = async (art) => { for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     // RGB at canvas (x, y), y down (GL rows are bottom-up).
     const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
     const cut = (a, x, y, w, h) => { const o = []; for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) o.push(...at(a, x + i, y + j)); return o; };
     const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
     return (async () => {
       const out = {};
       for (const own of [false, true]) {
         const art = riso.artwork(press, { board: true });
         const pl = art.place(card, { x: 20, y: 20, pinned: true, run: { ownSheet: own } });
         const a = cut(await shot(art), 30, 30, 90, 70);
         // Moved by odd amounts: the same dots, moved.
         pl.move({ x: 33, y: 27 });
         const b = cut(await shot(art), 43, 37, 90, 70);
         // Scaled 2×: as the card at 1× with half the ruling (both cells 9.6 px, from the same corner).
         pl.move({ x: 20, y: 20, scale: 2 });
         const s2 = cut(await shot(art), 30, 30, 100, 80);
         for (const d of press.drums) d.screen.lpi = 10;
         pl.move({ scale: 1 });
         const q = cut(await shot(art), 30, 30, 100, 80);
         for (const d of press.drums) d.screen.lpi = 20;
         // Turned a quarter about its center (160, 110): the pixel at unturned (x, y) is at (269 − y, x − 50).
         pl.move({ x: 100, y: 60, scale: 1, rotate: 90 });
         const turned = await shot(art);
         pl.move({ rotate: 0 });
         const flat = await shot(art);
         const ta = [], tb = [];
         for (let y = 70; y < 150; y++) for (let x = 110; x < 210; x++) { ta.push(...at(flat, x, y)); tb.push(...at(turned, 269 - y, x - 50)); }
         // Dots, not flat tone: the card's pixels spread far apart.
         const spread = Math.max(...a) - Math.min(...a);
         out[own ? "own" : "press"] = { moved: diff(a, b), scaled: diff(q, s2), turned: diff(ta, tb), table: !!press.runs, spread, format: press.runs?.table?.format ?? null };
         art.remove();
       }
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.own.table).toBe(true);
  // 8-bit: float textures can't be rendered to on every GPU (not on iPhones).
  expect(r.own.format).not.toBe("float");
  expect(r.own.spread).toBeGreaterThan(100);
  expect(r.own.moved).toBeLessThan(1);
  expect(r.press.moved).toBeGreaterThan(4);
  expect(r.own.scaled).toBeLessThan(1);
  expect(r.press.scaled).toBeGreaterThan(4);
  expect(r.own.turned).toBeLessThan(2);
  expect(r.press.turned).toBeGreaterThan(4);
});

test("a shape covers only the drums it inks or knocks out: an overlay in one ink leaves the others under it", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(300, 200);
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue", "yellow"], screens: "solid", effects: false, units: "px" });
     for (const d of press.drums) d.offset = [0, 0];
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 160, h: 120, items: [
       { type: "rect", x: 0, y: 0, w: 160, h: 120, swatch: "paper", knockout: true },
       { type: "rect", x: 10, y: 10, w: 140, h: 100, inks: { 0: 0.5, 1: 0.6, 2: 0.4 } } ] }], swatches: {} };
     // A landing's dark layer: one ink, over everything, no frame.
     const veil = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "rect", x: 0, y: 0, w: 300, h: 200, inks: { 3: 0.3 } }] };
     // A label in one ink over the card; and a full frame of one ink (not paper) over the card.
     const label = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "rect", x: 0, y: 0, w: 60, h: 30, inks: { 0: 1 } }] };
     const tintFrame = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 300, h: 200, items: [{ type: "rect", x: 0, y: 0, w: 300, h: 200, inks: { 2: 0.2 } }] }] };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const read = () => press.drums.map((d) => { d.framebuffer.loadPixels(); return Array.from(d.framebuffer.pixels); });
     const run = async (board, extra) => {
       const art = riso.artwork(press, board ? { board: true } : {});
       art.place(card, { x: 20, y: 20, pinned: true });
       for (const [a, x, y] of extra) art.place(a, { x, y, pinned: true });
       for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); await tick(); }
       const out = read();
       art.remove();
       return out;
     };
     const W = p.width;
     const at = (layers, x, y) => layers.map((l) => l[(y * W + x) * 4]);
     return (async () => {
       const out = {};
       for (const [name, extra] of [["veil", [[veil, 0, 0]]], ["label", [[label, 40, 40]]], ["tintFrame", [[tintFrame, 0, 0]]]]) {
         const want = await run(false, extra), got = await run(true, extra);
         out[name] = { want: at(want, 60, 60), got: at(got, 60, 60) };
       }
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  for (const k of Object.keys(r))
    r[k].want.forEach((v, i) => {
      expect(Math.abs(r[k].got[i] - v)).toBeLessThan(3);
    });
});

test("a run in its own inks prints as a press with those inks; its neighbours keep the press's", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     const off = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
     const make = (inks) => {
       const press = riso.createPress(p, { inks, screens: "dot", lpi: 20, units: "px", seed: 3 });
       press.effects = off;
       press.boil.rate = 0;
       press.boil.registration = 0;
       for (const d of press.drums) d.offset = [0, 0];
       return press;
     };
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 140, h: 140, items: [
       { type: "rect", x: 0, y: 0, w: 140, h: 140, swatch: "paper", knockout: true },
       { type: "ellipse", x: 10, y: 10, w: 120, h: 120, inks: { 0: 0.6 } },
       { type: "rect", x: 30, y: 50, w: 80, h: 70, inks: { 1: 0.8 } } ] }], swatches: {} };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const shot = async (press, art) => { for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
     const cut = (a, x0) => { const o = []; for (let y = 40; y < 150; y++) for (let x = x0; x < x0 + 110; x++) o.push(...at(a, x, y)); return o; };
     const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
     return (async () => {
       // References: both cards on a black-pink press, and both on a blue-yellow one.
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
       const art = riso.artwork(press, { board: true });
       art.place(card, { x: 20, y: 20, pinned: true });
       const b = art.place(card, { x: 200, y: 20, pinned: true, run: { inks: ["blue", "yellow"] } });
       const got = await shot(press, art);
       const made = art.board.stats.made;
       b.move({ run: { inks: ["blue", "fluorescentPink"] } });
       await shot(press, art);
       const out = {
         left: diff(cut(got, 30), cut(refs.black, 30)),
         right: diff(cut(got, 210), cut(refs.blue, 210)),
         rightAsPress: diff(cut(got, 210), cut(refs.black, 210)),
         newTiles: art.board.stats.made - made,
         sets: press.runs.sets.length,
       };
       art.remove();
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.left).toBeLessThan(1);
  expect(r.right).toBeLessThan(1);
  expect(r.rightAsPress).toBeGreaterThan(10);
  expect(r.newTiles).toBe(0);
  expect(r.sets).toBe(1);
});

test("runs on a six-drum press with every effect, lookup screens, cut type and pinned cards fit the GPU's texture units", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => {
    if (/texture image units|linking shader|Error/i.test(m.text())) errors.push(m.text().slice(0, 200));
  });
  const r = await sketch(
    page,
    `p.resizeCanvas(300, 200);
     const gl = p.drawingContext;
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue", "yellow", "green", "orange"],
       screens: ["elliptical", "bayer", "grain", "dot", "line", "dot"], units: "px",
       effects: { edges: true, tooth: true, paperTexture: true, pinholes: true, streaks: true, drift: true, mottle: true } });
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 120, h: 120, items: [
       { type: "rect", x: 0, y: 0, w: 120, h: 120, swatch: "paper", knockout: true },
       { type: "rect", x: 10, y: 10, w: 100, h: 100, inks: { 0: 0.5, 2: 0.4, 4: 0.6 } },
       { type: "text", x: 10, y: 40, w: 100, h: 30, text: "Cut", size: 24, inks: { 1: 1 } } ] }], swatches: {} };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       const art = riso.artwork(press, { board: true });
       art.place(card, { x: 20, y: 20, pinned: true, run: { ownSheet: true } });
       art.place(card, { x: 160, y: 40, rotate: 8, pinned: true, run: { ownSheet: true, inks: ["blue", "yellow"] } });
       for (let i = 0; i < 300 && (i < 3 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); }
       const a = new Uint8Array(4);
       gl.readPixels(80, 120, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, a);
       // The print's samplers in use, as linked (unused ones are dropped by the compiler).
       const prog = press.printer.shader._glProgram;
       let samplers = 0;
       const names = [];
       for (let k = 0; k < gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS); k++) if (gl.getActiveUniform(prog, k).type === gl.SAMPLER_2D) { samplers++; names.push(gl.getActiveUniform(prog, k).name); }
       globalThis.__names = names;
       return { names: globalThis.__names, units: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS), samplers, key: press.printerKey, px: Array.from(a) };
     })();`,
  );
  console.log(JSON.stringify({ ...r, errors }));
  expect(r.key).toContain("|true");
  expect(errors).toEqual([]);
  // Apple GPUs in Chrome allow 16, whatever this browser allows.
  expect(r.samplers).toBeLessThanOrEqual(16);
  // Printed: not the canvas's clear black.
  expect(r.px[0] + r.px[1] + r.px[2]).toBeGreaterThan(30);
});

test("a run's own registration shifts its inks as a press's drums would, kept on its own paper", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     const off = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
     const make = (offsets) => {
       const press = riso.createPress(p, { inks: ["black", "fluorescentPink"], screens: "solid", units: "px", seed: 3 });
       press.effects = off;
       press.boil.rate = 0;
       press.boil.registration = 0;
       press.drums.forEach((d, i) => { d.offset = offsets[i]; d.rotation = 0; });
       return press;
     };
     // Ink right to the card's edge, so a shift would carry it past.
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 140, h: 140, items: [
       { type: "rect", x: 0, y: 0, w: 140, h: 140, swatch: "paper", knockout: true },
       { type: "rect", x: 0, y: 0, w: 140, h: 70, inks: { 0: 0.7 } },
       { type: "rect", x: 20, y: 60, w: 120, h: 80, inks: { 1: 0.8 } } ] }], swatches: {} };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const shot = async (press, art) => { for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
     const cut = (a, x0, y0, w, h) => { const o = []; for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) o.push(...at(a, x, y)); return o; };
     const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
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
       const art = riso.artwork(press, { board: true });
       art.place(card, { x: 20, y: 20, pinned: true });
       const b = art.place(card, { x: 200, y: 20, pinned: true, run: { registration: shifted.map((o) => ({ offset: o, rotation: 0 })) } });
       const got = await shot(press, art);
       const made = art.board.stats.made;
       b.move({ run: { registration: [{ offset: [-2, 1] }, { offset: [1, 1], rotation: 0.5 }] } });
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
         newTiles: art.board.stats.made - made,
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
  expect(r.newTiles).toBe(0);
});

test("a run's own screens print as a press with those screens; its neighbour keeps the press's", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     const off = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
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
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const shot = async (press, art) => { for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
     const cut = (a, x0) => { const o = []; for (let y = 25; y < 155; y++) for (let x = x0; x < x0 + 130; x++) o.push(...at(a, x, y)); return o; };
     const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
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
       const art = riso.artwork(press, { board: true });
       art.place(card, { x: 20, y: 20, pinned: true });
       const b = art.place(card, { x: 200, y: 20, pinned: true, run: { screens: own } });
       const got = await shot(press, art);
       const made = art.board.stats.made;
       b.move({ run: { screens: [{ kind: "bayer", lpi: 20 }] } });
       const changed = await shot(press, art);
       // Bayer, computed in the print of runs: as the press's bayer from its lookup texture.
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
         newTiles: art.board.stats.made - made,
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
       const a3 = riso.artwork(press, { board: true });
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
  expect(r.newTiles).toBe(0);
});

test("a run on its own paper prints as a press on that paper; its neighbour keeps the press's", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 200);
     const off = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
     const make = (paper) => {
       const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], screens: "dot", units: "px", seed: 3, paper });
       press.effects = off;
       press.boil.rate = 0;
       press.boil.registration = 0;
       for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
       return press;
     };
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 140, h: 140, items: [
       { type: "rect", x: 0, y: 0, w: 140, h: 140, swatch: "paper", knockout: true },
       { type: "ellipse", x: 10, y: 10, w: 120, h: 120, inks: { 0: 0.5 } },
       { type: "rect", x: 30, y: 50, w: 80, h: 70, inks: { 1: 0.6 } } ] }], swatches: {} };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const shot = async (press, art) => { for (let i = 0; i < 300 && (i < 2 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
     const cut = (a, x0) => { const o = []; for (let y = 22; y < 158; y++) for (let x = x0; x < x0 + 136; x++) o.push(...at(a, x, y)); return o; };
     const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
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
       const art = riso.artwork(press, { board: true });
       art.place(card, { x: 20, y: 20, pinned: true });
       const b = art.place(card, { x: 200, y: 20, pinned: true, run: { paper: "kraft" } });
       const got = await shot(press, art);
       const made = art.board.stats.made;
       b.move({ run: { paper: "sky" } });
       await shot(press, art);
       const out = {
         right: diff(cut(got, 202), cut(refs.kraft, 202)),
         rightAsPress: diff(cut(got, 202), cut(refs.natural, 202)),
         left: diff(cut(got, 22), cut(refs.natural, 22)),
         // Outside the cards, the press's paper.
         board: (() => { const g = [], w = []; for (let y = 22; y < 158; y++) for (let x = 164; x < 196; x++) { g.push(...at(got, x, y)); w.push(...at(refs.natural, x, y)); } return diff(g, w); })(),
         newTiles: art.board.stats.made - made,
       };
       art.remove();
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.right).toBeLessThan(1);
  expect(r.rightAsPress).toBeGreaterThan(10);
  expect(r.left).toBeLessThan(1);
  expect(r.board).toBeLessThan(1);
  expect(r.newTiles).toBe(0);
});

test("at rest, turned, scaled and zoomed cards print as drawn exactly, not resampled", async ({ page }) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(420, 320);
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue"], screens: "solid", effects: false, units: "px" });
     for (const d of press.drums) d.offset = [0, 0];
     press.view.zoom = 1.3; press.view.x = 20; press.view.y = 10;
     const small = (tilt) => ({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 150, h: 110, corner: 6, items: [
       { type: "rect", x: 0, y: 0, w: 150, h: 110, swatch: "paper", knockout: true },
       { type: "text", x: 8, y: 8, w: 134, h: 94, text: "Small type on a turned card: belonging, beauty, function, power, ambition (" + tilt + ")", size: 9, inks: { 0: 1 } },
       { type: "ellipse", x: 90, y: 60, w: 50, h: 40, inks: { 1: 0.6, 2: 0.5 } } ] }] });
     const placeAll = (art) => {
       art.place(small(7), { x: 20, y: 20, rotate: 7, pinned: true });
       art.place(small(-12), { x: 200, y: 30.4, rotate: -12, scale: 1.15, pinned: true });
       art.place(small(3), { x: 130, y: 150, rotate: 3 });
     };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const read = () => press.drums.map((d) => { d.framebuffer.loadPixels(); return Array.from(d.framebuffer.pixels); });
     const printed = () => { press.print(); const gl = p.drawingContext; const W = p.width * p.pixelDensity(), H = p.height * p.pixelDensity(); const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const run = async (art) => { placeAll(art); for (let i = 0; i < 300 && (i < 4 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); await tick(); } return printed(); };
     return (async () => {
       const classic = riso.artwork(press);
       const want = await run(classic);
       classic.remove();
       const cmp = (got) => { let sum = 0, far = 0, n = 0; for (let i = 0; i < want.length; i += 4) for (let c = 0; c < 3; c++) { const d = Math.abs(want[i + c] - got[i + c]); sum += d; if (d > 32) far++; n++; } return { mean: +(sum / n).toFixed(3), far: +(100 * far / n).toFixed(3) }; };
       const out = {};
       for (const [name, o] of [["resampled", { exact: false }], ["exact", {}]]) {
         const boarded = riso.artwork(press, { board: o });
         out[name] = { ...cmp(await run(boarded)), exact: boarded.board.stats.exact };
         boarded.remove();
       }
       return out;
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.exact.exact).toBeGreaterThan(0);
  // Drawn exactly at rest: well below resampled. (What's left is small type set as line stamps,
  // which the board draws a little differently even unturned on whole pixels: #177.)
  expect(r.exact.mean).toBeLessThan(r.resampled.mean * 0.75);
  expect(r.exact.far).toBeLessThan(r.resampled.far);
});

test("cards in their own runs keep their inks on their paper: no bleed from the card under, and an overlay over them stays whole", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 300);
     // The press's own misregistration stays (it's what carries ink across edges); the boil doesn't.
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue", "black"], screens: ["dot", "dot", "dot", "solid"], units: "px", seed: 3 });
     press.boil.rate = 0; press.boil.registration = 0;
     const card = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 160, h: 160, corner: 8, items: [
       { type: "rect", x: 0, y: 0, w: 160, h: 160, swatch: "paper", knockout: true },
       { type: "rect", x: 0, y: 0, w: 70, h: 90, inks: { 0: 0.8 } },
       { type: "rect", x: 0, y: 60, w: 160, h: 100, inks: { 1: 0.9 } },
       { type: "rect", x: 80, y: 0, w: 80, h: 160, inks: { 2: 0.6 } } ] }] };
     // A landing's veil: one black ink the cards don't print with, over everything.
     const veil = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "rect", x: 0, y: 0, w: 360, h: 300, inks: { 3: 0.5 } }] };
     const run = { ownSheet: true, inks: ["cornflower", "fluorescentRed", "black"], screens: [{ kind: "elliptical", lpi: 28, angle: 45 }, { kind: "line", lpi: 10, angle: 15 }] };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const W = p.width, H = p.height;
     const shot = async (art) => { for (let i = 0; i < 300 && (i < 4 || art.stats.pending); i++) { art.lastKey = ""; art.draw(); press.print(); await tick(); } press.print(); const gl = p.drawingContext; const a = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const at = (a, x, y) => { const k = ((H - 1 - y) * W + x) * 4; return [a[k], a[k + 1], a[k + 2]]; };
     const scene = async (pile, withVeil) => {
       const art = riso.artwork(press, { board: true });
       if (pile) { art.place(card, { x: 92, y: 92, rotate: 3, pinned: true, run }); art.place(card, { x: 96, y: 86, rotate: 1, pinned: true, run }); }
       art.place(card, { x: 100, y: 80, rotate: -2, pinned: true, run });
       if (withVeil) art.place(veil, { x: 0, y: 0, pinned: true });
       const a = await shot(art); art.remove(); return a;
     };
     // The top card's own frame: inside its paper, how far from its edge (corners left out).
     const th = 2 * Math.PI / 180;
     const edge = (x, y) => { const dx = x + 0.5 - 180, dy = y + 0.5 - 160, lx = Math.cos(th) * dx - Math.sin(th) * dy + 80, ly = Math.sin(th) * dx + Math.cos(th) * dy + 80; if ((lx < 12 || lx > 148) && (ly < 12 || ly > 148)) return -99; return Math.min(lx, ly, 160 - lx, 160 - ly); };
     return (async () => {
       const alone = await scene(false, false), pile = await scene(true, false), veiled = await scene(true, true);
       let bleed = 0, gaps = 0, n = 0;
       for (let y = 50; y < 270; y++) for (let x = 70; x < 300; x++) {
         const e = edge(x, y);
         // 2–8 px inside the top card: as the card alone (the rim pixel itself blends what's under).
         if (e >= 2 && e <= 8) { const a = at(alone, x, y), b = at(pile, x, y); if ((Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3 > 40) bleed++; }
         // Within 4 px of its edge, either side: the veil darkens every pixel not already dark.
         if (e > -4 && e < 4 && e !== -99) { const a = at(pile, x, y), b = at(veiled, x, y); if (a[0] + a[1] + a[2] < 200) continue; n++; if (a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]) < 30) gaps++; }
       }
       return { bleed, gaps, ring: n };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.bleed).toBeLessThan(10);
  expect(r.gaps).toBeLessThan(r.ring * 0.02);
});

test("a card without a run over a card in its own inks prints in the press's inks: it owns where it covers every drum", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 300);
     const press = riso.createPress(p, { inks: ["black", "fluorescentPink", "blue", "yellow"], screens: "dot", units: "px", seed: 3 });
     press.boil.rate = 0; press.boil.registration = 0;
     for (const d of press.drums) { d.offset = [0, 0]; d.rotation = 0; }
     const under = { schema: "riso-artwork", version: 1, units: "px", items: [{ type: "frame", w: 200, h: 200, items: [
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
       const alone = riso.artwork(press, { board: true });
       alone.place(cover, { x: 80, y: 50, pinned: true });
       // Something in its own inks elsewhere, so the print is the same kind (runs) in both.
       alone.place(under, { x: 300, y: 250, scale: 0.2, pinned: true, run: { inks: ["black", "bubbleGum", "mint"] } });
       const a = await shot(alone); alone.remove();
       const both = riso.artwork(press, { board: true });
       both.place(under, { x: 60, y: 40, pinned: true, run: { inks: ["black", "bubbleGum", "mint"] } });
       both.place(cover, { x: 80, y: 50, pinned: true });
       both.place(under, { x: 300, y: 250, scale: 0.2, pinned: true, run: { inks: ["black", "bubbleGum", "mint"] } });
       const b = await shot(both); both.remove();
       // Inside the cover's paper (8 px in from it): as the cover alone.
       let sum = 0, far = 0, n = 0;
       for (let y = 65; y < 235; y++) for (let x = 95; x < 265; x++) { const pa = at(a, x, y), pb = at(b, x, y); const d = (Math.abs(pa[0] - pb[0]) + Math.abs(pa[1] - pb[1]) + Math.abs(pa[2] - pb[2])) / 3; sum += d; n++; if (d > 40) far++; }
       return { mean: +(sum / n).toFixed(2), far };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.mean).toBeLessThan(1);
  expect(r.far).toBeLessThan(20);
});

test("a run's new screens compile when the page is idle; the press's screens stand in until then", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(240, 200);
     const off = Object.fromEntries(["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift", "mottle"].map((e) => [e, false]));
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
       const ref = riso.artwork(press, { board: true });
       ref.place(card, { x: 40, y: 30, pinned: true, run: { inks: ["blue", "yellow"] } });
       for (let i = 0; i < 40 && (i < 4 || ref.stats.pending); i++) { ref.lastKey = ""; ref.draw(); press.print(); await tick(); }
       const pressScreens = read(); ref.remove();
       const art = riso.artwork(press, { board: true });
       art.place(card, { x: 40, y: 30, pinned: true, run: { inks: ["blue", "yellow"], screens: [{ kind: "line", lpi: 25, angle: 45 }, { kind: "square", lpi: 30 }] } });
       for (let i = 0; i < 4; i++) { art.lastKey = ""; art.draw(); await tick(); }
       press.lastKey = ""; press.print();
       const first = read(), pendingThen = press.printer.pending;
       let frames = 0;
       for (; frames < 200 && (frames < 2 || art.stats.pending); frames++) { art.lastKey = ""; art.draw(); press.print(); await new Promise((r) => setTimeout(r, 10)); }
       const later = read();
       return { standIn: diff(first, pressScreens), own: diff(later, pressScreens), pendingThen, pendingAfter: press.printer.pending, frames };
     })();`,
  );
  console.log(JSON.stringify(r));
  expect(r.pendingThen).toBe(true);
  expect(r.standIn).toBeLessThan(1);
  expect(r.own).toBeGreaterThan(5);
  expect(r.pendingAfter).toBe(false);
});
