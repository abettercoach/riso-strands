// Rows kept between frames (scene.js): the frame an artwork builds with them is the frame it builds
// without, value for value, through a session of cards moved over each other, turned, put on top,
// taken off, put back, edited, pinned, and the view panned and zoomed.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

const FONTS = `[{ family: "Space Grotesk", url: "https://fonts.test/SpaceGrotesk-400.ttf" }]`;

// A table with cards on it, each a paper with a shape, two texts, a masked group and a border,
// and what a step of the session does to them.
const SESSION = `
  p.resizeCanvas(420, 300);
  const press = riso.createPress(p, { inks: ["black", "blue", "red"], screens: "grain", units: "px" });
  const art = riso.artwork(press, { fonts: ${FONTS} });
  // On by default; these tests switch it on themselves, from a frame built without it.
  art._reuse = false;
  const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", swatches: { edge: { inks: { 0: 1 } } }, items });
  let seed = 11;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const words = ["honest", "curious", "steady", "kind", "bold", "playful", "careful", "open", "patient", "fair"];
  // (The frame doesn't clip, so its paper counts for the coverage map: type under it isn't set.)
  const card = (i, extra = "") => doc([{ type: "frame", x: 0, y: 0, w: 150, h: 110, corner: 8, clip: false, border: { width: 2, swatch: "edge" }, items: [
    { type: "rect", x: 0, y: 0, w: 150, h: 110, corner: 8, swatch: "paper", knockout: true },
    { type: "ellipse", x: 96, y: 10, w: 44, h: 44, inks: { 1: 0.8 } },
    { type: "text", x: 10, y: 8, w: 90, h: 40, text: words[i % words.length] + extra, font: "Space Grotesk", size: 18, inset: 0, inks: { 0: 1 } },
    { type: "text", x: 10, y: 52, w: 130, h: 50, text: "a few small words about being " + words[(i + 3) % words.length] + " with others", font: "Space Grotesk", size: 10, inset: 0, inks: { 2: 1 } },
    { type: "group", mask: [{ type: "ellipse", x: 104, y: 70, w: 30, h: 30 }], items: [{ type: "rect", x: 100, y: 66, w: 40, h: 40, inks: { 1: 1 } }] },
  ] }]);
  const cards = [];
  const put = (i) => cards.push(art.place(card(i), { x: -40 + rnd() * 340, y: -30 + rnd() * 240, rotate: (rnd() - 0.5) * 20 }));
  // The table (a paper under everything), eight cards, and a card pinned to the screen.
  art.place(doc([{ type: "rect", x: -200, y: -150, w: 820, h: 600, swatch: "paper", knockout: true }]));
  for (let i = 0; i < 8; i++) put(i);
  art.place(card(8, " pinned"), { x: 320, y: 220, scale: 0.6, pinned: true });
  let made = 8;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => {
    for (let i = 0; i < 400; i++) {
      art.lastKey = "";
      art.draw();
      if (!art.stats.pending) break;
      await tick();
    }
  };
  /** One step of the session; returns what it did. */
  const step = (n) => {
    const c = cards[Math.floor(rnd() * cards.length)];
    const r = rnd();
    if (n % 37 === 36) { press.view.zoom = 0.7 + rnd() * 1.3; return "zoom"; }
    if (n % 23 === 22) { press.view.x = (rnd() - 0.5) * 60; press.view.y = (rnd() - 0.5) * 40; return "pan"; }
    if (r < 0.62) { c.move({ x: c.x + (rnd() - 0.5) * 60, y: c.y + (rnd() - 0.5) * 60 }); return "move"; }
    if (r < 0.7) { c.move({ rotate: c.rotate + (rnd() - 0.5) * 30 }); return "turn"; }
    if (r < 0.8) { art.order([...art.placed.filter((q) => q !== c && !q.pinned), c]); return "top"; }
    if (r < 0.86 && cards.length > 4) { c.remove(); cards.splice(cards.indexOf(c), 1); return "off"; }
    if (r < 0.92) { put(made++); return "on"; }
    if (r < 0.97) { c.set(card(made++, " again")); return "edit"; }
    return "still";
  };
  const same = (a, b) => {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  };
  /** How a frame built with the switch on differs from one built with it off ("" if not at all), and how many placements' rows were kept. */
  const differ = (on) => {
    Object.assign(art, on);
    const a = art.buildFrame();
    art._reuse = false;
    const b = art.buildFrame();
    const what = [];
    if (!same(a.frame.instances, b.frame.instances)) what.push("instances");
    if (!same(a.frame.place, b.frame.place)) what.push("place");
    if (!same(a.frame.masks, b.frame.masks)) what.push("masks");
    if (JSON.stringify(a.frame.draws) !== JSON.stringify(b.frame.draws)) what.push("draws");
    if (JSON.stringify(a.frame.papers) !== JSON.stringify(b.frame.papers)) what.push("papers");
    if (JSON.stringify(a.frame.view) !== JSON.stringify(b.frame.view)) what.push("view");
    return { what: what.join(" "), kept: a.kept, instances: a.frame.instances.length / 36 };
  };
  const gl = p.drawingContext;
  const fb = gl.createFramebuffer();
  const plates = () => art.plates.textures.map((t) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const px = new Uint8Array(art.plates.width * art.plates.height * 4);
    gl.readPixels(0, 0, art.plates.width, art.plates.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  });
  /** Bytes of the plates that differ between a draw with the switch on and one with it off. */
  const platesDiffer = (on) => {
    Object.assign(art, on);
    art.lastKey = "";
    art.draw();
    const a = plates();
    art._reuse = false;
    art.lastKey = "";
    art.draw();
    const b = plates();
    let n = 0, set = 0;
    a.forEach((px, j) => { for (let i = 0; i < px.length; i++) { if (px[i] !== b[j][i]) n++; if (px[i]) set++; } });
    return { n, set };
  };
`;

test("rows kept between frames: the frame is the one built from nothing, through a session", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SESSION}
     return (async () => {
       await art.type.fontsReady;
       await settle();
       const out = { steps: 0, wrong: [], kept: 0, keptAll: 0, moves: 0, keptOnMoves: 0, placedOnMoves: 0, did: {}, plates: 0, set: 0, glyphs: [] };
       for (let n = 0; n < 240; n++) {
         const did = step(n);
         out.did[did] = (out.did[did] || 0) + 1;
         // New type (a card put on, or edited) is set over a few frames: the session waits for it,
         // as an app's frames would come anyway, and what's kept meanwhile is checked each frame.
         for (let f = 0; f < 60; f++) {
           const d = differ({ _reuse: true });
           out.steps++;
           if (d.what) out.wrong.push(n + " " + did + ": " + d.what);
           out.kept += d.kept;
           if (!art.type.pending) {
             if (d.kept === art.placed.length) out.keptAll++;
             if (did === "move" || did === "turn") { out.moves++; out.keptOnMoves += d.kept; out.placedOnMoves += art.placed.length; }
             break;
           }
           await tick();
         }
         if (n % 20 === 19) {
           const q = platesDiffer({ _reuse: true });
           out.plates += q.n;
           out.set += q.set;
         }
       }
       // The readouts count kept type as set type.
       art._reuse = true; art.buildFrame(); const withKept = art.type.stats.glyphs;
       art._reuse = false; art.buildFrame(); const without = art.type.stats.glyphs;
       out.glyphs = [withKept, without];
       return out;
     })();`,
  );
  expect(r.wrong).toEqual([]);
  expect(r.plates).toBe(0);
  expect(r.set).toBeGreaterThan(100000);
  // The session did every kind of step, and rows were kept: most placements on a frame where a
  // card moved (the others stay), none right after a pan or a zoom.
  for (const k of ["move", "turn", "top", "off", "on", "edit", "pan", "zoom"])
    expect(r.did[k]).toBeGreaterThan(0);
  expect(r.moves).toBeGreaterThan(100);
  expect(r.keptOnMoves / r.placedOnMoves).toBeGreaterThan(0.6);
  expect(r.keptOnMoves / r.placedOnMoves).toBeLessThan(1);
  expect(r.glyphs[0]).toBe(r.glyphs[1]);
  expect(r.glyphs[0]).toBeGreaterThan(20);
});

test("rows kept between frames: a card drawn over another's type, and off it again", async ({ page }) => {
  // Type under a later placement's paper isn't set: the card underneath is emitted again when the
  // paper comes over its words, and when it leaves.
  const r = await sketch(
    page,
    `${SESSION}
     return (async () => {
       await art.type.fontsReady;
       for (const c of cards.splice(0)) c.remove();
       const under = art.place(card(1), { x: 100, y: 80 });
       const over = art.place(card(2), { x: 260, y: 190 });
       cards.push(under, over);
       await settle();
       // (The first frame with the switch on keeps nothing: rows are kept from a frame that follows one like it.)
       differ({ _reuse: true });
       const out = { wrong: [], kept: [], instances: [] };
       for (const [x, y] of [[260, 190], [260, 190], [180, 82], [140, 82], [102, 82], [102, 82], [140, 82], [260, 190], [260, 190]]) {
         over.move({ x, y });
         for (let f = 0; f < 60; f++) {
           const d = differ({ _reuse: true });
           if (d.what) out.wrong.push(x + ": " + d.what);
           if (!art.type.pending) { out.kept.push(d.kept); out.instances.push(d.instances); break; }
           await tick();
         }
       }
       return out;
     })();`,
  );
  expect(r.wrong).toEqual([]);
  // Still (the second time at a place): everything kept. Fewer instances with the card over the words.
  expect(r.kept[1]).toBe(4);
  expect(r.kept[5]).toBe(4);
  expect(Math.min(...r.instances)).toBeLessThan(Math.max(...r.instances));
});

test("rows kept between frames: fields set by hand need changed(), which keeps nothing, as fonts changing does", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SESSION}
     return (async () => {
       await art.type.fontsReady;
       await settle();
       // The first frame with the switch on keeps nothing (rows are kept from a frame that follows
       // one like it), the second keeps what it emits, the third uses it.
       const first = differ({ _reuse: true });
       const second = differ({ _reuse: true });
       const still = differ({ _reuse: true });
       cards[0].x += 40;
       art.changed();
       const after = differ({ _reuse: true });
       // Where the card now lies, type may be set that wasn't before: once that's done, all is kept again.
       let then = after;
       for (let f = 0; f < 60; f++) {
         then = differ({ _reuse: true });
         if (!art.type.pending) break;
         await tick();
       }
       // The frame that put the last new stamp in the atlas keeps that card's rows from the next on.
       differ({ _reuse: true });
       then = differ({ _reuse: true });
       // Fonts changing (type measures and draws again) keeps nothing either.
       art.fontsChanged();
       const fonts = differ({ _reuse: true });
       return { first, second, still, after, then, fonts, placed: art.placed.length };
     })();`,
  );
  expect(r.first.what + r.second.what + r.still.what + r.after.what + r.then.what).toBe("");
  expect(r.first.kept + r.second.kept).toBe(0);
  expect(r.still.kept).toBe(r.placed);
  expect(r.after.kept).toBe(0);
  expect(r.then.kept).toBe(r.placed);
  expect(r.fonts.kept).toBe(0);
});

test("rows kept between frames: nothing is kept while the view moves, nor in the frame it stops in", async ({
  page,
}) => {
  // A pan changes what all rows depend on every frame: what one frame kept the next couldn't use,
  // so those frames are built as with the switch off. The frame after the view stops keeps what
  // it emits, and the one after that uses it.
  const r = await sketch(
    page,
    `${SESSION}
     return (async () => {
       await art.type.fontsReady;
       await settle();
       const out = { wrong: [], kept: [], noted: [], placed: art.placed.length };
       const start = art.type.noting.start;
       let notes = 0;
       art.type.noting.start = function () { notes++; return start.call(this); };
       const see = () => {
         notes = 0;
         const d = differ({ _reuse: true });
         if (d.what) out.wrong.push(d.what);
         out.kept.push(d.kept);
         out.noted.push(notes);
       };
       see(); see(); see();
       for (let i = 0; i < 4; i++) { press.view.x += 3; see(); }
       see(); see();
       cards[0].move({ x: cards[0].x + 5, y: cards[0].y });
       see();
       return out;
     })();`,
  );
  expect(r.wrong).toEqual([]);
  // Three frames still, four of a pan, two still, one with a card moved.
  expect(r.kept).toEqual([0, 0, r.placed, 0, 0, 0, 0, 0, r.placed, r.placed - 1]);
  // Type is noted only in the frames that keep what they emit (every placement, then the one moved).
  expect(r.noted).toEqual([0, r.placed, 0, 0, 0, 0, 0, r.placed, 0, 1]);
});

test("rows kept between frames: stamps handed back by a full atlas aren't used again", async ({ page }) => {
  // A small atlas, and a card at the bottom of the pile set in new words again and again: room for
  // its letters is made by handing back the stamps of the cards above it, before they are reached.
  const r = await sketch(
    page,
    `p.resizeCanvas(420, 300);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press, { fonts: ${FONTS}, atlasSize: 512 });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const word = (t) => doc([{ type: "text", x: 0, y: 0, w: 200, h: 44, text: t, font: "Space Grotesk", size: 30, inset: 0, inks: { 0: 1 } }]);
     const tick = () => new Promise((r) => setTimeout(r, 0));
     const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
     return (async () => {
       await art.type.fontsReady;
       const bottom = art.place(word("abcdef"), { x: 10, y: 6 });
       ["ghijkl", "mnopqr", "stuvwx", "yzABCD", "EFGHIJ"].forEach((t, i) => art.place(word(t), { x: 10, y: 50 + 44 * i }));
       const out = { wrong: [], kept: [], distributed: 0 };
       const next = ["KLMNOP", "QRSTUV", "WXYZ12", "345678", "90?!&@", "ÀÉÎÕÜç", "ñøåßæœ", "abcdef", "KLMNOP", "QRSTUV", "WXYZ12", "345678", "90?!&@", "ÀÉÎÕÜç"];
       for (let n = 0; n < next.length + 1; n++) {
         if (n) bottom.set(word(next[n - 1]));
         art._reuse = true;
         for (let f = 0; f < 200; f++) {
           art.lastKey = "";
           art.draw();
           if (!art.stats.pending) break;
           await tick();
         }
         art.buildFrame();
         const a = art.buildFrame();
         art._reuse = false;
         const b = art.buildFrame();
         if (!same(a.frame.instances, b.frame.instances)) out.wrong.push(n);
         out.kept.push(a.kept);
       }
       out.distributed = art.type.stats.distributed;
       return out;
     })();`,
  );
  expect(r.distributed).toBeGreaterThan(3);
  expect(r.wrong).toEqual([]);
  // Once its letters are set again, every placement's rows are kept.
  expect(r.kept[r.kept.length - 1]).toBe(6);
});

test("rows kept between frames: type set with no paper anywhere is set again when paper comes over it", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SESSION}
     return (async () => {
       await art.type.fontsReady;
       for (const q of [...art.placed]) q.remove();
       cards.length = 0;
       const words = art.place(doc([{ type: "text", x: 0, y: 0, w: 130, h: 50, text: "words with no paper", font: "Space Grotesk", size: 16, inset: 0, inks: { 0: 1 } }]), { x: 120, y: 100 });
       await settle();
       // (The first frame with the switch on keeps nothing: rows are kept from a frame that follows one like it.)
       differ({ _reuse: true });
       const out = { wrong: [], kept: [], instances: [] };
       const see = async () => {
         for (let f = 0; f < 60; f++) {
           const d = differ({ _reuse: true });
           if (d.what) out.wrong.push(d.what);
           if (!art.type.pending) { out.kept.push(d.kept); out.instances.push(d.instances); break; }
           await tick();
         }
       };
       await see();
       await see();
       art.place(card(3), { x: 110, y: 80 });
       await see();
       // (The frame that put the card's last stamp in the atlas keeps its rows from the next on.)
       await see();
       await see();
       return out;
     })();`,
  );
  expect(r.wrong).toEqual([]);
  expect(r.kept[1]).toBe(1);
  expect(r.kept[4]).toBe(2);
  // The words alone, then the card's own instances without the words under it.
  expect(r.instances[0]).toBeGreaterThan(10);
  expect(r.instances[4]).toBeGreaterThan(10);
});
