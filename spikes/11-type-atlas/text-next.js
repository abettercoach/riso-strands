// Spike 11's copy of packages/drumroll-layout/src/text.js, with the atlas experiments behind switches
// (globalThis.__atlasExp: emMax, noSoften, steps, evict, sdf: type bigger than that many px per em
// is stamped at it as a distance field and enlarged; sdfAll: all type as distance fields, at sdf
// px per em, or sdfSmall for type under 1.6 × sdfSmall on screen; levels: a chain of levels, each
// stamp from the smallest at least `ratio` × its size on screen, levels not made yet standing in
// from below, conversions within convMs a frame, kept stamps within cacheMB at a byte a pixel). All off: the library as it is. Counters
// in globalThis.__ta. Not part of the library.
//
// Type (ADR-0011): set and drawn with the browser's 2D canvas, so any font the browser loads works
// (WOFF2 included), uploaded as pieces of one atlas texture. Lines are laid out once per text and
// font, in artwork units, so a card breaks the same at every size and moving it never lays it out
// again. Pieces are drawn at a power-of-two resolution near the size on screen, cropped to the
// view, a few per frame; text too small to read prints as gray bars ("greeking").

import { apply, KIND, solidStyle } from "../../packages/drumroll-layout/src/scene.js";
import { DEFAULTS } from "../../packages/drumroll-layout/src/schema.js";
import { toDistanceField } from "./sdf.js";

/** @returns {{emMax?: number, noSoften?: boolean, steps?: boolean, evict?: boolean, sdf?: number, sdfAll?: boolean, sdfSmall?: number, levels?: number[], ratio?: number, prepLevels?: number[], convMs?: number, cacheMB?: number}} */
const X = () => /** @type {any} */ (globalThis).__atlasExp ?? {};
const TA = () =>
  (/** @type {any} */ (globalThis).__ta ??= { startOvers: 0, newStamps: 0, rasterMs: 0, evictions: 0, full: 0 });

const NATIVE_TRACKING =
  typeof CanvasRenderingContext2D !== "undefined" && "letterSpacing" in CanvasRenderingContext2D.prototype;
const D2R = Math.PI / 180;
/** New atlas pieces drawn per frame (all of them after a start-over); the rest wait. */
const BUDGET = 16;
// When one view's type doesn't fit the atlas: each step sets it 0.7× as sharp, down to a quarter.
// A step back up once a view's type is all set and its pieces cover under 0.3 of the atlas (about
// 0.6 a step sharper, leaving room for how they pack).
const SQUEEZE_STEP = 0.7;
const SQUEEZE_MIN = 0.25;
const SQUEEZE_ROOM = 0.3;

/**
 * @typedef {object} FontSpec
 * @property {string} family
 * @property {number} [weight]
 * @property {boolean} [italic]
 * @property {string} url
 */

/**
 * @typedef {object} TextStyle
 * @property {string} family
 * @property {number} weight
 * @property {boolean} italic
 * @property {number} size
 * @property {number} tracking
 * @property {number} pitch Line pitch: size × leading × vertical stretch.
 * @property {boolean} caps
 * @property {number} sx
 * @property {number} sy
 */

/**
 * @typedef {{text: string, x: number, y: number, width: number}} Line
 * A laid-out line: its text, left edge and baseline in the text box, and width (artwork units).
 */

/**
 * @param {any} p
 * @param {{fonts?: FontSpec[], defaultFont?: string, atlasSize?: number}} options
 */
export function createTypesetter(p, options) {
  const fallback = options.defaultFont ?? "sans-serif";
  const A = options.atlasSize ?? 2048;
  const measure = /** @type {CanvasRenderingContext2D} */ (document.createElement("canvas").getContext("2d"));
  /** @type {Map<string, Line[]>} */
  const layouts = new Map();
  let version = 0;

  // Fonts the app supplies, loaded with the FontFace API.
  /** @type {Promise<any>[]} */
  const loads = [];
  for (const f of options.fonts ?? []) {
    const face = new FontFace(f.family, `url(${JSON.stringify(f.url)})`, {
      weight: String(f.weight ?? 400),
      style: f.italic ? "italic" : "normal",
    });
    document.fonts.add(face);
    loads.push(
      face.load().then(
        () => fontsChanged(),
        () => console.warn(`riso.artwork: couldn't load the font ${f.family} from ${f.url}`),
      ),
    );
  }
  const fontsReady = Promise.all(loads);

  /** @param {TextStyle} st @param {number} size */
  const fontCSS = (st, size) =>
    `${st.italic ? "italic " : ""}${st.weight} ${size}px ${JSON.stringify(st.family)}, ${JSON.stringify(fallback)}, sans-serif`;

  /** @param {any} o @returns {TextStyle} */
  function styleOf(o) {
    const size = o.size ?? DEFAULTS.size;
    const [sx, sy] = o.stretch ?? DEFAULTS.stretch;
    return {
      family: o.font ?? fallback,
      weight: o.weight ?? DEFAULTS.weight,
      italic: !!o.italic,
      size,
      tracking: o.tracking ?? 0,
      pitch: size * (o.leading ?? DEFAULTS.leading) * sy,
      caps: !!o.caps,
      sx,
      sy,
    };
  }

  /**
   * Line breaks and widths, in artwork units: at spaces, or inside a word too long for the line.
   * @param {string} text
   * @param {TextStyle} st
   * @param {number} maxW
   */
  function breakLines(text, st, maxW) {
    const s = st.caps ? text.toUpperCase() : text;
    const key = `${s}\u0000${fontCSS(st, 100)}|${st.size}|${st.tracking}|${st.sx}|${Math.round(maxW * 100)}`;
    const hit = layouts.get(key);
    if (hit) return hit;
    measure.font = fontCSS(st, 100);
    const k = st.size / 100;
    if (NATIVE_TRACKING) /** @type {any} */ (measure).letterSpacing = `${st.tracking / k / st.sx}px`;
    const width = (/** @type {string} */ t) =>
      measure.measureText(t).width * k * st.sx + (NATIVE_TRACKING ? 0 : st.tracking * [...t].length);
    /** @type {string[]} */
    const out = [];
    for (const para of s.split("\n")) {
      let line = "";
      for (const word of para.split(/(\s+)/)) {
        const next = line + word;
        if (width(next) <= maxW || !line.trim()) {
          line = next;
          continue;
        }
        out.push(line.trimEnd());
        line = word.trimStart();
      }
      // A word wider than the box stays whole and overflows it (as CSS's default does); the
      // frame around it clips.
      out.push(line);
    }
    const lines = out.map((t) => ({
      text: t,
      x: 0,
      y: 0,
      width: Math.max(0, width(t) - (t ? st.tracking : 0)),
    }));
    if (layouts.size > 5000) layouts.clear();
    layouts.set(key, lines);
    return lines;
  }

  /**
   * A text object's lines, placed in its box (artwork units, from the box's top-left; y is each
   * line's baseline).
   * @param {any} o
   * @returns {{lines: Line[], style: TextStyle}}
   */
  function layout(o) {
    const st = styleOf(o);
    const inset = o.inset ?? DEFAULTS.inset;
    const wrap = o.wrap ?? DEFAULTS.wrap;
    const raw = breakLines(o.text ?? "", st, wrap ? Math.max(1, o.w - 2 * inset) : Number.POSITIVE_INFINITY);
    const align = o.align ?? DEFAULTS.align;
    const top =
      (o.verticalAlign ?? DEFAULTS.verticalAlign) === "middle" ? (o.h - raw.length * st.pitch) / 2 : inset;
    const lines = raw.map((l, i) => ({
      text: l.text,
      width: l.width,
      x: align === "center" ? (o.w - l.width) / 2 : align === "right" ? o.w - inset - l.width : inset,
      y: top + (i + 0.8) * st.pitch,
    }));
    return { lines, style: st };
  }

  // The atlas: one 2D canvas, packed in shelves, uploaded only when a piece is added.
  const img = p.createImage(A, A);
  const actx = /** @type {CanvasRenderingContext2D} */ (img.drawingContext ?? img.canvas.getContext("2d"));
  actx.fillStyle = "#000";
  actx.fillRect(0, 0, A, A);
  img.setModified(true);
  // `fullKey` is the view the atlas last filled up in; filling up again in the same view leaves it
  // `saturated`: what didn't fit stays as bars until the view changes, instead of starting over
  // every frame.
  const atlas = {
    map: new Map(),
    x: 0,
    y: 0,
    row: 0,
    full: false,
    budget: BUDGET,
    pending: false,
    fullKey: "",
    saturated: false,
    // Fonts changed: start over at the next frame.
    reset: false,
    // Sharpness of all type, 1 down to SQUEEZE_MIN, when the atlas can't hold it at full; the view
    // that needed it.
    squeeze: 1,
    squeezeKey: "",
    /** The view the last frame showed, and the area of the pieces it used. */
    key: "",
    used: 0,
    usedKeys: new Set(),
    // Starting over bumps the generation; the last piece of each text is kept while it's current.
    gen: 0,
    /** Texts drawn as gray bars this frame because their type wasn't set yet. */
    bars: 0,
    /** @type {Map<string, {e: any, q: number[], gen: number}>} */
    last: new Map(),
    // Eviction: shelves of the atlas, each with the frame it was last used in.
    /** @type {{y: number, h: number, x: number, last: number, epoch: number, keys: string[]}[]} */
    shelves: [],
    frameNo: 0,
    convMs: 0,
    copyMs: 0,
    // Conversion cost, learned: ms per pixel (tiny-sdf's measured rate to start).
    msPerPx: 2.6e-5,
  };

  // Distance-field stamps, kept once made (by prepare() on load, or the first time they're needed):
  // copying one back into the atlas costs no conversion.
  /** @type {Map<string, ImageData>} */
  const sdfCache = new Map();
  let preparing = false;
  let cachePx = 0;
  // The worker (x.worker): the main thread draws a stamp's coverage, the worker turns it into a
  // distance field and sends it back to be kept; a level already made stands in meanwhile.
  /** @type {Worker | null} */
  let worker = null;
  const inFlight = new Set();
  function startField(/** @type {string} */ key, w, h, drawFn, /** @type {number} */ level) {
    if (!worker) {
      worker = new Worker(new URL("./sdf-worker.js", import.meta.url), { type: "module" });
      worker.onmessage = (e) => {
        const { key: k, w: iw, h: ih, data, ms } = e.data;
        inFlight.delete(k);
        keep(k, new ImageData(data, iw, ih));
        const ta = TA();
        ta.workerMs = (ta.workerMs ?? 0) + ms;
        ta.workerCount = (ta.workerCount ?? 0) + 1;
        atlas.pending = true;
      };
    }
    const iw = Math.max(1, Math.min(A, Math.ceil(w)));
    const ih = Math.max(1, Math.min(A, Math.ceil(h)));
    const c = /** @type {CanvasRenderingContext2D} */ (
      Object.assign(document.createElement("canvas"), { width: iw, height: ih }).getContext("2d", { willReadFrequently: true })
    );
    c.fillStyle = "#000";
    c.fillRect(0, 0, iw, ih);
    c.fillStyle = "#fff";
    c.strokeStyle = "#fff";
    drawFn(c);
    const im = c.getImageData(0, 0, iw, ih);
    inFlight.add(key);
    worker.postMessage({ key, w: iw, h: ih, spread: level / 8, data: im.data }, [im.data.buffer]);
  }

  /** Keeps a stamp (most recently used last), dropping the least recently used past the cap. */
  function keep(/** @type {string} */ key, /** @type {ImageData} */ im) {
    const old = sdfCache.get(key);
    if (old) {
      cachePx -= old.width * old.height;
      sdfCache.delete(key);
    }
    sdfCache.set(key, im);
    cachePx += im.width * im.height;
    const cap = (X().cacheMB ?? Number.POSITIVE_INFINITY) * 1e6;
    for (const [k, v] of sdfCache) {
      if (cachePx <= cap || k === key) break;
      sdfCache.delete(k);
      cachePx -= v.width * v.height;
      TA().cacheDropped = (TA().cacheDropped ?? 0) + 1;
    }
    TA().cachePx = cachePx;
  }

  /** A shelf with room for pw×ph (making one, or emptying the least recently used one), or null. */
  function shelfFor(/** @type {number} */ pw, /** @type {number} */ ph) {
    const hb = Math.min(A, Math.ceil(ph / 8) * 8);
    let best = null;
    for (const sh of atlas.shelves)
      if (sh.h >= ph && sh.h <= Math.max(hb * 1.5, hb + 16) && sh.x + pw <= A && (!best || sh.h < best.h)) best = sh;
    if (best) return best;
    if (atlas.y + hb <= A) {
      const sh = { y: atlas.y, h: hb, x: 0, last: atlas.frameNo, epoch: 0, keys: [] };
      atlas.y += hb;
      atlas.shelves.push(sh);
      return sh;
    }
    // Full: empty the shelf used longest ago (not in this frame) that's tall enough.
    let old = null;
    for (const sh of atlas.shelves)
      if (sh.last < atlas.frameNo && sh.h >= ph && (!old || sh.last < old.last || (sh.last === old.last && sh.h < old.h))) old = sh;
    if (!old) return null;
    for (const k of old.keys) atlas.map.delete(k);
    old.keys = [];
    old.x = 0;
    old.epoch++;
    actx.fillStyle = "#000";
    actx.fillRect(0, old.y, A, old.h);
    TA().evictions++;
    return old;
  }

  /**
   * A piece of the atlas for `key`, drawn by `draw` at `w`×`h` device pixels if it isn't there.
   * Null when the frame's budget is spent or the atlas is full (it starts over next frame).
   * @param {string} key
   * @param {number} w
   * @param {number} h
   * @param {(c: CanvasRenderingContext2D) => void} drawFn
   */
  function piece(key, w, h, drawFn, sdf = false, canConvert = true) {
    if (preparing) {
      if (sdf && !sdfCache.has(key)) {
        const iw = Math.max(1, Math.min(A, Math.ceil(w)));
        const ih = Math.max(1, Math.min(A, Math.ceil(h)));
        const c = /** @type {CanvasRenderingContext2D} */ (
          Object.assign(document.createElement("canvas"), { width: iw, height: ih }).getContext("2d", { willReadFrequently: true })
        );
        c.fillStyle = "#000";
        c.fillRect(0, 0, iw, ih);
        c.fillStyle = "#fff";
        c.strokeStyle = "#fff";
        const t1 = performance.now();
        drawFn(c);
        toDistanceField(c, 0, 0, iw, ih, sdf / 8);
        const ta = TA();
        ta.prepMs = (ta.prepMs ?? 0) + performance.now() - t1;
        ta.prepCount = (ta.prepCount ?? 0) + 1;
        keep(key, c.getImageData(0, 0, iw, ih));
      }
      return null;
    }
    if (!atlas.usedKeys.has(key)) {
      atlas.usedKeys.add(key);
      atlas.used += (Math.ceil(w) + 2) * (Math.ceil(h) + 2);
    }
    const hit = atlas.map.get(key);
    if (hit) {
      if (hit.shelf) hit.shelf.last = atlas.frameNo;
      return hit;
    }
    if (atlas.saturated) return null;
    // Copying a kept distance field back costs no drawing: not limited to the frame's new pieces.
    if (atlas.budget <= 0 && !(X().levels && sdf && sdfCache.has(key))) {
      atlas.pending = true;
      return null;
    }
    // A distance field not made yet, and no time left this frame to make it: a level below stands in.
    if (sdf && !canConvert && !sdfCache.has(key)) {
      atlas.pending = true; // draw again: it's made in a later frame
      return null;
    }
    if (sdf && X().worker && !sdfCache.has(key)) {
      if (!inFlight.has(key)) {
        const t1 = performance.now();
        startField(key, w, h, drawFn, sdf);
        atlas.convMs += performance.now() - t1;
        TA().posted = (TA().posted ?? 0) + 1;
      }
      atlas.pending = true;
      return null;
    }
    // Copying kept stamps back is limited per frame too (copyMs): past it, what's already in the
    // atlas stands in and the copy waits for a later frame.
    const keptNow = sdf ? sdfCache.has(key) : false;
    if (keptNow && atlas.copyMs >= (X().copyMs ?? Number.POSITIVE_INFINITY)) {
      atlas.pending = true;
      return null;
    }
    const pw = Math.min(A, Math.ceil(w) + 2);
    const ph = Math.min(A, Math.ceil(h) + 2);
    let x;
    let y;
    /** @type {any} */
    let shelf = null;
    if (X().evict) {
      shelf = shelfFor(pw, ph);
      if (!shelf) {
        atlas.full = true;
        atlas.pending = true;
        return null;
      }
      x = shelf.x + 1;
      y = shelf.y + 1;
      shelf.x += pw;
      shelf.last = atlas.frameNo;
      shelf.keys.push(key);
    } else {
      if (atlas.x + pw > A) {
        atlas.x = 0;
        atlas.y += atlas.row;
        atlas.row = 0;
      }
      if (atlas.y + ph > A) {
        atlas.full = true;
        atlas.pending = true;
        return null;
      }
      x = atlas.x + 1;
      y = atlas.y + 1;
      atlas.x += pw;
      atlas.row = Math.max(atlas.row, ph);
    }
    const t0 = performance.now();
    actx.save();
    actx.fillStyle = "#000";
    actx.fillRect(x - 1, y - 1, pw, ph);
    actx.beginPath();
    actx.rect(x, y, pw - 2, ph - 2);
    actx.clip();
    actx.translate(x, y);
    actx.fillStyle = "#fff";
    actx.strokeStyle = "#fff";
    const kept = sdf ? sdfCache.get(key) : undefined;
    if (!kept) drawFn(actx);
    actx.restore();
    if (kept) {
      actx.putImageData(kept, x, y);
      keep(key, kept);
      atlas.copyMs += performance.now() - t0;
      const ta = TA();
      ta.sdfReused = (ta.sdfReused ?? 0) + 1;
    } else if (sdf) {
      const t1 = performance.now();
      toDistanceField(actx, x, y, pw - 2, ph - 2, sdf / 8);
      const ms = performance.now() - t1;
      const ta = TA();
      ta.sdfCount = (ta.sdfCount ?? 0) + 1;
      ta.sdfMs = (ta.sdfMs ?? 0) + ms;
      ta.sdfMax = Math.max(ta.sdfMax ?? 0, ms);
      ta.sdfPx = (ta.sdfPx ?? 0) + (pw - 2) * (ph - 2);
      keep(key, actx.getImageData(x, y, pw - 2, ph - 2));
      atlas.convMs += ms;
      atlas.msPerPx = 0.9 * atlas.msPerPx + (0.1 * ms) / Math.max(1, (pw - 2) * (ph - 2));
    }
    TA().rasterMs += performance.now() - t0;
    TA().newStamps++;
    img.setModified(true);
    atlas.budget--;
    /** @type {any} */
    const e = { u0: x / A, v0: y / A, u1: (x + Math.min(w, pw - 2)) / A, v1: (y + Math.min(h, ph - 2)) / A };
    if (shelf) {
      e.shelf = shelf;
      e.epoch = shelf.epoch;
    }
    atlas.map.set(key, e);
    return e;
  }

  /**
   * Before each frame: a new budget; a full atlas starts over, once per view (`key`).
   * @param {string} [key] What the frame shows: the view and the artwork's version.
   */
  function frame(key = "") {
    // The last frame's view, all set, with room to set it sharper.
    globalThis.__atl2 = atlas; // spike: the page reads this frame's conversion and copy time
    atlas.frameNo++;
    atlas.convMs = 0;
    atlas.copyMs = 0;
    if (atlas.full) TA().full++;
    const sharpen = !X().noSoften && !atlas.pending && canSharpen();
    atlas.key = key;
    atlas.used = 0;
    atlas.usedKeys.clear();
    atlas.budget = BUDGET;
    atlas.pending = false;
    atlas.bars = 0;
    if (key !== atlas.fullKey) atlas.saturated = false;
    if (atlas.reset) {
      atlas.reset = false;
      atlas.fullKey = "";
      startOver();
    } else if (atlas.full) {
      if (!key || key !== atlas.fullKey) {
        // Another view (zooming sets the same type again at new sizes): start over for this one.
        atlas.fullKey = key;
        startOver();
      } else if (!X().noSoften && atlas.squeeze > SQUEEZE_MIN) {
        // Full again in the same view: more type on screen than the atlas holds at this sharpness.
        // Set it all a step softer rather than leave some as bars.
        atlas.squeeze = Math.max(SQUEEZE_MIN, atlas.squeeze * SQUEEZE_STEP);
        atlas.squeezeKey = key;
        startOver();
      } else atlas.saturated = true;
    } else if (sharpen) {
      // Another view, all set with room to spare: a step sharper.
      atlas.squeeze = Math.min(1, atlas.squeeze / SQUEEZE_STEP);
      startOver();
    }
  }

  /** Type set softer for another view, whose pieces have room to be set a step sharper. */
  function canSharpen() {
    return atlas.squeeze < 1 && atlas.key !== atlas.squeezeKey && atlas.used / (A * A) < SQUEEZE_ROOM;
  }

  /** Empties the atlas: every piece is set again. */
  function startOver() {
    // Nothing is left to stand in for type not set yet, so this frame sets all of it.
    atlas.budget = Infinity;
    atlas.saturated = false;
    atlas.map.clear();
    atlas.gen++;
    atlas.x = atlas.y = atlas.row = 0;
    atlas.shelves = [];
    atlas.full = false;
    TA().startOvers++;
    actx.fillStyle = "#000";
    actx.fillRect(0, 0, A, A);
    img.setModified(true);
  }

  /**
   * Fonts changed (one finished loading): type measures and draws again, from the next frame.
   * Fonts the page loads itself, a stylesheet or FontFace, are noticed as they finish loading.
   */
  function fontsChanged() {
    layouts.clear();
    version++;
    atlas.reset = true;
  }
  const onFonts = () => fontsChanged();
  document.fonts?.addEventListener?.("loadingdone", onFonts);

  /**
   * Emits a text object's instances (scene.js calls it with the object's transform).
   * @param {any} o
   * @param {import("./scene.js").Xf} t
   * @param {import("./scene.js").Emit} emit
   * @param {{inkOf: (o: any) => {ink: any}[], devicePx: number, visible: (cx: number, cy: number, hw: number, hh: number, angle: number) => null | number[], swatchInk: (id: string) => {ink: any}[], styleOf: (part: any, box: number[], angle: number) => any}} env
   */
  function emitText(o, t, emit, env) {
    const { lines, style: st } = layout(o);
    const [cx, cy] = apply(t, o.x + o.w / 2, o.y + o.h / 2);
    const s = t.s;
    const hw = (o.w / 2) * s;
    const hh = (o.h / 2) * s;
    const angle = t.angle + (o.rotate ?? 0) * D2R;
    const x0 = cx - hw;
    const y0 = cy - hh;
    const outline = o.outline && o.outline.width > 0 ? o.outline : null;
    // The lines' area in the box (artwork units from its top-left), with room for ascenders,
    // descenders, italics, outlines, and a paper gap or holdback (which reach past the letters by
    // their distance). Not clipped to the box: type that overflows it prints (a frame around it
    // clips).
    const m =
      st.size * 0.3 + (outline ? outline.width : 0) + Math.max(Math.abs(o.overlap ?? 0), o.holdback ?? 0);
    const area = lines.length
      ? [
          Math.min(...lines.map((l) => l.x)) - m,
          Math.min(...lines.map((l) => l.y)) - st.size * st.sy - m,
          Math.max(...lines.map((l) => l.x + l.width)) + m,
          Math.max(...lines.map((l) => l.y)) + st.size * 0.35 * st.sy + m,
        ]
      : [0, 0, o.w, o.h];
    if (area[2] <= area[0] || area[3] <= area[1]) return;
    // That area on the canvas: its center (turned with the box) and half size.
    const ax = ((area[0] + area[2]) / 2 - o.w / 2) * s;
    const ay = ((area[1] + area[3]) / 2 - o.h / 2) * s;
    const rcx = cx + Math.cos(angle) * ax - Math.sin(angle) * ay;
    const rcy = cy + Math.sin(angle) * ax + Math.cos(angle) * ay;
    const rhw = ((area[2] - area[0]) / 2) * s;
    const rhh = ((area[3] - area[1]) / 2) * s;
    const box = [rcx - rhw, rcy - rhh, rcx + rhw, rcy + rhh];
    // Off the canvas: nothing to set (a board's type would otherwise all go into the atlas).
    if (!env.visible(rcx, rcy, rhw, rhh, angle)) return;
    const dev = env.devicePx * s; // device px per artwork unit
    const fillParts = outline?.only ? [] : env.inkOf(o);
    const outlineParts = outline ? (outline.swatch ? env.swatchInk(outline.swatch) : env.inkOf(o)) : [];
    if (outline?.swatch) for (const part of outlineParts) part.ink = { ...part.ink, holdback: 0 };
    // Each part's fill (a pattern, or a gradient's ramp) across the text box, as on a shape.
    /** @param {any} part */
    const styleOf = (part) =>
      env.styleOf?.(part, [cx, cy, hw, hh], angle) ?? solidStyle([cx, cy, hw, hh], angle);
    // Too small to read: gray bars.
    if (st.size * dev < (X().barsBelow ?? 6)) {
      for (const part of fillParts.length ? fillParts : outlineParts) {
        emit.style = styleOf(part);
        emit.item(part.ink, box, () => {
          for (const l of lines) {
            if (l.width > 0)
              emit.push(
                KIND.rect,
                x0 + l.x * s,
                y0 + (l.y - 0.45 * st.size) * s,
                l.width * s,
                st.size * 0.5 * s,
                0,
                0,
                0.7,
              );
          }
        });
      }
      return;
    }
    // The lines' area, not the whole box: a word in a big box would otherwise take the box's
    // worth of atlas. If that piece would take more than half the atlas, only the part on screen,
    // rounded out so small pans reuse it. (A piece keeps its key while the card moves or turns.)
    // Resolution in half-octave steps at or above the screen's: at most 1.41× the pixels needed
    // each way (whole octaves cost up to 4× the atlas).
    const x = X();
    const squeeze = x.noSoften ? 1 : atlas.squeeze;
    /** Half-octave steps. @param {number} v */
    const step = (v) => 2 ** (Math.ceil(2 * Math.log2(Math.max(v, 1 / 64))) / 2);
    // Steps: in px per em, so type of any size at the same px per em shares its stamps.
    // Distance fields: type bigger than x.sdf px per em is stamped at x.sdf and enlarged.
    // All type as distance fields: one level for big type, an optional smaller one for small type.
    const devEm = st.size * dev;
    const sdf = x.levels
      ? (x.levels.find((lv) => lv >= devEm * (x.ratio ?? 1.5)) ?? x.levels[x.levels.length - 1])
      : x.sdfAll
      ? x.sdfSmall && devEm < 1.6 * x.sdfSmall
        ? x.sdfSmall
        : (x.sdf ?? 64)
      : x.sdf && step(devEm) > x.sdf
        ? x.sdf
        : 0;
    const steps = x.steps || x.sdfAll || !!x.levels;
    let res = steps
      ? (sdf || (x.emMax ? Math.min(step(devEm), x.emMax) : step(devEm))) / st.size
      : step(dev);
    if (!x.steps && x.emMax) res = Math.min(res, x.emMax / st.size);
    res *= squeeze;
    let crop = area;
    if (!sdf && Math.max(crop[2] - crop[0], crop[3] - crop[1]) * res > A / 2) {
      const vis = env.visible(rcx, rcy, rhw, rhh, angle);
      if (!vis) return;
      // From the area's top-left in drawing px to the box's, in artwork units.
      const v = vis.map((x, i) => x / s + area[i % 2]);
      crop = [
        Math.max(crop[0], v[0]),
        Math.max(crop[1], v[1]),
        Math.min(crop[2], v[2]),
        Math.min(crop[3], v[3]),
      ];
      if (crop[2] <= crop[0] || crop[3] <= crop[1]) return;
    }
    const [qx0, qy0, qx1, qy1] = crop; // artwork units within the box
    // At most the atlas's width and half its height, so one big piece can't crowd out the rest.
    const scale = Math.min(res, (A - 2) / Math.max(qx1 - qx0, 1e-6), (A / 2 - 2) / Math.max(qy1 - qy0, 1e-6));
    const pw = (qx1 - qx0) * scale;
    const ph = (qy1 - qy0) * scale;
    const linesKey = lines.map((l) => l.text).join("\n");
    /** @param {boolean} stroke */
    /** In ems, for steps. @param {number} v */
    const em = (v) => Math.round((v / st.size) * 1e4) / 1e4;
    const keyOf = (/** @type {boolean} */ stroke, sc = scale, lv = sdf) =>
      steps
        ? `${fontCSS(st, 100)}|${em(st.tracking)}|${st.sx}|${st.sy}|${em(stroke ? (outline?.width ?? 0) : 0)}|${em(o.w)}|${em(o.h)}|${o.align}|${o.verticalAlign}|${em(o.inset ?? DEFAULTS.inset)}|${Math.round(sc * st.size * 1e3) / 1e3}|${em(qx0)},${em(qy0)},${em(qx1)},${em(qy1)}|${lv ? `sdf${lv}` : ""}|${linesKey}`
        : `${fontCSS(st, st.size)}|${st.tracking}|${st.sx}|${st.sy}|${stroke ? outline?.width : 0}|${o.w}|${o.h}|${o.align}|${o.verticalAlign}|${o.inset}|${scale}|${qx0},${qy0},${qx1},${qy1}|${linesKey}`;
    /** A level's scale, within the atlas. @param {number} lv */
    const scaleAt = (lv) =>
      Math.min(lv / st.size, (A - 2) / Math.max(qx1 - qx0, 1e-6), (A / 2 - 2) / Math.max(qy1 - qy0, 1e-6));
    const pieceFor = (/** @type {boolean} */ stroke) => {
      const e = pieceAt(stroke);
      if (e || !sdf || !x.levels) return e;
      // Not made yet: the nearest level that is, enlarged or shrunk (a distance field scales
      // cleanly); below first, unless x.anyLevel takes the nearest either way.
      const order = x.anyLevel
        ? x.levels.filter((lv) => lv !== sdf).sort((a, b) => Math.abs(Math.log(a / sdf)) - Math.abs(Math.log(b / sdf)))
        : [...x.levels].reverse().filter((lv) => lv < sdf);
      for (const lv of order) {
        const sc = scaleAt(lv);
        const k = keyOf(stroke, sc, lv);
        if (!sdfCache.has(k) && !atlas.map.has(k)) continue;
        const f = piece(k, (qx1 - qx0) * sc, (qy1 - qy0) * sc, () => {}, lv, false);
        if (f) {
          TA().standIns = (TA().standIns ?? 0) + 1;
          return f;
        }
      }
      return null;
    };
    const pieceAt = (/** @type {boolean} */ stroke) =>
      piece(
        keyOf(stroke),
        pw,
        ph,
        (c) => {
          c.scale(scale, scale);
          c.translate(-qx0, -qy0);
          c.font = fontCSS(st, st.size);
          if (stroke && outline) {
            c.lineJoin = "round";
            c.lineWidth = outline.width / Math.sqrt(st.sx * st.sy);
          }
          for (const l of lines) {
            c.save();
            c.translate(l.x, l.y);
            c.scale(st.sx, st.sy);
            const tr = st.tracking / st.sx;
            if (NATIVE_TRACKING) /** @type {any} */ (c).letterSpacing = `${tr}px`;
            put(c, l.text, tr, stroke);
            c.restore();
          }
        },
        sdf,
        !x.levels ||
          preparing ||
          (x.convEstimate
            ? // Only if its expected cost fits what's left of the frame's time (one a frame at least).
              atlas.convMs === 0 || atlas.convMs + pw * ph * atlas.msPerPx <= (x.convMs ?? Number.POSITIVE_INFINITY)
            : atlas.convMs < (x.convMs ?? Number.POSITIVE_INFINITY)),
      );
    // The piece's text, whatever its resolution or crop: what to show while a new piece waits.
    /** @param {boolean} stroke */
    const idFor = (stroke) =>
      `${fontCSS(st, st.size)}|${st.tracking}|${st.sx}|${st.sy}|${stroke ? outline?.width : 0}|${o.w}|${o.h}|${o.align}|${o.verticalAlign}|${o.inset}|${linesKey}`;
    /** @param {{ink: any}[]} parts @param {boolean} stroke */
    const emitParts = (parts, stroke) => {
      if (!parts.length) return;
      const id = idFor(stroke);
      let e = pieceFor(stroke);
      let q = [qx0, qy0, qx1, qy1];
      if (e) {
        if (atlas.last.size > 5000) atlas.last.clear();
        atlas.last.set(id, { e, q, gen: atlas.gen });
      } else {
        // Not set yet (a zoom step, a new crop): the last piece of this text, stretched, rather
        // than gray bars, while it's still in the atlas.
        const last = atlas.last.get(id);
        if (last && last.gen === atlas.gen && (!last.e.shelf || last.e.epoch === last.e.shelf.epoch)) ({ e, q } = last);
        else atlas.bars++;
      }
      for (const part of parts) {
        emit.style = styleOf(part);
        emit.item(part.ink, box, () => {
          if (!e) {
            for (const l of lines) {
              if (l.width > 0)
                emit.push(
                  KIND.rect,
                  x0 + l.x * s,
                  y0 + (l.y - 0.45 * st.size) * s,
                  l.width * s,
                  st.size * 0.5 * s,
                  0,
                  0,
                  0.35,
                );
            }
            return;
          }
          emit.push(
            KIND.glyph,
            x0 + q[0] * s,
            y0 + q[1] * s,
            (q[2] - q[0]) * s,
            (q[3] - q[1]) * s,
            0,
            0,
            1,
            e.u0,
            e.v0,
            e.u1,
            e.v1,
          );
        });
      }
    };
    emitParts(fillParts, false);
    emitParts(outlineParts, true);
  }

  const T0 = { s: 1, angle: 0, cos: 1, sin: 0, tx: 0, ty: 0 };
  const noEmit = { style: null, item() {}, push() {} };
  const one = () => [{ ink: {} }];
  /**
   * Makes the distance-field stamps a text object will need when big on screen, ahead of time.
   * @param {any} o
   */
  function prepare(o) {
    const x = X();
    if ((!x.sdf && !x.sdfAll && !x.levels) || o.type !== "text") return;
    preparing = true;
    try {
      const size = Math.max(o.size ?? DEFAULTS.size, 1e-6);
      // Big on screen, and (with a small level) small on screen: each level's stamp.
      const ems = x.levels
        ? (x.prepLevels ?? x.levels).map((lv) => lv / (x.ratio ?? 1.5))
        : x.sdfAll && x.sdfSmall
          ? [4096, x.sdfSmall]
          : [4096];
      for (const em of ems) {
        const env = { inkOf: one, swatchInk: one, devicePx: em / size, visible: () => [0, 0, 1e9, 1e9], styleOf: () => null };
        emitText(o, T0, /** @type {any} */ (noEmit), /** @type {any} */ (env));
      }
    } finally {
      preparing = false;
      atlas.bars = 0;
    }
  }

  return {
    layout,
    emitText,
    prepare,
    frame,
    fontsReady,
    get version() {
      return version;
    },
    /** Type still to set, or to set sharper: draw again. */
    get pending() {
      return atlas.pending || canSharpen();
    },
    /** Texts drawn as gray bars in the last frame, waiting for their type. */
    get bars() {
      return atlas.bars;
    },
    /** How sharp type is set: 1, or less while the atlas can't hold the view's type. */
    get squeeze() {
      return atlas.squeeze;
    },
    atlas: img,
    fontsChanged,
    /** Stops listening for fonts. */
    remove() {
      document.fonts?.removeEventListener?.("loadingdone", onFonts);
    },
  };
}

/** Draws a line with tracking, natively where the browser can. */
function put(
  /** @type {CanvasRenderingContext2D} */ c,
  /** @type {string} */ s,
  /** @type {number} */ tr,
  /** @type {boolean} */ stroke,
) {
  const draw = (/** @type {string} */ t, /** @type {number} */ x) =>
    stroke ? c.strokeText(t, x, 0) : c.fillText(t, x, 0);
  if (!tr || NATIVE_TRACKING) {
    draw(s, 0);
    return;
  }
  let x = 0;
  for (const ch of s) {
    draw(ch, x);
    x += c.measureText(ch).width + tr;
  }
}
