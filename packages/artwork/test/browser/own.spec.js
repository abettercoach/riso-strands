// The artwork's `_own` (drumroll's `own`): pass 2 drawn by the shaders' own form makes the plain
// form's plates, byte for byte: every kind of shape, with and without a clip (straight and turned),
// masks, gradients, patterns and pinned placements, at every zoom.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

test("the own form's plates are the plain form's, byte for byte, at every zoom", async ({ page }) => {
  const r = await sketch(
    page,
    `p.resizeCanvas(360, 260);
     const press = riso.createPress(p, { inks: ["black", "blue", "red"], screens: "dot", effects: false, units: "px" });
     const art = riso.artwork(press, { fonts: [{ family: "Space Grotesk", url: "https://fonts.test/SpaceGrotesk-400.ttf" }] });
     const doc = (items, extra = {}) => ({ schema: "riso-artwork", version: 1, units: "px", items, ...extra });
     const text = (o) => ({ type: "text", font: "Space Grotesk", inset: 0, ...o });
     // On the sheet, no clip: every kind of shape, turned and not, every fill, every mode.
     art.place(doc([
       { type: "rect", x: -300, y: -200, w: 1000, h: 700, inks: { 1: 0.3 } },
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
     ]));
     // Frames clip what's in them: straight, turned, with round corners, one inside another, and
     // a group's masks (an ellipse, a turned rect, a triangle) inside a clip.
     const card = (i) => doc([{ type: "frame", w: 130, h: 90, corner: 12, border: { width: 2, swatch: "b" }, items: [
       { type: "rect", x: -40, y: -30, w: 220, h: 160, inks: { [i % 3]: 0.5 } },
       { type: "ellipse", x: 80, y: 40, w: 90, h: 90, inks: { [(i + 1) % 3]: { from: 1, to: 0.2, radial: true } } },
       { type: "triangle", x: -20, y: 50, w: 70, h: 60, inks: { [(i + 2) % 3]: 1 } },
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
     gl.shaderSource = (sh, src) => { if (src.includes("if (c0.z < 1.0e8) {")) ownMade++; return source(sh, src); };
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
     const differ = (a, b) => { let n = 0; a.forEach((px, j) => { for (let i = 0; i < px.length; i++) if (px[i] !== b[j][i]) n++; }); return n; };
     const tick = () => new Promise((res) => setTimeout(res, 0));
     return (async () => {
       await art.type.fontsReady;
       for (let i = 0; i < 400; i++) { art.lastKey = ""; art.draw(); if (!art.stats.pending) break; await tick(); }
       // What the scene holds, from the rows pass 2 is given (scene.js: kind at 0, the fill's code
       // at 15, the clip's half-width at 29 and its turn at 31, the masks' count at 34).
       press.view = { x: 0, y: 0, zoom: 1 };
       const f = art.buildFrame().frame;
       const has = { kinds: [0, 0, 0, 0, 0, 0, 0], fills: [0, 0, 0, 0], clipStraight: 0, clipTurned: 0, noClip: 0, masked: 0, maskedInClip: 0, pinned: 0, pinnedClip: 0, modes: [...new Set(f.draws.map((d) => d.blend))].sort(), ramps: f.draws.filter((d) => d.alphaRamp).length };
       for (let i = 0; i < f.instances.length / 36; i++) {
         const o = i * 36, clip = f.instances[o + 29] < 1e8;
         has.kinds[f.instances[o]]++;
         has.fills[Math.min(f.instances[o + 15], 3)]++;
         if (!clip) has.noClip++; else if (f.instances[o + 31] === 0) has.clipStraight++; else has.clipTurned++;
         if (f.instances[o + 34] > 0) { has.masked++; if (clip) has.maskedInClip++; }
         if (f.place[2 * i + 1] > 0.5) { has.pinned++; if (clip) has.pinnedClip++; }
       }
       const out = [];
       let before = null;
       for (const zoom of [2.5, 1, 0.6, 0.36, 0.1]) {
         press.view = { x: 20, y: 10, zoom };
         const a = plates(false), b = plates(true), c = plates(false);
         let set = 0;
         for (const px of a) for (let i = 0; i < px.length; i++) if (px[i]) set++;
         out.push({ zoom, differ: differ(a, b), control: differ(a, c), set, moved: before ? differ(a, before) : 0 });
         before = a;
       }
       return { out, has, ownMade, pending: art.stats.pending, plates: art.plates.textures.length, bytes: art.plates.textures.length * art.plates.width * art.plates.height * 4 };
     })();`,
  );
  expect(r.pending).toBe(false);
  expect(r.ownMade).toBe(1); // the own draws were made by the own form's shader
  expect(r.plates).toBe(4);
  // The scene holds every case the two forms treat differently.
  r.has.kinds.forEach((/** @type {number} */ n, /** @type {number} */ kind) => {
    expect(n, `shapes of kind ${kind}`).toBeGreaterThan(0);
  });
  r.has.fills.forEach((/** @type {number} */ n, /** @type {number} */ fill) => {
    expect(n, `fills of code ${fill}`).toBeGreaterThan(0);
  });
  for (const k of [
    "clipStraight",
    "clipTurned",
    "noClip",
    "masked",
    "maskedInClip",
    "pinned",
    "pinnedClip",
    "ramps",
  ])
    expect(r.has[k], k).toBeGreaterThan(0);
  expect(r.has.modes).toEqual(["add", "cover", "coverInk", "invert", "marks"]);
  for (const z of r.out) {
    expect(z.control, `zoom ${z.zoom}: the same plates twice`).toBe(0);
    expect(z.differ, `zoom ${z.zoom}`).toBe(0);
    expect(z.set, `zoom ${z.zoom}: ink on the plates`).toBeGreaterThan(r.bytes / 100);
  }
  // The zooms are different plates (the test isn't comparing one picture five times).
  for (const z of r.out.slice(1)) expect(z.moved, `zoom ${z.zoom}`).toBeGreaterThan(r.bytes / 200);
});
