// Type (ADR-0011, ADR-0016): set and drawn with the browser's 2D canvas, so any font the browser
// loads works (WOFF2 included), and each line is drawn whole (shaping, joining and kerning are the
// browser's). Lines are laid out once per text and font, in artwork units, so a card breaks the
// same at every size and moving it never lays it out again. Each line is stamped into the atlas
// (atlas.js) keyed by what it shows, at a resolution in half-octave steps of pixels per em near its
// size on screen; type smaller on screen than `greekBelow` prints as gray bars ("greeking").

import { createAtlas } from "./atlas.js";
import { apply, KIND, solidStyle } from "./scene.js";
import { DEFAULTS } from "./schema.js";

const NATIVE_TRACKING =
  typeof CanvasRenderingContext2D !== "undefined" && "letterSpacing" in CanvasRenderingContext2D.prototype;
const D2R = Math.PI / 180;
/** New stamps drawn per frame when a stamp of the same text can stand in meanwhile; the rest wait. */
const BUDGET = 16;
/** Stamps are at most this many device px per em; bigger type is enlarged. */
const EM_MAX = 128;
/** Type under this many device px per em on screen prints as gray bars, by default. */
const GREEK_BELOW = 8;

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
 * @param {{fonts?: FontSpec[], defaultFont?: string, atlasSize?: number, greekBelow?: number}} options
 */
export function createTypesetter(p, options) {
  const fallback = options.defaultFont ?? "sans-serif";
  const A = options.atlasSize ?? 2048;
  const greekBelow = options.greekBelow ?? GREEK_BELOW;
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

  const atlas = createAtlas(p, A);
  const state = {
    budget: BUDGET,
    /** Type waiting for a stamp (or a sharper one): draw again. */
    pending: false,
    /** Fonts changed: clear the atlas at the next frame. */
    reset: false,
    /** Texts drawn as gray bars this frame for want of a stamp (none fit, nothing to stand in). */
    bars: 0,
    /** Stamps set smaller than their size this frame, because the atlas had no room for them. */
    softer: 0,
    /** The last stamp of each text, whatever its size: it stands in while a new one waits. */
    /** @type {Map<string, {e: import("./atlas.js").Stamp, q: number[]}>} */
    last: new Map(),
  };

  /**
   * The stamp for `key`, drawn by `drawFn` at `w` × `h` device pixels if it isn't there. Null when
   * the frame's budget is spent (unless `must`: nothing can stand in) or no room can be made.
   * @param {string} key
   * @param {number} w
   * @param {number} h
   * @param {(c: CanvasRenderingContext2D) => void} drawFn
   * @param {boolean} must
   */
  function stamp(key, w, h, drawFn, must) {
    const hit = atlas.get(key);
    if (hit) return hit;
    if (state.budget <= 0 && !must) {
      state.pending = true;
      return null;
    }
    const e = atlas.add(key, w, h, drawFn);
    if (e) state.budget--;
    return e;
  }

  /** Before each frame: a new budget; after fonts change, an empty atlas. */
  function frame() {
    if (state.reset) {
      state.reset = false;
      atlas.clear();
      state.last.clear();
    }
    atlas.frame();
    state.budget = BUDGET;
    state.pending = false;
    state.bars = 0;
    state.softer = 0;
  }

  /**
   * Fonts changed (one finished loading): type measures and draws again, from the next frame.
   * Fonts the page loads itself, a stylesheet or FontFace, are noticed as they finish loading.
   */
  function fontsChanged() {
    layouts.clear();
    version++;
    state.reset = true;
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
    // Too small to read: gray bars, by size on screen alone.
    if (st.size * dev < greekBelow) {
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
    // The lines' area, not the whole box: a word in a big box would otherwise take the box's worth
    // of atlas. Stamped at a resolution in half-octave steps of device px per em at or above its size
    // on screen (at most 1.41× the pixels needed each way), up to EM_MAX, and within the atlas (at
    // most its width and half its height, so one stamp can't crowd out the rest).
    const [qx0, qy0, qx1, qy1] = area;
    /** @param {number} v */
    const halfOctave = (v) => 2 ** (Math.ceil(2 * Math.log2(Math.max(v, 1 / 64))) / 2);
    /** Device px per artwork unit for a stamp at `em` px per em, within the atlas. @param {number} em */
    const scaleFor = (em) =>
      Math.min(em / st.size, (A - 2) / Math.max(qx1 - qx0, 1e-6), (A / 2 - 2) / Math.max(qy1 - qy0, 1e-6));
    const emFull = Math.min(halfOctave(st.size * dev), EM_MAX);
    const linesKey = lines.map((l) => l.text).join("\n");
    // A stamp's key is what it shows, in ems: the same text at another size and the same px per em
    // shares it, and moving, turning or zooming within a step keeps it.
    /** @param {number} v */
    const ems = (v) => Math.round((v / st.size) * 1e4) / 1e4;
    /** @param {boolean} stroke @param {number} sc */
    const keyOf = (stroke, sc) =>
      `${fontCSS(st, 100)}|${ems(st.tracking)}|${st.sx}|${st.sy}|${ems(stroke ? (outline?.width ?? 0) : 0)}|${ems(o.w)}|${ems(o.h)}|${o.align}|${o.verticalAlign}|${ems(o.inset ?? DEFAULTS.inset)}|${Math.round(sc * st.size * 1e3) / 1e3}|${ems(qx0)},${ems(qy0)},${ems(qx1)},${ems(qy1)}|${linesKey}`;
    /** @param {boolean} stroke @param {number} sc */
    const drawAt = (stroke, sc) => (/** @type {CanvasRenderingContext2D} */ c) => {
      c.scale(sc, sc);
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
    };
    /**
     * The stamp at its size, or (no room in the atlas, even after emptying shelves) a step smaller,
     * down to a quarter: only the stamps that don't fit are set softer, never all type.
     * @param {boolean} stroke
     * @param {boolean} must Nothing can stand in: set it now, whatever the frame's budget.
     */
    const stampFor = (stroke, must) => {
      // Already stamped at one of these sizes: the sharpest there (a stamp set smaller for want of
      // room stays so until its size on screen changes, instead of pushing others out every frame).
      for (let k = 1; k >= 0.25; k /= 2) {
        const hit = atlas.get(keyOf(stroke, scaleFor(emFull * k)));
        if (hit) {
          if (k < 1) state.softer++;
          return hit;
        }
      }
      for (let k = 1; k >= 0.25; k /= 2) {
        const sc = scaleFor(emFull * k);
        const e = stamp(keyOf(stroke, sc), (qx1 - qx0) * sc, (qy1 - qy0) * sc, drawAt(stroke, sc), must);
        if (e) {
          if (k < 1) state.softer++;
          return e;
        }
        if (state.budget <= 0 && !must) return null; // waiting for the next frame, not for room
      }
      return null;
    };
    // The piece's text, whatever its resolution or crop: what to show while a new piece waits.
    /** @param {boolean} stroke */
    const idFor = (stroke) =>
      `${fontCSS(st, st.size)}|${st.tracking}|${st.sx}|${st.sy}|${stroke ? outline?.width : 0}|${o.w}|${o.h}|${o.align}|${o.verticalAlign}|${o.inset}|${linesKey}`;
    /** @param {{ink: any}[]} parts @param {boolean} stroke */
    const emitParts = (parts, stroke) => {
      if (!parts.length) return;
      const id = idFor(stroke);
      // The last stamp of this text, at whatever size, stands in while a new one waits.
      const last = state.last.get(id);
      const standIn = last && atlas.live(last.e) ? last : null;
      /** @type {import("./atlas.js").Stamp | null} */
      let e = stampFor(stroke, !standIn);
      let q = [qx0, qy0, qx1, qy1];
      if (e) {
        if (state.last.size > 5000) state.last.clear();
        state.last.set(id, { e, q });
      } else if (standIn) {
        atlas.touch(standIn.e);
        ({ e, q } = standIn);
      } else state.bars++;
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

  return {
    layout,
    emitText,
    frame,
    fontsReady,
    get version() {
      return version;
    },
    /** Type waiting for its stamp: draw again. */
    get pending() {
      return state.pending;
    },
    /** Texts drawn as gray bars in the last frame for want of a stamp (none fit, none to stand in). */
    get bars() {
      return state.bars;
    },
    /** Shelves of the atlas emptied to make room, so far. */
    get evictions() {
      return atlas.stats.evictions;
    },
    /** Stamps set smaller than their size in the last frame: the atlas had no room for them. */
    get softer() {
      return state.softer;
    },
    atlas: atlas.img,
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
