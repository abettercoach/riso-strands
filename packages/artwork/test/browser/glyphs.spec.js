// Glyph stamps (ADR-0017): type in a font the app supplies is shaped and set glyph by glyph.
// Checked against the browser drawing the same text with the same font, and against line stamps.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

const FONTS = `[{ family: "Space Grotesk", url: "https://fonts.test/SpaceGrotesk-400.ttf" }, { family: "Noto Sans Arabic", url: "https://fonts.test/NotoSansArabic-400.ttf" }, { family: "Space Grotesk WOFF2", url: "https://fonts.test/SpaceGrotesk-400.woff2" }, { family: "Fraunces VF", weight: 400, url: "https://fonts.test/Fraunces-VF.ttf" }, { family: "Fraunces VF", weight: 900, url: "https://fonts.test/Fraunces-VF.ttf" }, { family: "Fraunces VF", weight: 100, url: "https://fonts.test/Fraunces-VF.ttf" }, { family: "Noto Sans Hebrew", url: "https://fonts.test/NotoSansHebrew-400.ttf" }, { family: "Noto Sans Devanagari", url: "https://fonts.test/NotoSansDevanagari-400.ttf" }, { family: "Noto Sans Thai", url: "https://fonts.test/NotoSansThai-400.ttf" }]`;

/**
 * Prints one line with the library and draws it with the browser's canvas at the same place;
 * returns how much their ink overlaps (intersection over union) and the glyphs set.
 * @param {string} font
 * @param {string} text
 */
const compare = (
  font,
  text,
  spread = 0,
  weight = 400,
  size = 48,
) => `p.resizeCanvas(${size > 60 ? 900 : 500}, ${size > 60 ? 220 : 120});
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press, { fonts: ${FONTS} });
     const o = { type: "text", x: 0, y: 0, w: ${size > 60 ? 900 : 500}, h: ${size > 60 ? 220 : 120}, text: ${JSON.stringify(text)}, font: ${JSON.stringify(font)}, weight: ${weight}, size: ${size}, inset: 10, wrap: false, inks: { 0: 1 } };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       await art.type.fontsReady;
       art.inkSpread = ${spread};
       art.place({ schema: "riso-artwork", version: 1, units: "px", items: [o] });
       const t0 = performance.now(); let frames = 0;
       for (let i = 0; i < 300 && (i === 0 || art.stats.pending); i++) { art.draw(); frames++; await tick(); }
       const loop = performance.now() - t0;
       const gl = p.drawingContext, px = new Uint8Array(4), s0 = performance.now();
       for (let k = 0; k < 3; k++) { art.draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
       window.__f = { frames, loop: Math.round(loop), frame: Math.round((performance.now() - s0) / 3), px: p.width * p.height };
       const glyphs = art.type.stats.glyphs;
       const fb = press.drum(0).framebuffer;
       fb.loadPixels();
       const W = fb.width * fb.density;
       const H = fb.height * fb.density;
       const c = document.createElement("canvas");
       c.width = W;
       c.height = H;
       const g = c.getContext("2d");
       g.scale(fb.density, fb.density);
       g.font = '${weight} ${size}px "' + o.font + '"';
       const [l] = art.layoutText(o);
       g.fillText(l.text, l.x, l.y);
       if (${spread} > 0) {
         // Ink spread moves the edge out: as a stroke twice as wide centered on the edge.
         g.lineWidth = ${spread * 2};
         g.lineJoin = "round";
         g.strokeText(l.text, l.x, l.y);
       }
       const b = g.getImageData(0, 0, W, H).data;
       let both = 0, either = 0;
       for (let i = 0; i < W * H; i++) {
         const a = fb.pixels[i * 4] > 127;
         const n = b[i * 4 + 3] > 127;
         if (a && n) both++;
         if (a || n) either++;
       }
       return { iou: both / either, glyphs, ink: either, f: window.__f };
     })();`;

test("type in a font the app supplies is set as glyphs, where the browser draws it", async ({ page }) => {
  const r = await sketch(page, compare("Space Grotesk", "Hamburgefonstiv office"));
  expect(r.glyphs).toBeGreaterThan(15);
  expect(r.ink).toBeGreaterThan(1000);
  expect(r.iou).toBeGreaterThan(0.85);
});

test("Arabic is shaped: joined, right to left, as the browser draws it", async ({ page }) => {
  const r = await sketch(page, compare("Noto Sans Arabic", "مرحبا بكم في العالم"));
  expect(r.glyphs).toBeGreaterThan(8);
  expect(r.iou).toBeGreaterThan(0.85);
});

test("a character the font lacks keeps the text on line stamps, so the browser's fallback draws it", async ({
  page,
}) => {
  const r = await sketch(page, compare("Space Grotesk", "growth 🌱"));
  expect(r.glyphs).toBe(0);
  expect(r.ink).toBeGreaterThan(300);
});

test("type in a font the app didn't supply keeps line stamps", async ({ page }) => {
  const r = await sketch(page, compare("sans-serif", "Hamburgefonstiv"));
  expect(r.glyphs).toBe(0);
  expect(r.ink).toBeGreaterThan(1000);
});

test("glyph stamps are shared: many texts make few stamps", async ({ page }) => {
  // 300 different words: line stamps make one per word and level; glyphs one per letter and level.
  const run = (/** @type {string} */ font) =>
    sketch(
      page,
      `p.resizeCanvas(600, 400);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press, { fonts: ${FONTS} });
     const words = Array.from({ length: 300 }, (_, i) => "word" + i.toString(36) + "xyz".slice(i % 3));
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       await art.type.fontsReady;
       art.place({ schema: "riso-artwork", version: 1, units: "px", items: words.map((text, i) => ({ type: "text", x: (i % 12) * 50, y: Math.floor(i / 12) * 16, w: 50, h: 16, text, font: ${JSON.stringify(font)}, size: 16, inset: 0, inks: { 0: 1 } })) });
       for (let i = 0; i < 300 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       return { made: art.type.stats.fields.made + art.type.stats.fields.madeOff, glyphs: art.type.stats.glyphs };
     })();`,
    );
  const glyphs = await run("Space Grotesk");
  const lines = await run("sans-serif");
  expect(glyphs.glyphs).toBeGreaterThan(500);
  expect(lines.glyphs).toBe(0);
  expect(glyphs.made).toBeLessThan(lines.made / 4);
});

test("a WOFF2 font is set as glyphs too, where the browser draws it", async ({ page }) => {
  const r = await sketch(page, compare("Space Grotesk WOFF2", "Hamburgefonstiv office"));
  expect(r.glyphs).toBeGreaterThan(15);
  expect(r.iou).toBeGreaterThan(0.85);
});

test("type in a font the app didn't supply warns once, naming it; generic families don't", async ({
  page,
}) => {
  const warnings = await sketch(
    page,
    `const said = [];
     const warn = console.warn;
     console.warn = (m) => said.push(String(m));
     const press = riso.createPress(p, { inks: ["black"], units: "px" });
     const art = riso.artwork(press, { fonts: ${FONTS} });
     const t = (font, y) => ({ type: "text", x: 0, y, w: 120, h: 20, text: "Belonging", font, size: 14, inks: { 0: 1 } });
     return (async () => {
       await art.type.fontsReady;
       art.place({ schema: "riso-artwork", version: 1, units: "px", items: [t("Fraunces", 0), t("Fraunces", 20), t("serif", 40), t("Space Grotesk", 60)] });
       for (let i = 0; i < 5; i++) art.draw();
       console.warn = warn;
       return said;
     })();`,
  );
  expect(warnings.filter((w) => w.includes("Fraunces"))).toHaveLength(1);
  expect(warnings.filter((w) => w.includes("serif") && !w.includes("Fraunces"))).toHaveLength(0);
  expect(warnings).toHaveLength(1);
});

test("a word hidden by two cards together isn't set; with one moved away, it is", async ({ page }) => {
  const run = (/** @type {number} */ away) =>
    sketch(
      page,
      `p.resizeCanvas(400, 200);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press, { fonts: ${FONTS} });
     const doc = (items) => ({ schema: "riso-artwork", version: 1, units: "px", items });
     const card = { type: "rect", x: 0, y: 0, w: 150, h: 150, corner: 8, swatch: "paper" };
     return (async () => {
       await art.type.fontsReady;
       // A word under the seam of two cards placed after it, overlapping by 24 px: each hides half.
       art.place(doc([{ type: "text", x: 110, y: 70, w: 200, h: 40, text: "Belonging", font: "Space Grotesk", size: 28, inset: 0, inks: { 0: 1 } }]));
       art.place(doc([card]), { x: 50, y: 30 });
       art.place(doc([card]), { x: 176 + ${away}, y: 30 });
       const tick = () => new Promise((r) => setTimeout(r, 0));
       for (let i = 0; i < 200 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       art.draw();
       return art.type.stats.glyphs;
     })();`,
    );
  expect(await run(0)).toBe(0);
  expect(await run(150)).toBeGreaterThan(0);
});

test("ink spread moves type's edge out by its distance, as the browser strokes it", async ({ page }) => {
  const plain = await sketch(page, compare("Space Grotesk", "Hamburgefonstiv office"));
  const spread = await sketch(page, compare("Space Grotesk", "Hamburgefonstiv office", 1.5));
  expect(spread.ink).toBeGreaterThan(plain.ink * 1.1);
  expect(spread.iou).toBeGreaterThan(0.85);
});

test("ink spread is in the press's units", async ({ page }) => {
  // The same 48-px line on a press in mm: a spread of 1.5 px is 1.5 × 25.4 / 96 mm.
  const run = (/** @type {string} */ units, /** @type {number} */ spread) =>
    sketch(
      page,
      `p.resizeCanvas(500, 120);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: ${JSON.stringify(units)} });
     const art = riso.artwork(press, { fonts: ${FONTS}, inkSpread: ${spread} });
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       await art.type.fontsReady;
       art.place({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "text", x: 0, y: 0, w: 500, h: 120, text: "Hamburgefonstiv office", font: "Space Grotesk", size: 48, inset: 10, wrap: false, inks: { 0: 1 } }] }, { x: 0, y: 0 });
       for (let i = 0; i < 300 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       const fb = press.drum(0).framebuffer;
       fb.loadPixels();
       let ink = 0;
       for (let i = 0; i < fb.pixels.length; i += 4) if (fb.pixels[i] > 127) ink++;
       return ink;
     })();`,
    );
  const px0 = await run("px", 0);
  const px = await run("px", 1.5);
  const mm = await run("mm", (1.5 * 25.4) / 96);
  expect(px).toBeGreaterThan(px0 * 1.3);
  expect(Math.abs(mm - px) / px).toBeLessThan(0.03);
});

test("type is the same where the browser adds noise to canvas read-back (fingerprinting protection)", async ({
  page,
}) => {
  // As privacy browsers do: some pixels read back off by 1 or 2. Ink with noise must match ink
  // without, plain and with ink spread (which lowers the cut toward what noise leaves behind).
  const run = (/** @type {boolean} */ noise, /** @type {number} */ spread) =>
    sketch(
      page,
      `${
        noise
          ? `for (const C of [CanvasRenderingContext2D, OffscreenCanvasRenderingContext2D]) {
         const get = C.prototype.getImageData;
         let seed = 1;
         const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
         C.prototype.getImageData = function (...args) {
           const img = get.apply(this, args);
           const d = img.data;
           for (let i = 0; i < d.length; i += 4) if (rnd() < 0.1) { const k = (rnd() * 3) | 0; const n = rnd() < 0.5 ? 1 : 2; d[i + k] = d[i + k] > 127 ? d[i + k] - n : d[i + k] + n; }
           return img;
         };
       }`
          : ""
      }
       p.resizeCanvas(500, 200);
       const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
       const art = riso.artwork(press, { fonts: ${FONTS}, inkSpread: ${spread} });
       const tick = () => new Promise((r) => setTimeout(r, 0));
       const t = (text, font, size, y) => ({ type: "text", x: 0, y, w: 500, h: 100, text, font, size, inset: 10, wrap: false, inks: { 0: 1 } });
       return (async () => {
         await art.type.fontsReady;
         art.place({ schema: "riso-artwork", version: 1, units: "px", items: [t("Hamburgefonstiv office", "Space Grotesk", 48, 0), t("line stamps here", "sans-serif", 14, 100), t("small glyphs too", "Space Grotesk", 12, 140)] });
         for (let i = 0; i < 300 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
         const fb = press.drum(0).framebuffer;
         fb.loadPixels();
         let ink = 0;
         for (let i = 0; i < fb.pixels.length; i += 4) if (fb.pixels[i] > 127) ink++;
         return ink;
       })();`,
    );
  for (const spread of [0, 1.5]) {
    const clean = await run(false, spread);
    const noisy = await run(true, spread);
    expect(Math.abs(noisy - clean) / clean).toBeLessThan(0.01);
  }
});

test("a variable font is set at the text's weight and optical size, as the browser draws it", async ({
  page,
}) => {
  // Fraunces' default instance is weight 900 at optical size 9: far from both of these.
  const regular = await sketch(page, compare("Fraunces VF", "Hamburgefonstiv", 0, 400, 48));
  expect(regular.glyphs).toBeGreaterThan(10);
  expect(regular.iou).toBeGreaterThan(0.85);
  const display = await sketch(page, compare("Fraunces VF", "Hamburgefonstiv", 0, 900, 120));
  expect(display.iou).toBeGreaterThan(0.85);
});

// A paper gap (negative overlap) moves type's edge out by its distance: the field reaches past it,
// so the hole is the letters grown exactly, as glyphs and as line stamps, with or without an outline.
// 300-px type at zoom 1 is 40-px type at 7.5×.
const gapCase = (
  /** @type {string} */ font,
  /** @type {number} */ outlineEm,
  /** @type {number} */ gapEm,
  { S0 = 300, W0 = 1000, H0 = 440, atlas = 2048 } = {},
) => `
  p.resizeCanvas(${W0}, ${H0});
  // The page's own copy of the font, which the library isn't given: set as line stamps.
  const page = new FontFace("SG Page", "url(https://fonts.test/SpaceGrotesk-400.ttf)");
  document.fonts.add(page);
  const warn = console.warn;
  console.warn = () => {};
  const press = riso.createPress(p, { inks: ["black", "blue"], screens: "solid", effects: false, units: "px" });
  for (const d of press.drums) d.offset = [0, 0];
  const art = riso.artwork(press, { fonts: ${FONTS}, atlasSize: ${atlas} });
  const S = ${S0}, gap = ${gapEm} * S, ow = ${outlineEm} * S;
  const o = { type: "text", x: 0, y: 0, w: ${W0}, h: ${H0}, text: "ity", font: ${JSON.stringify(font)}, size: S, inset: 20, wrap: false, knockout: true, overlap: -gap, inks: { 1: 1 }, ...(ow ? { outline: { width: ow } } : {}) };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return (async () => {
    await page.load();
    await art.type.fontsReady;
    art.place({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "rect", x: 0, y: 0, w: ${W0}, h: ${H0}, inks: { 0: 1 } }, o] });
    for (let i = 0; i < 400 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
    art.draw();
    console.warn = warn;
    const fb = press.drum(0).framebuffer;
    fb.loadPixels();
    const W = fb.width * fb.density, H = fb.height * fb.density;
    // The exact hole: within the gap of the letters (and outline) as the browser fills them, by an
    // exact distance transform (Felzenszwalb); a canvas stroke this wide isn't exact around tight
    // curves.
    const c = document.createElement("canvas"); c.width = W; c.height = H;
    const g = c.getContext("2d");
    g.scale(fb.density, fb.density);
    g.font = '400 ' + S + 'px "' + o.font + '"';
    const [l] = art.layoutText(o);
    g.fillText(l.text, l.x, l.y);
    if (ow) { g.lineJoin = "round"; g.lineWidth = ow; g.strokeText(l.text, l.x, l.y); }
    const fill = g.getImageData(0, 0, W, H).data;
    const INF = 1e20, N = Math.max(W, H), f = new Float64Array(N), dd = new Float64Array(N), v = new Int32Array(N), z = new Float64Array(N + 1);
    const edt1 = (n) => { let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF; for (let q = 1; q < n; q++) { let s2 = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); while (s2 <= z[k]) { k--; s2 = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); } k++; v[k] = q; z[k] = s2; z[k + 1] = INF; } k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; dd[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; } };
    const D = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++) D[i] = fill[i * 4 + 3] > 127 ? 0 : INF;
    for (let x = 0; x < W; x++) { for (let y = 0; y < H; y++) f[y] = D[y * W + x]; edt1(H); for (let y = 0; y < H; y++) D[y * W + x] = dd[y]; }
    for (let y = 0; y < H; y++) { for (let x = 0; x < W; x++) f[x] = D[y * W + x]; edt1(W); for (let x = 0; x < W; x++) D[y * W + x] = dd[x]; }
    const gd = gap * fb.density;
    const ref = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) ref[i * 4 + 3] = D[i] <= gd * gd ? 255 : 0;
    const hole = new Uint8Array(W * H), want = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) { hole[i] = fb.pixels[i * 4] < 128 ? 1 : 0; want[i] = ref[i * 4 + 3] > 127 ? 1 : 0; }
    // Stray: wrong more than 3 px from the browser's edge (steps, specks, bars), not antialiasing.
    const R = 3;
    const near = (x, y) => { const v = want[y * W + x]; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H && want[Y * W + X] !== v) return true; } return false; };
    let stray = 0, holes = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; holes += hole[i]; if (hole[i] !== want[i] && !near(x, y)) stray++; }
    return { stray, holes, glyphs: art.type.stats.glyphs };
  })();`;

for (const [font, outlineEm, kind] of /** @type {[string, number, string][]} */ ([
  ["Space Grotesk", 0, "glyphs"],
  ["SG Page", 0, "line stamps"],
  ["Space Grotesk", 0.075, "outlined glyphs"],
  ["SG Page", 0.075, "outlined line stamps"],
]))
  test(`a paper gap grows the hole by its distance, cleanly, past the usual field reach (${kind})`, async ({
    page,
  }) => {
    for (const gapEm of [0.08, 0.15, 0.3]) {
      const r = await sketch(page, gapCase(font, outlineEm, gapEm));
      expect(r.holes, `${kind}, gap ${gapEm} em: a hole`).toBeGreaterThan(20000);
      expect(r.glyphs > 0, `${kind}: set as glyphs`).toBe(kind.endsWith("glyphs"));
      expect(r.stray, `${kind}, gap ${gapEm} em: stray pixels`).toBeLessThan(50);
    }
  });

test("a paper gap on type big enough to be set in tiles has no seams", async ({ page }) => {
  // 900-px type: tiles at the top level. Outlined, its fill and outline need more tiles than the
  // default atlas holds at once, so it gets a bigger one (else some are set softer, by design).
  for (const [font, outlineEm, atlas, kind] of /** @type {[string, number, number, string][]} */ ([
    ["SG Page", 0, 2048, "line stamps"],
    ["SG Page", 0.075, 4096, "outlined line stamps"],
  ])) {
    const r = await sketch(page, gapCase(font, outlineEm, 0.095, { S0: 900, W0: 1900, H0: 1200, atlas }));
    expect(r.holes, `${kind}: a hole`).toBeGreaterThan(200000);
    expect(r.stray, `${kind}: stray pixels`).toBeLessThan(50);
  }
});

test("up close, only the glyphs that show are set, not the whole word", async ({ page }) => {
  // A 300-px word on a 400 × 300 canvas: its first letters show, the rest are off the canvas.
  const r = await sketch(
    page,
    `p.resizeCanvas(400, 300);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press, { fonts: ${FONTS} });
     const o = { type: "text", x: 0, y: 0, w: 2400, h: 300, text: "Hamburgefonstiv", font: "Space Grotesk", size: 240, inset: 10, wrap: false, inks: { 0: 1 } };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       await art.type.fontsReady;
       art.place({ schema: "riso-artwork", version: 1, units: "px", items: [o] });
       for (let i = 0; i < 300 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       art.draw();
       const glyphs = art.type.stats.glyphs;
       const fb = press.drum(0).framebuffer;
       fb.loadPixels();
       const W = fb.width * fb.density, H = fb.height * fb.density;
       const c = document.createElement("canvas"); c.width = W; c.height = H;
       const g = c.getContext("2d");
       g.scale(fb.density, fb.density);
       g.font = '400 240px "Space Grotesk"';
       const [l] = art.layoutText(o);
       g.fillText(l.text, l.x, l.y);
       const b = g.getImageData(0, 0, W, H).data;
       let both = 0, either = 0;
       for (let i = 0; i < W * H; i++) { const a = fb.pixels[i * 4] > 127, n = b[i * 4 + 3] > 127; if (a && n) both++; if (a || n) either++; }
       return { glyphs, iou: both / either, ink: either };
     })();`,
  );
  expect(r.glyphs).toBeGreaterThan(0);
  expect(r.glyphs).toBeLessThanOrEqual(3);
  expect(r.ink).toBeGreaterThan(5000);
  expect(r.iou).toBeGreaterThan(0.85);
});

test("an outline is drawn from the glyph stamps, as the browser strokes it", async ({ page }) => {
  // Filled and outlined, and the outline alone, against fillText and strokeText (round joins).
  const run = (/** @type {boolean} */ only) =>
    sketch(
      page,
      `p.resizeCanvas(700, 160);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press, { fonts: ${FONTS} });
     const o = { type: "text", x: 0, y: 0, w: 700, h: 160, text: "Hamburgefonstiv", font: "Space Grotesk", size: 90, inset: 10, wrap: false, inks: { 0: 1 }, outline: { width: 6${only ? ", only: true" : ""} } };
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       await art.type.fontsReady;
       art.place({ schema: "riso-artwork", version: 1, units: "px", items: [o] });
       for (let i = 0; i < 300 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
       art.draw();
       const glyphs = art.type.stats.glyphs;
       const fb = press.drum(0).framebuffer;
       fb.loadPixels();
       const W = fb.width * fb.density, H = fb.height * fb.density;
       const c = document.createElement("canvas"); c.width = W; c.height = H;
       const g = c.getContext("2d");
       g.scale(fb.density, fb.density);
       g.font = '400 90px "Space Grotesk"';
       const [l] = art.layoutText(o);
       ${only ? "" : "g.fillText(l.text, l.x, l.y);"}
       g.lineJoin = "round"; g.lineWidth = 6; g.strokeText(l.text, l.x, l.y);
       const b = g.getImageData(0, 0, W, H).data;
       let both = 0, either = 0;
       for (let i = 0; i < W * H; i++) { const a = fb.pixels[i * 4] > 127, n = b[i * 4 + 3] > 127; if (a && n) both++; if (a || n) either++; }
       return { glyphs, iou: both / either, ink: either };
     })();`,
    );
  const filled = await run(false);
  expect(filled.glyphs).toBeGreaterThan(10);
  expect(filled.iou).toBeGreaterThan(0.85);
  const only = await run(true);
  expect(only.glyphs).toBeGreaterThan(10);
  expect(only.ink).toBeGreaterThan(5000);
  expect(only.iou).toBeGreaterThan(0.8);
});

test("big glyphs are set from MTSDF stamps, small ones from distance fields, both as the browser draws them", async ({
  page,
}) => {
  // ADR-0018: at 128 px per em and up a glyph's stamp is an MTSDF at 128 (sharp corners, small).
  // Checked at 300 and 600 px, where the browser draws text as its exact outline (at 300 px its ink
  // and the MTSDF's were the same pixel count); at 200 px it draws it about 4% heavier.
  const small = await sketch(page, compare("Space Grotesk", "AVMWkx", 0, 400, 48));
  expect(small.glyphs).toBe(6);
  expect(small.iou).toBeGreaterThan(0.85);
  for (const size of [300, 600]) {
    const big = await sketch(
      page,
      compare("Space Grotesk", "AVMWkx", 0, 400, size)
        .replace("const glyphs = art.type.stats.glyphs;", "const glyphs = art.type.stats.mtsdf;")
        .replace(/p\.resizeCanvas\(\d+, \d+\)/, `p.resizeCanvas(${size * 4}, ${Math.round(size * 1.6)})`)
        .replace(/w: \d+, h: \d+, text/, `w: ${size * 4}, h: ${Math.round(size * 1.6)}, text`),
    );
    expect(big.glyphs, `${size} px: MTSDF glyphs`).toBe(6);
    expect(big.iou, `${size} px`).toBeGreaterThan(0.98);
  }
});

test("big glyphs' MTSDF stamps are made in the worker, or on the main thread without one", async ({
  page,
}) => {
  const run = (/** @type {boolean} */ workers) =>
    sketch(
      page,
      `${workers ? "" : "globalThis.Worker = undefined;"}
     p.resizeCanvas(1200, 400);
     const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
     const art = riso.artwork(press, { fonts: ${FONTS} });
     const tick = () => new Promise((r) => setTimeout(r, 0));
     return (async () => {
       await art.type.fontsReady;
       art.place({ schema: "riso-artwork", version: 1, units: "px", items: [{ type: "text", x: 0, y: 0, w: 1200, h: 400, text: "AVMWkx", font: "Space Grotesk", size: 240, inset: 10, wrap: false, inks: { 0: 1 } }] });
       // The first frame sets something now (a stand-in while the worker makes them).
       art.draw();
       const first = art.type.stats.glyphs;
       for (let i = 0; i < 400 && art.stats.pending; i++) { art.draw(); await tick(); }
       art.draw();
       return { first, mtsdf: art.type.stats.mtsdf, off: art.type.stats.fields.madeOff, pending: art.stats.pending };
     })();`,
      { min: true },
    );
  const off = await run(true);
  expect(off.first).toBe(6);
  expect(off.mtsdf).toBe(6);
  expect(off.off).toBeGreaterThanOrEqual(6);
  expect(off.pending).toBe(false);
  const main = await run(false);
  expect(main.mtsdf).toBe(6);
  expect(main.off).toBe(0);
  expect(main.pending).toBe(false);
});

/**
 * `compare` at a big size, on a canvas to fit: glyphs from MTSDF stamps, and the overlap.
 * @param {string} font @param {string} text @param {number} weight @param {number} size
 */
const bigCompare = (font, text, weight = 400, size = 300) =>
  compare(font, text, 0, weight, size)
    .replace(
      "const glyphs = art.type.stats.glyphs;",
      "const glyphs = [art.type.stats.mtsdf, art.type.stats.glyphs];",
    )
    .replace(
      /p\.resizeCanvas\(\d+, \d+\)/,
      `p.resizeCanvas(${Math.round(size * 0.75 * [...text].length)}, ${Math.round(size * 1.8)})`,
    )
    .replace(
      /w: \d+, h: \d+, text/,
      `w: ${Math.round(size * 0.75 * [...text].length)}, h: ${Math.round(size * 1.8)}, text`,
    );

test("big glyphs as MTSDF: hairlines, overlapping contours and other scripts, as the browser draws them", async ({
  page,
}) => {
  test.setTimeout(900_000);
  // At 300 px the browser draws text as its exact outline. Hairline serifs (Fraunces at weight 100,
  // display optical size), accented letters and symbols built from overlapping contours (variable
  // fonts keep them), and scripts with joins, marks and stacked vowels. Measured when written, MTSDF
  // against today's distance fields: 0.952 / 0.935, 0.973 / 0.968, 0.995 / 0.984, 0.994 / 0.984,
  // 0.993 / 0.988, 0.997 / 0.990, 0.996 / 0.984. Fraunces falls short with either: the browser
  // instances the variable font a little differently from HarfBuzz, not the stamps.
  for (const [font, text, weight, least] of /** @type {[string, string, number, number][]} */ ([
    ["Fraunces VF", "Hamburgefonstiv", 100, 0.945],
    ["Fraunces VF", "ÅÉÑØçß&@", 400, 0.97],
    ["Space Grotesk", "ÅÉÑØçß&@", 400, 0.99],
    ["Noto Sans Arabic", "مرحبا بكم", 400, 0.99],
    ["Noto Sans Hebrew", "שָׁלוֹם עוֹלָם", 400, 0.99],
    ["Noto Sans Devanagari", "नमस्ते क्षत्रिय", 400, 0.99],
    ["Noto Sans Thai", "สวัสดีชาวโลก", 400, 0.99],
  ])) {
    const w0 = Date.now();
    const r = await sketch(page, bigCompare(font, text, weight));
    FR.push([
      font.slice(-6),
      r.f.frames,
      r.f.loop,
      r.f.frame,
      r.f.px,
      Date.now() - w0,
      Math.round(r.iou * 1000) / 1000,
    ]);
  }
  expect(FR, `FRAMES ${JSON.stringify(FR)}`).toBe(null);
});
const FR = [];

test("small type at 1× device pixels keeps its dots and hairlines, as glyphs and as line stamps", async ({
  page,
}) => {
  // At 13.5 px per em on a 1× screen a stamp at or below the size on screen is 8 px per em, where a
  // dot or a hairline is a texel: "(n.)" read "(r1.)", "order" "orcler". Small glyphs are stamped
  // at least twice their size on screen, small line stamps at least their size. Measured when fixed,
  // glyphs 0.53 → 0.73 at 13.5 px and 0.84 → 0.91 at 27, line stamps 0.33 → 0.70 and 0.71 → 0.82.
  for (const [font, kind, at13, at27] of /** @type {[string, string, number, number][]} */ ([
    ["Space Grotesk", "glyphs", 0.66, 0.88],
    ["SG Page", "line stamps", 0.62, 0.78],
  ]))
    for (const [size, least] of [
      [13.5, at13],
      [27, at27],
    ]) {
      const r = await sketch(
        page,
        `p.resizeCanvas(420, 60);
       p.pixelDensity(1);
       const pageFont = new FontFace("SG Page", "url(https://fonts.test/SpaceGrotesk-400.ttf)");
       document.fonts.add(pageFont);
       const warn = console.warn;
       console.warn = () => {};
       const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
       const art = riso.artwork(press, { fonts: ${FONTS} });
       const o = { type: "text", x: 0, y: 0, w: 420, h: 60, text: "values (n.) sort (v.) order clarify i; j:", font: ${JSON.stringify(font)}, size: ${size}, inset: 4, wrap: false, inks: { 0: 1 } };
       const tick = () => new Promise((r) => setTimeout(r, 0));
       return (async () => {
         await pageFont.load();
         await art.type.fontsReady;
         art.place({ schema: "riso-artwork", version: 1, units: "px", items: [o] });
         for (let i = 0; i < 300 && (i === 0 || art.stats.pending); i++) { art.draw(); await tick(); }
         art.draw();
         console.warn = warn;
         const fb = press.drum(0).framebuffer; fb.loadPixels();
         const W = fb.width * fb.density, H = fb.height * fb.density;
         const c = document.createElement("canvas"); c.width = W; c.height = H;
         const g = c.getContext("2d"); g.font = '400 ${size}px "${font}"';
         const [l] = art.layoutText(o); g.fillText(l.text, l.x, l.y);
         const ref = g.getImageData(0, 0, W, H).data;
         let both = 0, either = 0;
         for (let i = 0; i < W * H; i++) { const a = fb.pixels[i*4] > 127, n = ref[i*4+3] > 127; if (a&&n) both++; if (a||n) either++; }
         return { iou: both / either, glyphs: art.type.stats.glyphs, density: fb.density };
       })();`,
      );
      expect(r.density, "1× device pixels").toBe(1);
      expect(r.glyphs > 0, `${kind}: set as glyphs`).toBe(kind === "glyphs");
      expect(r.iou, `${kind} at ${size} px`).toBeGreaterThan(/** @type {number} */ (least));
    }
});

test("a weight or style the app didn't supply uses the face the browser picks, slanted and emboldened as it would", async ({
  page,
}) => {
  // As compare(), with the warnings said and the text's style.
  const run = (/** @type {string} */ font, /** @type {number} */ weight, italic = false) =>
    sketch(
      page,
      `const said = []; const warn = console.warn; console.warn = (m) => said.push(String(m));
       ${compare(font, "Hamburgefonstiv", 0, weight, 48)
         .replace("wrap: false,", `wrap: false, italic: ${italic},`)
         .replace(`g.font = '${weight} 48px`, `g.font = '${italic ? "italic " : ""}${weight} 48px`)
         .replace(
           "return { iou: both / either, glyphs, ink: either };",
           "console.warn = warn; return { iou: both / either, glyphs, ink: either, said };",
         )}`,
    );
  // Fraunces at 100, 400 and 900: 700 is set in 900 (heavier first above 500), as the browser does.
  const f700 = await run("Fraunces VF", 700);
  expect(f700.glyphs).toBeGreaterThan(10);
  expect(f700.iou).toBeGreaterThan(0.85);
  expect(f700.said.filter((w) => w.includes("Fraunces VF 700 is set in Fraunces VF 900"))).toHaveLength(1);
  // Space Grotesk at 400 only: 500 is set in 400 (no emboldening below 600).
  const s500 = await run("Space Grotesk", 500);
  expect(s500.glyphs).toBeGreaterThan(10);
  expect(s500.iou).toBeGreaterThan(0.85);
  // 700: the browser emboldens the 400 face (Skia strokes it, size × 1/32 at 48 px); glyphs do too.
  const s700 = await run("Space Grotesk", 700);
  const s400 = await run("Space Grotesk", 400);
  expect(s700.glyphs).toBeGreaterThan(10);
  expect(s700.ink).toBeGreaterThan(s400.ink * 1.05); // the browser did embolden it
  expect(s700.iou).toBeGreaterThan(0.85);
  expect(s700.said.some((w) => w.includes("emboldened"))).toBe(true);
  // Italic with no italic face: the browser slants the upright one (a skew of a quarter); glyphs too.
  const si = await run("Space Grotesk", 400, true);
  expect(si.glyphs).toBeGreaterThan(10);
  expect(si.iou).toBeGreaterThan(0.82); // 0.841 measured; upright 400, the real face, 0.870 at 48 px
  expect(si.said.some((w) => w.includes("slanted"))).toBe(true);
  // At 300 px, where the browser draws text as its outline: upright 400 0.996, synthesized bold
  // 0.988, synthesized italic 0.996, both 0.990 (measured when written).
  for (const italic of [false, true])
    for (const weight of [400, 700]) {
      const big = await sketch(
        page,
        bigCompare("Space Grotesk", "Hamburgefonstiv", weight, 300)
          .replace("wrap: false,", `wrap: false, italic: ${italic},`)
          .replace(`g.font = '${weight} 300px`, `g.font = '${italic ? "italic " : ""}${weight} 300px`),
      );
      expect(big.glyphs[1], `${italic ? "italic" : "upright"} ${weight}: glyphs`).toBe(15);
      expect(big.iou, `${italic ? "italic" : "upright"} ${weight} at 300 px`).toBeGreaterThan(0.98);
    }
});
