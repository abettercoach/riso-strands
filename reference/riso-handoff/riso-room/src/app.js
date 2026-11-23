// ===== Riso Room: object-based riso design tool =====
//
// Document model (also the working-file format, see FILE FORMAT below):
//   doc = { w, h, settings, pages: [{ id, objects: [obj…] }] }
//   obj = { id, type, x, y, w, h, rot, ink: { swatch, amounts }, overprint, mode, fillStyle, fadeFrom, fadeTo, gradAngle, …type props }
//     x, y, w, h = unrotated box in sheet pixels; rot in degrees about the box center.
//     type: rect | ellipse | line | text | image | drawing   (image/drawing carry a bitmap canvas)
// Each layer (drum) gets a grayscale master rendered from the objects assigned to it, in
// page order (later objects cover earlier ones on the same layer). The masters feed the
// GPU print shader in engine.js.

const APP_VERSION = "3.1";
const FILE_FORMAT = "riso-room";
const FILE_VERSION = 5; // bump when the saved structure changes; add a step in migrate()

const $ = (s) => document.querySelector(s);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const uid = () => Math.random().toString(36).slice(2, 10);
const D2R = Math.PI / 180;

// 9 inks have measured spectra; the rest are fitted to Riso's published colors (see spectra data)
const INK_NAMES = Object.fromEntries(Object.entries(RISO_INK_INFO).map(([id, v]) => [id, v.name]));
const isMeasuredInk = (id) => !!(RISO_INK_INFO[id] && RISO_INK_INFO[id].measured);
function inkOptions(sel) {
  const ids = Object.keys(RISO_INK_INFO).filter((id) => RISO_SPECTRA.inks[id]);
  const opt = (id) => `<option value="${id}"${id === sel ? " selected" : ""}>${INK_NAMES[id]}</option>`;
  return `<optgroup label="Measured inks">${ids.filter(isMeasuredInk).map(opt).join("")}</optgroup>` +
    `<optgroup label="From published colors (approximate)">${ids.filter((id) => !isMeasuredInk(id)).map(opt).join("")}</optgroup>`;
}
const SCREEN_NAMES = { dot: "Halftone dots", line: "Line screen", bayer: "Bayer dither", grain: "Grain" };
const PAPERS = [
  { name: "Natural", rgb: [245, 240, 228] }, { name: "Bright white", rgb: [250, 251, 255] },
  { name: "Cream", rgb: [243, 230, 200] }, { name: "Newsprint", rgb: [226, 222, 210] },
  { name: "Kraft", rgb: [196, 162, 120] }, { name: "Pink", rgb: [247, 214, 214] }, { name: "Sky", rgb: [205, 225, 236] },
];
const FONTS = ["Bricolage Grotesque", "Archivo Black", "Anton", "Bebas Neue", "DM Serif Display", "Fraunces",
  "Instrument Serif", "Playfair Display", "Rubik Mono One", "Bungee", "Syne", "Unbounded", "Space Grotesk",
  "Inter", "IBM Plex Mono", "Shrikhand", "Dela Gothic One", "Chivo", "Young Serif", "Gloock"];

// ---------- paper and units ----------
// The document is measured in units of 1/120 inch. Screens, texture and every object have a
// physical size; the preview and the exports render those at whatever resolution they need.
const UPI = 120, MM = 25.4 / UPI, PT = 72 / UPI;
const SHEETS = [
  { id: "letter", name: "Letter", w: 8.5, h: 11, units: "in" }, { id: "tabloid", name: "Tabloid", w: 11, h: 17, units: "in" },
  { id: "postcard", name: "Postcard", w: 4, h: 6, units: "in" }, { id: "a5", name: "A5", w: 148, h: 210, units: "mm" },
  { id: "a4", name: "A4", w: 210, h: 297, units: "mm" }, { id: "a3", name: "A3", w: 297, h: 420, units: "mm" },
];
const toUnits = (v, u) => (u === "mm" ? v / MM : v * UPI);
function paperDims(p) { // → { w, h } in units
  const s = SHEETS.find((x) => x.id === p.id);
  let w = s ? toUnits(s.w, s.units) : toUnits(p.w, p.units), h = s ? toUnits(s.h, s.units) : toUnits(p.h, p.units);
  if (p.landscape) [w, h] = [h, w];
  return { w: Math.round(w * 1000) / 1000, h: Math.round(h * 1000) / 1000 };
}
function paperLabel(p) {
  const s = SHEETS.find((x) => x.id === p.id), u = s ? s.units : p.units, d = paperDims(p);
  const f = (v) => (u === "mm" ? Math.round(v * MM) + " mm" : +(v / UPI).toFixed(2) + " in");
  return `${s ? s.name : "Custom"}, ${f(d.w).replace(/ (mm|in)$/, "")} × ${f(d.h)}${p.landscape ? ", landscape" : ""}`;
}
const fmtMM = (v, dp = 1) => (v * MM).toFixed(dp) + " mm";
const fmtPT = (v) => +(v * PT).toFixed(1) + " pt";

function defaultLayer(i) {
  return { ink: ["fluorescentPink", "blue", "yellow"][i], density: 1, screen: "dot", angle: [15, 75, 0][i], cell: 9,
    ditherScale: 1, offX: [0, 2.5, -1.5][i], offY: [0, -1.5, 2][i], rot: [0, 0.08, -0.06][i], visible: true, invert: false };
}
const PRINT_DEFAULTS = { paper: [245, 240, 228], rs: 0.035, trap: 0.7, yn: 1.6, spread: 0.05, streaks: 0.3,
  uneven: 0.3, starve: 0.3, speckle: 0.5, tooth: 0.35, boil: 0, slop: 3 };
function defaultSettings() { return Object.assign({ layers: [0, 1, 2].map(defaultLayer), order: [0, 1, 2], seed: 1 }, JSON.parse(JSON.stringify(PRINT_DEFAULTS))); }
let SETTINGS = defaultSettings();
function currentSeed() { if (frozenSeed !== null) return frozenSeed; return SETTINGS.seed + (SETTINGS.boil > 0 ? Math.floor((millis() / 1000) * SETTINGS.boil) % 997 : 0); }

// tool defaults; the ink, fill and overprint here are what new objects get
const T = { tool: "select", size: 36, soft: false, shape: "fill", stroke: 12, tolerance: 12,
  ink: { swatch: null, amounts: [100, 0, 0] }, overprint: true, mode: "normal",
  fillStyle: "solid", fadeFrom: 100, fadeTo: 0, gradAngle: 90,
  font: "Bricolage Grotesque", fontSize: 140, weight: 700, align: "left", tracking: 0, leading: 1.0 };

// ---------- document state ----------
const cloneDrums = (d) => JSON.parse(JSON.stringify({ layers: d.layers, order: d.order }));
const blankPage = (drums) => ({ id: uid(), objects: [], drums: cloneDrums(drums || SETTINGS) });
// Swatches are ink recipes: an amount (0–100) for each drum, by drum slot. A swatch with no
// name is named from its recipe, so it stays right when a page uses different inks.
function defaultSwatches() {
  return [{ id: uid(), name: null, amounts: [100, 0, 0] }, { id: uid(), name: null, amounts: [0, 100, 0] },
    { id: uid(), name: null, amounts: [0, 0, 100] }, { id: uid(), name: "Paper", amounts: [0, 0, 0] }];
}
let doc = { w: 1020, h: 1320, paper: { id: "letter", landscape: false }, pages: [blankPage()], swatches: defaultSwatches() };
T.ink = { swatch: doc.swatches[0].id, amounts: [100, 0, 0] };
let pageIx = 0;
const page = () => doc.pages[pageIx];
// Drum settings (ink, screen, density, registration, invert, print order) belong to each page.
// SETTINGS.layers / SETTINGS.order are the current page's objects, so edits land on the page.
function bindDrums() { const d = page().drums || (page().drums = cloneDrums(SETTINGS)); SETTINGS.layers = d.layers; SETTINGS.order = d.order; }
const drumsOf = (pg) => pg.drums || SETTINGS;
let selection = [];        // selected object ids
let groupFrame = null;     // shared box when several objects are selected
let viewMode = "print";    // "print", or a drum index to see that drum's master
let panelTab = "object";
let layersG = [], packedFB = null, printShader = null, shaderKey = "";
let dirty = [true, true, true], needsRender = true, overlayDirty = true;
let overlay, octx, perfMeter = null;
const lctx = (L) => layersG[L].drawingContext;
const selObjs = () => page().objects.filter((o) => selection.includes(o.id));
const selObj = () => (selection.length === 1 && page().objects.find((o) => o.id === selection[0])) || null;
const selFrame = () => (selection.length > 1 ? groupFrame : selObj());

// ---------- ink recipes ----------
// obj.ink = { swatch: id | null, amounts: [A, B, C] } amounts 0–100 per drum slot; a linked swatch wins.
// obj.overprint: true = inks mix with what's under them; false = knock out, clearing every other drum.
// obj.mode: "normal" covers ink on its own drums, "add" only adds ink, "invert" flips ink under it.
// obj.fillStyle "solid" | "linear" | "radial" with fadeFrom/fadeTo (% of the recipe) and gradAngle.
const swatchById = (id) => doc.swatches.find((s) => s.id === id) || null;
function inkAmounts(o) { const s = o.ink && o.ink.swatch && swatchById(o.ink.swatch); return s ? s.amounts : (o.ink && o.ink.amounts) || [0, 0, 0]; }
const inkName = (L) => INK_NAMES[SETTINGS.layers[L].ink];
function recipeName(a) { const parts = SETTINGS.order.filter((L) => a[L] > 0).map((L) => inkName(L) + (a[L] < 100 ? " " + Math.round(a[L]) + "%" : "")); return parts.join(" + ") || "Paper"; }
const swatchName = (s) => s.name || recipeName(s.amounts);
// what the recipe looks like printed solid (no screen), from the measured overprint model
function recipeRGB(a) {
  const c = [0, 1, 2].map((L) => (SETTINGS.layers[L].visible ? clamp01(a[L] / 100) : 0)), n = SETTINGS.yn;
  const out = [0, 0, 0];
  for (let m = 0; m < 8; m++) { let w = 1; for (let L = 0; L < 3; L++) w *= m & (1 << L) ? c[L] : 1 - c[L]; for (let k = 0; k < 3; k++) out[k] += w * Math.pow(PRIMARIES[m][k], 1 / n); }
  return out.map((v) => linearToSrgb8(Math.pow(v, n)));
}
const recipeCSS = (a, alpha = 1) => { const c = recipeRGB(a); return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`; };
function currentInk() { return { swatch: T.ink.swatch && swatchById(T.ink.swatch) ? T.ink.swatch : null, amounts: inkAmounts(T).slice() }; }

// ---------- objects ----------
const isBitmap = (o) => o.type === "image" || o.type === "drawing";
function newObj(type, props) {
  return Object.assign({ id: uid(), type, x: 0, y: 0, w: 10, h: 10, rot: 0, ink: currentInk(), overprint: T.overprint, mode: T.mode,
    fillStyle: T.fillStyle, fadeFrom: T.fadeFrom, fadeTo: T.fadeTo, gradAngle: T.gradAngle }, props);
}
const gray = (t) => { const v = Math.round(clamp01(t / 100) * 255); return `rgb(${v},${v},${v})`; };
function fillFor(ctx, o, amt, x0, y0, x1, y1) {
  if (o.fillStyle === "solid" || !o.fillStyle) return gray(amt);
  const a0 = (amt * (o.fadeFrom ?? 100)) / 100, a1 = (amt * (o.fadeTo ?? 0)) / 100, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  if (o.fillStyle === "radial") {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(x1 - x0, y1 - y0) / 2 || 1);
    g.addColorStop(0, gray(a0)); g.addColorStop(1, gray(a1)); return g;
  }
  const a = o.gradAngle * D2R, dx = Math.cos(a), dy = Math.sin(a), half = (Math.abs(dx) * (x1 - x0) + Math.abs(dy) * (y1 - y0)) / 2 || 1;
  const g = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
  g.addColorStop(0, gray(a0)); g.addColorStop(1, gray(a1)); return g;
}
const measureCtx = document.createElement("canvas").getContext("2d");
const fontString = (o, size = o.size) => `${o.weight} ${size}px "${o.font}", system-ui, sans-serif`;
function measureText(o) {
  const c = measureCtx; c.font = fontString(o); try { c.letterSpacing = o.tracking + "px"; } catch {}
  const lines = (o.text || "").split("\n"), lh = o.size * o.leading;
  const w = Math.max(o.size * 0.3, ...lines.map((l) => c.measureText(l || " ").width));
  return { lines, lh, w: Math.ceil(w + 2), h: Math.ceil(lh * lines.length) };
}
function fitText(o, mode) { // size the box to its text; keep the aligned top edge point fixed
  const m = measureText(o);
  if (mode === "topleft") { o.w = m.w; o.h = m.h; return; }
  const ax = o.align === "center" ? 0 : o.align === "right" ? 1 : -1;
  const A = toWorld(o, (ax * o.w) / 2, -o.h / 2);
  o.w = m.w; o.h = m.h;
  const off = rotPt((ax * o.w) / 2, -o.h / 2, o.rot * D2R);
  o.x = A.x - off.x - o.w / 2; o.y = A.y - off.y - o.h / 2;
}
// bitmap × ink amount, keeping the bitmap's alpha (bitmaps hold gray = relative ink, alpha = coverage)
function tintNow(src, amt) {
  const c = cloneCanvas(src), x = c.getContext("2d");
  x.globalCompositeOperation = "multiply"; x.fillStyle = gray(amt); x.fillRect(0, 0, c.width, c.height);
  x.globalCompositeOperation = "destination-in"; x.drawImage(src, 0, 0); return c;
}
const tintCache = new WeakMap();
function tinted(src, amt) {
  let m = tintCache.get(src); if (!m) tintCache.set(src, (m = new Map()));
  if (!m.has(amt)) { if (m.size > 8) m.clear(); m.set(amt, tintNow(src, amt)); }
  return m.get(amt);
}
// Which drums an object touches: its inks, plus every drum when it knocks out.
function objLayers(o) {
  if (o.overprint === false) return [0, 1, 2];
  if (isImage(o) && o.conv && o.conv.mode !== "single") return [...new Set(o.conv.channels.map((c) => c.layer))];
  const a = inkAmounts(o); return [0, 1, 2].filter((L) => a[L] > 0);
}
function dirtyObj(o) { objLayers(o).forEach((L) => markDirty(L)); }
const multiDrumImage = (o) => isImage(o) && o.conv && o.conv.mode !== "single";
function drawObject(ctx, o, L) {
  const multi = multiDrumImage(o);
  let amt = multi ? (o.conv.channels.some((c) => c.layer === L) ? 100 : 0) : inkAmounts(o)[L];
  const knock = amt <= 0; // only drawn when knocking out: paint the shape as "no ink"
  if (knock && o.overprint !== false) return;
  if (o.type === "drawing") { // vector ops, rendered at the target's resolution
    const cov = drawingCoverage(o, ctx.getTransform(), ctx.canvas.width, ctx.canvas.height); if (!cov) return;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (!knock) ctx.globalCompositeOperation = o.mode === "add" ? "lighten" : o.mode === "invert" ? "difference" : "source-over";
    ctx.drawImage(tinted(cov.c, knock ? 0 : amt), cov.bx, cov.by); ctx.restore(); return;
  }
  ctx.save();
  ctx.translate(o.x + o.w / 2, o.y + o.h / 2); ctx.rotate(o.rot * D2R);
  if (!knock) ctx.globalCompositeOperation = o.mode === "add" ? "lighten" : o.mode === "invert" ? "difference" : "source-over";
  const hw = o.w / 2, hh = o.h / 2, paint = (x0, y0, x1, y1) => (knock ? "#000" : fillFor(ctx, o, amt, x0, y0, x1, y1));
  if (o.type === "rect" || o.type === "ellipse") {
    ctx.beginPath();
    if (o.type === "rect") ctx.rect(-hw, -hh, o.w, o.h); else ctx.ellipse(0, 0, Math.max(0.5, hw), Math.max(0.5, hh), 0, 0, Math.PI * 2);
    if (o.outline) { ctx.strokeStyle = paint(-hw, -hh, hw, hh); ctx.lineWidth = o.stroke; ctx.lineJoin = "round"; ctx.stroke(); }
    else { ctx.fillStyle = paint(-hw, -hh, hw, hh); ctx.fill(); }
  } else if (o.type === "line") {
    ctx.strokeStyle = paint(-hw, -hh, hw, hh); ctx.lineWidth = o.stroke; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-hw, 0); ctx.lineTo(hw, 0); ctx.stroke();
  } else if (o.type === "text") {
    const m = measureText(o);
    ctx.font = fontString(o); try { ctx.letterSpacing = o.tracking + "px"; } catch {}
    ctx.textBaseline = "top"; ctx.textAlign = o.align;
    const sx = o.w / m.w, sy = o.h / m.h; ctx.scale(sx || 1, sy || 1);
    const bw = m.w, bh = m.h, ax = o.align === "center" ? 0 : o.align === "right" ? bw / 2 : -bw / 2;
    ctx.fillStyle = paint(-bw / 2, -bh / 2, bw / 2, bh / 2);
    m.lines.forEach((l, i) => ctx.fillText(l, ax, -bh / 2 + i * m.lh + (m.lh - o.size) / 2));
  } else if (isImage(o)) {
    const ch = imageChannel(o, multi ? L : -1);
    if (knock) { ctx.fillStyle = "#000"; if (o.mask) { const s = tinted(o.mask, 0); ctx.drawImage(s, -hw, -hh, o.w, o.h); } else ctx.fillRect(-hw, -hh, o.w, o.h); }
    else if (ch) ctx.drawImage(multi ? ch : tinted(ch, amt), -hw, -hh, o.w, o.h);
  }
  ctx.restore();
}

// render one drum's master for a page into a 2D context: k device pixels per unit, (ox, oy) the
// context's origin in device pixels of the whole page (export renders in bands and tiles).
// raw: leave out the drum's Invert, for reading edges.
function composeLayer(pg, L, ctx, k = 1, ox = 0, oy = 0, raw = false) {
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.setTransform(k, 0, 0, k, -ox, -oy);
  const live = pg === page() && !exporting && stroke;
  const er = live && stroke.kind === "erase" ? opBox(stroke.op) : null;
  for (const o of pg.objects) {
    if (o.hidden || !objLayers(o).includes(L)) continue;
    if (er && isBitmap(o) && boxesMeet(objBox(o), er)) drawErasedPreview(ctx, o, L);
    else drawObject(ctx, o, L);
  }
  if (live && stroke.kind === "paint") {
    const amt = stroke.amounts[L];
    if (amt > 0 || stroke.overprint === false) {
      const lo = { id: "_live", type: "drawing", x: 0, y: 0, w: doc.w, h: doc.h, rot: 0, base: { x: 0, y: 0, w: doc.w, h: doc.h }, ops: [stroke.op] };
      const cov = drawingCoverage(lo, ctx.getTransform(), ctx.canvas.width, ctx.canvas.height, true);
      if (cov) {
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (amt > 0) ctx.globalCompositeOperation = stroke.mode === "add" ? "lighten" : stroke.mode === "invert" ? "difference" : "source-over";
        ctx.drawImage(tintNow(cov.c, Math.max(0, amt)), cov.bx, cov.by); ctx.restore();
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (!raw && drumsOf(pg).layers[L].invert) { // the drum prints solid; whatever is placed on it becomes paper
    ctx.globalCompositeOperation = "difference"; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.globalCompositeOperation = "source-over";
  }
}

// ---------- p5 ----------
// RT (engine.js) is the render target: R device pixels per unit, origin of this canvas in the page.
let previewR = 1, exporting = false;
function makeLayers(w, h) {
  layersG.forEach((g) => g.remove());
  layersG = [0, 1, 2].map(() => { const g = createGraphics(w, h); g.pixelDensity(1); return g; });
  if (packedFB) packedFB.remove();
  packedFB = createFramebuffer({ width: w, height: h, density: 1, depth: false, antialias: false });
  packedFB.draw(() => background(0));
  dirtyAll();
}
function dirtyAll() { dirty = [true, true, true]; overlayDirty = true; needsRender = true; }
function markDirty(L) { if (L === undefined) return dirtyAll(); dirty[L] = true; overlayDirty = true; thumbSoon(); }
// size the GL canvas and drum layers; the page element stays in document units
function setTarget(t) {
  const resize = t.w !== RT.w || t.h !== RT.h || !layersG.length;
  RT = t;
  if (resize) { if (pixelDensity() !== 1) pixelDensity(1); resizeCanvas(t.w, t.h); makeLayers(t.w, t.h); }
  const cv = drawingContext.canvas; cv.style.width = doc.w + "px"; cv.style.height = doc.h + "px";
  dirtyAll();
}
function applyRenderScale(R) {
  const pw = Math.max(1, Math.round(doc.w * R)), ph = Math.max(1, Math.round(doc.h * R));
  setTarget({ R, ox: 0, oy: 0, w: pw, h: ph, pw, ph });
  overlay.width = pw; overlay.height = ph; overlay.style.width = doc.w + "px"; overlay.style.height = doc.h + "px";
}
// The preview gets sharper as you zoom in, within a pixel budget so it stays fast.
const PREVIEW_STEPS = [1, 1.5, 2, 3, 4], PREVIEW_BUDGET = 6e6;
function wantedPreviewR() {
  const want = view.s * (window.devicePixelRatio || 1); let R = 1;
  for (const s of PREVIEW_STEPS) { if (doc.w * doc.h * s * s > PREVIEW_BUDGET) break; R = s; if (s >= want * 0.85) break; }
  return R;
}
let scaleTimer = null;
function previewScaleSoon() {
  clearTimeout(scaleTimer);
  scaleTimer = setTimeout(() => {
    if (exporting || stroke || drag) return previewScaleSoon();
    const R = wantedPreviewR(); if (R !== previewR) { previewR = R; applyRenderScale(R); }
  }, 260);
}
function setDocSize(w, h) {
  doc.w = w; doc.h = h;
  $("#paper").style.width = w + "px"; $("#paper").style.height = h + "px";
  stroke = null; covCache.clear(); applyRenderScale(previewR); fitView();
}

function setup() {
  pixelDensity(1);
  const c = createCanvas(Math.round(doc.w), Math.round(doc.h), WEBGL);
  pixelDensity(1); // p5 sets the screen's density on create; resolution is RT.R's job
  c.parent("paper"); $("#paper").insertBefore(c.elt, $("#overlay"));
  overlay = $("#overlay"); octx = overlay.getContext("2d");
  const bn = makeBlueNoise();
  BN_IMG = createImage(64, 64); BN_IMG.loadPixels();
  for (let i = 0; i < 4096; i++) { const g = Math.round(bn[i] * 255); BN_IMG.pixels[i * 4] = BN_IMG.pixels[i * 4 + 1] = BN_IMG.pixels[i * 4 + 2] = g; BN_IMG.pixels[i * 4 + 3] = 255; }
  BN_IMG.updatePixels();
  bindDrums();
  setDocSize(doc.w, doc.h);
  initUI();
  perfMeter = createPerfMeter($("#meter"));
  restoreAutosave();
}

function packLayers() {
  const gl = drawingContext;
  for (let L = 0; L < 3; L++) if (dirty[L]) composeLayer(page(), L, lctx(L), RT.R, RT.ox, RT.oy);
  packedFB.draw(() => {
    imageMode(CORNER);
    for (let L = 0; L < 3; L++) {
      if (!dirty[L]) continue;
      gl.colorMask(L === 0, L === 1, L === 2, false);
      image(layersG[L], -RT.w / 2, -RT.h / 2, RT.w, RT.h);
      dirty[L] = false;
    }
  });
  gl.colorMask(true, true, true, true);
}

let frameWaiters = [];
function draw() {
  perfMeter && perfMeter.tick();
  const anyDirty = dirty.some(Boolean);
  if (anyDirty) packLayers();
  if (updatePrimaries(SETTINGS)) { needsRender = true; thumbSoon(true); }
  if (printShaderKey() !== shaderKey) { printShader = makePrintShader(); shaderKey = printShaderKey(); needsRender = true; }
  const waiters = frameWaiters; frameWaiters = [];
  if (needsRender || anyDirty || (SETTINGS.boil > 0 && !exporting) || waiters.length) {
    clear(); imageMode(CORNER);
    image(packedFB, -RT.w / 2, -RT.h / 2, RT.w, RT.h);
    perfMeter ? perfMeter.gpu(() => filter(printShader)) : filter(printShader);
    needsRender = false;
    waiters.forEach((f) => f(drawingContext.canvas)); // read back in the same frame, before the browser clears it
  }
  if (overlayDirty && !exporting) drawOverlay();
}
const renderedPrint = () => new Promise((res) => frameWaiters.push((cv) => res(cv.toDataURL("image/png"))));

// ---------- view ----------
const view = { s: 1, tx: 0, ty: 0 };
function applyView() {
  $("#paper").style.transform = `translate(${view.tx}px, ${view.ty}px) scale(${view.s})`;
  $("#zoomLabel").textContent = Math.round(view.s * 100) + "%";
  positionTextEditor(); overlayDirty = true; previewScaleSoon();
}
function fitView() {
  const r = $("#stage").getBoundingClientRect(); if (!r.width) return;
  const m = r.width < 600 ? 14 : 36;
  view.s = Math.min((r.width - m * 2) / doc.w, (r.height - m * 2) / doc.h);
  view.tx = (r.width - doc.w * view.s) / 2; view.ty = (r.height - doc.h * view.s) / 2; applyView();
}
function zoomAt(f, cx, cy) {
  const ns = Math.max(0.05, Math.min(8, view.s * f));
  view.tx = cx - (cx - view.tx) * (ns / view.s); view.ty = cy - (cy - view.ty) * (ns / view.s); view.s = ns; applyView();
}
function toDoc(e) { const r = $("#stage").getBoundingClientRect(); return { x: (e.clientX - r.left - view.tx) / view.s, y: (e.clientY - r.top - view.ty) / view.s }; }

// ---------- undo (document snapshots; bitmaps are copy-on-write so snapshots stay cheap) ----------
let undoStack = [], redoStack = [];
function snapshot() {
  return { pageIx, selection: selection.slice(), swatches: doc.swatches.slice(), w: doc.w, h: doc.h, paper: doc.paper, pages: doc.pages.map((p) => ({ id: p.id, drums: p.drums, objects: p.objects.map((o) => Object.assign({}, o)) })) };
}
function beginChange() { undoStack.push(snapshot()); if (undoStack.length > 80) undoStack.shift(); redoStack = []; updateUndoButtons(); scheduleSave(); }
function restoreSnap(s) {
  doc.pages = s.pages; if (s.swatches) doc.swatches = s.swatches; pageIx = Math.min(s.pageIx, doc.pages.length - 1); bindDrums(); renderRack(); selection = (s.selection || []).filter((id) => doc.pages[pageIx].objects.some((o) => o.id === id)); groupFrame = selection.length > 1 ? frameOf(selObjs()) : null;
  if (s.paper) doc.paper = s.paper;
  if (s.w !== doc.w || s.h !== doc.h) setDocSize(s.w, s.h);
  dirtyAll(); renderPages(); renderOptions(); scheduleSave();
}
function undo() { endTextEdit(); const s = undoStack.pop(); if (!s) return; redoStack.push(snapshot()); restoreSnap(s); updateUndoButtons(); }
function redo() { endTextEdit(); const s = redoStack.pop(); if (!s) return; undoStack.push(snapshot()); restoreSnap(s); updateUndoButtons(); }
function updateUndoButtons() { $("#undoBtn").disabled = !undoStack.length; $("#redoBtn").disabled = !redoStack.length; }
function cloneCanvas(c) { const n = document.createElement("canvas"); n.width = c.width; n.height = c.height; n.getContext("2d").drawImage(c, 0, 0); return n; }

// ---------- geometry ----------
const rotPt = (x, y, a) => ({ x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) });
function toLocal(o, p) { const c = { x: o.x + o.w / 2, y: o.y + o.h / 2 }, r = rotPt(p.x - c.x, p.y - c.y, -o.rot * D2R); return r; }
function toWorld(o, lx, ly) { const r = rotPt(lx, ly, o.rot * D2R); return { x: o.x + o.w / 2 + r.x, y: o.y + o.h / 2 + r.y }; }
function hitObject(o, p) {
  const l = toLocal(o, p), tol = 5 / view.s, hw = o.w / 2, hh = o.h / 2;
  if (o.type === "line") return Math.abs(l.x) <= hw + tol && Math.abs(l.y) <= Math.max(o.stroke / 2, 7 / view.s);
  if (Math.abs(l.x) > hw + tol || Math.abs(l.y) > hh + tol) return false;
  if (o.type === "ellipse") return (l.x / (hw + tol)) ** 2 + (l.y / (hh + tol)) ** 2 <= 1;
  if (o.type === "drawing") return hitDrawing(o, p, tol);
  return true;
}
function hitTest(p) { const objs = page().objects; for (let i = objs.length - 1; i >= 0; i--) if (!objs[i].hidden && hitObject(objs[i], p)) return objs[i]; return null; }
function handlesFor(o) {
  const hw = o.w / 2, hh = o.h / 2, H = [];
  if (o.type !== "line") [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => H.push({ kind: "corner", sx, sy, lx: sx * hw, ly: sy * hh }));
  if (o.type !== "text" && o.type !== "group") {
    H.push({ kind: "side", sx: 1, sy: 0, lx: hw, ly: 0 }, { kind: "side", sx: -1, sy: 0, lx: -hw, ly: 0 });
    if (o.type !== "line") H.push({ kind: "side", sx: 0, sy: 1, lx: 0, ly: hh }, { kind: "side", sx: 0, sy: -1, lx: 0, ly: -hh });
  }
  H.push({ kind: "rotate", lx: 0, ly: -hh - 28 / view.s });
  return H.map((h) => Object.assign(h, toWorld(o, h.lx, h.ly)));
}
function hitHandle(o, p) { const r = 9 / view.s; return handlesFor(o).find((h) => Math.hypot(h.x - p.x, h.y - p.y) <= r) || null; }

// ---------- pointer ----------
const pointers = new Map();
let lastTap = { id: null, t: 0 };
let drag = null, pinch = null, spaceDown = false, cursorPt = null, stroke = null, mergeTarget = null, guides = [];

function onDown(e) {
  if (e.target.closest("#textBar") || e.target === $("#textEditor")) return;
  $("#stage").setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, e);
  if (pointers.size === 2) {
    if (stroke) { stroke = null; dirtyAll(); }
    if (drag && drag.kind === "transform") { const u = undoStack.pop(); updateUndoButtons(); if (u) restoreSnap(u); }
    drag = null;
    const [p, q] = [...pointers.values()];
    pinch = { d: Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY), mx: (p.clientX + q.clientX) / 2, my: (p.clientY + q.clientY) / 2 };
    return;
  }
  if (pointers.size > 2) return;
  const pt = toDoc(e), tool = T.tool;
  if (tool === "hand" || spaceDown || e.button === 1) { drag = { kind: "pan", sx: e.clientX, sy: e.clientY, tx: view.tx, ty: view.ty }; $("#stage").classList.add("dragging"); return; }
  if (e.button !== 0 && e.pointerType === "mouse") return;
  if (textEdit && tool !== "text" && tool !== "select") endTextEdit();

  if (tool === "select" || tool === "text") {
    const F = textEdit ? null : selFrame();
    const h = F ? hitHandle(F, pt) : null;
    if (h) return startTransform(h, pt, e);
    const hit = hitTest(pt);
    if (tool === "text" && (!hit || hit.type !== "text")) { endTextEdit(); return createText(pt); }
    const now = performance.now(), dbl = hit && lastTap.id === hit.id && now - lastTap.t < 380;
    lastTap = { id: hit ? hit.id : null, t: now };
    if (hit && isImage(hit) && dbl && !e.shiftKey && tool === "select") { selectObj(hit.id); showTab("object"); if (innerWidth <= 900) $("#side").classList.add("open"); return; }
    if (hit && hit.type === "text" && !e.shiftKey && (tool === "text" || dbl)) { if (!textEdit || textEdit.id !== hit.id) { endTextEdit(); selectObj(hit.id); startTextEdit(hit); } return; }
    if (textEdit && hit && hit.id === textEdit.id) return;
    endTextEdit();
    if (hit) {
      if (e.shiftKey) { // add to or remove from the selection
        if (selection.includes(hit.id)) { setSelection(selection.filter((id) => id !== hit.id)); return; }
        setSelection(selection.concat(hit.id));
      } else if (!selection.includes(hit.id)) selectObj(hit.id);
      return startTransform({ kind: "move" }, pt, e);
    }
    if (!e.shiftKey) setSelection([]);
    drag = { kind: "marquee", a: pt, b: pt, base: selection.slice() }; return;
  }
  if (tool === "brush" || tool === "eraser") return startStroke(tool === "eraser" ? "erase" : "paint", pt, e);
  if (tool === "line" || tool === "rect" || tool === "ellipse") { drag = { kind: "create", a: pt, b: pt }; return; }
  if (tool === "fill") return bucketFill(pt.x, pt.y);
  if (tool === "pick") { // take an object's ink, overlap and mode for what you make next
    const hit = hitTest(pt);
    if (!hit || multiDrumImage(hit)) { toast(hit ? "This image's inks come from its tone ramps." : "Click an object to pick up its ink."); return; }
    T.ink = { swatch: hit.ink.swatch, amounts: inkAmounts(hit).slice() }; T.overprint = hit.overprint !== false; T.mode = hit.mode || "normal";
    renderOptions(); toast(`Picked up ${hit.ink.swatch && swatchById(hit.ink.swatch) ? swatchName(swatchById(hit.ink.swatch)) : recipeName(inkAmounts(hit))}`);
  }
}
function onMove(e) {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, e);
  if (pinch && pointers.size === 2) {
    const [p, q] = [...pointers.values()];
    const d = Math.hypot(p.clientX - q.clientX, p.clientY - q.clientY), mx = (p.clientX + q.clientX) / 2, my = (p.clientY + q.clientY) / 2;
    const r = $("#stage").getBoundingClientRect();
    view.tx += mx - pinch.mx; view.ty += my - pinch.my; zoomAt(d / pinch.d, mx - r.left, my - r.top);
    pinch = { d, mx, my }; return;
  }
  const pt = toDoc(e);
  cursorPt = pt;
  if (T.tool === "brush" || T.tool === "eraser") overlayDirty = true;
  if (!drag && !stroke) { updateHoverCursor(pt); return; }
  if (drag && drag.kind === "pan") { view.tx = drag.tx + e.clientX - drag.sx; view.ty = drag.ty + e.clientY - drag.sy; applyView(); return; }
  if (stroke) { continueStroke(e); return; }
  if (drag.kind === "marquee") { drag.b = pt; overlayDirty = true; return; }
  if (drag.kind === "create") { drag.b = e.shiftKey ? constrainPt(drag.a, pt, T.tool === "line") : pt; overlayDirty = true; return; }
  if (drag.kind === "transform") { doTransform(pt, e); return; }
}
function onUp(e) {
  pointers.delete(e.pointerId);
  if (pinch) { if (pointers.size < 2) pinch = null; return; }
  if (stroke) { endStroke(); return; }
  if (!drag) return;
  const d = drag; drag = null; guides = []; overlayDirty = true;
  $("#stage").classList.remove("dragging");
  if (d.kind === "create") makeShape(d.a, d.b);
  if (d.kind === "marquee") {
    const x0 = Math.min(d.a.x, d.b.x), y0 = Math.min(d.a.y, d.b.y), x1 = Math.max(d.a.x, d.b.x), y1 = Math.max(d.a.y, d.b.y);
    if ((x1 - x0) * view.s > 3 || (y1 - y0) * view.s > 3) {
      const hits = page().objects.filter((o) => { if (o.hidden) return false; const b = aabb(o); return b.x < x1 && b.x + b.w > x0 && b.y < y1 && b.y + b.h > y0; }).map((o) => o.id);
      setSelection([...new Set(d.base.concat(hits))]);
    }
  }
  if (d.kind === "transform" && !d.changed) { undoStack.pop(); updateUndoButtons(); }
  if (d.kind === "transform") thumbSoon();
}
function constrainPt(a, b, isLine) {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (isLine) { const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(dx, dy); return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len }; }
  const m = Math.max(Math.abs(dx), Math.abs(dy)); return { x: a.x + Math.sign(dx || 1) * m, y: a.y + Math.sign(dy || 1) * m };
}
function updateHoverCursor(pt) {
  const st = $("#stage");
  if (T.tool !== "select" && T.tool !== "text") return;
  const o = selFrame(), h = o && !textEdit ? hitHandle(o, pt) : null;
  let c = "";
  if (h) c = h.kind === "rotate" ? "grab" : h.kind === "corner" ? (h.sx * h.sy > 0 ? "nwse-resize" : "nesw-resize") : h.sx ? "ew-resize" : "ns-resize";
  else if (hitTest(pt)) c = T.tool === "text" && hitTest(pt).type === "text" ? "text" : "move";
  else c = T.tool === "text" ? "text" : "default";
  st.style.cursor = c;
}

// ---------- create objects ----------
function makeShape(a, b) {
  const len = Math.hypot(b.x - a.x, b.y - a.y); if (len < 3) return;
  beginChange();
  let o;
  if (T.tool === "line") {
    const w = len, h = Math.max(T.stroke, 1);
    o = newObj("line", { stroke: T.stroke, w, h, x: (a.x + b.x) / 2 - w / 2, y: (a.y + b.y) / 2 - h / 2, rot: Math.atan2(b.y - a.y, b.x - a.x) / D2R });
  } else {
    o = newObj(T.tool, { outline: T.shape === "outline", stroke: T.stroke, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
  }
  page().objects.push(o); dirtyObj(o); setTool("select"); selectObj(o.id);
}
function createText(pt) {
  beginChange();
  const o = newObj("text", { text: "", font: T.font, size: T.fontSize, weight: T.weight, align: T.align, tracking: T.tracking, leading: T.leading, x: pt.x, y: pt.y });
  fitText(o, "topleft"); o.y = pt.y - o.h / 2;
  page().objects.push(o); selectObj(o.id); startTextEdit(o, true);
}

// ---------- transform (move / scale / rotate) ----------
const center = (o) => ({ x: o.x + o.w / 2, y: o.y + o.h / 2 });
function aabb(o) { // axis-aligned box around a rotated object
  const pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => toWorld(o, (a * o.w) / 2, (b * o.h) / 2));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
function frameOf(objs) {
  if (!objs.length) return null;
  const bs = objs.map(aabb), x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { type: "group", x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y, rot: 0 };
}
const cloneObj = (o, extra) => Object.assign({}, o, { id: uid() }, extra || {});
function startTransform(h, pt, e) {
  beginChange();
  let targets = selObjs(), copied = false;
  if (h.kind === "move" && e.altKey && targets.length) { // Option-drag: drag off copies, leave the originals
    const copies = targets.map((o) => cloneObj(o)); page().objects.push(...copies);
    setSelection(copies.map((c) => c.id)); targets = copies; copied = true; copies.forEach(dirtyObj);
  }
  const group = targets.length > 1, F = group ? groupFrame : targets[0];
  if (!F) { undoStack.pop(); updateUndoButtons(); return; }
  drag = { kind: "transform", h, targets, origs: targets.map((o) => Object.assign({}, o)), F0: Object.assign({}, F), group, start: pt, c: center(F), changed: copied };
  if (h.kind === "corner" || h.kind === "side") drag.anchor = toWorld(F, (-h.sx * F.w) / 2, (-h.sy * F.h) / 2);
  if (h.kind === "rotate") drag.a0 = Math.atan2(pt.y - drag.c.y, pt.x - drag.c.x);
}
function snapMove(F0, dx, dy, e) { // snap the moving box's edges/center to the sheet's edges/center
  let nx = F0.x + dx, ny = F0.y + dy;
  if (e.ctrlKey || e.metaKey) return [nx, ny];
  const tol = 6 / view.s, xs = [0, doc.w / 2, doc.w], ys = [0, doc.h / 2, doc.h];
  let best = tol, gx = null, gy = null, sx = 0, sy = 0;
  for (const g of xs) [nx, nx + F0.w / 2, nx + F0.w].forEach((v) => { if (Math.abs(v - g) < best) { best = Math.abs(v - g); sx = g - v; gx = g; } });
  best = tol;
  for (const g of ys) [ny, ny + F0.h / 2, ny + F0.h].forEach((v) => { if (Math.abs(v - g) < best) { best = Math.abs(v - g); sy = g - v; gy = g; } });
  if (gx !== null) guides.push({ x: gx }); if (gy !== null) guides.push({ y: gy });
  return [nx + sx, ny + sy];
}
function snapAngle(a, e) {
  if (e.shiftKey) return Math.round(a / 15) * 15;
  const r = Math.round(a / 90) * 90; return Math.abs(a - r) < 3 ? r : a;
}
const normDeg = (a) => ((a % 360) + 540) % 360 - 180;
function doTransform(pt, e) {
  const d = drag, h = d.h; d.changed = true; guides = [];
  if (d.group) return doGroupTransform(pt, e);
  const o = d.targets[0], O = d.origs[0];
  if (h.kind === "move") {
    const [nx, ny] = snapMove(O, pt.x - d.start.x, pt.y - d.start.y, e); o.x = nx; o.y = ny;
  } else if (h.kind === "rotate") {
    o.rot = normDeg(snapAngle(O.rot + (Math.atan2(pt.y - d.c.y, pt.x - d.c.x) - d.a0) / D2R, e));
  } else {
    const loc = rotPt(pt.x - d.anchor.x, pt.y - d.anchor.y, -O.rot * D2R), min = 4;
    let nw = O.w, nh = O.h;
    if (h.sx) nw = Math.max(min, loc.x * h.sx);
    if (h.sy) nh = Math.max(min, loc.y * h.sy);
    const keepAspect = h.kind === "corner" && (o.type === "text" || (isBitmap(o) !== !!e.shiftKey));
    if (keepAspect) { const s = Math.max(nw / O.w, nh / O.h); nw = O.w * s; nh = O.h * s; }
    if (o.type === "text" && h.kind === "corner") {
      o.size = Math.max(4, (O.size * nw) / O.w);
      const m = measureText(o), mo = measureText(O); nw = m.w * (O.w / mo.w); nh = m.h * (O.h / mo.h);
    }
    if (o.type === "line") nh = O.h;
    const off = rotPt(((h.sx || 0) * nw) / 2, ((h.sy || 0) * nh) / 2, O.rot * D2R);
    o.w = nw; o.h = nh; o.x = d.anchor.x + off.x - nw / 2; o.y = d.anchor.y + off.y - nh / 2;
  }
  dirtyObj(o); renderOptionsLight();
}
function doGroupTransform(pt, e) {
  const d = drag, h = d.h, F0 = d.F0;
  if (h.kind === "move") {
    const [nx, ny] = snapMove(F0, pt.x - d.start.x, pt.y - d.start.y, e), dx = nx - F0.x, dy = ny - F0.y;
    d.targets.forEach((o, i) => { o.x = d.origs[i].x + dx; o.y = d.origs[i].y + dy; });
    groupFrame = Object.assign({}, F0, { x: nx, y: ny });
  } else if (h.kind === "rotate") {
    const abs = snapAngle(F0.rot + (Math.atan2(pt.y - d.c.y, pt.x - d.c.x) - d.a0) / D2R, e), da = abs - F0.rot;
    d.targets.forEach((o, i) => {
      const O = d.origs[i], c = center(O), r = rotPt(c.x - d.c.x, c.y - d.c.y, da * D2R);
      o.x = d.c.x + r.x - O.w / 2; o.y = d.c.y + r.y - O.h / 2; o.rot = normDeg(O.rot + da);
    });
    groupFrame = Object.assign({}, F0, { rot: normDeg(abs) });
  } else { // corner: uniform scale about the opposite corner
    const loc = rotPt(pt.x - d.anchor.x, pt.y - d.anchor.y, -F0.rot * D2R);
    const s = Math.max(0.02, Math.max((loc.x * h.sx) / F0.w, (loc.y * h.sy) / F0.h));
    const scaleAbout = (c) => ({ x: d.anchor.x + (c.x - d.anchor.x) * s, y: d.anchor.y + (c.y - d.anchor.y) * s });
    d.targets.forEach((o, i) => {
      const O = d.origs[i], c = scaleAbout(center(O));
      o.w = O.w * s; o.h = O.h * s; o.x = c.x - o.w / 2; o.y = c.y - o.h / 2;
      if (O.type === "text") o.size = O.size * s;
      if (O.stroke) o.stroke = O.stroke * s;
    });
    const c = scaleAbout(d.c); groupFrame = Object.assign({}, F0, { w: F0.w * s, h: F0.h * s, x: c.x - (F0.w * s) / 2, y: c.y - (F0.h * s) / 2 });
  }
  d.targets.forEach(dirtyObj);
}

// ---------- vector drawings ----------
// A drawing keeps the frame it was drawn in (base: page units) and a list of ops in that frame:
//   { k: "p", soft, pts: [x, y, size, …] }   brush stroke, size = diameter at each point
//   { k: "e", pts: [x, y, size, …] }         eraser stroke
//   { k: "f", rings: [[x, y, …], …], fade }  bucket fill, filled even-odd; fade null or { style, from, to, angle }
// Ops are drawn again at whatever resolution is needed, so brushwork is as sharp at 600 dpi as
// on screen. Drawings from before 3.1 keep their pixels in `canvas`, covering the base frame,
// and can still take erase ops on top. Ops arrays are never edited in place (undo shares them).
const r2 = (v) => Math.round(v * 100) / 100;
const baseOf = (o) => o.base || { x: o.x, y: o.y, w: o.w, h: o.h };
function baseMatrix(o) { // base frame → page
  const b = baseOf(o), m = new DOMMatrix();
  m.translateSelf(o.x + o.w / 2, o.y + o.h / 2); m.rotateSelf(o.rot || 0);
  m.scaleSelf(o.w / (b.w || 1), o.h / (b.h || 1)); m.translateSelf(-(b.x + b.w / 2), -(b.y + b.h / 2));
  return m;
}
const unionBox = (a, b) => (!a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
function opBox(op) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  if (op.k === "f") op.rings.forEach((r) => { for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); } });
  else for (let i = 0; i < op.pts.length; i += 3) { const h = op.pts[i + 2] / 2; x0 = Math.min(x0, op.pts[i] - h); x1 = Math.max(x1, op.pts[i] + h); y0 = Math.min(y0, op.pts[i + 1] - h); y1 = Math.max(y1, op.pts[i + 1] + h); }
  return x0 <= x1 ? [x0, y0, x1, y1] : null;
}
function drawingBox(o) { let b = o.canvas ? (({ x, y, w, h }) => [x, y, x + w, y + h])(baseOf(o)) : null; (o.ops || []).forEach((op) => { if (op.k !== "e") b = unionBox(b, opBox(op)); }); return b; }
// draw one op into a context already set to map base units → device pixels (devScale px per unit)
function paintOp(x, op, devScale) {
  if (op.k === "f") {
    x.beginPath(); op.rings.forEach((r) => { x.moveTo(r[0], r[1]); for (let i = 2; i < r.length; i += 2) x.lineTo(r[i], r[i + 1]); x.closePath(); });
    if (op.fade) { const b = opBox(op); x.fillStyle = fillFor(x, { fillStyle: op.fade.style, fadeFrom: op.fade.from, fadeTo: op.fade.to, gradAngle: op.fade.angle }, 100, b[0], b[1], b[2], b[3]); }
    else x.fillStyle = "#fff";
    x.fill("evenodd"); return;
  }
  const P = op.pts, n = P.length / 3;
  if (op.soft && op.k === "p") { // overlapping soft stamps, as the brush lays them down
    const stamp = (cx, cy, s) => { const st = softStamp(Math.max(1, Math.round(s * devScale))); x.drawImage(st, cx - s / 2, cy - s / 2, s, s); };
    stamp(P[0], P[1], P[2]);
    for (let i = 1; i < n; i++) {
      const ax = P[i * 3 - 3], ay = P[i * 3 - 2], bx = P[i * 3], by = P[i * 3 + 1], s = P[i * 3 + 2], d = Math.hypot(bx - ax, by - ay), step = Math.max(1 / devScale, s * 0.12);
      for (let t = 0; t <= d; t += step) { const k = d ? t / d : 0; stamp(ax + (bx - ax) * k, ay + (by - ay) * k, s); }
    }
    return;
  }
  x.fillStyle = x.strokeStyle = "#fff"; x.lineCap = "round"; x.lineJoin = "round";
  x.beginPath(); x.arc(P[0], P[1], P[2] / 2, 0, Math.PI * 2); x.fill();
  let even = true; for (let i = 1; i < n; i++) if (P[i * 3 + 2] !== P[2]) { even = false; break; }
  if (n < 2) return;
  if (even) { x.lineWidth = P[2]; x.beginPath(); x.moveTo(P[0], P[1]); for (let i = 1; i < n; i++) x.lineTo(P[i * 3], P[i * 3 + 1]); x.stroke(); return; }
  for (let i = 1; i < n; i++) { x.lineWidth = P[i * 3 + 2]; x.beginPath(); x.moveTo(P[i * 3 - 3], P[i * 3 - 2]); x.lineTo(P[i * 3], P[i * 3 + 1]); x.stroke(); }
}
// a drawing's coverage (white, alpha = coverage, gray = share of the recipe) in device pixels,
// clipped to the target canvas; cached per object for the current transform
const covCache = new Map();
function drawingCoverage(o, M, cw, ch, noCache) {
  const box = drawingBox(o); if (!box) return null;
  const D = M.multiply(baseMatrix(o));
  const cs = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(([x, y]) => D.transformPoint(new DOMPoint(x, y)));
  const bx = Math.max(0, Math.floor(Math.min(...cs.map((p) => p.x)) - 2)), by = Math.max(0, Math.floor(Math.min(...cs.map((p) => p.y)) - 2));
  const bw = Math.min(cw, Math.ceil(Math.max(...cs.map((p) => p.x)) + 2)) - bx, bh = Math.min(ch, Math.ceil(Math.max(...cs.map((p) => p.y)) + 2)) - by;
  if (bw <= 0 || bh <= 0) return null;
  const key = [D.a, D.b, D.c, D.d, D.e, D.f].map((v) => v.toFixed(4)).join() + `|${bx},${by},${bw},${bh}`;
  const hit = !noCache && (covCache.get(o.id) || []).find((e) => e.key === key && e.ops === o.ops && e.canvas === o.canvas);
  if (hit) return hit;
  const c = document.createElement("canvas"); c.width = bw; c.height = bh;
  const x = c.getContext("2d"); x.setTransform(1, 0, 0, 1, -bx, -by); x.transform(D.a, D.b, D.c, D.d, D.e, D.f);
  const B = baseOf(o), devScale = Math.sqrt(Math.abs(D.a * D.d - D.b * D.c)) || 1;
  if (o.canvas) x.drawImage(o.canvas, B.x, B.y, B.w, B.h);
  for (const op of o.ops || []) { x.globalCompositeOperation = op.k === "e" ? "destination-out" : "source-over"; paintOp(x, op, devScale); }
  const e = { key, ops: o.ops, canvas: o.canvas, c, bx, by };
  if (!noCache) { if (covCache.size > 400) covCache.clear(); covCache.set(o.id, [e, ...(covCache.get(o.id) || [])].slice(0, 3)); }
  return e;
}
function segDist(px, py, ax, ay, bx, by) { const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0; return Math.hypot(px - ax - t * dx, py - ay - t * dy); }
function nearStroke(P, q, tol) {
  if (Math.hypot(q.x - P[0], q.y - P[1]) <= P[2] / 2 + tol) return true;
  for (let i = 3; i < P.length; i += 3) if (segDist(q.x, q.y, P[i - 3], P[i - 2], P[i], P[i + 1]) <= P[i + 2] / 2 + tol) return true;
  return false;
}
function inRings(rings, q) {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    if ((r[i + 1] > q.y) !== (r[j + 1] > q.y) && q.x < ((r[j] - r[i]) * (q.y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) inside = !inside;
  return inside;
}
function hitDrawing(o, p, tol) {
  const q = baseMatrix(o).inverse().transformPoint(new DOMPoint(p.x, p.y)), B = baseOf(o), tb = tol * Math.sqrt((B.w / o.w) * (B.h / o.h));
  let hit = false;
  if (o.canvas) {
    const cx = Math.floor(((q.x - B.x) / B.w) * o.canvas.width), cy = Math.floor(((q.y - B.y) / B.h) * o.canvas.height);
    if (cx >= 0 && cy >= 0 && cx < o.canvas.width && cy < o.canvas.height) {
      const r = Math.max(1, Math.round(4 / view.s)), d = o.canvas.getContext("2d").getImageData(Math.max(0, cx - r), Math.max(0, cy - r), 2 * r + 1, 2 * r + 1).data;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 20) { hit = true; break; }
    }
  }
  for (const op of o.ops || []) {
    if (op.k === "p" && nearStroke(op.pts, q, tb)) hit = true;
    else if (op.k === "f" && inRings(op.rings, q)) hit = true;
    else if (op.k === "e" && hit && nearStroke(op.pts, q, 0)) hit = false;
  }
  return hit;
}
// Turn a filled pixel mask into outlines: walk the cracks between inside and outside pixels,
// then drop points that stay within `eps` of a straight line. Fill with the even-odd rule.
function traceRings(m, W, H, x0, y0, x1, y1, eps) {
  const VW = W + 1, out = new Map(), key = (x, y) => y * VW + x;
  const add = (ax, ay, bx, by) => { const k = key(ax, ay), v = out.get(k), n = key(bx, by); if (v) v.push(n); else out.set(k, [n]); };
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * W + x; if (!m[i]) continue;
    if (x === 0 || !m[i - 1]) add(x, y + 1, x, y);
    if (y === 0 || !m[i - W]) add(x, y, x + 1, y);
    if (x === W - 1 || !m[i + 1]) add(x + 1, y, x + 1, y + 1);
    if (y === H - 1 || !m[i + W]) add(x + 1, y + 1, x, y + 1);
  }
  const rings = [];
  for (const [k0, list] of out) while (list.length) {
    const pts = []; let k = k0, guard = 0;
    do { const L = out.get(k); if (!L || !L.length) break; pts.push(k % VW, Math.floor(k / VW)); k = L.pop(); } while (k !== k0 && ++guard < 1e7);
    const s = simplifyRing(pts, eps); if (s.length >= 6) rings.push(s);
  }
  return rings;
}
function simplifyRing(p, eps) { // Douglas–Peucker on a closed ring, split at the point farthest from the first
  const n = p.length / 2; if (n < 4) return p;
  let far = 0, fd = -1; for (let i = 1; i < n; i++) { const d = Math.hypot(p[i * 2] - p[0], p[i * 2 + 1] - p[1]); if (d > fd) { fd = d; far = i; } }
  const keep = new Uint8Array(n + 1); keep[0] = keep[far] = keep[n] = 1;
  const X = (i) => p[(i % n) * 2], Y = (i) => p[(i % n) * 2 + 1], stack = [[0, far], [far, n]];
  while (stack.length) {
    const [a, b] = stack.pop(); let md = 0, mi = -1;
    for (let i = a + 1; i < b; i++) { const d = segDist(X(i), Y(i), X(a), Y(a), X(b), Y(b)); if (d > md) { md = d; mi = i; } }
    if (mi > 0 && md > eps) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  const r = []; for (let i = 0; i < n; i++) if (keep[i]) r.push(X(i), Y(i)); return r;
}

// ---------- brush / eraser strokes ----------
// A stroke records points (x, y, size); paint strokes become ops on a drawing whose recipe decides the inks.
const softStamps = new Map();
function softStamp(size) {
  if (softStamps.has(size)) return softStamps.get(size);
  const r = Math.max(1, size / 2), c = document.createElement("canvas"); c.width = c.height = Math.ceil(r * 2);
  const x = c.getContext("2d"), g = x.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, "rgba(255,255,255,0.5)"); g.addColorStop(0.5, "rgba(255,255,255,0.25)"); g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g; x.fillRect(0, 0, c.width, c.height); if (softStamps.size > 60) softStamps.clear(); softStamps.set(size, c); return c;
}
const pressureOf = (e) => (e.pointerType === "pen" ? Math.max(0.15, e.pressure || 0.5) * 1.6 : 1);
const strokeDrums = (s) => (s.kind === "erase" || s.overprint === false ? [0, 1, 2] : [0, 1, 2].filter((L) => s.amounts[L] > 0));
function startStroke(kind, pt, e) {
  if (selection.length) { selection = []; groupFrame = null; renderOptions(); }
  stroke = { kind, op: { k: kind === "erase" ? "e" : "p", soft: kind !== "erase" && T.soft, pts: [r2(pt.x), r2(pt.y), r2(T.size * pressureOf(e))] },
    amounts: inkAmounts(T).slice(), overprint: T.overprint, mode: T.mode };
  strokeDrums(stroke).forEach((L) => markDirty(L));
}
function continueStroke(e) {
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [], P = stroke.op.pts;
  for (const ce of evs.length ? evs : [e]) {
    const p = toDoc(ce); if (Math.hypot(p.x - P[P.length - 3], p.y - P[P.length - 2]) < 0.35) continue;
    P.push(r2(p.x), r2(p.y), r2(T.size * pressureOf(ce)));
  }
  strokeDrums(stroke).forEach((L) => markDirty(L));
}
const sameInk = (o, s) => JSON.stringify(o.ink) === JSON.stringify(currentInk()) && o.overprint === s.overprint && o.mode === s.mode;
const boxesMeet = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const objBox = (o) => { const a = aabb(o); return [a.x, a.y, a.x + a.w, a.y + a.h]; };
function endStroke() {
  const s = stroke; stroke = null;
  const done = () => { strokeDrums(s).forEach((L) => markDirty(L)); thumbSoon(); };
  const box = opBox(s.op);
  if (!box || box[2] < 0 || box[3] < 0 || box[0] > doc.w || box[1] > doc.h) return done();
  beginChange();
  if (s.kind === "paint") {
    const t = mergeTarget && page().objects.find((o) => o.id === mergeTarget), B = t && t.base;
    const untouched = B && t.type === "drawing" && !t.canvas && !t.rot && t.x === B.x && t.y === B.y && t.w === B.w && t.h === B.h;
    if (untouched && sameInk(t, s) && page().objects[page().objects.length - 1] === t) {
      const u = unionBox([t.x, t.y, t.x + t.w, t.y + t.h], box), nb = { x: u[0], y: u[1], w: u[2] - u[0], h: u[3] - u[1] };
      Object.assign(t, nb, { base: Object.assign({}, nb), ops: t.ops.concat([s.op]) });
    } else {
      const nb = { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] };
      const o = newObj("drawing", Object.assign({}, nb, { base: Object.assign({}, nb), ops: [s.op], fillStyle: "solid" }));
      page().objects.push(o); mergeTarget = o.id;
    }
  } else {
    let touched = 0;
    page().objects.forEach((o) => {
      if (!isBitmap(o) || !boxesMeet(objBox(o), box)) return;
      if (o.type === "drawing") { // add an erase op in the drawing's own frame
        const inv = baseMatrix(o).inverse(), B = baseOf(o), k = Math.sqrt(Math.abs((B.w / o.w) * (B.h / o.h))), P = s.op.pts, pts = [];
        for (let i = 0; i < P.length; i += 3) { const q = inv.transformPoint(new DOMPoint(P[i], P[i + 1])); pts.push(r2(q.x), r2(q.y), r2(P[i + 2] * k)); }
        if (!o.base) o.base = baseOf(o);
        o.ops = (o.ops || []).concat([{ k: "e", pts }]);
      } else { // images keep a raster mask at their own resolution
        const c = o.mask ? cloneCanvas(o.mask) : (() => { const m = document.createElement("canvas"); m.width = o.src.width; m.height = o.src.height; const mx = m.getContext("2d"); mx.fillStyle = "#fff"; mx.fillRect(0, 0, m.width, m.height); return m; })();
        const cx = c.getContext("2d"), sx = c.width / o.w, sy = c.height / o.h;
        cx.globalCompositeOperation = "destination-out";
        cx.translate(c.width / 2, c.height / 2); cx.scale(sx, sy); cx.rotate(-o.rot * D2R); cx.translate(-(o.x + o.w / 2), -(o.y + o.h / 2));
        paintOp(cx, s.op, Math.sqrt(sx * sy));
        o.mask = c; o.maskId = uid();
      }
      touched++;
    });
    if (!touched) { undoStack.pop(); updateUndoButtons(); toast("The eraser works on brush drawings, fills and images. Select a shape or text to delete it."); }
  }
  done();
}
// preview of an eraser stroke in progress over one object
function drawErasedPreview(ctx, o, L) {
  const c = document.createElement("canvas"); c.width = ctx.canvas.width; c.height = ctx.canvas.height;
  const x = c.getContext("2d"), M = ctx.getTransform(); x.setTransform(M); drawObject(x, o, L);
  x.globalCompositeOperation = "destination-out"; paintOp(x, stroke.op, Math.sqrt(Math.abs(M.a * M.d - M.b * M.c)));
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = o.mode === "add" ? "lighten" : o.mode === "invert" ? "difference" : "source-over"; ctx.drawImage(c, 0, 0); ctx.restore();
}

// ---------- fill ----------
// Floods the area under the click (edges from every drum's master combined) at 240 dpi or so,
// traces it into outlines and adds them as a vector fill with the current recipe.
function bucketFill(px, py) {
  if (px < 0 || py < 0 || px >= doc.w || py >= doc.h) return;
  const F = Math.min(2, Math.sqrt(14e6 / (doc.w * doc.h))), W = Math.ceil(doc.w * F), H = Math.ceil(doc.h * F);
  const comb = document.createElement("canvas"); comb.width = W; comb.height = H; const cc = comb.getContext("2d", { willReadFrequently: true });
  const tmp = document.createElement("canvas"); tmp.width = W; tmp.height = H; const tc = tmp.getContext("2d");
  cc.fillStyle = "#000"; cc.fillRect(0, 0, W, H); cc.globalCompositeOperation = "lighten";
  for (let L = 0; L < 3; L++) { composeLayer(page(), L, tc, F, 0, 0, true); cc.drawImage(tmp, 0, 0); }
  const d = cc.getImageData(0, 0, W, H).data, src = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) src[i] = d[i * 4];
  const sx = Math.floor(px * F), sy = Math.floor(py * F), seed = src[sy * W + sx], tol = T.tolerance * 2.55, mask = new Uint8Array(W * H), stk = [sx, sy];
  let minX = sx, maxX = sx, minY = sy, maxY = sy;
  const ok = (i) => !mask[i] && Math.abs(src[i] - seed) <= tol;
  while (stk.length) {
    const y = stk.pop(); let x = stk.pop(), i = y * W + x;
    while (x > 0 && ok(i - 1)) { x--; i--; }
    let up = false, dn = false;
    for (; x < W && ok(i); x++, i++) {
      mask[i] = 1; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (y > 0) { if (ok(i - W)) { if (!up) { stk.push(x, y - 1); up = true; } } else up = false; }
      if (y < H - 1) { if (ok(i + W)) { if (!dn) { stk.push(x, y + 1); dn = true; } } else dn = false; }
    }
  }
  // grow by about one unit so the fill tucks under the antialiased edges around it
  const grow = Math.max(1, Math.round(F));
  minX = Math.max(0, minX - grow); minY = Math.max(0, minY - grow); maxX = Math.min(W - 1, maxX + grow); maxY = Math.min(H - 1, maxY + grow);
  let m = mask;
  for (let g = 0; g < grow; g++) {
    const n = m.slice();
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) { const i = y * W + x; if (!m[i] && ((x > 0 && m[i - 1]) || (x < W - 1 && m[i + 1]) || (y > 0 && m[i - W]) || (y < H - 1 && m[i + W]))) n[i] = 1; }
    m = n;
  }
  const rings = traceRings(m, W, H, minX, minY, maxX, maxY, 0.6).map((r) => r.map((v) => r2(v / F)));
  if (!rings.length) return;
  const op = { k: "f", rings, fade: T.fillStyle && T.fillStyle !== "solid" ? { style: T.fillStyle, from: T.fadeFrom, to: T.fadeTo, angle: T.gradAngle } : null };
  const b = opBox(op), nb = { x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1] };
  const o = newObj("drawing", Object.assign({}, nb, { base: Object.assign({}, nb), ops: [op], fillStyle: "solid" }));
  beginChange(); page().objects.push(o); dirtyObj(o); mergeTarget = null; thumbSoon();
}

// ---------- text editing ----------
let textEdit = null; // { id, isNew }
function startTextEdit(o, isNew = false) {
  textEdit = { id: o.id, isNew, before: o.text };
  const ta = $("#textEditor"); ta.value = o.text; ta.style.display = "block"; $("#textBar").classList.add("show");
  positionTextEditor(); setTimeout(() => { ta.focus(); ta.select(); }, 0); renderOptions(); overlayDirty = true;
}
function endTextEdit() {
  if (!textEdit) return;
  const o = page().objects.find((x) => x.id === textEdit.id);
  if (o && !o.text.trim()) { page().objects = page().objects.filter((x) => x !== o); selection = selection.filter((id) => id !== o.id); if (textEdit.isNew) { undoStack.pop(); updateUndoButtons(); } dirtyObj(o); }
  textEdit = null; $("#textEditor").style.display = "none"; $("#textBar").classList.remove("show"); renderOptions(); overlayDirty = true; thumbSoon();
}
function positionTextEditor() {
  if (!textEdit) return;
  const o = page().objects.find((x) => x.id === textEdit.id); if (!o) return;
  const ta = $("#textEditor"), m = measureText(o), sx = o.w / m.w;
  ta.style.left = view.tx + o.x * view.s + "px"; ta.style.top = view.ty + o.y * view.s + "px";
  ta.style.width = o.w * view.s + 8 + "px"; ta.style.height = o.h * view.s + "px";
  ta.style.font = fontString(o, o.size * view.s * sx); ta.style.lineHeight = o.leading; ta.style.textAlign = o.align;
  ta.style.transform = `rotate(${o.rot}deg)`; ta.style.transformOrigin = `${(o.w * view.s) / 2}px ${(o.h * view.s) / 2}px`;
  const bar = $("#textBar"); bar.style.left = view.tx + o.x * view.s + "px"; bar.style.top = Math.max(6, view.ty + o.y * view.s - 50) + "px";
}

// ---------- selection & properties ----------
function setSelection(ids) {
  selection = ids.filter((id, i) => id && ids.indexOf(id) === i && page().objects.some((o) => o.id === id));
  groupFrame = selection.length > 1 ? frameOf(selObjs()) : null;
  mergeTarget = null;
  if (selection.length && !["object", "swatches"].includes(panelTab) && innerWidth > 900) showTab("object");
  renderOptions(); overlayDirty = true;
}
function selectObj(id) { setSelection(id ? [id] : []); }
function updateSelected(fn, refit) {
  const objs = selObjs(); if (!objs.length) return;
  if (!updateSelected.pending) { beginChange(); updateSelected.pending = true; setTimeout(() => (updateSelected.pending = false), 600); }
  objs.forEach((o) => { const before = objLayers(o); fn(o); if (o.type === "text" && refit) fitText(o); before.concat(objLayers(o)).forEach((L) => markDirty(L)); });
  overlayDirty = true; thumbSoon();
}
function nudge(dx, dy) {
  updateSelected((o) => { o.x += dx; o.y += dy; });
  if (groupFrame) { groupFrame.x += dx; groupFrame.y += dy; }
}
function deleteSelected() {
  const objs = selObjs(); if (!objs.length) return; beginChange();
  page().objects = page().objects.filter((x) => !selection.includes(x.id)); objs.forEach(dirtyObj); setSelection([]); thumbSoon();
}
let clipboard = [];
function copySelected() { const objs = selObjs(); if (objs.length) clipboard = objs.map((o) => Object.assign({}, o)); }
function pasteClipboard(offset = 24) {
  if (!clipboard.length) return; beginChange();
  const copies = clipboard.map((o) => cloneObj(o, { x: o.x + offset, y: o.y + offset }));
  page().objects.push(...copies); clipboard = copies.map((o) => Object.assign({}, o));
  copies.forEach(dirtyObj); setSelection(copies.map((o) => o.id)); thumbSoon();
}
function duplicateSelected() { copySelected(); pasteClipboard(); }
function selectAllObjs() { setTool("select"); setSelection(page().objects.filter((o) => !o.hidden).map((o) => o.id)); }
function arrange(dir) {
  const sel = new Set(selection); if (!sel.size) return; beginChange();
  let a = page().objects.slice(); const isSel = (o) => sel.has(o.id);
  if (dir === "front") a = a.filter((o) => !isSel(o)).concat(a.filter(isSel));
  else if (dir === "back") a = a.filter(isSel).concat(a.filter((o) => !isSel(o)));
  else if (dir === "forward") { for (let i = a.length - 2; i >= 0; i--) if (isSel(a[i]) && !isSel(a[i + 1])) [a[i], a[i + 1]] = [a[i + 1], a[i]]; }
  else for (let i = 1; i < a.length; i++) if (isSel(a[i]) && !isSel(a[i - 1])) [a[i], a[i - 1]] = [a[i - 1], a[i]];
  page().objects = a; selObjs().forEach(dirtyObj); overlayDirty = true;
}

// ---------- overlay ----------
function drawOverlay() {
  overlayDirty = false;
  const c = octx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, overlay.width, overlay.height); c.setTransform(previewR, 0, 0, previewR, 0, 0);
  if (viewMode !== "print") { c.save(); c.filter = "invert(1)"; c.drawImage(layersG[viewMode].elt, 0, 0, doc.w, doc.h); c.restore(); }
  const lw = 1.5 / view.s;
  if (drag && drag.kind === "create") {
    const { a, b } = drag, ink = inkAmounts(T); c.save(); c.strokeStyle = recipeCSS(ink, 0.9); c.fillStyle = recipeCSS(ink, 0.5);
    c.lineWidth = T.tool === "line" || T.shape === "outline" ? T.stroke : lw; c.lineCap = "round"; c.beginPath();
    const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y), w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    if (T.tool === "line") { c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); }
    else { if (T.tool === "rect") c.rect(x0, y0, w, h); else c.ellipse(x0 + w / 2, y0 + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); T.shape === "fill" ? c.fill() : c.stroke(); }
    c.restore();
  }
  if (drag && drag.kind === "marquee") {
    const { a, b } = drag; c.save(); c.fillStyle = "rgba(255,72,176,.08)"; c.strokeStyle = "#ff48b0"; c.lineWidth = lw; c.setLineDash([5 / view.s, 4 / view.s]);
    c.beginPath(); c.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); c.fill(); c.stroke(); c.restore();
  }
  if (selection.length > 1 && !stroke) selObjs().forEach((m) => {
    c.save(); c.translate(m.x + m.w / 2, m.y + m.h / 2); c.rotate(m.rot * D2R); c.strokeStyle = "rgba(255,72,176,.7)"; c.lineWidth = lw;
    c.strokeRect(-m.w / 2, -m.h / 2, m.w, m.h); c.restore();
  });
  const o = selFrame();
  if (o && !stroke) {
    c.save(); c.translate(o.x + o.w / 2, o.y + o.h / 2); c.rotate(o.rot * D2R);
    c.strokeStyle = "#ff48b0"; c.lineWidth = lw; if (textEdit) c.setLineDash([5 / view.s, 4 / view.s]);
    c.strokeRect(-o.w / 2, -o.h / 2, o.w, o.h); c.setLineDash([]);
    if (!textEdit) { c.beginPath(); c.moveTo(0, -o.h / 2); c.lineTo(0, -o.h / 2 - 28 / view.s); c.stroke(); }
    c.restore();
    if (!textEdit) handlesFor(o).forEach((h) => {
      c.save(); c.fillStyle = "#fff"; c.strokeStyle = "#ff48b0"; c.lineWidth = lw; c.beginPath();
      const r = (h.kind === "rotate" ? 7 : 5.5) / view.s;
      if (h.kind === "corner" || h.kind === "rotate") c.arc(h.x, h.y, r, 0, Math.PI * 2);
      else { c.translate(h.x, h.y); c.rotate(o.rot * D2R + (h.sy ? Math.PI / 2 : 0)); c.roundRect(-r * 0.6, -r * 1.4, r * 1.2, r * 2.8, r * 0.6); }
      c.fill(); c.stroke(); c.restore();
    });
  }
  guides.forEach((g) => { c.save(); c.strokeStyle = "#ff48b0"; c.lineWidth = lw; c.setLineDash([6 / view.s, 4 / view.s]); c.beginPath();
    if (g.x !== undefined) { c.moveTo(g.x, 0); c.lineTo(g.x, doc.h); } else { c.moveTo(0, g.y); c.lineTo(doc.w, g.y); } c.stroke(); c.restore(); });
  if (cursorPt && (T.tool === "brush" || T.tool === "eraser") && !pointers.size) {
    c.save(); c.lineWidth = lw; c.strokeStyle = "rgba(61,85,136,.85)"; c.setLineDash([4 / view.s, 3 / view.s]);
    c.beginPath(); c.arc(cursorPt.x, cursorPt.y, T.size / 2, 0, Math.PI * 2); c.stroke(); c.restore();
  }
}

// ---------- images ----------
// An image keeps its original pixels (src, at most IMG_MAX on the long side) plus a
// conversion (conv), so the ink is rebuilt from them whenever settings change.
//   conv.mode "single": one grayscale ink amount per pixel, printed with the object's ink recipe.
//     conv.source picks which part of the picture becomes ink.
//   conv.mode "duo" | "tri": conv.channels = [{ layer, start, full, amount }], a tone ramp per drum
//     over the picture's darkness: no ink below `start`, rising to `amount` at `full`. Each ramp
//     names its drum, so the recipe doesn't apply.
// Erasing writes into o.mask (white = keep), so it survives edits to the conversion.
const IMG_MAX = 3200; // 600 dpi across about 5 inches
const isImage = (o) => o.type === "image" && !!o.src;
const INK_SOURCES = { dark: "Dark areas", light: "Light areas", c: "Cyan content", m: "Magenta content", y: "Yellow content" };
const RAMP_PRESETS = {
  duo: { classic: [[0.35, 1, 1], [0, 0.65, 0.85]], even: [[0, 1, 1], [0, 1, 1]], split: [[0.5, 1, 1], [0, 0.45, 1]] },
  tri: { classic: [[0.55, 1, 1], [0.25, 0.85, 0.9], [0, 0.5, 0.8]], even: [[0, 1, 1], [0, 1, 1], [0, 1, 1]], split: [[0.66, 1, 1], [0.33, 0.8, 1], [0, 0.45, 1]] },
};
const PRESET_NAMES = { classic: "Dark ink in the shadows", even: "Even, all inks full range", split: "Split the tones" };
const inkLum = (L) => { const c = inkSwatch(SETTINGS.layers[L].ink, SETTINGS); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
function applyPreset(conv, preset) { // darkest ink gets the deepest tones
  const ls = conv.channels.map((c) => c.layer).sort((a, b) => inkLum(a) - inkLum(b));
  conv.preset = preset;
  conv.channels = RAMP_PRESETS[conv.mode][preset].map(([start, full, amount], i) => ({ layer: ls[i], start, full, amount }));
}
function defaultConv(mode) {
  if (mode === "single") return { mode, source: "dark", contrast: 20, brightness: 0 };
  const byDark = [0, 1, 2].sort((a, b) => inkLum(a) - inkLum(b));
  const conv = { mode, contrast: 10, brightness: 0, channels: (mode === "duo" ? byDark.slice(0, 2) : byDark).map((layer) => ({ layer })) };
  applyPreset(conv, "classic"); return conv;
}
// src canvas + conv (+ mask) → { base } for one ink, or { drum: canvas } for duo/tri
function convertImage(src, conv, mask) {
  const w = src.width, h = src.height, p = src.getContext("2d").getImageData(0, 0, w, h).data;
  let ma = null;
  if (mask) { const m = document.createElement("canvas"); m.width = w; m.height = h; m.getContext("2d").drawImage(mask, 0, 0, w, h); ma = m.getContext("2d").getImageData(0, 0, w, h).data; }
  const k = (100 + conv.contrast) / 100, br = conv.brightness / 100;
  const single = conv.mode === "single";
  const chans = single ? [{ layer: "base", start: 0, full: 1, amount: 1 }] : conv.channels;
  const outs = chans.map(() => new ImageData(w, h)), srcKind = single ? conv.source : "dark";
  for (let i = 0; i < p.length; i += 4) {
    const r = p[i] / 255, g = p[i + 1] / 255, b = p[i + 2] / 255; let v;
    if (srcKind === "dark") v = 1 - (0.2126 * r + 0.7152 * g + 0.0722 * b);
    else if (srcKind === "light") v = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    else { const K = 1 - Math.max(r, g, b); v = K >= 1 ? 0 : (1 - (srcKind === "c" ? r : srcKind === "m" ? g : b) - K) / (1 - K); }
    v = clamp01((v - 0.5) * k + 0.5 + br);
    const a = ma ? ma[i + 3] : 255;
    for (let c = 0; c < chans.length; c++) {
      const ch = chans[c], span = ch.full - ch.start;
      const t = span > 0.0001 ? clamp01((v - ch.start) / span) : v >= ch.start ? 1 : 0;
      const o = Math.round(t * ch.amount * 255), d = outs[c].data; d[i] = d[i + 1] = d[i + 2] = o; d[i + 3] = a;
    }
  }
  const res = {};
  chans.forEach((ch, c) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; cv.getContext("2d").putImageData(outs[c], 0, 0);
    if (res[ch.layer]) { const x = res[ch.layer].getContext("2d"); x.globalCompositeOperation = "lighten"; x.drawImage(cv, 0, 0); } else res[ch.layer] = cv; });
  return res;
}
function imageChannel(o, L) { // L < 0: the single-ink grayscale
  const key = JSON.stringify(o.conv) + "|" + (o.maskId || "") + "|" + o.src.width;
  if (!o._cache || o._cache.key !== key) o._cache = { key, ch: convertImage(o.src, o.conv, o.mask) };
  return L < 0 ? o._cache.ch.base : o._cache.ch[L];
}
async function fileToSource(file) {
  const bm = await createImageBitmap(file), sc = Math.min(1, IMG_MAX / Math.max(bm.width, bm.height));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(bm.width * sc)); c.height = Math.max(1, Math.round(bm.height * sc));
  const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bm, 0, 0, c.width, c.height); return c;
}
// placing an image: it lands on the page right away with the current ink; edit it in the Object tab
async function openImage(file) {
  let src; try { src = await fileToSource(file); } catch { toast("That file couldn't be opened as an image."); return; }
  const s = Math.min(doc.w / src.width, doc.h / src.height), w = src.width * s, h = src.height * s;
  beginChange();
  const o = newObj("image", { x: (doc.w - w) / 2, y: (doc.h - h) / 2, w, h, src, conv: defaultConv("single"), mode: "add", fillStyle: "solid" });
  page().objects.push(o); dirtyObj(o); setTool("select"); selectObj(o.id); showTab("object"); thumbSoon();
}
let imgTimer = null;
function setImageConv(o, conv) { // applied after a short pause, so dragging a slider stays smooth
  clearTimeout(imgTimer);
  imgTimer = setTimeout(() => { if (!page().objects.includes(o)) return; updateSelected((x) => { if (x === o) x.conv = JSON.parse(JSON.stringify(conv)); }); }, 90);
}

// ---------- pages ----------
function goPage(i) {
  if (i < 0 || i >= doc.pages.length) return;
  endTextEdit(); stroke = null; mergeTarget = null; selection = []; groupFrame = null; pageIx = i; bindDrums(); renderRack(); renderViewSeg(); if (viewMode !== "print") setView("print"); if (panelTab === "swatches") renderSwatches(); dirtyAll(); renderPages(); renderOptions();
}
function addPage(dup) {
  beginChange();
  const p = dup ? { id: uid(), drums: cloneDrums(SETTINGS), objects: page().objects.map((o) => Object.assign({}, o, { id: uid() })) } : blankPage();
  doc.pages.splice(pageIx + 1, 0, p); goPage(pageIx + 1);
}
function deletePage() {
  if (doc.pages.length < 2) { toast("A document needs at least one page."); return; }
  beginChange(); doc.pages.splice(pageIx, 1); goPage(Math.min(pageIx, doc.pages.length - 1));
}
function movePage(d) {
  const j = pageIx + d; if (j < 0 || j >= doc.pages.length) return;
  beginChange(); const a = doc.pages; [a[pageIx], a[j]] = [a[j], a[pageIx]]; pageIx = j; renderPages();
}
// flat preview: paper × ink filters, good enough for thumbnails
function thumbnail(pg, tw) {
  const k = tw / doc.w, th = Math.round(doc.h * k), W = tw, H = th;
  const c = document.createElement("canvas"); c.width = W; c.height = H; const cx = c.getContext("2d");
  const masks = [0, 1, 2].map((L) => { const m = document.createElement("canvas"); m.width = W; m.height = H; composeLayer(pg, L, m.getContext("2d"), k); return m.getContext("2d").getImageData(0, 0, W, H).data; });
  const img = cx.createImageData(W, H), p = img.data, paper = SETTINGS.paper.map((v) => v / 255);
  const dl = drumsOf(pg).layers, inks = dl.map((l) => inkSwatch(l.ink, SETTINGS, l.density).map((v) => v / 255));
  for (let i = 0; i < W * H; i++) for (let ch = 0; ch < 3; ch++) {
    let v = 1; for (let L = 0; L < 3; L++) if (dl[L].visible) { const a = masks[L][i * 4] / 255; v *= 1 - a + a * (inks[L][ch] / paper[ch]); }
    p[i * 4 + ch] = Math.round(255 * paper[ch] * v); p[i * 4 + 3] = 255;
  }
  cx.putImageData(img, 0, 0); return c;
}
let thumbTimer = null;
function thumbSoon(all) { clearTimeout(thumbTimer); thumbTimer = setTimeout(() => renderPages(all), 450); }
function renderPages() {
  const bar = $("#pageList"); if (!bar) return;
  bar.innerHTML = "";
  doc.pages.forEach((pg, i) => {
    const b = document.createElement("button"); b.className = "page-thumb"; b.setAttribute("aria-pressed", i === pageIx); b.setAttribute("aria-label", `Page ${i + 1}`);
    const t = thumbnail(pg, 120); t.setAttribute("aria-hidden", "true"); b.append(t);
    const n = document.createElement("span"); n.textContent = i + 1; b.append(n);
    b.onclick = () => goPage(i); bar.append(b);
  });
  $("#pageMoveL").disabled = pageIx === 0; $("#pageMoveR").disabled = pageIx === doc.pages.length - 1; $("#pageDel").disabled = doc.pages.length < 2;
  $("#pageCount").textContent = `Page ${pageIx + 1} of ${doc.pages.length}`;
}

// ---------- FILE FORMAT ----------
// { format: "riso-room", version: 5, app, savedAt, doc: { w, h, paper, settings, tool, fonts, swatches, pages: [{ id, drums, objects }] } }
// Lengths are in units of 1/120 inch; doc.paper is { id, landscape } for a standard sheet or { id: "custom", w, h, units }.
// Drawings keep vector ops (see "vector drawings") and their base frame; older drawings keep pixels under `bitmap`.
// Objects carry an ink recipe (ink: { swatch, amounts }), overprint and mode; doc.swatches holds named recipes.
// Drawings store their pixels as a PNG data URL under `bitmap`. Images store the original
// picture under `srcBitmap` (JPEG), their eraser mask under `maskBitmap` (PNG) and the
// conversion settings under `conv`; their ink is rebuilt on load.
// doc.fonts lists fonts you uploaded ({ family, data: base64 font file, file }); they're
// registered before text is measured. Older versions ignore it and fall back to system fonts. Unknown object
// types and unknown fields are kept as-is, so files survive round trips through
// versions that don't understand everything in them.
function serializeDoc() {
  return {
    format: FILE_FORMAT, version: FILE_VERSION, app: APP_VERSION, savedAt: new Date().toISOString(),
    doc: { w: doc.w, h: doc.h, paper: doc.paper, settings: SETTINGS, tool: T, fonts: [...customFonts.values()], swatches: doc.swatches,
      pages: doc.pages.map((p) => ({ id: p.id, drums: p.drums, objects: p.objects.map((o) => {
        const s = Object.assign({}, o); delete s.canvas; delete s.src; delete s.mask; delete s._cache;
        if (isImage(o)) { s.srcBitmap = o.src.toDataURL("image/jpeg", 0.92); if (o.mask) s.maskBitmap = o.mask.toDataURL("image/png"); }
        else if (o.canvas) s.bitmap = o.canvas.toDataURL("image/png");
        return s; }) })) },
  };
}
// Upgrade any older file to the current structure, one version step at a time.
function migrate(f) {
  if (!f || f.format !== FILE_FORMAT) throw new Error("This isn't a Riso Room file.");
  if (f.version > FILE_VERSION) throw new Error(`This file was saved by a newer Riso Room (format ${f.version}). Open it with the newer version.`);
  // v1 → v2: v1 was three raster layers packed into one RGB PNG; each becomes a full-page drawing.
  if (f.version === 1) {
    f.doc = { w: f.w, h: f.h, settings: f.settings, tool: f.T, pages: [{ id: uid(), objects: [{ type: "_v1layers", packed: f.png }] }] };
    f.version = 2;
  }
  // v2 → v3: images were baked to grayscale ink (white = ink). That ink becomes the image's
  // source, read with "light areas", so it looks identical and is now editable.
  if (f.version === 2) {
    f.doc.pages.forEach((p) => p.objects.forEach((o) => {
      if (o.type === "image" && o.bitmap && !o.conv) { o.srcBitmap = o.bitmap; delete o.bitmap; o.conv = { mode: "single", source: "light", contrast: 0, brightness: 0 }; }
    }));
    f.version = 3;
  }
  // v3 → v4: objects belonged to one drum ("layer") with an ink amount ("tone", "tone2" for fades).
  // They become one-ink recipes; fades become fadeFrom/fadeTo shares of that recipe. Looks identical.
  if (f.version === 3) {
    f.doc.pages.forEach((p) => p.objects.forEach((o) => {
      if (o.type === "_v1layers") return;
      const L = o.layer || 0, a = [0, 0, 0];
      if (o.type === "image" || o.type === "drawing") { a[L] = 100; o.mode = o.blend === "add" ? "add" : o.type === "image" && o.blend !== "replace" ? "add" : "normal"; o.fillStyle = "solid"; }
      else {
        const t1 = o.tone ?? 100, t2 = o.tone2 ?? 0, faded = o.fillStyle && o.fillStyle !== "solid", mx = Math.max(t1, faded ? t2 : 0);
        a[L] = mx; o.fadeFrom = mx ? (t1 / mx) * 100 : 100; o.fadeTo = mx ? (t2 / mx) * 100 : 0; o.mode = "normal";
      }
      o.ink = { swatch: null, amounts: a }; o.overprint = true;
      delete o.layer; delete o.tone; delete o.tone2; delete o.blend;
    }));
    if (f.doc.tool) ["tone", "tone2", "edges"].forEach((k) => delete f.doc.tool[k]);
    f.version = 4;
  }
  // v4 → v5: documents get a physical paper size at 120 units per inch. Old sizes were pixel
  // presets (all 1020 wide for paper, optionally ×1.5 or ×2 for "detail"); everything is scaled
  // uniformly to the new size, screens and registration included, so it looks the same.
  if (f.version === 4) {
    const d = f.doc, OLD = [[1080, 1080, "custom", 9, 9], [1080, 1350, "custom", 9, 11.25], [1020, 1320, "letter"], [1020, 1442, "a4"], [1020, 1576, "tabloid"], [1920, 1080, "custom", 16, 9], [1440, 1080, "custom", 12, 9]];
    let match = null;
    for (const k of [1, 1.5, 2]) { match = OLD.find((o) => Math.abs(o[0] * k - d.w) < 1.5 && Math.abs(o[1] * k - d.h) < 1.5); if (match) break; }
    const paper = match && match[2] !== "custom" ? { id: match[2], landscape: false } : { id: "custom", w: match ? match[3] : +(d.w / UPI).toFixed(3), h: match ? match[4] : +(d.h / UPI).toFixed(3), units: "in" };
    const dims = paperDims(paper), k = dims.w / d.w, sc = (o, keys) => keys.forEach((key) => { if (typeof o[key] === "number") o[key] *= k; });
    (d.pages || []).forEach((p) => {
      (p.objects || []).forEach((o) => { sc(o, ["x", "y", "w", "h", "stroke", "size", "tracking"]); if (o.base) sc(o.base, ["x", "y", "w", "h"]); });
      ((p.drums && p.drums.layers) || []).forEach((l) => sc(l, ["cell", "ditherScale", "offX", "offY"]));
    });
    if (d.settings) { (d.settings.layers || []).forEach((l) => sc(l, ["cell", "ditherScale", "offX", "offY"])); sc(d.settings, ["slop"]); }
    if (d.tool) sc(d.tool, ["size", "stroke", "fontSize"]);
    d._scale = k; d.w = dims.w; d.h = dims.h; d.paper = paper; f.version = 5;
  }
  return f;
}
function loadBitmap(url) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; c.getContext("2d").drawImage(i, 0, 0); res(c); }; i.onerror = () => rej(new Error("A picture in the file is damaged.")); i.src = url; }); }
async function loadFileObject(raw) {
  const f = migrate(raw), d = f.doc;
  const pages = [];
  for (const p of d.pages) {
    const objects = [];
    for (const o of p.objects) {
      if (o.type === "_v1layers") { // split the v1 packed raster into three drawings
        const packed = await loadBitmap(o.packed), W = packed.width, H = packed.height, K = d._scale || 1, src = packed.getContext("2d").getImageData(0, 0, W, H).data;
        for (let L = 0; L < 3; L++) {
          const c = document.createElement("canvas"); c.width = W; c.height = H; const cx = c.getContext("2d"), img = cx.createImageData(W, H);
          let any = false;
          for (let i = 0; i < W * H; i++) { const v = src[i * 4 + L]; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = v ? 255 : 0; if (v) any = true; }
          if (!any) continue; cx.putImageData(img, 0, 0);
          const amounts = [0, 0, 0]; amounts[L] = 100;
          objects.push({ id: uid(), type: "drawing", x: 0, y: 0, w: W * K, h: H * K, rot: 0, ink: { swatch: null, amounts }, overprint: true, mode: "normal", fillStyle: "solid", fadeFrom: 100, fadeTo: 0, gradAngle: 90, canvas: c });
        }
        continue;
      }
      const n = Object.assign({}, o);
      if (n.bitmap) { n.canvas = await loadBitmap(n.bitmap); delete n.bitmap; }
      if (n.srcBitmap) { n.src = await loadBitmap(n.srcBitmap); delete n.srcBitmap; }
      if (n.maskBitmap) { n.mask = await loadBitmap(n.maskBitmap); n.maskId = uid(); delete n.maskBitmap; }
      if (n.type === "drawing" && !n.base) n.base = { x: n.x, y: n.y, w: n.w, h: n.h };
      objects.push(n);
    }
    pages.push({ id: p.id || uid(), objects, drums: p.drums || null });
  }
  const s = defaultSettings(), inS = d.settings || {};
  SETTINGS = Object.assign(s, inS, { layers: [0, 1, 2].map((i) => { const l = Object.assign(defaultLayer(i), (inS.layers || [])[i] || {}); if (!RISO_SPECTRA.inks[l.ink]) l.ink = defaultLayer(i).ink; return l; }) });
  if (!Array.isArray(SETTINGS.order) || SETTINGS.order.length !== 3) SETTINGS.order = [0, 1, 2];
  Object.assign(T, d.tool || {}, { tool: "select" });
  doc.swatches = Array.isArray(d.swatches) && d.swatches.length ? d.swatches : defaultSwatches();
  if (!T.ink || !Array.isArray(T.ink.amounts)) T.ink = { swatch: null, amounts: [100, 0, 0] };
  if (T.ink.swatch && !swatchById(T.ink.swatch)) T.ink.swatch = null;
  if (!T.ink.swatch && T.ink.amounts.every((v) => !v)) T.ink = { swatch: doc.swatches[0].id, amounts: doc.swatches[0].amounts.slice() };
  let unknownInk = false;
  const knownInk = (l, i) => { if (!RISO_SPECTRA.inks[l.ink]) { unknownInk = true; l.ink = defaultLayer(i).ink; } return l; };
  const fixDrums = (dr) => ({ layers: [0, 1, 2].map((i) => knownInk(Object.assign(defaultLayer(i), (dr.layers || [])[i] || {}), i)), order: Array.isArray(dr.order) && dr.order.length === 3 ? dr.order.slice() : [0, 1, 2] });
  pages.forEach((p) => (p.drums = fixDrums(p.drums || SETTINGS)));
  doc.pages = pages.length ? pages : [blankPage()];
  if (unknownInk) toast("This file uses an ink this version doesn't have. It was swapped for a default ink.");
  pageIx = 0; bindDrums(); selection = []; groupFrame = null; textEdit = null; undoStack = []; redoStack = []; updateUndoButtons();
  doc.paper = d.paper || { id: "custom", w: +(d.w / UPI).toFixed(3), h: +(d.h / UPI).toFixed(3), units: "in" };
  setDocSize(d.w, d.h);
  primariesKey = ""; updatePrimaries(SETTINGS); dirtyAll(); renderRack(); renderPrintPanel(); renderPages(); renderViewSeg(); setTool("select"); if (panelTab === "swatches") renderSwatches();
  for (const rec of d.fonts || []) { try { await registerCustomFont(rec); } catch { toast(`The font "${rec.family}" in this file couldn't be loaded.`); } }
  const fonts = new Set(); doc.pages.forEach((p) => p.objects.forEach((o) => o.type === "text" && fonts.add(o.font + "|" + o.weight)));
  await Promise.all([...fonts].map((k) => { const [f, w] = k.split("|"); return loadGoogleFont(f, +w); }));
  doc.pages.forEach((p) => p.objects.forEach((o) => o.type === "text" && fitText(o)));
  dirtyAll(); renderPages();
}
async function saveWorkingFile() {
  endTextEdit();
  const json = JSON.stringify(serializeDoc());
  const name = `riso-room-${new Date().toISOString().slice(0, 10)}.json`;
  const ok = await saveFile(name, new Blob([json], { type: "application/json" }), null);
  if (ok) toast("Saved working file");
}
async function openWorkingFile(file) {
  try { const raw = JSON.parse(await file.text()); await loadFileObject(raw); toast("Opened " + file.name); scheduleSave(); }
  catch (e) { toast(e.message && e.message.length < 140 ? e.message : "That file couldn't be opened."); }
}

// autosave (this browser only)
const SAVE_KEY = "riso-room-v2", OLD_KEY = "riso-room-v1";
let saveTimer = null, warnedQuota = false;
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 2000); }
function saveNow() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(serializeDoc())); }
  catch (e) { if (!warnedQuota) { warnedQuota = true; toast("This document is too big to autosave in the browser. Use Save file to keep it."); } }
}
async function restoreAutosave() {
  let raw = null;
  try { raw = localStorage.getItem(SAVE_KEY); if (!raw) { const old = localStorage.getItem(OLD_KEY); if (old) raw = JSON.stringify(Object.assign({ format: FILE_FORMAT, version: 1 }, JSON.parse(old))); } } catch { return; }
  if (!raw) { renderPages(); return; }
  try { await loadFileObject(JSON.parse(raw)); } catch { renderPages(); }
}

// ---------- export ----------
let downloads = null, inArtifact = false;
async function initDownloads() {
  inArtifact = !!(window.claude && window.claude.use);
  try { if (inArtifact) downloads = await window.claude.use("downloads"); } catch { downloads = null; }
}
async function saveFile(filename, blob, previewUrl) {
  if (downloads) {
    try { await downloads.save({ filename, data: blob }); return true; }
    catch (e) { if (e && e.code === "declined") return false; }
  }
  if (!inArtifact) { // running as a local file or from your own server: a normal download works
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); return true;
  }
  const box = $("#exportFallback"); const p = document.createElement("p");
  p.textContent = previewUrl ? `${filename}: right-click or long-press the image to save it.` : `Saving files isn't available in this view.`;
  box.append(p); if (previewUrl) { const img = document.createElement("img"); img.src = previewUrl; img.alt = filename; box.append(img); }
  if (!$("#dlgExport").open) $("#dlgExport").showModal();
  return false;
}
const dataUrlToBlob = async (u) => { const [h, b] = u.split(","), bin = atob(b), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return new Blob([a], { type: h.slice(5, h.indexOf(";")) }); };
// ---------- PNG writer ----------
// Writes PNGs strip by strip through the browser's deflate stream, so a 600 dpi page never has
// to exist as one giant canvas (phones cap canvases far below that).
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(parts) { let c = 0xffffffff; for (const b of parts) for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function pngChunk(type, data) {
  const head = new Uint8Array(8), dv = new DataView(head.buffer), t = new TextEncoder().encode(type), crc = new Uint8Array(4);
  dv.setUint32(0, data.length); head.set(t, 4); new DataView(crc.buffer).setUint32(0, crc32([t, data]));
  return [head, data, crc];
}
async function encodePNG(W, H, channels, dpi, produce) {
  if (!window.CompressionStream) throw new Error("This browser can't write print-size PNGs. Update it, or use a current Chrome, Firefox or Safari.");
  const cs = new CompressionStream("deflate"), writer = cs.writable.getWriter(), zipped = new Response(cs.readable).arrayBuffer();
  await produce((rows) => writer.write(rows));
  await writer.close();
  const z = new Uint8Array(await zipped);
  const ihdr = new Uint8Array(13), hv = new DataView(ihdr.buffer); hv.setUint32(0, W); hv.setUint32(4, H); ihdr.set([8, channels === 1 ? 0 : 2, 0, 0, 0], 8);
  const phys = new Uint8Array(9), pv = new DataView(phys.buffer), ppm = Math.round(dpi / 0.0254); pv.setUint32(0, ppm); pv.setUint32(4, ppm); phys[8] = 1;
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...pngChunk("IHDR", ihdr), ...pngChunk("pHYs", phys), ...pngChunk("IDAT", z), ...pngChunk("IEND", new Uint8Array(0))], { type: "image/png" });
}
const nextTask = () => new Promise((r) => setTimeout(r, 0));

// one drum's master as an 8-bit grayscale PNG: black is ink
async function masterPNG(pg, L, dpi, progress) {
  const R = dpi / UPI, W = Math.round(doc.w * R), H = Math.round(doc.h * R), band = Math.max(8, Math.min(H, Math.floor(4e6 / W)));
  const c = document.createElement("canvas"); c.width = W; c.height = band; const x = c.getContext("2d", { willReadFrequently: true });
  return encodePNG(W, H, 1, dpi, async (push) => {
    for (let y0 = 0; y0 < H; y0 += band) {
      const bh = Math.min(band, H - y0); composeLayer(pg, L, x, R, 0, y0);
      const d = x.getImageData(0, 0, W, bh).data, rows = new Uint8Array(bh * (W + 1));
      for (let r = 0; r < bh; r++) { const o = r * (W + 1); for (let i = 0, j = r * W * 4; i < W; i++, j += 4) rows[o + 1 + i] = 255 - d[j]; }
      await push(rows); progress && progress((y0 + bh) / H); await nextTask();
    }
  });
}
// the simulated print as an RGB PNG, rendered by the GPU in tiles with a margin so
// misregistration and the shader's neighborhood reads match across tile edges
async function printPNG(i, dpi, progress) {
  goPage(i);
  const R = dpi / UPI, W = Math.round(doc.w * R), H = Math.round(doc.h * R), TS = EXPORT_TILE;
  const vis = SETTINGS.layers.filter((l) => l.visible), maxOff = Math.max(0, ...vis.map((l) => Math.max(Math.abs(l.offX), Math.abs(l.offY))));
  const maxRot = Math.max(0, ...vis.map((l) => Math.abs(l.rot))) * D2R, m = Math.ceil(R * (maxOff + 12) + (Math.hypot(W, H) / 2) * Math.sin(maxRot)) + 8;
  const cs = TS + 2 * m, grab = document.createElement("canvas"), gx = grab.getContext("2d", { willReadFrequently: true });
  const tiles = Math.ceil(W / TS) * Math.ceil(H / TS); let done = 0;
  return encodePNG(W, H, 3, dpi, async (push) => {
    for (let ty = 0; ty < H; ty += TS) {
      const bh = Math.min(TS, H - ty), stride = W * 3 + 1, rows = new Uint8Array(bh * stride);
      for (let tx = 0; tx < W; tx += TS) {
        const bw = Math.min(TS, W - tx);
        setTarget({ R, ox: tx - m, oy: ty - m, w: cs, h: cs, pw: W, ph: H });
        const px = await new Promise((res) => frameWaiters.push((cv) => {
          grab.width = bw; grab.height = bh; gx.drawImage(cv, m, m, bw, bh, 0, 0, bw, bh); res(gx.getImageData(0, 0, bw, bh).data);
        }));
        for (let r = 0; r < bh; r++) { const o = r * stride + 1 + tx * 3; for (let c = 0, j = r * bw * 4; c < bw; c++, j += 4) { rows[o + c * 3] = px[j]; rows[o + c * 3 + 1] = px[j + 1]; rows[o + c * 3 + 2] = px[j + 2]; } }
        progress && progress(++done / tiles);
      }
      await push(rows);
    }
  });
}
const inkSlug = (L, pg = page()) => INK_NAMES[drumsOf(pg).layers[L].ink].toLowerCase().replace(/\s+/g, "-");
let jszipPromise = null;
function loadJSZip() {
  if (window.JSZip) return Promise.resolve(window.JSZip);
  return (jszipPromise ||= new Promise((res, rej) => { const s = document.createElement("script"); s.src = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js"; s.onload = () => res(window.JSZip); s.onerror = () => rej(new Error("Couldn't load the zip library. Check your connection.")); document.head.append(s); }));
}
let frozenSeed = null, EXPORT_TILE = 1536;
function exportInfo() {
  const dpi = SETTINGS.exportDpi || 600, R = dpi / UPI, mp = ((doc.w * R * doc.h * R) / 1e6).toFixed(1);
  return `${paperLabel(doc.paper)}. At ${dpi} dpi each file is ${Math.round(doc.w * R)} × ${Math.round(doc.h * R)} px (${mp} megapixels). 600 dpi is the drum's own resolution; 300 dpi is quicker for proofs.`;
}
async function exportRun(what) {
  if (exporting) return;
  $("#exportFallback").innerHTML = ""; endTextEdit();
  const cur = pageIx, sel = selection.slice(), dpi = SETTINGS.exportDpi || 600, many = what.endsWith("All") && doc.pages.length > 1;
  selection = []; groupFrame = null; overlayDirty = true;
  frozenSeed = currentSeed(); exporting = true; document.body.classList.add("exporting");
  const status = $("#expStatus"), say = (t) => { status.textContent = t; };
  const pages = many ? doc.pages.map((_, i) => i) : [cur], pad = (n) => String(n + 1).padStart(2, "0");
  try {
    const files = [];
    for (const i of pages) {
      const pg = doc.pages[i], ord = drumsOf(pg).order, tag = many ? `p${pad(i)}` : `p${i + 1}`;
      if (what.startsWith("print")) {
        const blob = await printPNG(i, dpi, (f) => say(`Printing page ${i + 1} of ${doc.pages.length} at ${dpi} dpi… ${Math.round(f * 100)}%`));
        files.push([`riso-print-${tag}-${dpi}dpi.png`, blob]);
      } else for (const L of ord) {
        const n = ord.indexOf(L) + 1;
        const blob = await masterPNG(pg, L, dpi, (f) => say(`Page ${i + 1}, master ${n} of 3 at ${dpi} dpi… ${Math.round(f * 100)}%`));
        files.push([`${tag}-master-${n}-${inkSlug(L, pg)}-${dpi}dpi.png`, blob]);
      }
    }
    say("Saving…");
    if (many) {
      const Z = await loadJSZip(), zip = new Z(); files.forEach(([n, b]) => zip.file(n, b));
      await saveFile(what === "printAll" ? `riso-prints-${dpi}dpi.zip` : `riso-masters-${dpi}dpi.zip`, await zip.generateAsync({ type: "blob", compression: "STORE" }), null);
    } else for (const [n, b] of files) { const ok = await saveFile(n, b, null); if (!ok && downloads) break; }
    say(`Exported ${files.length} file${files.length > 1 ? "s" : ""} at ${dpi} dpi.`);
  } catch (e) { say(""); toast(e.message || "Export failed."); }
  exporting = false; frozenSeed = null; document.body.classList.remove("exporting");
  covCache.clear(); applyRenderScale(previewR); goPage(cur); setSelection(sel);
}

// ---------- fonts ----------
const fontStatus = new Map();
// ---- your own fonts: registered from file bytes (no network), embedded in working files ----
const customFonts = new Map(); // family -> { family, data (base64), file }
const bufToB64 = (buf) => { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
const b64ToBuf = (b64) => { const s = atob(b64), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a.buffer; };
async function registerCustomFont(rec) {
  // weight range "1 1000": one file answers every weight, so a regular font isn't faked into bold
  const ff = new FontFace(rec.family, b64ToBuf(rec.data), { weight: "1 1000", style: "normal" });
  await ff.load(); document.fonts.add(ff); customFonts.set(rec.family, rec);
}
async function uploadFont(file) {
  const ok = /\.(ttf|otf|woff2?)$/i.test(file.name);
  if (!ok) { toast("Choose a font file: TTF, OTF, WOFF or WOFF2."); return; }
  let family = file.name.replace(/\.(ttf|otf|woff2?)$/i, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim() || "My font";
  if (FONTS.includes(family) || (customFonts.has(family) && customFonts.get(family).file !== file.name)) family += " (yours)";
  try { await registerCustomFont({ family, data: bufToB64(await file.arrayBuffer()), file: file.name }); }
  catch { toast("The browser couldn't read that font file. Try another format (TTF, OTF, WOFF or WOFF2)."); return; }
  const many = (T.tool === "select" || T.tool === "text") ? selObjs().filter((o) => o.type === "text") : [];
  if (many.length) updateSelected((x) => { if (x.type === "text") x.font = family; }, true); else T.font = family;
  dirtyAll(); renderOptions(); scheduleSave(); toast(`Added ${family}. It's saved inside your working files.`);
}
let fontNote = "";
function loadGoogleFont(family, weight) {
  if (customFonts.has(family)) return Promise.resolve("ok");
  const key = family + "|" + weight;
  if (fontStatus.has(key)) return Promise.resolve(fontStatus.get(key));
  const fam = encodeURIComponent(family).replace(/%20/g, "+");
  const urls = [`https://fonts.googleapis.com/css2?family=${fam}:wght@${weight}&display=swap`, `https://fonts.googleapis.com/css2?family=${fam}&display=swap`];
  const viaLink = (href) => new Promise((res) => { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = href; l.onload = () => res(true); l.onerror = () => { l.remove(); res(false); }; document.head.appendChild(l); });
  const viaFetch = async (href) => { try { const r = await fetch(href); if (!r.ok) return "missing"; const st = document.createElement("style"); st.textContent = await r.text(); document.head.appendChild(st); return "ok"; } catch { return "blocked"; } };
  return (async () => {
    let got = "blocked";
    for (const u of urls) { got = await viaFetch(u); if (got !== "missing") break; }
    if (got === "blocked") { got = "missing"; for (const u of urls) if (await viaLink(u)) { got = "ok"; break; } if (got !== "ok") got = !navigator.onLine ? "offline" : window.claude ? "missing" : "unreachable"; }
    if (got !== "ok") { fontNote = got; return "fail"; }
    try { const faces = await document.fonts.load(`${weight} 64px "${family}"`, "AaBb"); if (!faces.length) { fontNote = "nofaces"; return "fail"; } return "ok"; }
    catch { fontNote = "nofaces"; return "fail"; }
  })().then((r) => { fontStatus.set(key, r); return r; });
}
function fontFailMessage(family) {
  if (fontNote === "offline") return "You're offline, so Google Fonts can't load. Text will use a system font.";
  if (fontNote === "unreachable") return "Couldn't reach Google Fonts. Check your connection, VPN or content blocker.";
  if (fontNote === "nofaces") return `Google sent "${family}" but the browser couldn't load its files. Check your network or content blocker.`;
  return `Couldn't load "${family}". Check the exact name on fonts.google.com.`;
}
async function applyFont(family, weight) {
  const r = await loadGoogleFont(family, weight);
  if (r === "fail") toast(fontFailMessage(family));
  page().objects.forEach((o) => o.type === "text" && o.font === family && fitText(o));
  dirtyAll(); positionTextEditor();
}

// ---------- misc ----------
let toastTimer = null;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2800); }
function pullPrint() {
  SETTINGS.seed = Math.floor(Math.random() * 1000); const s = SETTINGS.slop;
  SETTINGS.order.forEach((L, k) => { const l = SETTINGS.layers[L]; if (k === 0) { l.offX = 0; l.offY = 0; l.rot = 0; return; }
    l.offX = +((Math.random() * 2 - 1) * s).toFixed(1); l.offY = +((Math.random() * 2 - 1) * s).toFixed(1); l.rot = +((Math.random() * 2 - 1) * s * 0.035).toFixed(3); });
  needsRender = true; renderRack(); scheduleSave();
}
function setTool(t) {
  if (t !== "text" && t !== "select") endTextEdit();
  if (t !== "brush") mergeTarget = null;
  T.tool = t;
  document.querySelectorAll(".tool").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tool === t));
  $("#stage").className = t === "hand" ? "hand" : t === "select" || t === "text" ? "select" : "paint"; $("#stage").style.cursor = "";
  renderOptions(); overlayDirty = true;
}
// "print", or a drum index: show that drum's master, black on white, the way the stencil is cut
function setView(m) {
  viewMode = m; renderViewSeg(); overlayDirty = true;
  $("#plateBtnM").textContent = m === "print" ? "Masters" : inkName(m);
}
function renderViewSeg() {
  const seg = $("#viewSeg"); if (!seg) return;
  seg.innerHTML = `<button data-v="print" aria-pressed="${viewMode === "print"}" title="The simulated print (0)">Print</button>` +
    SETTINGS.order.map((L, k) => `<button data-v="${L}" aria-pressed="${viewMode === L}" title="This drum's master, as the stencil (${k + 1})"><span class="chip sm" style="background:rgb(${inkSwatch(SETTINGS.layers[L].ink, SETTINGS)})"></span>${inkName(L)}</button>`).join("");
  seg.querySelectorAll("button").forEach((b) => (b.onclick = () => setView(b.dataset.v === "print" ? "print" : +b.dataset.v)));
}
function showTab(t) {
  panelTab = t;
  document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-selected", b.dataset.tab === t));
  document.querySelectorAll(".tabpanel").forEach((p) => (p.hidden = p.dataset.tab !== t));
  if (t === "swatches") renderSwatches();
}

const ICONS = {
  select: '<path d="M5 3.5 18.5 12l-6 1.3L9.6 19z"/>',
  brush: '<path d="M4 20c2.5 0 4-1.5 4-3.5S6.5 13 5 14.5"/><path d="m8 16 11-11a1.8 1.8 0 0 1 2.5 2.5l-11 11"/>',
  eraser: '<path d="m7 21-4-4a2 2 0 0 1 0-2.8L13.2 4a2 2 0 0 1 2.8 0L20 8a2 2 0 0 1 0 2.8L10 21z"/><path d="M21 21H7M8.5 9.5l6 6"/>',
  line: '<path d="M5 19 19 5"/>', rect: '<rect x="4" y="5" width="16" height="14" rx="1"/>', ellipse: '<ellipse cx="12" cy="12" rx="8.5" ry="7"/>',
  fill: '<path d="m5 11 7-7 7 7-7 7z"/><path d="M19 15s2 2.3 2 3.5a2 2 0 0 1-4 0c0-1.2 2-3.5 2-3.5z"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  pick: '<path d="m14 6 4 4M5 19l1-4 9-9 3 3-9 9z"/><path d="M15 3.5 20.5 9"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11.5V4a1.5 1.5 0 0 1 3 0v7.5M14 11.5V5.5a1.5 1.5 0 0 1 3 0V14c0 4-2.5 7-6 7-2.5 0-4-1-5.5-3L3 14.5a1.5 1.5 0 0 1 2.4-1.8L8 15"/>',
  up: '<path d="m6 15 6-6 6 6"/>', down: '<path d="m6 9 6 6 6-6"/>', left: '<path d="m15 6-6 6 6 6"/>', right: '<path d="m9 6 6 6-6 6"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.9M6.1 6.1C3.4 8 2 12 2 12s3.5 7 10 7a9.6 9.6 0 0 0 4.4-1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  invert: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>`;
const TOOLS = [["select", "Select and move", "V"], ["brush", "Brush", "B"], ["eraser", "Eraser", "E"], ["line", "Line", "L"], ["rect", "Rectangle", "R"],
  ["ellipse", "Ellipse", "O"], ["text", "Text", "T"], ["fill", "Fill", "G"], ["pick", "Pick ink from an object", "I"], ["hand", "Move view", "H"]];
const TYPE_NAMES = { rect: "Rectangle", ellipse: "Ellipse", line: "Line", text: "Text", image: "Image", drawing: "Drawing" };

// ---------- small DOM builders ----------
const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html !== undefined) n.innerHTML = html; return n; };
function rangeRow(label, min, max, step, val, fmt, onInput) {
  const row = document.createElement("label"); row.className = "row";
  row.innerHTML = `<span title="${label.replace(/<[^>]+>/g, "")}">${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${val}"><span class="num">${fmt(val)}</span>`;
  const r = row.querySelector("input"), n = row.querySelector(".num");
  r.addEventListener("input", () => { n.textContent = fmt(+r.value); onInput(+r.value); needsRender = true; scheduleSave(); });
  r.addEventListener("click", (e) => e.stopPropagation());
  return row;
}
function selectRow(label, opts, val, onChange, id) {
  const row = el("label", "row two", `<span>${label}</span><select${id ? ` id="${id}"` : ""}>${opts.map(([v, t]) => `<option value="${v}"${String(v) === String(val) ? " selected" : ""}>${t}</option>`).join("")}</select>`);
  row.querySelector("select").onchange = (e) => onChange(e.target.value); return row;
}
function segRow(label, opts, val, onChange) {
  const row = el("div", "row two", `<span>${label}</span><div class="seg" role="group" aria-label="${label}">${opts.map(([v, t, tip]) => `<button data-v="${v}" aria-pressed="${String(v) === String(val)}"${tip ? ` title="${tip}"` : ""}>${t}</button>`).join("")}</div>`);
  row.querySelectorAll("button").forEach((b) => (b.onclick = () => onChange(b.dataset.v))); return row;
}
const section = (title, right = "") => { const s = el("section", "insp", `<h3>${title}${right}</h3>`); return s; };
const chipHTML = (css, cls = "") => `<span class="chip ${cls}" style="background:${css}"></span>`;
function swatchOptions(cur) { return doc.swatches.map((s) => `<option value="${s.id}"${s.id === cur ? " selected" : ""}>${swatchName(s)}</option>`).join("") + `<option value=""${cur ? "" : " selected"}>Custom</option>`; }

// ---------- targets: the selection, or the tool defaults for new objects ----------
function targets() { return T.tool === "select" || T.tool === "text" ? selObjs() : []; }
function applyTo(objs, fn, refit) { if (objs.length) updateSelected(fn, refit); else { fn(T); renderOptions(); } }
function setInk(objs, ink) {
  applyTo(objs, (x) => { if (!multiDrumImage(x)) x.ink = { swatch: ink.swatch, amounts: ink.amounts.slice() }; });
  if (!objs.length) T.ink = { swatch: ink.swatch, amounts: ink.amounts.slice() };
}
let detachedFrom = null; // swatch the inspector's sliders were last linked to, for "Update swatch"

// ---------- thin property bar ----------
function renderOptions() {
  const objs = targets(), bar = $("#opts"), first = objs[0] || T;
  const ink = first.ink && first.ink.swatch && swatchById(first.ink.swatch) ? first.ink.swatch : "";
  const label = objs.length > 1 ? `${objs.length} selected` : objs.length ? TYPE_NAMES[objs[0].type] : (TOOLS.find((t) => t[0] === T.tool) || [])[1];
  const P = [`<span class="opt"><strong>${label}</strong></span>`];
  const usesInk = objs.length ? objs.some((o) => !multiDrumImage(o)) : !["select", "eraser", "hand", "pick"].includes(T.tool);
  if (usesInk) P.push(`<label class="opt">${chipHTML(recipeCSS(inkAmounts(first)), "lg")}<select id="barSwatch" aria-label="Ink swatch">${swatchOptions(ink)}</select></label>`);
  if (objs.length || usesInk) P.push(`<div class="seg" role="group" aria-label="Overlap"><button data-op="1" aria-pressed="${first.overprint !== false}" title="Inks mix with what's under them">Overprint</button><button data-op="0" aria-pressed="${first.overprint === false}" title="Clears every other drum under this shape">Knock out</button></div>`);
  if (["brush", "eraser"].includes(T.tool) && !objs.length) P.push(sliderHTML("oSize", "Size", 1, 300, 1, T.size));
  if (objs.length) P.push(`<span class="opt"><button class="btn icon" id="oDup" title="Duplicate (Ctrl+D)" aria-label="Duplicate">${svg("copy")}</button><button class="btn icon" id="oDel" title="Delete" aria-label="Delete">${svg("trash")}</button></span>`);
  if (!objs.length && T.tool === "select") P.push(`<span class="hint" style="margin:0">Click to select, Shift-click or drag a box for several. Option-drag copies.</span>`);
  bar.innerHTML = P.join("");
  const bs = $("#barSwatch"); if (bs) bs.onchange = () => { if (bs.value) { setInk(objs, { swatch: bs.value, amounts: swatchById(bs.value).amounts }); renderOptions(); } };
  bar.querySelectorAll("[data-op]").forEach((b) => (b.onclick = () => { applyTo(objs, (x) => (x.overprint = b.dataset.op === "1")); renderOptions(); }));
  const sz = $("#oSize"); if (sz) { $("#oSizeV").textContent = fmtMM(T.size); sz.oninput = () => { T.size = +sz.value; $("#oSizeV").textContent = fmtMM(T.size); overlayDirty = true; }; }
  const d = $("#oDup"); if (d) d.onclick = duplicateSelected; const x = $("#oDel"); if (x) x.onclick = deleteSelected;
  renderInspector();
}
function sliderHTML(id, label, min, max, step, val, suffix = "") {
  return `<label class="opt"><span>${label}</span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}"><span class="num" id="${id}V">${+(+val).toFixed(2)}${suffix}</span></label>`;
}
function renderOptionsLight() { const o = selObj(); const f = $("#iFontSize"); if (o && o.type === "text" && f) { f.querySelector("input").value = Math.round(o.size); f.querySelector(".num").textContent = fmtPT(o.size); } }

// ---------- inspector (Object tab) ----------
function renderInspector() {
  const box = $("#objPanel"); if (!box) return;
  const objs = targets(), first = objs[0] || T, tool = T.tool, rerender = () => renderOptions();
  box.innerHTML = "";
  const head = objs.length > 1 ? `${objs.length} objects` : objs.length ? TYPE_NAMES[objs[0].type] : `New ${({ brush: "brush strokes", rect: "rectangles", ellipse: "ellipses", line: "lines", text: "text", fill: "fills" })[tool] || "objects"}`;
  box.append(el("p", "insp-head", head + (objs.length ? "" : `<br><span class="hint">Settings for what you make next. Select something to edit it.</span>`)));
  const kinds = new Set(objs.map((o) => o.type)), only = (t) => objs.length ? kinds.size === 1 && kinds.has(t) : t === tool || (t === "rect" && tool === "ellipse" && false);
  const isTool = (...ts) => !objs.length && ts.includes(tool);
  const showInk = objs.length ? objs.some((o) => !multiDrumImage(o)) : ["brush", "line", "rect", "ellipse", "text", "fill"].includes(tool);

  // Ink
  if (showInk || objs.length) {
    const sec = section("Ink", showInk ? chipHTML(recipeCSS(inkAmounts(first)), "lg right") : "");
    if (showInk) {
      const cur = first.ink && first.ink.swatch && swatchById(first.ink.swatch) ? first.ink.swatch : "";
      const sel = el("label", "row two", `<span>Swatch</span><select id="iSwatch">${swatchOptions(cur)}</select>`);
      sel.querySelector("select").onchange = (e) => { if (!e.target.value) return; detachedFrom = null; setInk(objs, { swatch: e.target.value, amounts: swatchById(e.target.value).amounts }); rerender(); };
      sec.append(sel);
      SETTINGS.order.forEach((L) => {
        sec.append(rangeRow(`${chipHTML(`rgb(${inkSwatch(SETTINGS.layers[L].ink, SETTINGS)})`, "sm")}${inkName(L)}`, 0, 100, 1, Math.round(inkAmounts(first)[L]), (v) => v + "%", (v) => {
          const t = objs.length ? objs : [T];
          if (t[0].ink && t[0].ink.swatch) detachedFrom = t[0].ink.swatch;
          const apply = (x) => { if (multiDrumImage(x)) return; const a = inkAmounts(x).slice(); a[L] = v; x.ink = { swatch: null, amounts: a }; };
          if (objs.length) updateSelected(apply); else apply(T);
          $("#iSwatch").value = ""; const bs = $("#barSwatch"); if (bs) bs.value = "";
          sec.querySelectorAll(".chip.lg").forEach((c) => (c.style.background = recipeCSS(inkAmounts(t[0]))));
          const up = sec.querySelector("#iUpdSw"); if (up && detachedFrom) up.hidden = false;
        }));
      });
      const btns = el("div", "btnrow");
      const ds = detachedFrom && swatchById(detachedFrom);
      btns.innerHTML = `<button class="btn" id="iNewSw">Save as new swatch</button><button class="btn" id="iUpdSw"${ds && !cur ? "" : " hidden"}>Update ${ds ? swatchName(ds) : "swatch"} everywhere</button>`;
      btns.querySelector("#iNewSw").onclick = () => { const s = newSwatch(inkAmounts(first)); setInk(objs, { swatch: s.id, amounts: s.amounts }); rerender(); toast(`Saved swatch ${swatchName(s)}`); };
      btns.querySelector("#iUpdSw").onclick = () => { const s = swatchById(detachedFrom); if (!s) return; editSwatch(s, inkAmounts(first).slice()); setInk(objs, { swatch: s.id, amounts: s.amounts }); detachedFrom = null; rerender(); toast(`Updated ${swatchName(s)} everywhere`); };
      sec.append(btns);
    } else sec.append(el("p", "hint", "Duotone and tritone images choose their inks with their tone ramps, under Image."));
    sec.append(segRow("Overlap", [["1", "Overprint", "Inks mix with what's under them"], ["0", "Knock out", "Clears every other drum under this shape"]], first.overprint === false ? "0" : "1",
      (v) => { applyTo(objs, (x) => (x.overprint = v === "1")); rerender(); }));
    sec.append(selectRow("Mode", [["normal", "Normal: covers its drums"], ["add", "Add ink only"], ["invert", "Invert its drums"]], first.mode || "normal",
      (v) => { applyTo(objs, (x) => (x.mode = v)); rerender(); }));
    box.append(sec);
  }

  // Fill (fades) for vector objects and the fill tool
  const vec = objs.length ? objs.every((o) => !isBitmap(o)) : ["line", "rect", "ellipse", "text", "fill"].includes(tool);
  if (vec) {
    const sec = section("Fill");
    sec.append(selectRow("Style", [["solid", "Flat"], ["linear", "Linear fade"], ["radial", "Radial fade"]], first.fillStyle || "solid", (v) => { applyTo(objs, (x) => (x.fillStyle = v)); rerender(); }));
    if (first.fillStyle && first.fillStyle !== "solid") {
      sec.append(rangeRow("Fade from", 0, 100, 1, first.fadeFrom ?? 100, (v) => v + "%", (v) => applyTo(objs, (x) => (x.fadeFrom = v))));
      sec.append(rangeRow("Fade to", 0, 100, 1, first.fadeTo ?? 0, (v) => v + "%", (v) => applyTo(objs, (x) => (x.fadeTo = v))));
      if (first.fillStyle === "linear") sec.append(rangeRow("Angle", 0, 359, 1, first.gradAngle ?? 90, (v) => v + "°", (v) => applyTo(objs, (x) => (x.gradAngle = v))));
    }
    box.append(sec);
  }

  // Shape / line
  const shapeKinds = objs.length ? objs.every((o) => o.type === "rect" || o.type === "ellipse") : isTool("rect", "ellipse");
  if (shapeKinds) {
    const sec = section("Shape"), outl = objs.length ? !!first.outline : T.shape === "outline";
    sec.append(segRow("Draw as", [["fill", "Filled"], ["outline", "Outline"]], outl ? "outline" : "fill", (v) => { if (objs.length) updateSelected((x) => (x.outline = v === "outline")); else T.shape = v; rerender(); }));
    if (outl) sec.append(rangeRow("Line width", 1, 200, 1, objs.length ? first.stroke : T.stroke, (v) => fmtMM(v), (v) => { if (objs.length) updateSelected((x) => (x.stroke = v)); else T.stroke = v; }));
    box.append(sec);
  }
  if (objs.length ? objs.every((o) => o.type === "line") : isTool("line")) {
    const sec = section("Line");
    sec.append(rangeRow("Thickness", 1, 200, 1, objs.length ? first.stroke : T.stroke, (v) => fmtMM(v), (v) => {
      if (objs.length) updateSelected((x) => { x.stroke = v; const c = x.y + x.h / 2; x.h = Math.max(v, 1); x.y = c - x.h / 2; }); else T.stroke = v; }));
    box.append(sec);
  }

  // Text
  if (objs.length ? objs.every((o) => o.type === "text") : isTool("text")) {
    const src = objs.length ? first : { font: T.font, size: T.fontSize, weight: T.weight, align: T.align, tracking: T.tracking, leading: T.leading };
    const setT = (fn) => { if (objs.length) updateSelected(fn, true); else fn(T); };
    const sec = section("Text");
    const mine = [...customFonts.keys()], opt = (f) => `<option${f === src.font ? " selected" : ""}>${f}</option>`, known = mine.includes(src.font) || FONTS.includes(src.font);
    const fr = el("label", "row two", `<span>Font</span><select>${mine.length ? `<optgroup label="Your fonts">${mine.map(opt).join("")}</optgroup><optgroup label="Google Fonts">` : ""}${FONTS.map(opt).join("")}${known ? "" : `<option selected>${src.font}</option>`}${mine.length ? "</optgroup>" : ""}</select>`);
    fr.querySelector("select").onchange = (e) => { const f = e.target.value; setT((x) => (x.font = f)); applyFont(f, src.weight); };
    sec.append(fr);
    const gr = el("div", "row two", `<span>Google Font</span><div class="inline"><input type="text" placeholder="Any name, e.g. Fraunces" aria-label="Google Font name"><button class="btn">Use</button></div>`);
    gr.querySelector("button").onclick = () => { const n = gr.querySelector("input").value.trim(); if (!n) return; setT((x) => (x.font = n)); applyFont(n, src.weight); rerender(); };
    sec.append(gr);
    const up = el("div", "row two", `<span>Your font</span><button class="btn" title="TTF, OTF, WOFF or WOFF2">Upload font file</button>`); up.querySelector("button").onclick = () => $("#fontInput").click(); sec.append(up);
    const sz = rangeRow("Size", 8, 800, 1, Math.round(src.size), (v) => fmtPT(v), (v) => { if (objs.length) updateSelected((x) => (x.size = v), true); else T.fontSize = v; positionTextEditor(); });
    sz.id = "iFontSize"; sec.append(sz);
    sec.append(selectRow("Weight", [300, 400, 500, 600, 700, 800, 900].map((w) => [w, w]), src.weight, (v) => { setT((x) => (x.weight = +v)); applyFont(src.font, +v); }));
    sec.append(segRow("Align", [["left", "Left"], ["center", "Center"], ["right", "Right"]], src.align, (v) => { setT((x) => (x.align = v)); positionTextEditor(); rerender(); }));
    sec.append(rangeRow("Tracking", -20, 60, 1, src.tracking, (v) => v + "", (v) => { setT((x) => (x.tracking = v)); positionTextEditor(); }));
    sec.append(rangeRow("Leading", 0.7, 2, 0.05, src.leading, (v) => v.toFixed(2), (v) => { setT((x) => (x.leading = v)); positionTextEditor(); }));
    box.append(sec);
  }

  // Image
  const img = objs.length === 1 && isImage(objs[0]) ? objs[0] : null;
  if (img) box.append(imageSection(img));
  if (objs.length && objs.every(isBitmap)) {
    const sec = section("Erasing"); sec.append(el("p", "hint", "The eraser removes parts of brush drawings and images on every drum.")); box.append(sec);
  }

  // Tools without a selection
  if (isTool("brush", "eraser")) {
    const sec = section(tool === "brush" ? "Brush" : "Eraser");
    sec.append(rangeRow("Size", 1, 300, 1, T.size, (v) => fmtMM(v), (v) => { T.size = v; overlayDirty = true; const s = $("#oSize"); if (s) { s.value = v; $("#oSizeV").textContent = fmtMM(v); } }));
    if (tool === "brush") sec.append(segRow("Edge", [["0", "Hard"], ["1", "Soft"]], T.soft ? "1" : "0", (v) => { T.soft = v === "1"; rerender(); }));
    if (tool === "eraser") sec.append(el("p", "hint", "Erases brush drawings and images. Shapes and text: select them and delete."));
    box.append(sec);
  }
  if (isTool("fill")) { const sec = section("Fill area"); sec.append(rangeRow("Tolerance", 0, 60, 1, T.tolerance, (v) => v + "", (v) => (T.tolerance = v))); sec.append(el("p", "hint", "Fills the area you click, bounded by ink on any drum.")); box.append(sec); }
  if (isTool("pick")) box.append(el("p", "hint", "Click an object to use its ink, overlap and mode for what you make next."));

  // Arrange
  if (objs.length) {
    const sec = section("Arrange"), r = el("div", "btnrow");
    r.innerHTML = `<button class="btn" data-a="back">To back</button><button class="btn" data-a="backward">Backward</button><button class="btn" data-a="forward">Forward</button><button class="btn" data-a="front">To front</button>`;
    r.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => arrange(b.dataset.a)));
    const r2 = el("div", "btnrow", `<button class="btn" id="iDup">Duplicate</button><button class="btn" id="iDel">Delete</button>`);
    r2.querySelector("#iDup").onclick = duplicateSelected; r2.querySelector("#iDel").onclick = deleteSelected;
    sec.append(r, r2); box.append(sec);
  }
}
function imageSection(o) {
  const cv = JSON.parse(JSON.stringify(o.conv)), sec = section("Image"), changed = () => setImageConv(o, cv);
  sec.append(segRow("Prints as", [["single", "One recipe"], ["duo", "Duotone"], ["tri", "Tritone"]], cv.mode, (v) => {
    if (v === cv.mode) return; const n = defaultConv(v); n.contrast = cv.contrast; n.brightness = cv.brightness;
    clearTimeout(imgTimer); updateSelected((x) => { if (x === o) x.conv = n; }); renderOptions(); }));
  if (cv.mode === "single") {
    sec.append(selectRow("Ink from", Object.entries(INK_SOURCES), cv.source, (v) => { cv.source = v; changed(); }));
    sec.append(el("p", "hint", "Printed with the Ink recipe above, so a swatch can put the photo on several drums at once."));
  } else {
    const pr = selectRow("Tones", [...Object.entries(PRESET_NAMES), ...(cv.preset ? [] : [["", "Custom"]])], cv.preset || "", (v) => { if (!v) return; applyPreset(cv, v); clearTimeout(imgTimer); updateSelected((x) => { if (x === o) x.conv = JSON.parse(JSON.stringify(cv)); }); renderOptions(); });
    sec.append(pr);
  }
  sec.append(rangeRow("Contrast", -60, 100, 1, cv.contrast, (v) => v + "", (v) => { cv.contrast = v; changed(); }));
  sec.append(rangeRow("Brightness", -60, 60, 1, cv.brightness, (v) => v + "", (v) => { cv.brightness = v; changed(); }));
  if (cv.mode !== "single") {
    cv.channels.forEach((ch, i) => {
      const card = el("div", "ink-ramp"), others = cv.channels.filter((_, j) => j !== i).map((c) => c.layer);
      card.innerHTML = `<div class="ink-ramp-head">${chipHTML(`rgb(${inkSwatch(SETTINGS.layers[ch.layer].ink, SETTINGS)})`)}<select aria-label="Drum ${i + 1}">${SETTINGS.order.filter((L) => L === ch.layer || !others.includes(L)).map((L) => `<option value="${L}"${L === ch.layer ? " selected" : ""}>${inkName(L)}</option>`).join("")}</select></div>`;
      card.querySelector("select").onchange = (e) => { ch.layer = +e.target.value; clearTimeout(imgTimer); updateSelected((x) => { if (x === o) x.conv = JSON.parse(JSON.stringify(cv)); }); renderOptions(); };
      const custom = () => (cv.preset = null);
      card.append(rangeRow("Starts at", 0, 1, 0.01, ch.start, (v) => Math.round(v * 100) + "%", (v) => { ch.start = v; custom(); changed(); }),
        rangeRow("Full at", 0, 1, 0.01, ch.full, (v) => Math.round(v * 100) + "%", (v) => { ch.full = v; custom(); changed(); }),
        rangeRow("Amount", 0, 1, 0.01, ch.amount, (v) => Math.round(v * 100) + "%", (v) => { ch.amount = v; custom(); changed(); }));
      sec.append(card);
    });
    sec.append(el("p", "hint", "Starts at and Full at are tone positions, from highlights (0%) to deepest shadows (100%)."));
  }
  return sec;
}

// ---------- swatches (Swatches tab) ----------
function newSwatch(amounts, name = null) {
  beginChange(); const s = { id: uid(), name, amounts: amounts.slice() }; doc.swatches.push(s); renderSwatches(); scheduleSave(); return s;
}
let swPending = false;
function editSwatch(s, amounts) { // swatches are copy-on-write so undo can restore them
  if (!swPending) { beginChange(); swPending = true; setTimeout(() => (swPending = false), 600); }
  const i = doc.swatches.indexOf(s); if (i < 0) return;
  doc.swatches[i] = Object.assign({}, s, { amounts: amounts.slice() });
  if (T.ink.swatch === s.id) T.ink.amounts = amounts.slice();
  page().objects.forEach((o) => { if (o.ink && o.ink.swatch === s.id) o.ink = { swatch: s.id, amounts: amounts.slice() }; });
  dirtyAll(); thumbSoon(); scheduleSave();
}
function deleteSwatch(s) {
  beginChange();
  doc.pages.forEach((p) => p.objects.forEach((o) => { if (o.ink && o.ink.swatch === s.id) o.ink = { swatch: null, amounts: s.amounts.slice() }; }));
  if (T.ink.swatch === s.id) T.ink = { swatch: null, amounts: s.amounts.slice() };
  doc.swatches = doc.swatches.filter((x) => x !== s); renderSwatches(); renderOptions(); scheduleSave();
}
function renderSwatches() {
  const box = $("#swatchPanel"); if (!box) return; box.innerHTML = "";
  const objs = targets();
  box.append(el("p", "hint", objs.length ? `Click a swatch to give it to the ${objs.length > 1 ? objs.length + " selected objects" : "selected object"}.` : "Click a swatch to use it for what you make next. Changing a swatch updates everything that uses it."));
  doc.swatches.forEach((s, idx) => {
    const using = doc.pages.reduce((n, p) => n + p.objects.filter((o) => o.ink && o.ink.swatch === s.id).length, 0);
    const card = el("div", "sw-card" + (((objs[0] || T).ink || {}).swatch === s.id ? " current" : ""));
    card.innerHTML = `<button class="sw-chip" title="Use this swatch" style="background:${recipeCSS(s.amounts)}"></button>
      <div class="sw-body"><div class="sw-top"><input type="text" value="${s.name ? s.name.replace(/"/g, "&quot;") : ""}" placeholder="${recipeName(s.amounts)}" aria-label="Swatch name">
      <button class="mini" data-x title="Delete swatch" aria-label="Delete swatch">${svg("trash")}</button></div>
      <div class="hint sw-meta">${idx < 9 ? `Alt+${idx + 1} · ` : ""}${using ? `used by ${using}` : "not used yet"}</div><div class="sw-rows"></div></div>`;
    const use = () => { const c = swatchById(s.id); T.ink = { swatch: c.id, amounts: c.amounts.slice() }; if (objs.length) setInk(objs, { swatch: c.id, amounts: c.amounts }); renderSwatches(); renderOptions(); };
    card.querySelector(".sw-chip").onclick = use;
    card.querySelector("input").onchange = (e) => { beginChange(); const i = doc.swatches.findIndex((x) => x.id === s.id); doc.swatches[i] = Object.assign({}, doc.swatches[i], { name: e.target.value.trim() || null }); renderSwatches(); renderOptions(); scheduleSave(); };
    card.querySelector("[data-x]").onclick = () => deleteSwatch(swatchById(s.id));
    const rows = card.querySelector(".sw-rows");
    SETTINGS.order.forEach((L) => rows.append(rangeRow(`${chipHTML(`rgb(${inkSwatch(SETTINGS.layers[L].ink, SETTINGS)})`, "sm")}${inkName(L)}`, 0, 100, 1, s.amounts[L], (v) => v + "%", (v) => {
      const cur = swatchById(s.id); if (!cur) return; const a = cur.amounts.slice(); a[L] = v; editSwatch(cur, a);
      card.querySelector(".sw-chip").style.background = recipeCSS(a); const ph = card.querySelector("input"); ph.placeholder = recipeName(a);
    })));
    box.append(card);
  });
  const add = el("button", "btn", `${svg("plus")}<span>New swatch</span>`);
  add.onclick = () => { const s = newSwatch(inkAmounts(objs[0] || T)); T.ink = { swatch: s.id, amounts: s.amounts.slice() }; renderSwatches(); renderOptions(); };
  box.append(add);
}

// ---------- drums (Drums tab) ----------
function renderRack() {
  const rack = $("#rack"); rack.innerHTML = "";
  SETTINGS.order.forEach((L, k) => {
    const l = SETTINGS.layers[L], sw = inkSwatch(l.ink, SETTINGS, l.density), card = document.createElement("div");
    card.className = "drum";
    card.innerHTML = `<div class="cyl${l.visible ? "" : " off"}${l.invert ? " inv" : ""}" style="background: rgb(${sw})"></div>
      <div><div class="drum-head"><div class="name">${INK_NAMES[l.ink]}</div>
        <button class="mini" data-act="inv" aria-pressed="${!!l.invert}" aria-label="${l.invert ? "Don't invert" : "Invert"} this drum" title="Invert: the drum prints solid and what you place on it becomes paper">${svg("invert")}</button>
        <button class="mini" data-act="vis" aria-label="${l.visible ? "Hide" : "Show"} drum" title="${l.visible ? "Hide" : "Show"} in print">${svg(l.visible ? "eye" : "eyeOff")}</button>
        <button class="mini" data-act="up" aria-label="Print earlier" title="Print earlier" ${k === 0 ? "disabled" : ""}>${svg("up")}</button>
        <button class="mini" data-act="down" aria-label="Print later" title="Print later" ${k === 2 ? "disabled" : ""}>${svg("down")}</button></div>
        <div class="pass">${["First", "Second", "Third"][k]} pass${l.invert ? ", inverted" : ""}${isMeasuredInk(l.ink) ? "" : `<br><span title="No measured spectrum for this ink. Its color comes from Riso's published swatch, so overprints are a close estimate.">Approximate color</span>`}</div><div class="rows"></div></div>`;
    const rows = card.querySelector(".rows");
    const inkRow = document.createElement("label"); inkRow.className = "row two";
    inkRow.innerHTML = `<span>Ink</span><select>${inkOptions(l.ink)}</select>`;
    inkRow.querySelector("select").onchange = (e) => { l.ink = e.target.value; needsRender = true; renderRack(); renderOptions(); renderViewSeg(); thumbSoon(); scheduleSave(); };
    const scrRow = document.createElement("label"); scrRow.className = "row two";
    scrRow.innerHTML = `<span>Screen</span><select>${Object.keys(SCREEN_NAMES).map((s) => `<option value="${s}"${s === l.screen ? " selected" : ""}>${SCREEN_NAMES[s]}</option>`).join("")}</select>`;
    scrRow.querySelector("select").onchange = (e) => { l.screen = e.target.value; needsRender = true; renderRack(); scheduleSave(); };
    rows.append(inkRow, scrRow);
    if (l.screen === "dot" || l.screen === "line") {
      const lpi = Math.round(UPI / l.cell);
      const pre = el("div", "row two", `<span title="Screen rulings riso machines offer">Presets</span><div class="seg">${[43, 71, 106].map((v) => `<button data-lpi="${v}" aria-pressed="${lpi === v}">${v}</button>`).join("")}</div>`);
      pre.querySelectorAll("[data-lpi]").forEach((b) => (b.onclick = () => { l.cell = UPI / +b.dataset.lpi; needsRender = true; renderRack(); scheduleSave(); }));
      rows.append(rangeRow("Ruling", 8, 110, 1, lpi, (v) => v + " lpi", (v) => (l.cell = UPI / v)), pre, rangeRow("Angle", 0, 90, 1, l.angle, (v) => v + "°", (v) => (l.angle = v)));
      if (lpi > 40) rows.append(el("p", "hint", "Fine screens show moiré on screen until you zoom in. Exports print them at full resolution."));
    }
    else rows.append(rangeRow("Grain size", 0.2, 6, 0.1, l.ditherScale, (v) => fmtMM(v, 2), (v) => (l.ditherScale = v)));
    rows.append(rangeRow("Ink density", 0.5, 1.4, 0.05, l.density, (v) => v.toFixed(2), (v) => { l.density = v; card.querySelector(".cyl").style.background = `rgb(${inkSwatch(l.ink, SETTINGS, v)})`; thumbSoon(); }));
    const det = document.createElement("details"); det.innerHTML = `<summary>Registration</summary>`;
    const dg = document.createElement("div"); dg.style.cssText = "display:grid;gap:6px;margin-top:6px";
    dg.append(rangeRow("Shift x", -15, 15, 0.25, l.offX, (v) => fmtMM(v, 2), (v) => (l.offX = v)), rangeRow("Shift y", -15, 15, 0.25, l.offY, (v) => fmtMM(v, 2), (v) => (l.offY = v)), rangeRow("Rotate", -0.6, 0.6, 0.01, l.rot, (v) => v.toFixed(2) + "°", (v) => (l.rot = v)));
    det.append(dg); rows.append(det);
    card.addEventListener("click", (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      if (act === "inv") { l.invert = !l.invert; markDirty(L); renderRack(); scheduleSave(); return; }
      if (act === "vis") { l.visible = !l.visible; needsRender = true; renderRack(); thumbSoon(); scheduleSave(); return; }
      if (act === "up" || act === "down") { const o = SETTINGS.order, i = o.indexOf(L), j = act === "up" ? i - 1 : i + 1; [o[i], o[j]] = [o[j], o[i]]; needsRender = true; renderRack(); renderViewSeg(); renderOptions(); scheduleSave(); }
    });
    rack.append(card);
  });
}
function renderPrintPanel() {
  const papers = $("#papers"); papers.innerHTML = "";
  PAPERS.forEach((p) => { const b = document.createElement("button"); b.className = "paper-chip"; b.title = p.name; b.setAttribute("aria-label", p.name + " paper");
    b.style.background = `rgb(${p.rgb})`; b.setAttribute("aria-pressed", p.rgb.join() === SETTINGS.paper.join());
    b.onclick = () => { SETTINGS.paper = p.rgb.slice(); needsRender = true; renderPrintPanel(); renderRack(); thumbSoon(); scheduleSave(); }; papers.append(b); });
  const ci = document.createElement("input"); ci.type = "color"; ci.title = "Custom paper color"; ci.setAttribute("aria-label", "Custom paper color");
  ci.value = "#" + SETTINGS.paper.map((v) => v.toString(16).padStart(2, "0")).join("");
  ci.oninput = () => { const h = ci.value; SETTINGS.paper = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); needsRender = true; renderRack(); thumbSoon(); scheduleSave(); };
  papers.append(ci);
  const tp = $("#texturePanel"); tp.innerHTML = ""; const pct = (v) => Math.round(v * 100) + "%";
  tp.append(rangeRow("Ink spread", 0, 0.2, 0.01, SETTINGS.spread, pct, (v) => (SETTINGS.spread = v)), rangeRow("Streaks", 0, 1, 0.05, SETTINGS.streaks, pct, (v) => (SETTINGS.streaks = v)),
    rangeRow("Uneven ink", 0, 1, 0.05, SETTINGS.uneven, pct, (v) => (SETTINGS.uneven = v)), rangeRow("Starved solids", 0, 1, 0.05, SETTINGS.starve, pct, (v) => (SETTINGS.starve = v)),
    rangeRow("Pinholes", 0, 1, 0.05, SETTINGS.speckle, pct, (v) => (SETTINGS.speckle = v)), rangeRow("Paper tooth", 0, 1, 0.05, SETTINGS.tooth, pct, (v) => (SETTINGS.tooth = v)));
  const ph = $("#physicsPanel"); ph.innerHTML = "";
  ph.append(rangeRow("Ink trap", 0.4, 1, 0.05, SETTINGS.trap, (v) => v.toFixed(2), (v) => (SETTINGS.trap = v)), rangeRow("Surface gloss", 0, 0.06, 0.005, SETTINGS.rs, (v) => v.toFixed(3), (v) => (SETTINGS.rs = v)),
    rangeRow("Dot gain n", 1, 3, 0.1, SETTINGS.yn, (v) => v.toFixed(1), (v) => (SETTINGS.yn = v)));
  const hint = document.createElement("p"); hint.className = "hint"; hint.style.margin = "2px 0 0";
  hint.textContent = "Fit to measured riso overprints: trap 0.70, gloss 0.035. Trap is how fully an ink transfers onto ink already printed."; ph.append(hint);
  $("#slop").value = SETTINGS.slop; $("#slopV").textContent = fmtMM(SETTINGS.slop); $("#boil").value = SETTINGS.boil;
}

function initUI() {
  const tools = $("#tools");
  TOOLS.forEach(([id, label, key], i) => {
    if (i === 1 || i === 8) { const g = document.createElement("div"); g.className = "tools-gap"; tools.append(g); }
    const b = document.createElement("button"); b.className = "tool"; b.dataset.tool = id; b.title = `${label} (${key})`; b.setAttribute("aria-label", label);
    b.innerHTML = svg(id); b.onclick = () => setTool(id); tools.append(b);
  });
  ["pageMoveL", "pageMoveR"].forEach((id, i) => ($("#" + id).innerHTML = svg(i ? "right" : "left")));
  $("#pageAdd").innerHTML = svg("plus") + "<span>Page</span>"; $("#pageDup").innerHTML = svg("copy"); $("#pageDel").innerHTML = svg("trash");
  $("#pageAdd").onclick = () => addPage(false); $("#pageDup").onclick = () => addPage(true); $("#pageDel").onclick = deletePage;
  $("#pageMoveL").onclick = () => movePage(-1); $("#pageMoveR").onclick = () => movePage(1);
  document.querySelectorAll("#tabs button").forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
  setTool(T.tool); renderRack(); renderPrintPanel(); updateUndoButtons(); setView("print"); showTab("object");
  const st = $("#stage");
  st.addEventListener("pointerdown", onDown); st.addEventListener("pointermove", onMove); st.addEventListener("pointerup", onUp); st.addEventListener("pointercancel", onUp);
  st.addEventListener("pointerleave", () => { cursorPt = null; overlayDirty = true; });
  st.addEventListener("wheel", (e) => { e.preventDefault(); const r = st.getBoundingClientRect(); if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top); else { view.tx -= e.deltaX; view.ty -= e.deltaY; applyView(); } }, { passive: false });
  st.addEventListener("contextmenu", (e) => e.preventDefault());
  new ResizeObserver(() => fitView()).observe(st);
  $("#undoBtn").onclick = undo; $("#redoBtn").onclick = redo;
  $("#zoomIn").onclick = () => { const r = st.getBoundingClientRect(); zoomAt(1.25, r.width / 2, r.height / 2); };
  $("#zoomOut").onclick = () => { const r = st.getBoundingClientRect(); zoomAt(0.8, r.width / 2, r.height / 2); };
  $("#zoomLabel").onclick = fitView;
  $("#plateBtnM").onclick = () => { const views = ["print", ...SETTINGS.order], i = views.indexOf(viewMode); setView(views[(i + 1) % views.length]); };
  $("#pullBtn").onclick = pullPrint;
  $("#slop").oninput = (e) => { SETTINGS.slop = +e.target.value; $("#slopV").textContent = fmtMM(SETTINGS.slop); scheduleSave(); };
  $("#boil").onchange = (e) => { SETTINGS.boil = +e.target.value; needsRender = true; scheduleSave(); };
  $("#resetPrint").onclick = () => { Object.assign(SETTINGS, JSON.parse(JSON.stringify(PRINT_DEFAULTS))); page().drums.layers = [0, 1, 2].map((i) => Object.assign(defaultLayer(i), { ink: SETTINGS.layers[i].ink })); bindDrums(); dirtyAll(); renderRack(); renderPrintPanel(); scheduleSave(); };
  $("#meterBtn").onclick = () => { const m = $("#meter"); m.classList.toggle("show"); $("#meterBtn").textContent = m.classList.contains("show") ? "Hide FPS" : "Show FPS"; };
  $("#sheetBtn").onclick = () => { const s = $("#side"); s.classList.toggle("open"); $("#sheetBtn").textContent = s.classList.contains("open") ? "Close" : "Panels"; };
  document.querySelectorAll("dialog [data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
  const openImg = () => $("#fileInput").click(); $("#imageBtn").onclick = openImg; $("#imageBtnM").onclick = openImg;
  $("#fileInput").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) openImage(f); };
  $("#fontInput").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) uploadFont(f); };
  // working files
  const openDoc = () => $("#dlgOpen").showModal();
  $("#openBtn").onclick = openDoc; $("#openBtnM").onclick = openDoc;
  $("#saveBtn").onclick = saveWorkingFile; $("#saveBtnM").onclick = saveWorkingFile;
  $("#openSaveFirst").onclick = async () => { await saveWorkingFile(); $("#docInput").click(); };
  $("#openPick").onclick = () => $("#docInput").click();
  $("#docInput").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; $("#dlgOpen").close(); if (f) openWorkingFile(f); };
  // new document: a paper size
  const np = { id: "letter", landscape: false, w: 8.5, h: 11, units: "in" }, sl = $("#sizeList");
  const newPaper = () => np.id === "custom"
    ? { id: "custom", w: Math.max(np.units === "mm" ? 20 : 1, Math.min(np.units === "mm" ? 1000 : 40, np.w)), h: Math.max(np.units === "mm" ? 20 : 1, Math.min(np.units === "mm" ? 1000 : 40, np.h)), units: np.units, landscape: np.landscape }
    : { id: np.id, landscape: np.landscape };
  const drawSizes = () => {
    sl.innerHTML = "";
    [...SHEETS, { id: "custom", name: "Custom" }].forEach((s) => {
      const b = document.createElement("button"); b.className = "btn";
      b.innerHTML = `${s.name}<br><small style="color:var(--ink-2)">${s.id === "custom" ? "Your own size" : `${s.w} × ${s.h} ${s.units}`}</small>`;
      b.setAttribute("aria-pressed", s.id === np.id); b.onclick = () => { np.id = s.id; drawSizes(); }; sl.append(b);
    });
    $("#customSize").hidden = np.id !== "custom"; $("#cusW").value = np.w; $("#cusH").value = np.h; $("#cusU").value = np.units;
    document.querySelectorAll("#orient button").forEach((b) => b.setAttribute("aria-pressed", (b.dataset.o === "1") === np.landscape));
    $("#newSummary").textContent = paperLabel(newPaper());
  };
  document.querySelectorAll("#orient button").forEach((b) => (b.onclick = () => { np.landscape = b.dataset.o === "1"; drawSizes(); }));
  $("#cusW").oninput = () => { if (+$("#cusW").value > 0) np.w = +$("#cusW").value; $("#newSummary").textContent = paperLabel(newPaper()); };
  $("#cusH").oninput = () => { if (+$("#cusH").value > 0) np.h = +$("#cusH").value; $("#newSummary").textContent = paperLabel(newPaper()); };
  $("#cusU").onchange = () => { const u = $("#cusU").value; if (u !== np.units) { const f = u === "mm" ? 25.4 : 1 / 25.4, dp = u === "mm" ? 0 : 2; np.w = +(np.w * f).toFixed(dp); np.h = +(np.h * f).toFixed(dp); np.units = u; } drawSizes(); };
  const openNew = () => { Object.assign(np, doc.paper); drawSizes(); $("#dlgNew").showModal(); }; $("#newBtn").onclick = openNew; $("#newBtnM").onclick = openNew;
  $("#newGo").onclick = () => { const p = newPaper(), d = paperDims(p); endTextEdit(); beginChange();
    doc.paper = p; doc.pages = [blankPage()]; pageIx = 0; bindDrums(); selection = []; groupFrame = null; setDocSize(d.w, d.h); dirtyAll(); renderPages(); renderOptions(); $("#dlgNew").close(); scheduleSave(); };
  // export resolution
  const drawDpi = () => { document.querySelectorAll("#expDpi button").forEach((b) => b.setAttribute("aria-pressed", +b.dataset.dpi === (SETTINGS.exportDpi || 600))); $("#expInfo").textContent = exportInfo(); };
  document.querySelectorAll("#expDpi button").forEach((b) => (b.onclick = () => { SETTINGS.exportDpi = +b.dataset.dpi; drawDpi(); scheduleSave(); }));
  $("#exportBtn").onclick = () => { $("#exportFallback").innerHTML = ""; if (!exporting) $("#expStatus").textContent = ""; drawDpi(); $("#expAllRow").style.display = doc.pages.length > 1 ? "" : "none"; $("#dlgExport").showModal(); };
  $("#expPrint").onclick = () => exportRun("print"); $("#expMasters").onclick = () => exportRun("masters");
  $("#expPrintAll").onclick = () => exportRun("printAll"); $("#expMastersAll").onclick = () => exportRun("mastersAll");
  $("#textDone").onclick = () => { endTextEdit(); setTool("select"); };
  $("#textEditor").addEventListener("input", () => { const o = textEdit && page().objects.find((x) => x.id === textEdit.id); if (!o) return; o.text = $("#textEditor").value; fitText(o); dirtyObj(o); positionTextEditor(); });
  $("#textEditor").addEventListener("keydown", (e) => { if (e.key === "Escape") { endTextEdit(); e.preventDefault(); } if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { endTextEdit(); e.preventDefault(); } e.stopPropagation(); });
  window.addEventListener("keydown", (e) => {
    if (e.target.closest("input, textarea, select")) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && k === "y") { e.preventDefault(); redo(); return; }
    if (mod && k === "s") { e.preventDefault(); saveWorkingFile(); return; }
    if (mod && k === "o") { e.preventDefault(); openDoc(); return; }
    if (mod && k === "d") { e.preventDefault(); duplicateSelected(); return; }
    if (mod && k === "c") { copySelected(); return; }
    if (mod && k === "v") { e.preventDefault(); pasteClipboard(); return; }
    if (mod && e.key === "]") { e.preventDefault(); arrange(e.shiftKey ? "front" : "forward"); return; }
    if (mod && e.key === "[") { e.preventDefault(); arrange(e.shiftKey ? "back" : "backward"); return; }
    if (mod && k === "a") { e.preventDefault(); selectAllObjs(); return; }
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) { const s = doc.swatches[+e.code.slice(5) - 1]; if (s) { T.ink = { swatch: s.id, amounts: s.amounts.slice() }; const objs = targets(); if (objs.length) setInk(objs, T.ink); renderOptions(); renderSwatches(); toast(`Ink: ${swatchName(s)}`); } e.preventDefault(); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && selection.length) { e.preventDefault(); deleteSelected(); return; }
    if (e.key === "Escape") { selectObj(null); return; }
    if (e.key === "Enter" && selObj()?.type === "text") { e.preventDefault(); startTextEdit(selObj()); return; }
    if (e.key.startsWith("Arrow") && selection.length) {
      e.preventDefault(); const d = e.shiftKey ? 10 : 1;
      nudge(e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0, e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0); return;
    }
    if (e.key === "PageDown") { goPage(pageIx + 1); return; } if (e.key === "PageUp") { goPage(pageIx - 1); return; }
    if (e.key === " ") { spaceDown = true; $("#stage").className = "hand"; e.preventDefault(); return; }
    if (mod) return;
    const tl = TOOLS.find((x) => x[2].toLowerCase() === k); if (tl) { setTool(tl[0]); return; }
    if (e.key === "0") { setView("print"); return; }
    if (e.key === "1" || e.key === "2" || e.key === "3") { const L = SETTINGS.order[+e.key - 1]; setView(viewMode === L ? "print" : L); return; }
    if (e.key === "[") { T.size = Math.max(1, Math.round(T.size / 1.2)); renderOptions(); overlayDirty = true; }
    if (e.key === "]") { T.size = Math.min(300, Math.round(T.size * 1.2)); renderOptions(); overlayDirty = true; }
    if (k === "f") $("#meterBtn").click(); if (k === "p") pullPrint();
  });
  window.addEventListener("keyup", (e) => { if (e.key === " ") { spaceDown = false; setTool(T.tool); } });
  window.addEventListener("beforeunload", saveNow);
  loadGoogleFont(T.font, T.weight); initDownloads(); fitView(); renderPages();
}

// ---------- FPS / GPU meter ----------
function createPerfMeter(el, samples = 60) {
  const frameMs = new Float32Array(samples); let i = 0, filled = 0, last = 0, lastPaint = 0;
  const gl = drawingContext, ext = gl.getExtension && gl.getExtension("EXT_disjoint_timer_query_webgl2"); const pending = []; let gpuMs = null;
  function poll() { while (pending.length) { const q = pending[0]; if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break; const dj = gl.getParameter(ext.GPU_DISJOINT_EXT), ns = gl.getQueryParameter(q, gl.QUERY_RESULT); if (!dj) gpuMs = gpuMs == null ? ns / 1e6 : gpuMs * 0.9 + (ns / 1e6) * 0.1; gl.deleteQuery(q); pending.shift(); } }
  return {
    tick() {
      const now = performance.now(); if (last) { frameMs[i] = now - last; i = (i + 1) % samples; filled = Math.min(filled + 1, samples); } last = now; if (ext) poll();
      if (el.classList.contains("show") && now - lastPaint > 250 && filled) { lastPaint = now; let sum = 0, worst = 0; for (let k = 0; k < filled; k++) { sum += frameMs[k]; worst = Math.max(worst, frameMs[k]); } const avg = sum / filled;
        el.textContent = `fps ${(1000 / avg).toFixed(0)}\nframe ${avg.toFixed(1)} ms, worst ${worst.toFixed(0)}\n` + (ext ? `print pass ${gpuMs == null ? "…" : gpuMs.toFixed(2) + " ms"} on GPU` : "GPU timer not available here") + (SETTINGS.boil > 0 ? "" : "\nidle frames skip rendering"); }
    },
    gpu(fn) { if (!ext || pending.length > 4) return fn(); const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); fn(); gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(q); },
  };
}
