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
       // The first card, unturned on whole pixels and overlapped by nothing there: as drawn.
       for (let l = 0; l < want.length; l += 2) {
         let sum = 0, n = 0;
         for (let y = 16; y < 100; y++) for (let x = 16; x < 118; x++) { const i = (y * W + x) * 4; sum += Math.abs(want[l][i] - got[l][i]); n++; }
         out.card1.push(+(sum / n).toFixed(3));
       }
       return out;
     })();`,
  );
  console.log(JSON.stringify({ layers: r.layers, card1: r.card1 }));
  for (const m of r.card1) expect(m).toBeLessThan(0.5);
  for (const l of r.layers) {
    expect(l.mean).toBeLessThan(3);
    expect(l.far).toBeLessThan(0.5);
  }
  expect(r.stats.made).toBeGreaterThan(0);
});
