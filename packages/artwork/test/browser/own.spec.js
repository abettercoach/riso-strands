// The artwork's `_own` (drumroll's `own`): pass 2 drawn by the shaders' own form makes the plain
// form's plates, byte for byte: every kind of shape, with and without a clip (straight, turned,
// turned past a half turn, wider than the no-clip mark), masks, gradients, every pattern, type of
// both kinds of field, hairlines, shapes of no size, pinned placements, at every zoom, on presses of
// one, three and five inks; and for rows no artwork makes (a kind the shaders don't know).
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

/** A sketch's start: a press of these inks, the scene, and what reads the plates. */
const scene = (/** @type {string[]} */ inks) =>
  `p.resizeCanvas(360, 260);
     const press = riso.createPress(p, { inks: ${JSON.stringify(inks)}, screens: "dot", effects: false, units: "px" });
     const N = press.drums.length;
     const art = riso.artwork(press, { fonts: [{ family: "Space Grotesk", url: "https://fonts.test/SpaceGrotesk-400.ttf" }] });
     // Ink amounts are written for five drums and folded onto the press's own (drum i is i % N).
     const fold = (v) => Array.isArray(v) ? v.map(fold) : v && typeof v === "object"
       ? Object.fromEntries(Object.entries(v).map(([key, x]) => [key, key === "inks" ? Object.fromEntries(Object.entries(x).map(([i, a]) => [i % N, a])) : fold(x)]))
       : v;
     const doc = (items, extra = {}) => fold({ schema: "riso-artwork", version: 1, units: "px", items, ...extra });
     const text = (o) => ({ type: "text", font: "Space Grotesk", inset: 0, ...o });
     // Every pattern, over the kinds of shape; contour (it reads the shape's distance) on each kind.
     const PATTERNS = ["lines", "crosshatch", "contour", "stipple", "woodgrain", "weave", "topographic", "fingerprint", "brick", "rings", "rays", "ripple", "spiral", "waves"];
     const shapes = [{ type: "rect", corner: 6 }, { type: "ellipse" }, { type: "triangle" }, { type: "rect", stroke: 7 }, { type: "ellipse", stroke: 7 }];
     const patterned = PATTERNS.map((kind, i) => ({ ...shapes[i % 5], x: 10 + 48 * (i % 7), y: 250 + 50 * Math.floor(i / 7), w: 42, h: 42, inks: { [i % 5]: 0.9 }, pattern: { kind }, rotate: i % 3 ? 0 : 15 }));
     const contours = shapes.map((s, i) => ({ ...s, x: 10 + 48 * i, y: 350, w: 42, h: 42, inks: { [i]: 1 }, pattern: { kind: "contour", spacing: 5 } }));
     // On the sheet, no clip: every kind of shape, turned and not, every fill, every mode.
     art.place(doc([
       { type: "rect", x: -300, y: -200, w: 1000, h: 1100, inks: { 1: 0.3 } },
       { type: "rect", x: 10, y: 10, w: 90, h: 60, corner: 10, inks: { 0: 1 } },
       { type: "ellipse", x: 110, y: 10, w: 80, h: 60, inks: { 2: 0.7 }, rotate: 30 },
       { type: "triangle", x: 200, y: 10, w: 70, h: 60, inks: { 0: 0.8 }, rotate: 20 },
       { type: "line", points: [10, 90, 150, 110], weight: 5, arrow: "end", inks: { 0: 1 } },
       { type: "line", points: [160, 84, 300, 96], weight: 0.5, inks: { 2: 1 } },
       { type: "rect", x: 280, y: 10, w: 60, h: 60, stroke: 4, corner: 8, inks: { 0: 1 }, rotate: -15 },
       { type: "ellipse", x: 290, y: 90, w: 50, h: 40, stroke: 3, inks: { 1: 1 } },
       { type: "rect", x: 10, y: 120, w: 100, h: 50, inks: { 0: { from: 1, to: 0, angle: 30 } }, rotate: 8 },
       { type: "ellipse", x: 120, y: 120, w: 80, h: 50, inks: { 2: { from: 1, to: 0.1, radial: true } } },
       { type: "rect", x: 210, y: 110, w: 70, h: 50, inks: { 1: 0.9 }, pattern: { kind: "lines", angle: 45, spacing: 8, weight: 0.4 } },
       { type: "ellipse", x: 290, y: 140, w: 60, h: 60, inks: { 0: 0.9 }, pattern: { kind: "rings" } },
       { type: "triangle", x: 10, y: 180, w: 60, h: 60, inks: { 2: 1 }, pattern: { kind: "stipple" } },
       { type: "rect", x: 80, y: 180, w: 60, h: 60, corner: 6, inks: { 0: 0.8 }, pattern: { kind: "crosshatch" }, rotate: 12 },
       { type: "rect", x: 150, y: 60, w: 80, h: 80, inks: { 1: 0.8 }, mode: "add" },
       { type: "ellipse", x: 60, y: 40, w: 90, h: 90, inks: { 0: 1 }, mode: "invert" },
       { type: "rect", x: 150, y: 180, w: 120, h: 40, inks: { 2: { from: 1, to: 0 } }, knockout: true },
       { type: "rect", x: 240, y: 60, w: 40, h: 30, swatch: "paper", knockout: true },
       text({ x: 150, y: 215, w: 200, h: 40, text: "Own form", size: 26, inks: { 0: 1 } }),
       text({ x: 20, y: 60, w: 200, h: 40, text: "Gap", size: 30, inks: { 1: 1 }, knockout: true, overlap: -3, rotate: -10 }),
       ...patterned,
       ...contours,
       { type: "line", points: [255, 372, 345, 362], weight: 14, inks: { 3: 1 }, pattern: { kind: "contour", spacing: 3 } },
       // Type with a gradient and with a pattern; and big type, whose field is the other kind
       // (ADR-0018: from 64 px an em).
       text({ x: 250, y: 395, w: 110, h: 30, text: "ramp", size: 26, inks: { 0: { from: 1, to: 0.1 } } }),
       text({ x: 250, y: 425, w: 110, h: 30, text: "ring", size: 26, inks: { 3: { from: 1, to: 0.2, radial: true } } }),
       text({ x: 250, y: 455, w: 110, h: 30, text: "cut", size: 26, inks: { 2: 1 }, pattern: { kind: "lines", spacing: 4 } }),
       text({ x: 10, y: 395, w: 240, h: 90, text: "Rg", size: 80, inks: { 4: 1 } }),
       text({ x: 130, y: 400, w: 120, h: 80, text: "&", size: 70, inks: { 1: { from: 1, to: 0.3, angle: 90 } }, pattern: { kind: "contour" } }),
       // Hairlines.
       { type: "rect", x: 300, y: 250, w: 40, h: 30, stroke: 0.3, inks: { 0: 1 } },
       { type: "ellipse", x: 300, y: 290, w: 40, h: 30, stroke: 0.2, inks: { 1: 1 }, rotate: 20 },
       // Shapes of no size, and strokes wider than their shape.
       { type: "rect", x: 150, y: 490, w: 0, h: 0, inks: { 0: 1 } },
       { type: "ellipse", x: 165, y: 490, w: 0, h: 12, inks: { 0: 1 } },
       { type: "rect", x: 180, y: 490, w: 8, h: 8, stroke: 12, inks: { 2: 1 } },
       { type: "ellipse", x: 210, y: 490, w: 6, h: 10, stroke: 30, inks: { 1: 1 } },
       { type: "line", points: [240, 500, 240, 500], weight: 6, inks: { 0: 1 } },
       { type: "triangle", x: 260, y: 490, w: 0, h: 20, inks: { 0: 1 } },
     ]));
     // Frames clip what's in them: straight, turned, with round corners, one inside another, and
     // a group's masks (an ellipse, a turned rect, a triangle) inside a clip.
     const card = (i) => doc([{ type: "frame", w: 130, h: 90, corner: 12, border: { width: 2, swatch: "b" }, items: [
       { type: "rect", x: -40, y: -30, w: 220, h: 160, inks: { [i % 5]: 0.5 } },
       { type: "ellipse", x: 80, y: 40, w: 90, h: 90, inks: { [(i + 1) % 5]: { from: 1, to: 0.2, radial: true } } },
       { type: "triangle", x: -20, y: 50, w: 70, h: 60, inks: { [(i + 2) % 5]: 1 } },
       { type: "line", points: [-10, 20, 150, 60], weight: 3, inks: { 0: 1 } },
       { type: "rect", x: 90, y: -10, w: 60, h: 40, stroke: 3, inks: { 0: 1 }, rotate: 20 },
       { type: "ellipse", x: -15, y: -15, w: 50, h: 40, stroke: 2, inks: { 2: 1 } },
       text({ x: 8, y: 8, w: 130, h: 30, text: "card " + i + " runs over", size: 16, inks: { 0: 1 } }),
       { type: "frame", x: 60, y: 50, w: 60, h: 50, corner: 6, rotate: 15, items: [
         { type: "rect", x: -20, y: -20, w: 100, h: 100, inks: { 1: 1 }, pattern: { kind: "waves" } }] },
       { type: "group", mask: [{ type: "ellipse", x: 0, y: 30, w: 50, h: 50 }, { type: "rect", x: 30, y: 50, w: 40, h: 30, rotate: 30 },
           { type: "triangle", x: 60, y: 20, w: 40, h: 40 }],
         items: [{ type: "rect", x: -10, y: 10, w: 130, h: 80, inks: { 2: 0.9 } }, text({ x: 0, y: 40, w: 120, h: 30, text: "masked", size: 20, inks: { 0: 1 } })] },
     ] }], { swatches: { b: { inks: { 0: 1 } } } });
     art.place(card(0), { x: 20, y: 20 });
     art.place(card(1), { x: 200, y: 30, rotate: 25 });
     art.place(card(2), { x: 100, y: 140, rotate: -70, scale: 0.8 });
     // Turned past a half turn, either way.
     art.place(card(3), { x: 250, y: 560, rotate: 400 });
     art.place(card(4), { x: 150, y: 640, rotate: -500, scale: 0.8 });
     // A frame scaled until one of its clip's half-sizes passes the no-clip mark (1e9), the other
     // a few pixels: it still cuts, across or along.
     art.place(doc([{ type: "frame", x: -5e4, y: 0, w: 1e5, h: 0.0004, items: [
       { type: "rect", x: 5e4 - 0.0005, y: -0.0004, w: 0.001, h: 0.0012, inks: { 0: 0.8 } },
       { type: "ellipse", x: 5e4, y: -0.0002, w: 0.0008, h: 0.0008, inks: { 2: 1 } }] }]), { x: 60, y: 520, scale: 1e5 });
     art.place(doc([{ type: "frame", x: 0, y: -5e4, w: 0.0004, h: 1e5, rotate: 0, items: [
       { type: "rect", x: -0.0004, y: 5e4 - 0.0005, w: 0.0012, h: 0.001, inks: { 1: 0.8 } }] }]), { x: 330, y: 520, scale: 1e5 });
     // A group's masks with no clip around them.
     art.place(doc([{ type: "group", mask: [{ type: "ellipse", x: 0, y: 0, w: 70, h: 50 }, { type: "rect", x: 40, y: 20, w: 50, h: 40, corner: 8, rotate: -20 }],
       items: [{ type: "rect", x: -10, y: -10, w: 120, h: 90, inks: { 0: { from: 1, to: 0.3, angle: 90 } } }, { type: "ellipse", x: 20, y: 10, w: 60, h: 60, stroke: 4, inks: { 2: 1 } }] }]),
       { x: 250, y: 170, rotate: 10 });
     // Pinned to the canvas: a clip and loose shapes that don't move with the view.
     art.place(doc([
       { type: "frame", w: 90, h: 50, corner: 10, items: [{ type: "rect", x: -20, y: -20, w: 140, h: 100, inks: { 2: 0.6 } }, text({ x: 6, y: 10, w: 100, h: 30, text: "pinned", size: 18, inks: { 0: 1 } })] },
       { type: "ellipse", x: 70, y: 30, w: 40, h: 40, inks: { 1: 1 } },
       { type: "line", points: [0, 60, 110, 70], weight: 2, inks: { 0: 1 } },
     ]), { x: 240, y: 180, pinned: true, rotate: 5 });
     const gl = p.drawingContext;
     // How many of pass 2's fragment shaders in the own form were made.
     let ownMade = 0;
     const source = gl.shaderSource.bind(gl);
     gl.shaderSource = (sh, src) => { if (src.includes("if (c0.z < 1.0e9 || c0.w < 1.0e9) {")) ownMade++; return source(sh, src); };
     const differ = (a, b) => { let n = 0; a.forEach((px, j) => { for (let i = 0; i < px.length; i++) if (px[i] !== b[j][i]) n++; }); return n; };
     const tick = () => new Promise((res) => setTimeout(res, 0));
     const settle = async () => { for (let i = 0; i < 600; i++) { art.lastKey = ""; art.draw(); if (!art.stats.pending) return; await tick(); } };
     // What a frame holds, from the rows pass 2 is given (scene.js: kind at 0, the size at 3–4,
     // the stroke or the field's reach at 5 (a big glyph's is negative), the fill's code at 15, the
     // clip's half-sizes at 29–30 and its turn at 31, the masks' count at 34).
     const R = 36;
     const noClip = (I, o) => I[o + 29] >= 1e9 && I[o + 30] >= 1e9;
     // (Summed over the views a test looks at: type out of view isn't in a frame's rows.)
     const has = { kinds: [0, 0, 0, 0, 0, 0, 0], fills: new Set(), typeFills: new Set(), modes: new Set(), field: 0, bigField: 0, clipStraight: 0, clipTurned: 0, clipPastHalf: 0, clipWide: 0, noClip: 0,
       masked: 0, maskedInClip: 0, pinned: 0, pinnedClip: 0, hairlines: 0, noSize: 0, strokeOver: 0, noLength: 0 };
     const holds = (f) => {
       const I = f.instances;
       for (const d of f.draws) has.modes.add(d.blend);
       for (let i = 0; i < I.length / R; i++) {
         const o = i * R, k = I[o], clip = !noClip(I, o);
         has.kinds[k]++;
         has.fills.add(I[o + 15]);
         if (k === 4) { has.typeFills.add(I[o + 15]); if (I[o + 5] < 0) has.bigField++; else has.field++; }
         if (!clip) has.noClip++; else if (I[o + 31] === 0) has.clipStraight++; else has.clipTurned++;
         if (clip && Math.abs(I[o + 31]) > Math.PI) has.clipPastHalf++;
         if (clip && (I[o + 29] >= 1e9 || I[o + 30] >= 1e9)) has.clipWide++;
         if (I[o + 34] > 0) { has.masked++; if (clip) has.maskedInClip++; }
         if (f.place[2 * i + 1] > 0.5) { has.pinned++; if (clip) has.pinnedClip++; }
         if (k === 0 || k === 1 || k === 5 || k === 6) { if (I[o + 3] === 0 || I[o + 4] === 0) has.noSize++; }
         if (k === 5 || k === 6) { if (I[o + 5] < 1) has.hairlines++; if (I[o + 5] >= Math.min(I[o + 3], I[o + 4])) has.strokeOver++; }
         if (k === 2 && I[o + 1] === I[o + 3] && I[o + 2] === I[o + 4]) has.noLength++;
       }
     };
     const held = () => ({ ...has, fills: [...has.fills].sort((a, b) => a - b), typeFills: [...has.typeFills].sort((a, b) => a - b), modes: [...has.modes].sort() });
     // The view that puts a point of the artwork at the canvas's middle (a view's x and y are the
     // point at the canvas's corner).
     const aim = (x, y, zoom) => { press.view = { x: x - 180 / zoom, y: y - 130 / zoom, zoom }; };
`;

// Three inks at every view; five at a few (the shaders' writes are per ink plate).
for (const inks of [
  ["black", "blue", "red"],
  ["black", "blue", "red", "yellow", "fluorescentPink"],
]) {
  const few = inks.length !== 3;
  test(`the own form's plates are the plain form's, byte for byte, at every zoom (${inks.length} inks)`, async ({
    page,
  }) => {
    const r = await sketch(
      page,
      `${scene(inks)}
     const fb = gl.createFramebuffer();
     const plates = (own) => {
       art._own = own;
       art.lastKey = "";
       art.draw();
       return art.plates.textures.map((t) => {
         gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
         gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
         const px = new Uint8Array(art.plates.width * art.plates.height * 4);
         gl.readPixels(0, 0, art.plates.width, art.plates.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
         gl.bindFramebuffer(gl.FRAMEBUFFER, null);
         return px;
       });
     };
     return (async () => {
       await art.type.fontsReady;
       // Zoomed in on each part of the scene (the cards, the shapes, the patterns, type small and
       // big, the cards turned past a half turn, the wide clips), at the size it's made for, and
       // zoomed out.
       const views = ${few}
         ? [[120, 440, 2.5], [180, 130, 1], [180, 350, 0.6], [180, 350, 0.1]]
         : [[70, 65, 2.5], [260, 75, 2.5], [120, 190, 2.5], [270, 200, 2.5], [110, 300, 2.5], [300, 380, 2.5], [120, 440, 2.5], [200, 590, 2.5], [70, 520, 2.5],
            [180, 130, 1], [180, 520, 1], [180, 350, 0.6], [180, 350, 0.36], [180, 350, 0.1]];
       const out = [];
       let before = null;
       for (const [x, y, zoom] of views) {
         aim(x, y, zoom);
         await settle();
         holds(art.buildFrame().frame);
         const a = plates(false), b = plates(true), c = plates(false);
         let set = 0;
         for (const px of a) for (let i = 0; i < px.length; i++) if (px[i]) set++;
         out.push({ zoom, at: [Math.round(x), Math.round(y)], differ: differ(a, b), control: differ(a, c), set, moved: before ? differ(a, before) : 0, pending: art.stats.pending });
         before = a;
       }
       return { out, has: held(), ownMade, plates: art.plates.textures.length, bytes: art.plates.textures.length * art.plates.width * art.plates.height * 4 };
     })();`,
    );
    expect(r.ownMade).toBe(1); // the own draws were made by the own form's shader
    expect(r.plates).toBe(inks.length + 1);
    r.has.kinds.forEach((/** @type {number} */ n, /** @type {number} */ kind) => {
      expect(n, `shapes of kind ${kind}`).toBeGreaterThan(0);
    });
    for (const z of r.out) {
      const where = `zoom ${z.zoom} at ${z.at}`;
      expect(z.pending, `${where}: type settled`).toBe(false);
      expect(z.control, `${where}: the same plates twice`).toBe(0);
      expect(z.differ, where).toBe(0);
      expect(z.set, `${where}: ink on the plates`).toBeGreaterThan(r.bytes / 100);
    }
    // The views are different plates (the test isn't comparing one picture again and again).
    for (const z of r.out.slice(1))
      expect(z.moved, `zoom ${z.zoom} at ${z.at}`).toBeGreaterThan(r.bytes / 1000);
    if (few) return;
    // Over its views the scene holds every case the two forms treat differently.
    // Solid, both gradients, and every pattern (codes 3 to 16); on type a gradient and a pattern.
    expect(r.has.fills).toEqual(Array.from({ length: 17 }, (_, i) => i));
    expect(r.has.typeFills).toEqual([0, 1, 2, 3, 5]);
    for (const k of [
      "clipStraight",
      "clipTurned",
      "clipPastHalf",
      "clipWide",
      "noClip",
      "masked",
      "maskedInClip",
      "pinned",
      "pinnedClip",
      "hairlines",
      "noSize",
      "strokeOver",
      "noLength",
    ])
      expect(r.has[k], k).toBeGreaterThan(0);
    // Type of both kinds of field was drawn.
    expect(r.has.field).toBeGreaterThan(0);
    expect(r.has.bigField).toBeGreaterThan(0);
    expect(r.has.modes).toEqual(["add", "cover", "coverInk", "invert", "marks"]);
  });
}

test("the two forms agree on rows no artwork makes", async ({ page }) => {
  const r = await sketch(
    page,
    `${scene(["black", "blue", "red"])}
     return (async () => {
       await art.type.fontsReady;
       const out = {};
       let target = null;
       // The top of the scene at the size it's made for, and all of it.
       for (const [name, x, y, zoom] of [["top", 180, 140, 1], ["all", 180, 350, 0.45]]) {
         aim(x, y, zoom);
         await settle();
         const f = art.buildFrame().frame;
         const w = art.plates.width, h = art.plates.height;
         target ??= art.drawing.plates(N, w, h);
         // The frame's rows as they stand, drawn by one form: every plate's bytes.
         const read = (own) => {
           art.drawing.draw(target, f, { flipY: true, own });
           gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
           const got = [];
           for (let j = 0; j <= N; j++) {
             const px = new Uint8Array(w * h * 4);
             gl.readBuffer(gl.COLOR_ATTACHMENT0 + j);
             gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
             got.push(px);
           }
           gl.readBuffer(gl.COLOR_ATTACHMENT0);
           gl.bindFramebuffer(gl.FRAMEBUFFER, null);
           return got;
         };
         const I = f.instances, made = I.slice(), count = I.length / R;
         const pinned = (i) => f.place[2 * i + 1] > 0.5;
         const cases = {
           asMade: () => count,
           // A kind the shaders don't know (above 6, below 0), or half-way between two they do.
           kinds: () => {
             const odd = [7, 8, -1, 0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 12, -3];
             let n = 0;
             for (let i = 1; i < count; i += 2) I[i * R] = odd[n++ % odd.length];
             return n;
           },
           // A clip with one half-size past the no-clip mark, or between 1e8 and it, or both past
           // it; and turned further.
           clips: () => {
             const to = [[2e9, 0], [0, 2e9], [3e8, 0], [0, 5e8], [2e9, 2e9], [1e9, 0], [0, 1e9]];
             let n = 0;
             for (let i = 0; i < count; i++) {
               const o = i * R;
               if (noClip(made, o)) continue;
               const [hw, hh] = to[n % to.length];
               if (hw) I[o + 29] = hw;
               if (hh) I[o + 30] = hh;
               I[o + 31] += [0, 7, -9.5][n % 3];
               n++;
             }
             return n;
           },
           // A shape without a clip given one about its own middle: a band a few pixels across,
           // as long as no clip, straight or turned.
           bands: () => {
             let n = 0;
             for (let i = 0; i < count; i++) {
               const o = i * R;
               if (!noClip(made, o) || pinned(i) || made[o] === 2 || made[o] === 3) continue;
               I[o + 27] = made[o + 13];
               I[o + 28] = made[o + 14];
               I[o + 29] = n % 2 ? 4 : 2e9;
               I[o + 30] = n % 2 ? 2e9 : 4;
               I[o + 31] = [0, 0.4, 4, -8][n % 4];
               I[o + 32] = n % 3;
               n++;
             }
             return n;
           },
           // No size, no length, a stroke many times the shape or next to nothing.
           sizes: () => {
             let n = 0;
             for (let i = 0; i < count; i++) {
               const o = i * R, k = made[o];
               if (k === 4 || i % 2) continue;
               if (k === 0 || k === 1) { I[o + 3] *= n % 3 === 0 ? 0 : 1; I[o + 4] *= n % 3 === 1 ? 0 : 1; if (n % 3 === 2) I[o + 3] = I[o + 4] = 0; }
               if (k === 5 || k === 6) I[o + 5] = [3 * Math.max(made[o + 3], made[o + 4]), 0.02, 0][n % 3];
               if (k === 2) { if (n % 2) { I[o + 3] = made[o + 1]; I[o + 4] = made[o + 2]; } else I[o + 5] = 0; }
               if (k === 3) { I[o + 5] = made[o + 3]; I[o + 6] = made[o + 4]; }
               n++;
             }
             return n;
           },
         };
         const base = read(false);
         const res = {};
         for (const [what, patch] of Object.entries(cases)) {
           I.set(made);
           const rows = patch();
           const a = read(false), b = read(true), c = read(false);
           res[what] = { rows, differ: differ(a, b), control: differ(a, c), changed: differ(a, base) };
         }
         I.set(made);
         out[name] = res;
       }
       target.remove();
       return { out, ownMade, bytes: (N + 1) * art.plates.width * art.plates.height * 4 };
     })();`,
  );
  expect(r.ownMade).toBe(1);
  for (const [view, cases] of Object.entries(r.out))
    for (const [what, c] of Object.entries(/** @type {Record<string, any>} */ (cases))) {
      const where = `${what}, view ${view}`;
      expect(c.rows, `${where}: rows changed`).toBeGreaterThan(20);
      expect(c.control, `${where}: the same plates twice`).toBe(0);
      expect(c.differ, where).toBe(0);
      // The rows as changed are a different picture (the case isn't the scene as made again).
      if (what !== "asMade")
        expect(c.changed, `${where}: a different picture`).toBeGreaterThan(r.bytes / 500);
    }
});
