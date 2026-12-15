// Type: layout without drawing, printing through the atlas (the right way up), greeking, knockout
// with a paper gap, outlines.
import { expect, test } from "@playwright/test";
import { SETUP, sketch } from "./helpers.js";

test("layoutText wraps at the box's width less the inset, and places lines", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const t = { type: "text", x: 0, y: 0, w: 120, h: 80, text: "one two three four five six", size: 16, inset: 10, align: "center" };
     const lines = art.layoutText(t);
     const caps = art.layoutText({ ...t, caps: true, text: "abc" });
     const nowrap = art.layoutText({ ...t, wrap: false });
     return { lines, caps, nowrap };`,
  );
  expect(r.lines.length).toBeGreaterThan(1);
  for (const l of r.lines) {
    expect(l.width).toBeLessThanOrEqual(100);
    expect(Math.abs(l.x + l.width / 2 - 60)).toBeLessThan(0.01);
  }
  expect(r.lines[1].y - r.lines[0].y).toBeCloseTo(20, 5);
  expect(r.caps[0].text).toBe("ABC");
  expect(r.nowrap.length).toBe(1);
});

/** Ink pixels per row band of the drum, top to bottom, in the box. */
const BANDS = `
  const bands = (x0, x1, y0, y1, n) => {
    const out = [];
    for (let b = 0; b < n; b++) {
      let c = 0;
      for (let y = y0 + Math.floor(((y1 - y0) * b) / n); y < y0 + Math.floor(((y1 - y0) * (b + 1)) / n); y++)
        for (let x = x0; x < x1; x++) if (drumAt(0, x, y) > 128) c++;
      out.push(c);
    }
    return out;
  };`;

test("type prints through the atlas, the right way up, and ready() resolves", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}${BANDS}
     art.place(doc([{ type: "text", x: 0, y: 0, w: 128, h: 64, text: "T", size: 56, align: "center", inset: 0, inks: { 0: 1 } }]));
     art.draw();
     const ready = art.ready().then(() => true);
     art.draw();
     // The T's bar is near the top of the letters, its stem below: the top band is wider.
     const out = { bands: bands(30, 98, 0, 64, 4), stats: art.stats };
     return Promise.race([ready, new Promise((r) => setTimeout(() => r(false), 2000))]).then((ok) => ({ ok, ...out }));`,
  );
  expect(r.ok).toBe(true);
  expect(r.stats.instances).toBe(1);
  const [b0, b1, b2, b3] = r.bands;
  expect(b0 + b1 + b2 + b3).toBeGreaterThan(200);
  // The bar's band has far more ink per row than the stem's.
  expect(Math.max(b0, b1)).toBeGreaterThan(2 * Math.min(b2, b3) + 1);
});

test("text too small to read prints as gray bars", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([{ type: "text", x: 0, y: 0, w: 400, h: 60, text: "small words here", size: 20, inset: 0, inks: { 0: 1 } }]), { scale: 0.2 });
     art.draw();
     let gray = 0; for (let x = 0; x < 40; x++) for (let y = 0; y < 12; y++) { const v = drumAt(0, x, y); if (v > 150 && v < 200) gray++; }
     return gray;`,
  );
  expect(r).toBeGreaterThan(20);
});

test("knocked-out type opens a paper gap with a negative overlap; outlines print a ring", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const field = { type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 0: 1 } };
     const word = (extra) => ({ type: "text", x: 0, y: 0, w: 128, h: 64, text: "O", size: 50, align: "center", inset: 0, ...extra });
     const holes = (items) => {
       const pl = art.place(doc(items));
       art.draw(); art.draw();
       let n = 0; for (let x = 0; x < 128; x++) for (let y = 0; y < 64; y++) if (drumAt(0, x, y) < 128) n++;
       pl.remove();
       return n;
     };
     const fill = (items) => {
       const pl = art.place(doc(items));
       art.draw(); art.draw();
       let n = 0; for (let x = 0; x < 128; x++) for (let y = 0; y < 64; y++) if (drumAt(0, x, y) > 128) n++;
       pl.remove();
       return n;
     };
     return {
       ko: holes([field, word({ swatch: "paper" })]),
       gap: holes([field, word({ swatch: "paper", overlap: -2 })]),
       filled: fill([word({ inks: { 0: 1 } })]),
       ring: fill([word({ inks: { 0: 1 }, outline: { width: 2, only: true } })]),
     };`,
  );
  expect(r.ko).toBeGreaterThan(100);
  expect(r.gap).toBeGreaterThan(r.ko * 1.2);
  expect(r.ring).toBeGreaterThan(50);
  expect(r.ring).not.toBe(r.filled);
});

test("type off the canvas isn't set; type that doesn't fit at its size is set smaller, the rest stays sharp", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     // Each word its own (the same text shares one stamp).
     const word = (x, y, i = 0) => ({ type: "text", x, y, w: 120, h: 60, text: "Wg" + i, size: 40, inks: { 0: 1 } });
     // 200 words far off the canvas, and one on it: only that one is set.
     const off = riso.artwork(press, { atlasSize: 256 });
     off.place(doc([word(0, 0), ...Array.from({ length: 200 }, (_, i) => word(1000 + (i % 20) * 130, 1000 + Math.floor(i / 20) * 70))]));
     for (let i = 0; i < 3; i++) off.draw();
     const offSettled = !off.stats.pending;
     off.remove();
     // 40 words on the canvas in a 512-px atlas: it can't hold them all at their size.
     const many = riso.artwork(press, { atlasSize: 512 });
     many.place(doc(Array.from({ length: 40 }, (_, i) => word((i % 8) * 16 - 30, Math.floor(i / 8) * 12 - 30, i))));
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       let draws = 0;
       let bars = 0;
       while (draws < 200 && (draws === 0 || many.stats.pending)) { many.draw(); bars = Math.max(bars, many.type.stats.bars); draws++; await tick(); }
       return { offSettled, manySettled: !many.stats.pending, draws, bars, softer: many.type.stats.softer };
     })();`,
  );
  expect(r.offSettled).toBe(true);
  expect(r.manySettled).toBe(true);
  expect(r.draws).toBeLessThan(200);
  expect(r.bars).toBe(0);
  expect(r.softer).toBeGreaterThan(0);
  expect(r.softer).toBeLessThan(40);
});

test("more type on screen than the atlas holds at any size: it settles, and only what can't fit prints as bars", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `// Which words take the atlas first, and at what level, depends on the frame's milliseconds for
     // setting stamps as well as its count: on a slow machine most words are set small first and
     // all fit, so none print as bars. With the clock held, the count alone decides.
     const now = performance.now;
     const t = now.call(performance);
     performance.now = () => t;
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const word = (x, y, i) => ({ type: "text", x, y, w: 120, h: 60, text: "Wg" + i, size: 40, inks: { 0: 1 } });
     const art = riso.artwork(press, { atlasSize: 256 });
     art.place(doc(Array.from({ length: 40 }, (_, i) => word((i % 8) * 16 - 30, Math.floor(i / 8) * 12 - 30, i))));
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       let draws = 0;
       while (draws < 200 && (draws === 0 || art.stats.pending)) { art.draw(); draws++; await tick(); }
       const bars = art.type.stats.bars;
       // Stamps made ahead between frames, for more type placed, leave the last frame's readout.
       art.place(doc([word(1000, 1000, 99)]));
       await art.type.ahead();
       performance.now = now;
       return { settled: !art.stats.pending, draws, bars, barsAfterAhead: art.type.stats.bars };
     })();`,
  );
  expect(r.settled).toBe(true);
  expect(r.draws).toBeLessThan(200);
  expect(r.bars).toBeGreaterThan(0);
  expect(r.bars).toBeLessThan(40);
  expect(r.barsAfterAhead).toBe(r.bars);
});

test("a letter bigger than the atlas is set in tiles, so the type beside it stays sharp", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(600, 560);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const art = riso.artwork(press, { atlasSize: 1024 });
     // A row of small words, then a letter taller than the atlas at its level: set in tiles, it
     // takes at most the screen's worth.
     const small = Array.from({ length: 6 }, (_, i) => ({ type: "text", x: i * 90, y: 0, w: 90, h: 40, text: "Wg" + i, size: 24, inks: { 0: 1 } }));
     art.place(doc([...small, { type: "text", x: 0, y: 0, w: 600, h: 560, text: "A", size: 500, inks: { 0: 1 } }]));
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       for (let i = 0; i < 200 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       return { softer: art.type.stats.softer, pending: art.stats.pending, bars: art.type.stats.bars };
     })();`,
  );
  expect(r.softer).toBe(0);
  expect(r.pending).toBe(false);
  expect(r.bars).toBe(0);
});

test("zooming leaves no type set softer, and no frame of bars", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const art = riso.artwork(press, { atlasSize: 384 });
     // More words than a frame's budget, all on screen at every zoom here.
     art.place(doc(Array.from({ length: 30 }, (_, i) => ({ type: "text", x: (i % 6) * 21, y: Math.floor(i / 6) * 12, w: 21, h: 12, text: "Wg" + i, size: 10, inks: { 0: 1 } }))));
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const settle = async () => { for (let i = 0; i < 200 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); } };
     return (async () => {
       await settle();
       let bars = 0;
       for (const z of [0.9, 1.2, 1.5, 1.8, 2.4, 3.3, 2.4, 1.8, 1.5, 1.2, 1, 0.9, 1.2]) {
         press.view.zoom = z;
         for (let k = 0; k < 2; k++) { art.draw(); bars = Math.max(bars, art.type.stats.bars); await tick(); }
       }
       press.view.zoom = 1;
       await settle();
       return { bars, softer: art.type.stats.softer, pending: art.stats.pending };
     })();`,
  );
  expect(r.bars).toBe(0);
  expect(r.softer).toBe(0);
  expect(r.pending).toBe(false);
});

test("panning across more type than the atlas holds distributes old shelves for reuse: no frame of bars", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const art = riso.artwork(press, { atlasSize: 256 });
     // 300 different words in a long row; the canvas shows a few dozen at a time.
     art.place(doc(Array.from({ length: 300 }, (_, i) => ({ type: "text", x: (i % 150) * 40, y: Math.floor(i / 150) * 30, w: 40, h: 30, text: "Wg" + i, size: 16, inks: { 0: 1 } }))));
     let bars = 0;
     for (let x = 0; x < 6000; x += 100) {
       press.view.x = x;
       for (let k = 0; k < 3; k++) { art.draw(); bars = Math.max(bars, art.type.stats.bars); }
     }
     return { bars, distributed: art.type.stats.distributed };`,
  );
  expect(r.bars).toBe(0);
  expect(r.distributed).toBeGreaterThan(0);
});

test("redactedBelow sets the size on screen below which type prints as gray bars", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const word = [{ type: "text", x: 0, y: 0, w: 400, h: 60, text: "small words here", size: 20, inset: 0, inks: { 0: 1 } }];
     const drumAt = (i, x, y) => press.drum(i).framebuffer.get(x, y)[0];
     // 20 units at a scale of 0.5: 10 device px per em on a 1× canvas, 20 on a 2× one. Set type has
     // solid ink; gray bars have none.
     const solidIn = (art) => { art.place(doc(word), { scale: 0.5 }); for (let i = 0; i < 5; i++) art.draw(); let solid = 0; for (let x = 0; x < 100; x++) for (let y = 0; y < 15; y++) if (drumAt(0, x, y) > 240) solid++; art.remove(); return solid; };
     const d = p.pixelDensity();
     const set = solidIn(riso.artwork(press));
     const bars = solidIn(riso.artwork(press, { redactedBelow: 12 * d }));
     return { set, bars };`,
  );
  expect(r.set).toBeGreaterThan(20);
  expect(r.bars).toBe(0);
});

test("zooming, type not set yet shows its last piece stretched, not bars", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press);
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     // More words than one frame's budget sets, all on the canvas.
     art.place(doc(Array.from({ length: 40 }, (_, i) => ({ type: "text", x: (i % 8) * 16, y: Math.floor(i / 8) * 12, w: 16, h: 12, text: "W" + i, size: 12, inks: { 0: 1 } }))));
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       for (let i = 0; i < 200 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       const settled = !art.stats.pending;
       // A zoom across a level (12 to 17 device px per em: 16 to 32), most words still on the
       // canvas: every stamp needs setting again, more than a frame's budget.
       press.view.zoom = 1.4;
       art.draw();
       return { settled, pending: art.stats.pending, bars: art.type.stats.bars };
     })();`,
  );
  expect(r.settled).toBe(true);
  expect(r.pending).toBe(true);
  expect(r.bars).toBe(0);
});

// Draws while waiting: each frame lets the page (and the worker) go on.
const PUMP = `const tick = () => new Promise((r) => setTimeout(r, 0));
  const drawUntil = async (cond, n = 300) => { for (let i = 0; i < n && (i === 0 || !cond()); i++) { art.draw(); await tick(); } };`;

test("a deck placed and readied: zooming across levels shows no bars, its fields made off the main thread", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP()}
     ${PUMP}
     art.place(doc(Array.from({ length: 40 }, (_, i) => ({ type: "text", x: (i % 8) * 16, y: Math.floor(i / 8) * 12, w: 16, h: 12, text: "W" + i, size: 12, inks: { 0: 1 } }))));
     return (async () => {
       let done = false;
       art.ready().then(() => { done = true; });
       await drawUntil(() => done);
       const atLoad = art.type.stats.fields.made;
       let bars = 0;
       for (const z of [1.4, 2, 3, 2, 1.4, 1]) {
         press.view.zoom = z;
         for (let k = 0; k < 15; k++) { art.draw(); bars = Math.max(bars, art.type.stats.bars); await tick(); }
       }
       await drawUntil(() => !art.stats.pending);
       return { done, atLoad, onMain: art.type.stats.fields.made - atLoad, off: art.type.stats.fields.madeOff, bars, pending: art.stats.pending };
     })();`,
  );
  expect(r.done).toBe(true);
  expect(r.atLoad).toBeGreaterThan(0);
  expect(r.onMain).toBe(0);
  expect(r.off).toBeGreaterThan(0);
  expect(r.bars).toBe(0);
  expect(r.pending).toBe(false);
});

test("the minified build's worker makes fields too", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     ${PUMP}
     art.place(doc([{ type: "text", x: 0, y: 0, w: 128, h: 64, text: "Wg", size: 20, inks: { 0: 1 } }]));
     return (async () => {
       let done = false;
       art.ready().then(() => { done = true; });
       await drawUntil(() => done);
       press.view.zoom = 4;
       await drawUntil(() => !art.stats.pending);
       let solid = 0;
       for (let x = 0; x < 128; x++) for (let y = 0; y < 64; y++) if (drumAt(0, x, y) > 240) solid++;
       return { off: art.type.stats.fields.madeOff, solid, pending: art.stats.pending };
     })();`,
    { min: true },
  );
  expect(r.off).toBeGreaterThan(0);
  expect(r.solid).toBeGreaterThan(200);
  expect(r.pending).toBe(false);
});

test("without workers, fields are made on the main thread", async ({ page }) => {
  const r = await sketch(
    page,
    `globalThis.Worker = undefined;
     ${SETUP()}
     ${PUMP}
     art.place(doc(Array.from({ length: 10 }, (_, i) => ({ type: "text", x: (i % 5) * 25, y: Math.floor(i / 5) * 30, w: 25, h: 30, text: "W" + i, size: 20, inks: { 0: 1 } }))));
     return (async () => {
       let done = false;
       art.ready().then(() => { done = true; });
       await drawUntil(() => done);
       press.view.zoom = 3;
       await drawUntil(() => !art.stats.pending);
       return { done, made: art.type.stats.fields.made, off: art.type.stats.fields.madeOff, pending: art.stats.pending, bars: art.type.stats.bars };
     })();`,
  );
  expect(r.done).toBe(true);
  expect(r.made).toBeGreaterThan(0);
  expect(r.off).toBe(0);
  expect(r.pending).toBe(false);
  expect(r.bars).toBe(0);
});

test("stamps distributed from the atlas come back from the fields kept, not made again", async ({ page }) => {
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const art = riso.artwork(press, { atlasSize: 256 });
     ${PUMP}
     art.place(doc(Array.from({ length: 300 }, (_, i) => ({ type: "text", x: (i % 150) * 40, y: Math.floor(i / 150) * 30, w: 40, h: 30, text: "Wg" + i, size: 16, inks: { 0: 1 } }))));
     return (async () => {
       let done = false;
       art.ready().then(() => { done = true; });
       await drawUntil(() => done);
       const pan = async () => { for (let x = 0; x < 6000; x += 200) { press.view.x = x; await drawUntil(() => !art.stats.pending, 40); } };
       await pan();
       const made = art.type.stats.fields.made + art.type.stats.fields.madeOff;
       await pan();
       return { distributed: art.type.stats.distributed, again: art.type.stats.fields.made + art.type.stats.fields.madeOff - made };
     })();`,
  );
  expect(r.distributed).toBeGreaterThan(0);
  expect(r.again).toBe(0);
});

test("type rebuilt in a box of another size or padding keeps its stamp", async ({ page }) => {
  // An app that rebuilds a text each frame with its padding fixed while the rest scales: the box
  // changes, the letters don't, so no new stamp is made.
  const r = await sketch(
    page,
    `const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press);
     ${PUMP}
     const doc = (pad) => ({ schema: "riso-artwork", version: 1, units: "px", items: [
       { type: "text", x: 20 - pad, y: 20 - pad, w: 300 + 2 * pad, h: 40 + 2 * pad, inset: pad, text: "That’s all the cards.\\nor start over.", size: 30, inks: { 0: 1 } }] });
     const pl = art.place(doc(4));
     return (async () => {
       let done = false;
       art.ready().then(() => { done = true; });
       await drawUntil(() => done);
       await drawUntil(() => !art.stats.pending);
       const made = art.type.stats.fields.made + art.type.stats.fields.madeOff;
       let bars = 0, softer = 0;
       for (let f = 0; f < 60; f++) {
         pl.set(doc(4 + f * 0.37));
         art.draw();
         bars += art.type.stats.bars;
         softer += art.type.stats.softer;
         await tick();
       }
       return { again: art.type.stats.fields.made + art.type.stats.fields.madeOff - made, bars, softer };
     })();`,
  );
  expect(r).toEqual({ again: 0, bars: 0, softer: 0 });
});

test("a screen full of big type fits in the atlas, every word at its level", async ({ page }) => {
  // Ten different words at 150 device px per em fill a 2000 × 1200 px screen. Stamps no bigger than
  // the type on screen take less than the screen's pixels, so they all fit.
  const r = await sketch(
    page,
    `p.resizeCanvas(1000, 600);
     p.pixelDensity(2);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press);
     ${PUMP}
     const words = ["authenticity", "belonging", "equilibrium", "adventure", "achievement", "curiosity", "generosity", "integrity", "patience", "simplicity"];
     art.place({ schema: "riso-artwork", version: 1, units: "px", items: words.map((text, i) => ({ type: "text", x: (i % 2) * 520 - 500, y: Math.floor(i / 2) * 120 - 300, w: 500, h: 110, text, size: 75, inset: 0, wrap: false, inks: { 0: 1 } })) });
     return (async () => {
       await drawUntil(() => !art.stats.pending, 600);
       art.draw();
       return { bars: art.type.stats.bars, softer: art.type.stats.softer, pending: art.stats.pending };
     })();`,
  );
  expect(r).toEqual({ bars: 0, softer: 0, pending: false });
});

test("type covered by a card on top isn't set; moved out from under it, it is", async ({ page }) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(400, 300);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press);
     ${PUMP}
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     // A word at 40 px per em (its level, 32, isn't made ahead), and a card of paper placed after it.
     const word = art.place(doc([{ type: "text", x: 20, y: 20, w: 300, h: 60, text: "covered", size: 40, inks: { 0: 1 } }]));
     // The card reaches past the word's box by more than the coverage map's cell (it's cautious
     // within a cell of a paper's edge).
     art.place(doc([{ type: "rect", x: -20, y: -20, w: 400, h: 160, corner: 8, swatch: "paper" }]));
     const made = () => art.type.stats.fields.made + art.type.stats.fields.madeOff;
     return (async () => {
       let done = false;
       art.ready().then(() => { done = true; });
       await drawUntil(() => done);
       const before = made();
       await drawUntil(() => !art.stats.pending);
       const under = made() - before;
       word.move({ x: 0, y: 150 });
       await drawUntil(() => !art.stats.pending);
       return { under, out: made() - before - under, bars: art.type.stats.bars };
     })();`,
  );
  expect(r.under).toBe(0);
  expect(r.out).toBeGreaterThan(0);
  expect(r.bars).toBe(0);
});

test("a word far bigger than the screen is set in tiles, only those on screen", async ({ page }) => {
  // At 2000 px per em, the whole word at its level would be about 5,400 × 1,000 px; the canvas
  // shows a corner of it.
  const r = await sketch(
    page,
    `p.resizeCanvas(400, 300);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press);
     ${PUMP}
     art.place({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "text", x: -200, y: -900, w: 22000, h: 3000, text: "ACCOUNTABILITY", size: 2000, wrap: false, inset: 0, inks: { 0: 1 } }] });
     return (async () => {
       await drawUntil(() => !art.stats.pending, 600);
       art.draw();
       return { pending: art.stats.pending, bars: art.type.stats.bars, softer: art.type.stats.softer, kept: art.type.stats.fields.kept };
     })();`,
  );
  expect(r.pending).toBe(false);
  expect(r.bars).toBe(0);
  expect(r.softer).toBe(0);
  // A few tiles of 520 × 520 px, not the whole word.
  expect(r.kept).toBeLessThan(2e6);
});

for (const [atlasSize, many, why] of [
  [2048, false, ""],
  [1024, false, ": in tiles, no seam"],
  [2048, true, ": a line far wider than the atlas, in tiles"],
])
  test(`giant type keeps a straight edge (a level high enough that the field isn't stretched), atlas ${atlasSize}${why}`, async ({
    page,
  }) => {
    const r = await sketch(
      page,
      `p.resizeCanvas(400, 400);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press, { atlasSize: ${atlasSize} });
     const tick = () => new Promise((r) => setTimeout(r, 0));
     // An "A" 600 px tall: its left side is a straight diagonal.
     art.place({ schema: "riso-artwork", version: 1, units: "px", items: [${
       many
         ? `{ type: "text", x: -15, y: -260, w: 30000, h: 800, text: "${"A".repeat(40)}", font: "sans-serif", weight: 700, size: 600, wrap: false, inset: 0, inks: { 0: 1 } }`
         : `{ type: "text", x: -100, y: -260, w: 600, h: 800, text: "A", font: "sans-serif", weight: 700, size: 600, align: "center", inset: 0, inks: { 0: 1 } }`
     }] });
     return (async () => {
       for (let i = 0; i < 200 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       const fb = press.drum(0).framebuffer;
       fb.loadPixels();
       const W = fb.width * fb.density;
       // Per row, the first inked pixel from the left: on a straight edge, a straight line.
       const xs = [];
       for (let y = 120; y < 300; y += 4) {
         let x = 0;
         while (x < W && fb.pixels[(y * fb.density * W + x) * 4] < 128) x++;
         xs.push([y, x]);
       }
       const n = xs.length, sx = xs.reduce((a, v) => a + v[0], 0), sy = xs.reduce((a, v) => a + v[1], 0);
       const sxx = xs.reduce((a, v) => a + v[0] * v[0], 0), sxy = xs.reduce((a, v) => a + v[0] * v[1], 0);
       const k = (n * sxy - sx * sy) / (n * sxx - sx * sx), c = (sy - k * sx) / n;
       return { worst: Math.max(...xs.map(([y, x]) => Math.abs(x - (k * y + c)))) / fb.density, pending: art.stats.pending, fields: art.type.stats.fields.made + art.type.stats.fields.madeOff };
     })();`,
    );
    expect(r.pending).toBe(false);
    expect(r.worst).toBeLessThan(2);
  });

test("the stencil: type is cut, not screened, so its edge is its own; screened type keeps the screen's", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `const gl = p.drawingContext;
     const read = () => { const a = new Uint8Array(128 * 64 * 4); gl.readPixels(0, 0, 128, 64, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     // The same small line printed with a dot screen, cut and screened, and with no screen at all.
     const printOf = (screen, stencil) => {
       const press = riso.createPress(p, { inks: ["black"], screens: [screen], effects: false, units: "px", seed: 3 });
       for (const d of press.drums) d.offset = [0, 0];
       const art = riso.artwork(press);
       art.place(doc([{ type: "text", x: 4, y: 20, w: 120, h: 24, text: "What matters", size: 13, inset: 0, inks: { 0: 1 }, ...(stencil ? { stencil } : {}) }]));
       for (let i = 0; i < 4; i++) { art.draw(); press.print(); }
       const px = read();
       art.remove(); press.remove();
       return px;
     };
     const ref = printOf("solid");
     const cut = printOf("dot");
     const screened = printOf("dot", "screened");
     const diff = (a) => { let s = 0; for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - ref[i]); return s / (a.length / 4); };
     return { cut: diff(cut), screened: diff(screened) };`,
  );
  // Cut type prints like type with no screen at all; screened type's edge is the screen's dither.
  expect(r.cut).toBeLessThan(r.screened / 2);
});

test("type takes a pattern and a gradient, as shapes do", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const word = (more) => ({ type: "text", x: 0, y: 0, w: 128, h: 64, text: "███", size: 48, align: "center", verticalAlign: "middle", inset: 0, ...more });
     const ink = () => { let s = 0, n = 0; for (let y = 8; y < 56; y++) for (let x = 8; x < 120; x++) { s += drumAt(0, x, y); n++; } return s / n; };
     const half = (x0, x1) => { let s = 0, n = 0; for (let y = 16; y < 48; y++) for (let x = x0; x < x1; x++) { s += drumAt(0, x, y); n++; } return s / n; };
     const pl = art.place(doc([word({ inks: { 0: 1 } })]));
     art.draw();
     for (let i = 0; i < 5 && art.stats.pending; i++) art.draw();
     const solid = ink();
     pl.set(riso.artwork.parse(doc([word({ inks: { 0: 1 }, pattern: { kind: "lines", spacing: 6, weight: 0.4 } })])).artwork);
     for (let i = 0; i < 5 && (i === 0 || art.stats.pending); i++) art.draw();
     const patterned = ink();
     pl.set(riso.artwork.parse(doc([word({ inks: { 0: { from: 1, to: 0, angle: 0 } } })])).artwork);
     for (let i = 0; i < 5 && (i === 0 || art.stats.pending); i++) art.draw();
     return { solid, patterned, left: half(10, 50), right: half(78, 118) };`,
  );
  expect(r.solid).toBeGreaterThan(60);
  expect(r.patterned).toBeLessThan(r.solid * 0.75);
  expect(r.patterned).toBeGreaterThan(r.solid * 0.15);
  expect(r.left).toBeGreaterThan(r.right + 40);
});

test("a word wider than its box stays whole and overflows it, centred", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const t = { type: "text", x: 44, y: 12, w: 40, h: 40, text: "authenticity", size: 20, align: "center", verticalAlign: "middle", inset: 4, inks: { 0: 1 } };
     const lines = art.layoutText(t);
     art.place(doc([t]));
     for (let i = 0; i < 5 && (i === 0 || art.stats.pending); i++) art.draw();
     // Ink left and right of the box (x 44–84).
     let left = 0, right = 0;
     for (let y = 12; y < 52; y++) { for (let x = 0; x < 44; x++) if (drumAt(0, x, y) > 128) left++; for (let x = 84; x < 128; x++) if (drumAt(0, x, y) > 128) right++; }
     return { lines: lines.map((l) => l.text), left, right };`,
  );
  expect(r.lines).toEqual(["authenticity"]);
  expect(r.left).toBeGreaterThan(20);
  expect(r.right).toBeGreaterThan(20);
  expect(Math.abs(r.left - r.right)).toBeLessThan(Math.max(r.left, r.right) * 0.6);
});

test("fonts the page loads are noticed: type is set again", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([{ type: "text", x: 0, y: 0, w: 128, h: 64, text: "Wg", size: 30, inks: { 0: 1 } }]));
     for (let i = 0; i < 5 && (i === 0 || art.stats.pending); i++) art.draw();
     const v0 = art.type.version;
     art.draw();
     const skipped = !art.stats.drawn;
     // What the browser fires when a font the page asked for finishes loading.
     document.fonts.dispatchEvent(new Event("loadingdone"));
     const v1 = art.type.version;
     art.draw();
     const redrawn = art.stats.drawn;
     art.fontsChanged();
     const v2 = art.type.version;
     art.remove();
     document.fonts.dispatchEvent(new Event("loadingdone"));
     return { skipped, bumped: v1 > v0, redrawn, manual: v2 > v1, after: art.type.version === v2 };`,
  );
  expect(r.skipped).toBe(true);
  expect(r.bumped).toBe(true);
  expect(r.redrawn).toBe(true);
  expect(r.manual).toBe(true);
  expect(r.after).toBe(true);
});

test("a paper gap grown around type is round, not star-shaped", async ({ page }) => {
  const r = await sketch(
    page,
    `${SETUP()}
     art.place(doc([
       { type: "rect", x: 0, y: 0, w: 128, h: 64, inks: { 0: 1 } },
       { type: "text", x: 44, y: 12, w: 40, h: 40, text: ".", size: 24, align: "center", verticalAlign: "middle", inset: 0, swatch: "paper", knockout: true, overlap: -14 },
     ]));
     for (let i = 0; i < 6 && (i === 0 || art.stats.pending); i++) art.draw();
     // The gap's reach from its middle, in 16 directions.
     let cx = 0, cy = 0, n = 0;
     for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) if (drumAt(0, x, y) < 128) { cx += x; cy += y; n++; }
     cx /= n; cy /= n;
     const reach = [];
     for (let k = 0; k < 16; k++) {
       const a = (k / 16) * Math.PI * 2;
       let d = 0;
       while (d < 40 && drumAt(0, Math.round(cx + Math.cos(a) * d), Math.round(cy + Math.sin(a) * d)) < 128) d += 0.5;
       reach.push(d);
     }
     return { reach, n };`,
  );
  expect(r.n).toBeGreaterThan(300);
  expect(Math.min(...r.reach) / Math.max(...r.reach)).toBeGreaterThan(0.85);
});
