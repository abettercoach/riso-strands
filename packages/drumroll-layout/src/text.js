// Type (ADR-0011, ADR-0016): set and drawn with the browser's 2D canvas, so any font the browser
// loads works (WOFF2 included), and each line is drawn whole (shaping, joining and kerning are the
// browser's). Lines are laid out once per text and font, in artwork units, so a card breaks the
// same at every size and moving it never lays it out again. Each line is stamped into the atlas
// (atlas.js) keyed by what it shows, as a signed distance field (distance.js) at the level of 8 to
// 512 px per em (powers of two) that matches its size on screen, within the atlas. Type
// smaller on screen than `redactedBelow` prints as gray bars, redacted.

import { createAtlas } from "./atlas.js";
import { rgbaOf } from "./distance.js";
import { createFields } from "./fields.js";
import { apply, KIND, solidStyle } from "./scene.js";
import { DEFAULTS } from "./schema.js";
import { boldOf, createShaper, sfnt } from "./shaper.js";

const NATIVE_TRACKING =
  typeof CanvasRenderingContext2D !== "undefined" && "letterSpacing" in CanvasRenderingContext2D.prototype;
const D2R = Math.PI / 180;
/** New stamps drawn per frame when a stamp of the same text can stand in meanwhile; the rest wait. */
const BUDGET = 16;
/** ...and at most this many ms of drawing and turning them into distance fields. */
const BUDGET_MS = 4;
/**
 * Stamp levels, device px per em: each stamp is drawn at the smallest at least its size on screen
 * (and within the atlas). Big type needs the high ones: a distance field enlarged much more than
 * about 4× shows its small errors as waves along the edge.
 */
const LEVELS = [8, 16, 32, 64, 128, 256, 512];
/** Levels made for everything placed, ahead of time; the larger ones are made when first needed. */
const AHEAD = [8, 16];
/** A text bigger than this (device px, either way) at its level is stamped in tiles, only those on screen. */
const WHOLE = 1024;
/** A tile's size, device px at its level; a tile at a level below covers four (the grids nest). */
const TILE = 512;
/**
 * A tile's margin, device px: enough that its field tells inside from outside and antialiases right
 * up to its edge (a pixel's field only needs the letters within a pixel or two to do that).
 */
const TILE_PAD = 4;
/** Glyphs at this level and above are stamped as MTSDF at this level (ADR-0018). */
const MTSDF_LEVEL = 128;
/**
 * A field's reach each side of the type's edge, in ems: ⅛ unless the edge moves further (a paper
 * gap, overlap or holdback), then the smallest step past the move, so moving it is a shift of the
 * cut (shader.js). Beyond ½ em the edge moves only ½ em.
 */
const REACH = [1 / 8, 1 / 4, 1 / 2];
/** @param {number} moveEm */
const reachOf = (moveEm) => REACH.find((r) => r >= moveEm + 1 / 32) ?? REACH[REACH.length - 1];
/** A stamp this small (device px) costs under about a millisecond to make: made at once when it must. */
const SMALL_PX = 32000;
/** Time a slice of making fields ahead may take before letting the page go on. */
const AHEAD_MS = 8;
/** Type under this many device px per em on screen prints as gray bars, by default. */
const REDACTED_BELOW = 8;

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
 * @param {{fonts?: FontSpec[], defaultFont?: string, atlasSize?: number, redactedBelow?: number, keptMB?: number}} options
 */
export function createTypesetter(p, options) {
  const fallback = options.defaultFont ?? "sans-serif";
  const A = options.atlasSize ?? 2048;
  const redactedBelow = options.redactedBelow ?? REDACTED_BELOW;
  const measure = /** @type {CanvasRenderingContext2D} */ (document.createElement("canvas").getContext("2d"));
  /** @type {Map<string, Line[]>} */
  const layouts = new Map();
  let version = 0;

  // Fonts the app supplies: fetched once, the same bytes for the browser (FontFace) and for the
  // shaper (ADR-0017), so their type is stamped as shaped glyphs.
  const shaper = createShaper();
  /** @type {Promise<any>[]} */
  const loads = [];
  for (const f of options.fonts ?? []) {
    const weight = f.weight ?? 400;
    const italic = !!f.italic;
    loads.push(
      fetch(f.url)
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.arrayBuffer();
        })
        .then(async (bytes) => {
          const face = new FontFace(f.family, bytes.slice(0), {
            weight: String(weight),
            style: italic ? "italic" : "normal",
          });
          document.fonts.add(face);
          await face.load();
          await shaper.ready;
          const readable = await sfnt(bytes).catch(() => null);
          if (readable) shaper.add(f.family, weight, italic, readable);
          else
            console.warn(
              `riso.artwork: the font ${f.family} (${f.url}) isn't TrueType, OpenType or WOFF2, so its type is set as lines, not glyphs`,
            );
          fontsChanged();
        })
        .catch(() => console.warn(`riso.artwork: couldn't load the font ${f.family} from ${f.url}`)),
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

  /** Families the app supplies; type in another named family is set as lines, with a warning once. */
  const supplied = new Set((options.fonts ?? []).map((f) => f.family));
  /** @type {Set<string>} */
  const warned = new Set();
  const GENERIC =
    /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong)$/;
  /** @param {string} family */
  function unsupplied(family) {
    if (supplied.has(family) || warned.has(family) || GENERIC.test(family)) return;
    warned.add(family);
    console.warn(
      `riso.artwork: type in ${family} is set as lines, not glyphs: pass the font in riso.artwork(press, { fonts: [{ family: ${JSON.stringify(family)}, url }] }) (ADR-0017)`,
    );
  }

  /**
   * The shaper's font for a text, if its type is set as glyphs: the app supplied the font's bytes
   * and the font has every character (a missing one, as an emoji, keeps line stamps so the browser
   * can fall back to another font).
   * @param {TextStyle} st
   * @param {string} text
   */
  function glyphFont(st, text) {
    const f = shaper.fontFor(st);
    const m = shaper.match(st);
    /** @param {{weight: number, italic: boolean}} x */
    const name = (x) => `${st.family} ${x.weight}${x.italic ? " italic" : ""}`;
    const once = (/** @type {string} */ message) => {
      const k = `${st.family}|${st.weight}|${st.italic}`;
      if (warned.has(k)) return;
      warned.add(k);
      console.warn(`riso.artwork: ${message} (ADR-0017)`);
    };
    if (!f) {
      if (!m) unsupplied(st.family);
      return null;
    }
    if (m && (m.weight !== st.weight || m.italic !== st.italic))
      once(
        `type in ${name(st)} is set in ${name(m)}${m.slant ? ", slanted" : ""}${m.bold ? ", emboldened" : ""}, the nearest face supplied (as the browser does); pass ${name(st)} in fonts for its own`,
      );
    for (const para of text.split("\n")) if (shaper.shape(f, para).some((g) => g.gid === 0)) return null;
    return f;
  }

  /**
   * Line breaks and widths, in artwork units: at spaces, or inside a word too long for the line.
   * @param {string} text
   * @param {TextStyle} st
   * @param {number} maxW
   */
  function breakLines(text, st, maxW) {
    const s = st.caps ? text.toUpperCase() : text;
    const gf = glyphFont(st, s);
    const key = `${s}\u0000${fontCSS(st, 100)}|${st.size}|${st.tracking}|${st.sx}|${Math.round(maxW * 100)}|${gf ? "g" : "c"}`;
    const hit = layouts.get(key);
    if (hit) return hit;
    measure.font = fontCSS(st, 100);
    const k = st.size / 100;
    if (NATIVE_TRACKING) /** @type {any} */ (measure).letterSpacing = `${st.tracking / k / st.sx}px`;
    // Shaped advances when the type is set as glyphs, so breaks and glyphs agree; else the canvas.
    const width = gf
      ? (/** @type {string} */ t) => {
          const g = shaper.shape(gf, t);
          let w = 0;
          for (const x of g) w += x.ax;
          return w * st.size * st.sx + st.tracking * g.length;
        }
      : (/** @type {string} */ t) =>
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
  // A field made off the main thread arrived: what shows changes, so the artwork draws again.
  const fields = createFields({ capBytes: (options.keptMB ?? 32) * 1e6, onReady: () => version++ });
  /** A canvas for drawing a stamp's coverage off the atlas. */
  const scratch = /** @type {CanvasRenderingContext2D} */ (
    document.createElement("canvas").getContext("2d", { willReadFrequently: true })
  );
  /**
   * A stamp's coverage, drawn white on black at `w` × `h` device pixels.
   * @param {number} w @param {number} h @param {(c: CanvasRenderingContext2D) => void} drawFn
   */
  function coverage(w, h, drawFn) {
    const iw = Math.max(1, Math.min(A - 2, Math.ceil(w)));
    const ih = Math.max(1, Math.min(A - 2, Math.ceil(h)));
    if (scratch.canvas.width < iw) scratch.canvas.width = iw;
    if (scratch.canvas.height < ih) scratch.canvas.height = ih;
    scratch.save();
    scratch.fillStyle = "#000";
    scratch.fillRect(0, 0, iw, ih);
    scratch.beginPath();
    scratch.rect(0, 0, iw, ih);
    scratch.clip();
    scratch.fillStyle = "#fff";
    scratch.strokeStyle = "#fff";
    drawFn(scratch);
    scratch.restore();
    return scratch.getImageData(0, 0, iw, ih);
  }
  /** Making fields ahead for what's placed: making them, or set again after fonts changed. */
  let preparing = false;
  /** Bumped when stamps handed out may no longer be what a text would get: the atlas emptied, MTSDF boxes forgotten. */
  let gen = 0;
  /**
   * While a placement's type is set and its rows may be kept (scene.js): the stamps it was
   * given, and whether each was its own, in the atlas already.
   * @type {null | {stamps: import("./atlas.js").Stamp[], plain: boolean, budget: number, softer: number, bars: number, asked: number, glyphs: number, mtsdf: number}}
   */
  let noting = null;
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
    /** Glyphs set this frame (ADR-0017). */
    glyphs: 0,
    mtsdf: 0,
    /** Time spent setting stamps this frame. */
    ms: 0,
    /** Stamps that found no room at their level: set a level below until fonts change or they leave. */
    noRoom: new Set(),
    /** The last stamp of each text, whatever its size: it stands in while a new one waits. */
    /** @type {Map<string, {e: import("./atlas.js").Stamp, r: number[], pad: number, sc: number}>} */
    last: new Map(),
  };

  /**
   * The stamp for `key` in the atlas: there already, copied in from the fields kept, or (not made
   * yet) its coverage drawn and its field made off the main thread while something stands in. Null
   * when waiting (the frame's budget is spent, or its field is on its way) or no room can be made.
   * `must`: nothing can stand in, so it's made now, whatever the budget.
   * @param {string} key
   * @param {number} w
   * @param {number} h
   * @param {(c: CanvasRenderingContext2D) => void} drawFn
   * @param {number} spread The distance field's reach each side of the edge, device px.
   * @param {boolean} must
   */
  function stamp(key, w, h, drawFn, spread, must) {
    if (preparing) {
      if (!fields.has(key)) fields.make(key, coverage(w, h, drawFn), spread, true);
      return null;
    }
    const hit = atlas.get(key);
    if (hit) return hit;
    const canWork = (state.budget > 0 && state.ms < BUDGET_MS) || must;
    if (!canWork) {
      state.pending = true;
      return null;
    }
    const t0 = performance.now();
    if (!fields.has(key)) {
      if (fields.busy(key) && !must) {
        state.pending = true;
        return null;
      }
      const made = fields.make(key, coverage(w, h, drawFn), spread, must);
      if (!made) {
        state.ms += performance.now() - t0;
        state.budget--;
        state.pending = true;
        return null;
      }
    }
    const f = /** @type {import("./fields.js").Field} */ (fields.get(key));
    const e = atlas.add(key, w, h, rgbaOf(/** @type {Uint8ClampedArray} */ (f.data), f.w, f.h), f.w, f.h);
    state.ms += performance.now() - t0;
    if (e) state.budget--;
    return e;
  }

  /** Big glyphs' MTSDF boxes in ems, by key: a stamp can outlive its field in what's kept. */
  /** @type {Map<string, number[]>} */
  const mtsdfBoxes = new Map();
  /**
   * A big glyph's MTSDF stamp (ADR-0018) for `key`: in the atlas, copied in from the fields kept, or
   * made in the worker (null meanwhile, something stands in), or now when `must`. Null while waiting,
   * with no room, or for a glyph with nothing to draw; not made ahead.
   * @param {string} key
   * @param {[string, number[]][]} commands The outline, in ems, y up.
   * @param {number} reach
   * @param {boolean} must
   * @returns {{e: import("./atlas.js").Stamp, box: number[]} | null}
   */
  function stampMtsdf(key, commands, reach, must) {
    if (preparing) return null;
    const hit = atlas.get(key);
    const known = mtsdfBoxes.get(key);
    if (hit && known) return { e: hit, box: known };
    let f = fields.get(key);
    if (!f) {
      if (fields.busy(key) && !must) {
        state.pending = true;
        return null;
      }
      if (!((state.budget > 0 && state.ms < BUDGET_MS) || must)) {
        state.pending = true;
        return null;
      }
      const t0 = performance.now();
      const done = fields.makeMtsdf(key, commands, MTSDF_LEVEL, reach, must);
      state.ms += performance.now() - t0;
      state.budget--;
      if (!done) {
        state.pending = true;
        return null;
      }
      f = fields.get(key);
      if (!f) return null;
    }
    if (!f.box) return null;
    const t0 = performance.now();
    const e = atlas.add(key, f.w, f.h, f.data, f.w, f.h);
    state.ms += performance.now() - t0;
    if (!e) return null;
    if (mtsdfBoxes.size > 20000) {
      mtsdfBoxes.clear();
      gen++;
    }
    mtsdfBoxes.set(key, f.box);
    return { e, box: f.box };
  }

  /**
   * A glyph's stamp at a level (ADR-0017), with its margin in ems: its outline drawn white on black
   * and turned into a distance field, keyed by font, glyph and level and shared by every text. While
   * it's made, any level of it in the atlas stands in (nearest first), else a field kept at a level
   * below is copied in, else the smallest level is made at once (a few hundred pixels).
   * @param {import("./shaper.js").Font} f
   * @param {number} gid
   * @param {number} level
   * @param {number} reach The field's reach each side of the edge, in ems (see `reachOf`).
   * @returns {{e: import("./atlas.js").Stamp, box: number[], reachPx: number, mtsdf: boolean} | null}
   *   `box`: the stamp's edges in ems, y up (left, bottom, right, top); `reachPx`: its distance's
   *   reach in texels.
   */
  function glyphStamp(f, gid, level, reach) {
    const b = /** @type {number[]} */ (shaper.box(f, gid));
    // Big glyphs: an MTSDF at 128 px per em, sharp at any size above (ADR-0018).
    if (level >= MTSDF_LEVEL) {
      const m = stampMtsdf(`m|${f.key}|${gid}|${reach}`, shaper.outline(f, gid), reach, false);
      if (m) return { e: m.e, box: m.box, reachPx: MTSDF_LEVEL * reach, mtsdf: true };
      if (preparing) return null;
    }
    const r = reach === REACH[0] ? "" : `|r${reach}`;
    /** @param {number} lv */
    const keyAt = (lv) => `g|${f.key}|${gid}|${lv}${r}`;
    /** @param {number} lv */
    const padOf = (lv) => Math.ceil(lv * reach) + 1;
    /** @param {number} lv @param {boolean} now */
    const at = (lv, now) => {
      const pad = padOf(lv);
      const k = lv / f.upem;
      const e = stamp(
        keyAt(lv),
        (b[2] - b[0]) * lv + 2 * pad,
        (b[3] - b[1]) * lv + 2 * pad,
        (c) => {
          const path = shaper.path(f, gid);
          if (!path) return;
          c.translate(pad - b[0] * lv, pad + b[3] * lv);
          c.scale(k, -k);
          c.fill(path);
        },
        lv * reach,
        now,
      );
      return e ? { e, box: boxOf(lv), reachPx: lv * reach, mtsdf: false } : null;
    };
    /** @param {number} lv */
    const boxOf = (lv) => {
      const pE = padOf(lv) / lv;
      return [b[0] - pE, b[1] - pE, b[2] + pE, b[3] + pE];
    };
    const own = level >= MTSDF_LEVEL ? null : at(level, false);
    if (own || preparing) return own;
    // From here on something stands in: what it is depends on what else is in the atlas.
    if (noting) noting.plain = false;
    const near = LEVELS.filter((l) => l !== level).sort(
      (p, q) => Math.abs(Math.log2(p / level)) - Math.abs(Math.log2(q / level)) || p - q,
    );
    for (const lv of near) {
      const hit = atlas.get(keyAt(lv));
      if (hit) return { e: hit, box: boxOf(lv), reachPx: lv * reach, mtsdf: false };
    }
    for (const lv of near) if (lv < level && fields.has(keyAt(lv))) return at(lv, true);
    return at(LEVELS[0], true);
  }

  /** Before each frame: a new budget; after fonts change, an empty atlas. */
  function frame() {
    if (state.reset) {
      state.reset = false;
      gen++;
      atlas.clear();
      state.last.clear();
      state.noRoom.clear();
      mtsdfBoxes.clear();
    }
    atlas.frame();
    state.budget = BUDGET;
    state.pending = false;
    state.bars = 0;
    state.softer = 0;
    state.glyphs = 0;
    state.mtsdf = 0;
    state.ms = 0;
  }

  /**
   * Fonts changed (one finished loading): type measures and draws again, from the next frame.
   * Fonts the page loads itself, a stylesheet or FontFace, are noticed as they finish loading.
   */
  function fontsChanged() {
    layouts.clear();
    version++;
    state.reset = true;
    fields.clear();
    if (placedNow) for (const a of placedNow()) prepare(a);
  }

  // Making fields ahead: the small levels of every text placed, in slices between frames.
  /** @type {any[]} */
  const ahead = [];
  /** @type {(() => void)[]} */
  const whenAhead = [];
  let pumping = false;
  /** @type {(() => any[]) | null} What's placed, for making fields again when fonts change. */
  let placedNow = null;
  const T0 = { s: 1, angle: 0, cos: 1, sin: 0, tx: 0, ty: 0 };
  const noEmit = /** @type {any} */ ({ style: null, item() {}, push() {} });
  const onePart = () => [{ ink: {} }];
  /** @param {any[]} items @param {any[]} out */
  const textsIn = (items, out) => {
    for (const o of items) {
      if (o.type === "text") out.push(o);
      if (o.items) textsIn(o.items, out);
    }
    return out;
  };
  /**
   * Makes the small levels' fields of an artwork's type ahead of time, a slice at a time.
   * @param {any} artwork Parsed artwork.
   */
  function prepare(artwork) {
    ahead.push(...textsIn(artwork.items ?? [], []));
    if (!pumping) {
      pumping = true;
      fontsReady.then(() => setTimeout(pump, 0));
    }
  }
  function pump() {
    const t0 = performance.now();
    // Setting type ahead counts bars that no frame drew: the last frame's count is kept.
    const bars = state.bars;
    preparing = true;
    try {
      while (ahead.length && performance.now() - t0 < AHEAD_MS) {
        const o = ahead.shift();
        const size = Math.max(o.size ?? DEFAULTS.size, 1e-6);
        for (const lv of AHEAD) {
          const env = {
            inkOf: onePart,
            swatchInk: onePart,
            devicePx: lv / size,
            visible: () => [0, 0, 1e9, 1e9],
            styleOf: () => null,
          };
          emitText(o, T0, noEmit, /** @type {any} */ (env));
        }
      }
    } finally {
      preparing = false;
      state.bars = bars;
    }
    if (ahead.length) setTimeout(pump, 0);
    else {
      pumping = false;
      for (const w of whenAhead.splice(0)) w();
    }
  }
  const onFonts = () => fontsChanged();
  document.fonts?.addEventListener?.("loadingdone", onFonts);

  /**
   * Emits a text object's instances (scene.js calls it with the object's transform).
   * @param {any} o
   * @param {import("./scene.js").Xf} t
   * @param {import("./scene.js").Emit} emit
   * @param {{inkOf: (o: any) => {ink: any}[], devicePx: number, visible: (cx: number, cy: number, hw: number, hh: number, angle: number) => null | number[], covered?: (pts: number[]) => boolean, swatchInk: (id: string) => {ink: any}[], styleOf: (part: any, box: number[], angle: number) => any}} env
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
    const move = Math.max(Math.abs(o.overlap ?? 0), o.holdback ?? 0);
    const m = st.size * 0.3 + (outline ? outline.width : 0) + move;
    // How far the edge moves (a paper gap, overlap or holdback), in ems, and the field's reach for it.
    const moveEm = move / (st.size * Math.min(st.sx, st.sy));
    const reach = reachOf(moveEm);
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
    const vis = env.visible(rcx, rcy, rhw, rhh, angle);
    if (!vis) return;
    const dev = env.devicePx * s; // device px per artwork unit
    const fillParts = outline?.only ? [] : env.inkOf(o);
    const outlineParts = outline ? (outline.swatch ? env.swatchInk(outline.swatch) : env.inkOf(o)) : [];
    if (outline?.swatch) for (const part of outlineParts) part.ink = { ...part.ink, holdback: 0 };
    // Each part's fill (a pattern, or a gradient's ramp) across the text box, as on a shape.
    /** @param {any} part */
    const styleOf = (part) =>
      env.styleOf?.(part, [cx, cy, hw, hh], angle) ?? solidStyle([cx, cy, hw, hh], angle);
    // Too small to read: gray bars, by size on screen alone.
    if (st.size * dev < redactedBelow) {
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
    // Glyph stamps (ADR-0017): the lines shaped into glyphs, each stamped once per font, glyph and
    // level and shared by every text. A word off the canvas, or under a later placement's paper,
    // isn't set. An outline is drawn from the same stamps (a band of their field).
    const gf = glyphFont(st, lines.map((l) => l.text).join("\n"));
    if (gf) {
      const devEm = st.size * dev;
      // Small glyphs at the smallest level at least twice their size on screen (at 8 px per em a dot
      // or a hairline is a texel, and it breaks up); from 64 px per em, MTSDF at 128 (ADR-0018).
      const level = Math.min(MTSDF_LEVEL, LEVELS.find((lv) => lv >= 2 * devEm) ?? MTSDF_LEVEL);
      const gc = Math.cos(angle);
      const gs = Math.sin(angle);
      /** @param {number} px @param {number} py */
      const gat = (px, py) => {
        const dx = x0 + px * s - cx;
        const dy = y0 + py * s - cy;
        return [cx + gc * dx - gs * dy, cy + gs * dx + gc * dy];
      };
      const ux = st.size * st.sx;
      const uy = st.size * st.sy;
      // Whether ink of the box (artwork units, from the box's top-left) shows: on the canvas and not
      // under a later placement's paper. Grown by how far the type's edge moves (a paper gap reaches
      // past the letters) and its antialiasing.
      // An outline is the band within half its width of the letters' edge, from the same stamps.
      const halfW = outline ? outline.width / 2 : 0;
      // The browser's synthesized bold (a bold style with only lighter faces) moves the edge out too.
      const boldEm = gf.bold ? boldOf(st.size) : 0;
      const gReach = reachOf(moveEm + halfW / (st.size * Math.min(st.sx, st.sy)) + boldEm);
      const grow = move + halfW + st.size / 16 + boldEm * st.size;
      /** @param {number} bx0 @param {number} by0 @param {number} bx1 @param {number} by1 */
      const shows = (bx0, by0, bx1, by1) => {
        const [x0g, y0g, x1g, y1g] = [bx0 - grow, by0 - grow, bx1 + grow, by1 + grow];
        const [mx, my] = gat((x0g + x1g) / 2, (y0g + y1g) / 2);
        return (
          env.visible(mx, my, ((x1g - x0g) / 2) * s, ((y1g - y0g) / 2) * s, angle) &&
          !env.covered?.([...gat(x0g, y0g), ...gat(x1g, y0g), ...gat(x1g, y1g), ...gat(x0g, y1g)])
        );
      };
      /** @type {{x: number, y: number, w: number, h: number, e: import("./atlas.js").Stamp, reachPx: number}[]} */
      const quads = [];
      for (const l of lines) {
        let pen = l.x;
        /** @type {{gid: number, px: number, py: number, b: number[]}[]} */
        let word = [];
        const flush = () => {
          if (!word.length) return;
          let [wx0, wy0, wx1, wy1] = [Infinity, Infinity, -Infinity, -Infinity];
          for (const g of word) {
            wx0 = Math.min(wx0, g.px + g.b[0] * ux);
            wx1 = Math.max(wx1, g.px + g.b[2] * ux);
            wy0 = Math.min(wy0, g.py - g.b[3] * uy);
            wy1 = Math.max(wy1, g.py - g.b[1] * uy);
          }
          const set = word;
          word = [];
          if (!shows(wx0, wy0, wx1, wy1)) return;
          // Up close a word is bigger than the screen: each glyph is checked too.
          for (const g of set) {
            if (
              set.length > 1 &&
              !shows(g.px + g.b[0] * ux, g.py - g.b[3] * uy, g.px + g.b[2] * ux, g.py - g.b[1] * uy)
            )
              continue;
            const got = glyphStamp(gf, g.gid, level, gReach);
            if (!got) continue;
            const { e, box: bx, reachPx, mtsdf } = got;
            if (noting) noting.stamps.push(e);
            quads.push({
              x: g.px + bx[0] * ux,
              y: g.py - bx[3] * uy,
              w: (bx[2] - bx[0]) * ux,
              h: (bx[3] - bx[1]) * uy,
              e,
              // An MTSDF's reach goes to the shader negative (its edge is a median, cut hard).
              reachPx: mtsdf ? -reachPx : reachPx,
            });
            if (mtsdf) state.mtsdf++;
          }
        };
        for (const g of shaper.shape(gf, l.text)) {
          const b = shaper.box(gf, g.gid);
          if (!b) flush();
          else word.push({ gid: g.gid, px: pen + g.dx * ux, py: l.y - g.dy * uy, b });
          pen += g.ax * ux + st.tracking;
        }
        flush();
      }
      if (preparing || !quads.length) return;
      state.glyphs += quads.length;
      for (const [parts, band] of /** @type {[typeof fillParts, number][]} */ ([
        // Slot 6: an outline's half width, or (negative) how far a synthesized bold moves the edge.
        [fillParts, -boldEm * st.size * s],
        [outlineParts, halfW * s],
      ]))
        for (const part of parts) {
          emit.style = styleOf(part);
          emit.item(part.ink, box, () => {
            for (const q of quads)
              emit.push(
                KIND.glyph,
                x0 + q.x * s,
                y0 + q.y * s,
                q.w * s,
                q.h * s,
                q.reachPx / A,
                band,
                1,
                q.e.u0,
                q.e.v0,
                q.e.u1,
                q.e.v1,
              );
          });
        }
      return;
    }
    // Whole lines stamped: what they get depends on more than the atlas (what stood in last).
    if (noting) noting.plain = false;
    // The lines' area, not the whole box: a word in a big box would otherwise take the box's worth
    // of atlas. Stamped at the level at or below its size on screen (bigger than the top level,
    // enlarged), so the stamps on a screen take no more pixels than the screen; a text bigger than
    // WHOLE at its level is stamped in tiles, and only the tiles on screen are made.
    const [qx0, qy0, qx1, qy1] = area;
    /** Device px per artwork unit at `lv` px per em. @param {number} lv */
    const scaleFor = (lv) => lv / st.size;
    const devEm = st.size * dev;
    // Tiny type at the smallest level at or above its size on screen (below it, at 8 or 16 px per em,
    // its dots and hairlines break up; glyphs, shared and small, take twice that); from 32 device px
    // per em, the level at or below it, so a screen's lines fit the atlas.
    const level =
      devEm < 32
        ? (LEVELS.find((lv) => lv >= devEm) ?? LEVELS[LEVELS.length - 1])
        : (LEVELS.filter((lv) => lv <= devEm).pop() ?? LEVELS[0]);
    // A stamp's key is what it shows, in ems: each line's text and where it sits in the stamp. The
    // same type at another size, in a box of another size or padding, or moved, turned or zoomed
    // within a step shares it.
    /** @param {number} v */
    const ems = (v) => Math.round((v / st.size) * 1e4) / 1e4;
    const linesKey = lines.map((l) => `${ems(l.x - qx0)},${ems(l.y - qy0)},${l.text}`).join("\n");
    const look = `${fontCSS(st, 100)}|${ems(st.tracking)}|${st.sx}|${st.sy}|${ems(qx1 - qx0)},${ems(qy1 - qy0)}`;
    /**
     * @typedef {{r: number[], pad: number, tile: string | null}} Piece A part of the area to stamp
     *   (artwork units), with a margin of `pad` device px so a tile's field sees the letters just past
     *   its edge.
     * @typedef {{e: import("./atlas.js").Stamp, r: number[], pad: number, sc: number}} Got
     */
    const whole = /** @type {Piece} */ ({ r: area, pad: 0, tile: null });
    // Within a small atlas, tiles a quarter of it and wholes at most half.
    const tileSize = Math.min(TILE, A / 4);
    const wholeSize = Math.min(WHOLE, A / 2);
    /** @param {number} lv */
    const tiled = (lv) => Math.max(qx1 - qx0, qy1 - qy0) * scaleFor(lv) > wholeSize;
    /**
     * The piece at level `lv` that holds the point (x, y).
     * @param {number} lv @param {number} x @param {number} y @returns {Piece}
     */
    const pieceAt = (lv, x, y) => {
      if (!tiled(lv)) return whole;
      const T = tileSize / scaleFor(lv);
      const i = Math.max(0, Math.floor((x - qx0) / T));
      const j = Math.max(0, Math.floor((y - qy0) / T));
      const r = [
        qx0 + i * T,
        qy0 + j * T,
        Math.min(qx1, qx0 + (i + 1) * T),
        Math.min(qy1, qy0 + (j + 1) * T),
      ];
      // Wide enough for the field to see letters as far past the edge as the type's edge moves.
      return { r, pad: Math.max(TILE_PAD, Math.ceil(lv * moveEm) + 2), tile: `${i},${j}` };
    };
    /** @param {boolean} stroke @param {number} lv @param {Piece} pc */
    const keyOf = (stroke, lv, pc) =>
      `${reach === REACH[0] ? "" : `r${reach}|`}${look}|${ems(stroke ? (outline?.width ?? 0) : 0)}|${lv}|${linesKey}${pc.tile ? `|tile ${pc.tile}` : ""}`;
    /** @param {boolean} stroke @param {number} sc @param {Piece} pc */
    const drawAt = (stroke, sc, pc) => (/** @type {CanvasRenderingContext2D} */ c) => {
      c.translate(pc.pad, pc.pad);
      c.scale(sc, sc);
      c.translate(-pc.r[0], -pc.r[1]);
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
    /** Its level and the ones below, down to two steps. */
    const levels = LEVELS.filter((lv) => lv <= level)
      .reverse()
      .slice(0, 3);
    /**
     * The stamp for the piece `want` (at its level), or (no room in the atlas, even after distributing
     * shelves) a piece at a level below holding it, down to two: only the stamps that don't fit are
     * set softer, never all type.
     * @param {boolean} stroke
     * @param {Piece} want
     * @param {boolean} must Nothing can stand in: set it now, whatever the frame's budget.
     * @returns {Got | null}
     */
    const stampFor = (stroke, want, must) => {
      const mx = (want.r[0] + want.r[2]) / 2;
      const my = (want.r[1] + want.r[3]) / 2;
      /** @param {number} lv */
      const pcAt = (lv) => (lv === level ? want : pieceAt(lv, mx, my));
      /** @param {number} lv */
      const keyAt = (lv) => keyOf(stroke, lv, pcAt(lv));
      /** @param {number} lv @param {import("./atlas.js").Stamp | null} e @returns {Got | null} */
      const got = (lv, e) => (e ? { e, r: pcAt(lv).r, pad: pcAt(lv).pad, sc: scaleFor(lv) } : null);
      /** @param {number} lv */
      const size = (lv) => {
        const pc = pcAt(lv);
        const sc = scaleFor(lv);
        return [(pc.r[2] - pc.r[0]) * sc + 2 * pc.pad, (pc.r[3] - pc.r[1]) * sc + 2 * pc.pad];
      };
      /** @param {number} lv @param {boolean} now */
      const at = (lv, now) => {
        const [w, h] = size(lv);
        return got(lv, stamp(keyAt(lv), w, h, drawAt(stroke, scaleFor(lv), pcAt(lv)), lv * reach, now));
      };
      if (preparing) {
        at(level, false);
        return null;
      }
      const own = atlas.get(keyAt(level));
      if (own) return got(level, own);
      // The sharpest level below that's in the atlas or kept (copying a kept field makes nothing).
      const below = () => {
        for (const lv of levels.slice(1)) {
          const hit = atlas.get(keyAt(lv));
          if (hit) return got(lv, hit);
        }
        for (const lv of levels.slice(1)) {
          if (!fields.has(keyAt(lv))) continue;
          const e = at(lv, true);
          if (e) return e;
        }
        return null;
      };
      // At its level (made off the main thread), unless it had no room there already (it would
      // push others out every frame).
      if (!state.noRoom.has(keyAt(level))) {
        const [w, h] = size(level);
        // Nothing stands in, it's small and the frame's budget allows: made now. Otherwise off the
        // main thread.
        const small = w * h <= SMALL_PX && state.budget > 0 && state.ms < BUDGET_MS;
        const e = at(level, must && small);
        if (e) return e;
        if (state.pending) {
          // On its way: a level below stands in; with nothing at all to show, the smallest is made
          // now (a fraction of the pixels), never its own level.
          const b = below();
          if (b || !must) return b;
          return at(levels[levels.length - 1], true);
        }
        state.noRoom.add(keyAt(level));
      }
      // No room at its level: a level below, there already or set now.
      for (const lv of levels.slice(1)) {
        const hit = atlas.get(keyAt(lv));
        const e = hit ? got(lv, hit) : at(lv, must);
        if (e) {
          state.softer++;
          return e;
        }
        if (state.pending && !must) return null;
      }
      return null;
    };
    // The pieces to set: the whole area, or the tiles of it on screen.
    /** @type {Piece[]} */
    let pieces = [whole];
    if (tiled(level)) {
      const T = tileSize / scaleFor(level);
      const vx0 = qx0 + vis[0] / s;
      const vy0 = qy0 + vis[1] / s;
      const vx1 = qx0 + vis[2] / s;
      const vy1 = qy0 + vis[3] / s;
      pieces = [];
      for (let j = Math.floor((vy0 - qy0) / T); qy0 + j * T < Math.min(vy1, qy1); j++)
        for (let i = Math.floor((vx0 - qx0) / T); qx0 + i * T < Math.min(vx1, qx1); i++)
          pieces.push(pieceAt(level, qx0 + (i + 0.5) * T, qy0 + (j + 0.5) * T));
    }
    // Pieces a later placement covers in every drum (a card on top) aren't set.
    if (env.covered) {
      const c = Math.cos(angle);
      const sn = Math.sin(angle);
      /** @param {number} px @param {number} py */
      const at = (px, py) => {
        const dx = x0 + px * s - cx;
        const dy = y0 + py * s - cy;
        return [cx + c * dx - sn * dy, cy + sn * dx + c * dy];
      };
      pieces = pieces.filter(
        ({ r }) =>
          !env.covered?.([...at(r[0], r[1]), ...at(r[2], r[1]), ...at(r[2], r[3]), ...at(r[0], r[3])]),
      );
      if (!pieces.length) return;
    }
    // The text at any resolution: what to show while a new stamp waits.
    /** @param {boolean} stroke */
    const idFor = (stroke) => `${look}|${ems(stroke ? (outline?.width ?? 0) : 0)}|${linesKey}`;
    /** @param {Got} g @param {number[]} r */
    const holds = (g, r) =>
      g.r[0] <= r[0] + 1e-6 && g.r[1] <= r[1] + 1e-6 && g.r[2] >= r[2] - 1e-6 && g.r[3] >= r[3] - 1e-6;
    /** @param {{ink: any}[]} parts @param {boolean} stroke */
    const emitParts = (parts, stroke) => {
      if (!parts.length) return;
      const id = idFor(stroke);
      /** @type {{pc: Piece, g: Got | null}[]} */
      const set = [];
      let barred = false;
      for (const pc of pieces) {
        const pid = pc.tile ? `${id}|${level}|${pc.tile}` : id;
        // The last stamp of this piece (or of the whole text), at whatever size, stands in while a
        // new one waits.
        /** @type {Got | null} */
        let standIn = null;
        for (const k of pc.tile ? [pid, id] : [id]) {
          const last = state.last.get(k);
          if (last && atlas.live(last.e) && holds(last, pc.r)) {
            standIn = last;
            break;
          }
        }
        let g = stampFor(stroke, pc, !standIn);
        if (g) {
          if (state.last.size > 5000) state.last.clear();
          state.last.set(pid, g);
        } else if (standIn) {
          atlas.touch(standIn.e);
          g = standIn;
        } else barred = true;
        set.push({ pc, g });
      }
      if (barred) state.bars++;
      for (const part of parts) {
        emit.style = styleOf(part);
        emit.item(part.ink, box, () => {
          for (const { pc, g } of set) {
            const [r0, r1, r2, r3] = pc.r;
            if (!g) {
              // Gray bars where the lines are, within this piece.
              for (const l of lines) {
                if (!(l.width > 0)) continue;
                const bx0 = Math.max(r0, l.x);
                const bx1 = Math.min(r2, l.x + l.width);
                const by0 = Math.max(r1, l.y - 0.45 * st.size);
                const by1 = Math.min(r3, l.y + 0.05 * st.size);
                if (bx1 > bx0 && by1 > by0)
                  emit.push(
                    KIND.rect,
                    x0 + bx0 * s,
                    y0 + by0 * s,
                    (bx1 - bx0) * s,
                    (by1 - by0) * s,
                    0,
                    0,
                    0.35,
                  );
              }
              continue;
            }
            // The piece's part of its stamp (a stand-in may hold more than the piece).
            const { e, r, pad, sc } = g;
            const u = (/** @type {number} */ x) => e.u0 + (pad + (x - r[0]) * sc) / A;
            const v = (/** @type {number} */ y) => e.v0 + (pad + (y - r[1]) * sc) / A;
            emit.push(
              KIND.glyph,
              x0 + r0 * s,
              y0 + r1 * s,
              (r2 - r0) * s,
              (r3 - r1) * s,
              (sc * st.size * reach) / A,
              0,
              1,
              u(r0),
              v(r1),
              u(r2),
              v(r3),
            );
          }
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
    prepare,
    /**
     * Tells the typesetter what's placed, so fields are made again when fonts change.
     * @param {() => any[]} fn
     */
    watch(fn) {
      placedNow = fn;
    },
    /** Resolves once the fields made ahead are all made. */
    ahead() {
      return pumping ? new Promise((r) => whenAhead.push(() => r(undefined))) : Promise.resolve();
    },
    fontsReady,
    get version() {
      return version;
    },
    /** Bumped when stamps handed out earlier may no longer be what a text would be given. */
    get gen() {
      return gen;
    },
    /**
     * For keeping a placement's rows between frames (scene.js): what its type was given while it was
     * set, kept only when every stamp was its own and there already (nothing made, nothing waiting,
     * nothing standing in), so setting it again would give the same; and that again, later.
     */
    noting: {
      /** Starts noting; give what's returned to end(). */
      start() {
        noting = {
          stamps: [],
          plain: true,
          budget: state.budget,
          softer: state.softer,
          bars: state.bars,
          asked: atlas.stats.asked,
          glyphs: state.glyphs,
          mtsdf: state.mtsdf,
        };
        return noting;
      },
      /**
       * Ends noting: what to keep with the rows, or null when they can't be kept.
       * @param {NonNullable<typeof noting>} m
       */
      end(m) {
        noting = null;
        const same =
          m.plain &&
          !preparing &&
          !state.pending &&
          !state.reset &&
          state.budget === m.budget &&
          state.softer === m.softer &&
          state.bars === m.bars &&
          atlas.stats.asked === m.asked;
        if (!same) return null;
        return {
          stamps: [...new Set(m.stamps)],
          glyphs: state.glyphs - m.glyphs,
          mtsdf: state.mtsdf - m.mtsdf,
        };
      },
      /**
       * Whether rows kept with `k` still hold: every stamp still in the atlas. If so they're marked
       * used this frame, as setting the type again would, and counted.
       * @param {{stamps: import("./atlas.js").Stamp[], glyphs: number, mtsdf: number}} k
       */
      again(k) {
        for (const e of k.stamps) if (!atlas.live(e)) return false;
        for (const e of k.stamps) atlas.touch(e);
        state.glyphs += k.glyphs;
        state.mtsdf += k.mtsdf;
        return true;
      },
    },
    /** Type waiting for its stamp: draw again. */
    get pending() {
      return state.pending;
    },
    /**
     * Readouts for measuring and tests, not settings (not documented, may change): `bars`, texts
     * drawn as gray bars in the last frame for want of a stamp; `softer`, stamps set a level smaller
     * in the last frame for want of room; `glyphs`, glyphs set in the last frame, `mtsdf` of them from
     * MTSDF stamps (ADR-0018); `distributed`, shelves of the atlas handed back for reuse
     * so far; `fields`, distance fields made on the main thread, off it, and bytes kept.
     */
    get stats() {
      return {
        bars: state.bars,
        softer: state.softer,
        glyphs: state.glyphs,
        mtsdf: state.mtsdf,
        distributed: atlas.stats.distributed,
        fields: { made: fields.stats.made, madeOff: fields.stats.madeOff, kept: fields.bytes },
      };
    },
    atlas: atlas.img,
    fontsChanged,
    /** Stops listening for fonts. */
    remove() {
      document.fonts?.removeEventListener?.("loadingdone", onFonts);
      fields.remove();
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
