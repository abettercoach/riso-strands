// Turns placed artwork into instances: one row of floats per shape, in drawing coordinates (the
// coordinates a sketch draws in, before the press's view), plus the ink each run of instances
// prints with. Drawing order is the order of the placements, then of each artwork's tree.

import { createCoverage } from "./coverage.js";
import { DEFAULTS, PATTERNS } from "./schema.js";

/** Numbers per instance (12 groups of 3; each number packed into one 8-bit texel, pack.js). */
export const TEXELS = 12;
export const STRIDE = TEXELS * 3;

/** Numbers per mask shape (5 groups of 3). */
export const MASK_TEXELS = 5;
export const MASK_FLOATS = MASK_TEXELS * 3;

/** Shape kinds the shader draws. */
export const KIND = { rect: 0, ellipse: 1, segment: 2, triangle: 3, glyph: 4, rectLine: 5, ellipseLine: 6 };
/** Fill codes: 0 solid, 1 linear, 2 radial, 3+ patterns in PATTERNS order. */
export const FILL = { solid: 0, linear: 1, radial: 2 };

const D2R = Math.PI / 180;
export const NO_CLIP = 1e9;

/** Inches per unit, to convert between the artwork's units and the press's. */
const INCHES = { px: 1 / 96, mm: 1 / 25.4, in: 1 };

/**
 * @typedef {object} Ink
 * @property {number[]} amounts Per drum, 0–1. All zero: paper.
 * @property {"cover" | "add" | "invert"} mode
 * @property {boolean} knockout
 * @property {number} overlap Drawing px.
 * @property {number} holdback Drawing px.
 * @property {boolean} pinned
 */

/**
 * @typedef {object} Item
 * @property {Ink} ink
 * @property {string} key Same key, same ink: may share a batch.
 * @property {number} start First instance.
 * @property {number} count
 * @property {[number, number, number, number]} box On the canvas, CSS px: x0, y0, x1, y1.
 * @property {number} placement The placement it is in, by its place in the list.
 * @property {WebGLTexture} [image] A placed picture's separation: its instances read their tone
 *   from it. (Absent on everything else.)
 * @property {1 | 2} [packed] Its separation holds several inks, in this many textures.
 * @property {WebGLTexture} [image1] The second, for inks 4 and 5.
 */

/**
 * A 2D placement transform: uniform scale, rotation, translation. Point q maps to
 * (tx, ty) + R(angle) · (q · s).
 * @typedef {{s: number, angle: number, cos: number, sin: number, tx: number, ty: number}} Xf
 */

/** @param {number} s @param {number} angle radians @param {number} tx @param {number} ty @returns {Xf} */
export function xf(s, angle, tx, ty) {
  return { s, angle, cos: Math.cos(angle), sin: Math.sin(angle), tx, ty };
}
/** @param {Xf} t @param {number} x @param {number} y @returns {[number, number]} */
export function apply(t, x, y) {
  const X = x * t.s;
  const Y = y * t.s;
  return [t.tx + t.cos * X - t.sin * Y, t.ty + t.sin * X + t.cos * Y];
}
/** t ∘ (translate(x, y) · rotate(a about (cx, cy))) for a child frame. @param {Xf} t */
function child(
  t,
  /** @type {number} */ x,
  /** @type {number} */ y,
  /** @type {number} */ a,
  /** @type {number} */ cx,
  /** @type {number} */ cy,
) {
  // q (child) → x + c + R(a)(q − c) in the parent.
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const ox = x + cx - (ca * cx - sa * cy);
  const oy = y + cy - (sa * cx + ca * cy);
  const [tx, ty] = apply(t, ox, oy);
  return xf(t.s, t.angle + a, tx, ty);
}

/**
 * @typedef {object} Placement
 * @property {any} artwork Parsed artwork.
 * @property {number} x
 * @property {number} y
 * @property {number} scale
 * @property {number} rotate Degrees, about the root frame's center.
 * @property {boolean} pinned
 * @property {boolean} frame Print the root frame's border and clip.
 */

/**
 * A picture's separation, ready to draw (pictures.js).
 * @typedef {object} Picture
 * @property {number} id The same for the same picture and settings.
 * @property {WebGLTexture} texture
 * @property {number} width
 * @property {number} height
 * @property {number[]} [drums] Several inks: the drums it puts ink on, each its own amount...
 * @property {1 | 2} [packed] ...packed four a texture in this many textures,
 * @property {WebGLTexture} [texture1] the second for drums 4 and 5.
 * @property {string} [swatch] One ink: the swatch that gives it (a separation standing by may
 *   not be the object's).
 */

/**
 * @typedef {object} SceneContext
 * @property {number} W Canvas width, CSS px.
 * @property {number} H
 * @property {number} k CSS px per press unit at zoom 1.
 * @property {string} units The press's units.
 * @property {{x: number, y: number, zoom: number}} view In press units.
 * @property {number} drums
 * @property {number} darkest The drum that prints darkest.
 * @property {(name: string) => number} drumOf Drum index for an ink name.
 * @property {(o: any, t: Xf, emit: Emit, env: any) => void} [text] Emits a text object's pieces.
 * @property {number} drumDensity
 * @property {Keep | null} [keep] What placements emitted in earlier frames, to use again.
 * @property {{start: () => any, end: (m: any) => any, again: (k: any) => boolean}} [noting] The
 *   typesetter's notes of what a placement's type was given (text.js).
 * @property {(o: any, placement: any) => Picture | null} [picture]
 *   An image object's separation, once it's ready (pictures.js); without it, or until then, an
 *   image prints nothing.
 */

/**
 * What placements emitted, kept between frames. Whoever holds it empties it when anything all
 * placements depend on changes (the canvas, the view, the press's units and drums, fonts and the
 * atlas); what a single placement depends on is checked here: its own `rev`, what the coverage
 * map answered it, its stamps in the atlas.
 * @typedef {object} Keep
 * @property {WeakMap<object, Kept>} of By placement.
 *
 * @typedef {object} Kept
 * @property {number} rev The placement's `rev` when this was made.
 * @property {number[][]} covers Its papers for the coverage map (canvas px).
 * @property {Float32Array | null} rows Its instances; null when they can't be kept (type not settled).
 * @property {number} count
 * @property {(Item & {rel: number})[]} items `rel`: an item's start within the rows.
 * @property {number[]} masks Its mask rows.
 * @property {number} maskBase The index its first mask row had: its rows point at masks from there.
 * @property {Int32Array} asked What it asked the coverage map: c0, c1, r0, r1, answer.
 * @property {any} type What the typesetter noted.
 */

/**
 * @typedef {object} Emit
 * @property {(ink: Ink, box: number[], fn: () => void) => void} item
 * @property {(...v: number[]) => void} push
 * @property {any} style
 * @property {any} clip
 * @property {any} mask
 */

/**
 * A placement's artwork → drawing transform, and drawing → canvas (CSS px).
 * @param {Placement} pl
 * @param {{W: number, H: number, k: number, units: string, view: {x: number, y: number, zoom: number}}} ctx
 * @returns {{t: Xf, toCanvas: (x: number, y: number) => [number, number]}}
 */
export function placementXf(pl, ctx) {
  const art = pl.artwork;
  const pinned = pl.pinned;
  const { W, H, k, view } = ctx;
  const unitScale =
    INCHES[/** @type {keyof typeof INCHES} */ (art.units ?? "px")] /
    INCHES[/** @type {keyof typeof INCHES} */ (pinned ? "px" : ctx.units)];
  const s = unitScale * pl.scale * (pinned ? 1 : k);
  const ox = -W / 2 + pl.x * (pinned ? 1 : k);
  const oy = -H / 2 + pl.y * (pinned ? 1 : k);
  const toCanvas = pinned
    ? (/** @type {number} */ x, /** @type {number} */ y) =>
        /** @type {[number, number]} */ ([x + W / 2, y + H / 2])
    : (/** @type {number} */ x, /** @type {number} */ y) =>
        /** @type {[number, number]} */ ([
          (x + W / 2 - view.x * k) * view.zoom,
          (y + H / 2 - view.y * k) * view.zoom,
        ]);
  // Turns about the root frame's center (or the artwork's origin).
  const root = art.items.length === 1 && art.items[0].type === "frame" ? art.items[0] : null;
  const cx = root ? (root.x ?? 0) + root.w / 2 : 0;
  const cy = root ? (root.y ?? 0) + root.h / 2 : 0;
  const a = (pl.rotate ?? 0) * D2R;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  return { t: xf(s, a, ox + s * (cx - (ca * cx - sa * cy)), oy + s * (cy - (sa * cx + ca * cy))), toCanvas };
}

/**
 * Builds the instances for a list of placements.
 * @param {Placement[]} placements
 * @param {SceneContext} ctx
 */
export function buildScene(placements, ctx) {
  /** @type {Float32Array} */
  let data = new Float32Array(STRIDE * 256);
  let n = 0;
  /** @type {Item[]} */
  const items = [];
  let style = solidStyle([0, 0, 0, 0], 0);
  let clip = [0, 0, NO_CLIP, NO_CLIP, 0, 0];
  let mask = [0, 0];
  /** @type {number[]} */
  const masks = [];
  let pinned = false;
  /** The stencil of what's being emitted: −1 by kind, 0 screened, 1 cut (ADR-0016). */
  let stencil = -1;
  /** Drawing coords → canvas CSS px, for batching. @type {(x: number, y: number) => [number, number]} */
  let toCanvas = (x, y) => [x, y];
  const keep = ctx.keep ?? null;
  /** How many placements' rows were used again. */
  let kept = 0;
  /** The papers found for the placement being looked at, when it's kept. @type {number[][] | null} */
  let quads = null;
  /** What the placement being emitted asks the coverage map, when it's kept. @type {number[] | null} */
  let asked = null;

  /** @param {number[]} v */
  function push(...v) {
    if ((n + 1) * STRIDE > data.length) {
      const d = new Float32Array(data.length * 2);
      d.set(data);
      data = d;
    }
    const o = n * STRIDE;
    for (let i = 0; i < 12; i++) data[o + i] = v[i] ?? 0;
    // 12–14: rotation and its center (style), 15–26 style, 27–32 clip, 33–34 mask, 35 stencil.
    data.set(style.v, o + 12);
    data.set(clip, o + 27);
    data[o + 33] = mask[0];
    data[o + 34] = mask[1];
    data[o + 35] = stencil;
    n++;
  }

  /**
   * @param {Ink} ink
   * @param {number[]} b Drawing-coordinate box x0, y0, x1, y1 (unrotated is fine: it's padded).
   * @param {() => void} fn
   * @param {Picture} [pic] A picture: a batch of its own, by its id.
   */
  function item(ink, b, fn, pic) {
    const start = n;
    fn();
    if (n === start) return;
    // The box turned by the shape's angle (about its center), padded for overlap and edges.
    const a = style.v[0];
    const c = Math.abs(Math.cos(a));
    const sn = Math.abs(Math.sin(a));
    const hw = (b[2] - b[0]) / 2;
    const hh = (b[3] - b[1]) / 2;
    const pad = 2 + Math.abs(ink.overlap) + ink.holdback;
    const rx = c * hw + sn * hh + pad;
    const ry = sn * hw + c * hh + pad;
    const cx = (b[0] + b[2]) / 2;
    const cy = (b[1] + b[3]) / 2;
    const [x0, y0] = toCanvas(cx - rx, cy - ry);
    const [x1, y1] = toCanvas(cx + rx, cy + ry);
    const key = `${ink.amounts.join()}|${ink.mode}|${ink.knockout ? 1 : 0}|${ink.overlap}|${ink.holdback}|${ink.pinned ? 1 : 0}`;
    /** @type {Item} */
    const it = {
      ink: { ...ink, pinned },
      key: pic ? `${key}|picture ${pic.id}` : key,
      start,
      count: n - start,
      box: [x0, y0, x1, y1],
      placement: placing,
    };
    if (pic) {
      it.image = pic.texture;
      if (pic.packed) it.packed = pic.packed;
      if (pic.texture1) it.image1 = pic.texture1;
    }
    items.push(it);
  }

  /** @type {Emit} */
  const emit = {
    item,
    push,
    get style() {
      return style;
    },
    set style(s) {
      style = s;
    },
    get clip() {
      return clip;
    },
    set clip(c) {
      clip = c;
    },
    get mask() {
      return mask;
    },
    set mask(m) {
      mask = m;
    },
  };

  /**
   * The part of an unturned box (center, half size, turned by `angle`) that's on the canvas, in
   * units of the box from its top-left (divide by the scale outside), rounded out to quarter
   * screens; null if none. Returned in drawing px relative to the box's top-left.
   * @param {number} cx @param {number} cy @param {number} hw @param {number} hh @param {number} angle
   */
  function visible(cx, cy, hw, hh, angle) {
    const { W, H, k, view } = ctx;
    const z = pinned ? 1 : view.zoom;
    const vx = pinned ? -W / 2 : -W / 2 + view.x * k;
    const vy = pinned ? -H / 2 : -H / 2 + view.y * k;
    // Quarter screens, rounded up to a power of two so the answer stays put while the zoom changes
    // within an octave.
    const q = 2 ** Math.ceil(Math.log2(Math.max(W, H) / z / 4));
    const ax0 = Math.floor(vx / q) * q;
    const ay0 = Math.floor(vy / q) * q;
    const ax1 = Math.ceil((vx + W / z) / q) * q;
    const ay1 = Math.ceil((vy + H / z) / q) * q;
    // The view seen from the box's unturned frame.
    const c = Math.cos(-angle);
    const sn = Math.sin(-angle);
    const P = [
      [ax0, ay0],
      [ax1, ay0],
      [ax0, ay1],
      [ax1, ay1],
    ].map(([x, y]) => [cx + (x - cx) * c - (y - cy) * sn, cy + (x - cx) * sn + (y - cy) * c]);
    const x0 = Math.max(cx - hw, Math.min(...P.map((v) => v[0])));
    const y0 = Math.max(cy - hh, Math.min(...P.map((v) => v[1])));
    const x1 = Math.min(cx + hw, Math.max(...P.map((v) => v[0])));
    const y1 = Math.min(cy + hh, Math.max(...P.map((v) => v[1])));
    if (x1 <= x0 || y1 <= y0) return null;
    return [x0 - (cx - hw), y0 - (cy - hh), x1 - (cx - hw), y1 - (cy - hh)];
  }

  /**
   * Sets up drawing a placement: whether it's pinned, its mapping to the canvas, no clip or mask.
   * @param {Placement} pl
   * @returns {Xf} Its artwork → drawing transform.
   */
  function begin(pl) {
    pinned = pl.pinned;
    const m = placementXf(pl, ctx);
    toCanvas = m.toCanvas;
    clip = [0, 0, NO_CLIP, NO_CLIP, 0, 0];
    mask = [0, 0];
    return m.t;
  }

  // What hides type (ADR-0017): solid rects that clear every drum under them (paper, or knocked
  // out), in a coverage map of the canvas (8-px cells): per cell, the topmost placement whose paper
  // covers all of it. Type a later placement's paper hides, alone or with others, isn't set.
  const cov = createCoverage(ctx.W, ctx.H, 8);
  let papers = 0;
  /** @param {any[]} list @param {Xf} t @param {number} pi @param {Record<string, any>} swatches */
  function findCovers(list, t, pi, swatches) {
    for (const o of list) {
      if (o.type === "group" && !o.mask?.length) findCovers(o.items ?? [], t, pi, swatches);
      else if (o.type === "frame" && !(o.clip ?? DEFAULTS.clip))
        findCovers(
          o.items ?? [],
          child(t, o.x ?? 0, o.y ?? 0, (o.rotate ?? 0) * D2R, o.w / 2, o.h / 2),
          pi,
          swatches,
        );
      else if (o.type === "rect" && !o.stroke && !o.pattern && (o.mode ?? "cover") === "cover") {
        const inks = o.inks ?? swatches[o.swatch ?? ""]?.inks ?? {};
        const vs = Object.values(inks);
        if (!vs.every((v) => typeof v === "number")) continue; // a gradient fades: it may not hide
        if (!(o.knockout || vs.every((v) => !(v > 0)))) continue; // leaves some drums as they are
        // Any overlap shrinks the hole it makes; a rounded rect is two plain ones, cross-wise, so
        // only its corners are left out (as browsers' compositors do).
        const grow = -Math.max(0, o.overlap ?? 0);
        const r = Math.min(o.corner ?? 0, o.w / 2, o.h / 2);
        const [cx, cy] = apply(t, o.x + o.w / 2, o.y + o.h / 2);
        const a = t.angle + (o.rotate ?? 0) * D2R;
        const c = Math.cos(a);
        const sn = Math.sin(a);
        for (const [iw, ih] of r > 0
          ? [
              [r, 0],
              [0, r],
            ]
          : [[0, 0]]) {
          const hw = (o.w / 2 - iw + grow) * t.s;
          const hh = (o.h / 2 - ih + grow) * t.s;
          if (!(hw > 0 && hh > 0)) continue;
          const q = [];
          for (const [x, y] of [
            [-hw, -hh],
            [hw, -hh],
            [hw, hh],
            [-hw, hh],
          ])
            q.push(...toCanvas(cx + c * x - sn * y, cy + sn * x + c * y));
          // 1 px inside its edge (antialiasing).
          const inner = [];
          for (let i = 0; i < 4; i++) {
            let nx = q[2 * i];
            let ny = q[2 * i + 1];
            for (const j of [(i + 1) % 4, (i + 3) % 4]) {
              const dx = q[2 * j] - q[2 * i];
              const dy = q[2 * j + 1] - q[2 * i + 1];
              const d = Math.hypot(dx, dy) || 1;
              nx += dx / d;
              ny += dy / d;
            }
            inner.push(nx, ny);
          }
          cov.cover(pi, inner);
          quads?.push(inner);
          papers++;
        }
      }
    }
  }
  placements.forEach((pl, pi) => {
    const rev = /** @type {any} */ (pl).rev;
    if (keep && typeof rev === "number") {
      const e = keep.of.get(pl);
      if (e && e.rev === rev) {
        for (const q of e.covers) cov.cover(pi, q);
        papers += e.covers.length;
        return;
      }
      quads = [];
    }
    const t = begin(pl);
    findCovers(pl.artwork.items, t, pi, { paper: { inks: {} }, ...pl.artwork.swatches });
    if (quads)
      keep?.of.set(pl, {
        rev,
        covers: quads,
        rows: null,
        count: 0,
        items: [],
        masks: [],
        maskBase: 0,
        asked: new Int32Array(0),
        type: null,
      });
    quads = null;
  });
  let placing = 0;
  /**
   * Whether the paper of later placements hides the box around these points (drawing coords), in
   * every drum.
   * @param {number[]} pts x, y, x, y…
   */
  function covered(pts) {
    if (!papers && !asked) return false;
    const P = [];
    for (let i = 0; i < pts.length; i += 2) P.push(...toCanvas(pts[i], pts[i + 1]));
    return cov.hidden(placing, P, asked);
  }

  /**
   * Puts a placement's kept rows, items and masks in as they are, if they still hold: the coverage
   * map answers what it asked as it did, and its stamps are still in the atlas.
   * @param {Kept} e
   * @param {number} pi
   */
  function again(e, pi) {
    const rows = e.rows;
    if (!rows) return false;
    const q = e.asked;
    for (let i = 0; i < q.length; i += 5)
      if (cov.above(pi, q[i], q[i + 1], q[i + 2], q[i + 3]) !== (q[i + 4] === 1)) return false;
    if (e.type && !ctx.noting?.again(e.type)) return false;
    if ((n + e.count) * STRIDE > data.length) {
      const d = new Float32Array(Math.max(data.length * 2, (n + e.count) * STRIDE));
      d.set(data);
      data = d;
    }
    if (e.masks.length) {
      // Its rows point at its masks by where they sat among all masks: moved along if that changed.
      const base = masks.length / MASK_FLOATS;
      if (base !== e.maskBase) {
        for (let o = 0; o < rows.length; o += STRIDE) if (rows[o + 34] > 0) rows[o + 33] += base - e.maskBase;
        e.maskBase = base;
      }
      for (const v of e.masks) masks.push(v);
    }
    data.set(rows, n * STRIDE);
    for (const it of e.items) {
      it.start = n + it.rel;
      it.placement = pi;
      items.push(it);
    }
    n += e.count;
    return true;
  }

  placements.forEach((pl, pi) => {
    placing = pi;
    const e = keep?.of.get(pl) ?? null;
    if (e && again(e, pi)) {
      kept++;
      return;
    }
    const row0 = n;
    const item0 = items.length;
    const mask0 = masks.length;
    const noted = e ? (ctx.noting?.start() ?? null) : null;
    asked = e ? [] : null;
    const t = begin(pl);
    const swatches = { paper: { inks: {} }, ...pl.artwork.swatches };
    walk(pl.artwork.items, t, { swatches, frame: pl.frame, root: true, stencil: -1 });
    if (e) {
      // Kept only if its type is settled: every stamp its own, in the atlas already.
      const type = ctx.noting ? ctx.noting.end(noted) : {};
      e.rows = type ? data.slice(row0 * STRIDE, n * STRIDE) : null;
      if (type) {
        e.count = n - row0;
        e.items = /** @type {Kept["items"]} */ (items.slice(item0));
        for (const it of e.items) it.rel = it.start - row0;
        e.masks = masks.slice(mask0);
        e.maskBase = mask0 / MASK_FLOATS;
        e.asked = Int32Array.from(/** @type {number[]} */ (asked));
        e.type = ctx.noting ? type : null;
      }
    }
    asked = null;
  });

  /**
   * @param {any[]} list
   * @param {Xf} t
   * @param {{swatches: Record<string, any>, frame: boolean, root: boolean, stencil: number}} env
   */
  function walk(list, t, env) {
    for (const o of list) {
      // An object's stencil, or its group's or frame's.
      const own = o.stencil === "cut" ? 1 : o.stencil === "screened" ? 0 : env.stencil;
      stencil = own;
      const oenv = { ...env, stencil: own };
      if (o.type === "group") {
        const before = mask;
        if (o.mask?.length) {
          // The group's mask shapes clip its items to their union (a nested group's replace them).
          mask = [masks.length / MASK_FLOATS, o.mask.length];
          for (const m of o.mask) maskShape(m, t);
        }
        walk(o.items ?? [], t, { ...oenv, root: false });
        mask = before;
      } else if (o.type === "frame") {
        frame(o, t, oenv);
      } else if (o.type === "text") {
        ctx.text?.(o, t, emit, {
          inkOf: (/** @type {any} */ obj) => inkOf(obj, env.swatches, t),
          swatchInk: (/** @type {string} */ id) =>
            inkOf({ ...o, inks: undefined, swatch: id }, env.swatches, t),
          devicePx: (pinned ? 1 : ctx.view.zoom) * ctx.drumDensity,
          visible,
          covered,
          // A part's fill (pattern or gradient) across the text box, as for shapes.
          styleOf: (/** @type {any} */ part, /** @type {number[]} */ box, /** @type {number} */ angle) =>
            styleFor(o, part, box, angle, t.s),
        });
      } else if (o.type in { rect: 1, ellipse: 1, triangle: 1, line: 1 }) {
        shape(o, t, oenv);
      } else if (o.type === "image") {
        picture(o, t, oenv);
      }
    }
  }

  /**
   * A placed picture: a rect (with its corner) whose tone is its separation, at texture
   * coordinates (8–11) set by `fit`: "cover" crops about the centre, "contain" shrinks the box to
   * the picture's shape (nothing is drawn outside the picture), "stretch" fills the box. It prints
   * in the ink of its separation's swatch. Nothing until its separation is ready.
   * @param {any} o @param {Xf} t @param {{swatches: Record<string, any>}} env
   */
  function picture(o, t, env) {
    const pic = ctx.picture?.(o, placements[placing]);
    if (!pic || !(o.w > 0 && o.h > 0)) return;
    const [cx, cy] = apply(t, o.x + o.w / 2, o.y + o.h / 2);
    let hw = (o.w / 2) * t.s;
    let hh = (o.h / 2) * t.s;
    const angle = t.angle + (o.rotate ?? 0) * D2R;
    const fit = o.fit ?? DEFAULTS.fit;
    const box = o.w / o.h;
    const aspect = pic.width / pic.height;
    let uv = [0, 0, 1, 1];
    if (fit === "cover") {
      if (aspect > box) uv = [(1 - box / aspect) / 2, 0, (1 + box / aspect) / 2, 1];
      else uv = [0, (1 - aspect / box) / 2, 1, (1 + aspect / box) / 2];
    } else if (fit === "contain") {
      if (aspect > box) hh = hw / aspect;
      else hw = hh * aspect;
    }
    const b = [cx - hw, cy - hh, cx + hw, cy + hh];
    // Its ink: the separation's swatch, with the object's mode, knockout and overlap; separated
    // into several inks, each drum it touches at 1, its amount from the separation.
    const parts = pic.drums
      ? inkOf(
          { ...o, inks: Object.fromEntries(pic.drums.map((d) => [d, 1])), swatch: undefined },
          env.swatches,
          t,
        )
      : inkOf({ ...o, inks: undefined, swatch: pic.swatch }, env.swatches, t);
    for (const part of parts) {
      style = solidStyle([cx, cy, hw, hh], angle);
      item(
        part.ink,
        b,
        () => push(KIND.rect, b[0], b[1], 2 * hw, 2 * hh, (o.corner ?? 0) * t.s, 0, 1, ...uv),
        pic,
      );
    }
  }

  /** @param {any} o @param {Xf} t @param {{swatches: Record<string, any>, frame: boolean, root: boolean, stencil: number}} env */
  function frame(o, t, env) {
    const fx = o.x ?? 0;
    const fy = o.y ?? 0;
    const a = (o.rotate ?? 0) * D2R;
    const inner = child(t, fx, fy, a, o.w / 2, o.h / 2);
    const show = !(env.root && env.frame === false);
    const before = clip;
    if (show && (o.clip ?? DEFAULTS.clip)) {
      const [ccx, ccy] = apply(inner, o.w / 2, o.h / 2);
      clip = [ccx, ccy, (o.w / 2) * t.s, (o.h / 2) * t.s, inner.angle, (o.corner ?? 0) * t.s];
    }
    walk(o.items ?? [], inner, { ...env, root: false });
    clip = before;
    // The border prints after everything inside it, with the frame's stencil.
    stencil = env.stencil;
    if (show && o.border && o.border.width > 0) {
      const ink = inkOf({ swatch: o.border.swatch }, env.swatches, t);
      const [ccx, ccy] = apply(inner, o.w / 2, o.h / 2);
      const hw = (o.w / 2) * t.s;
      const hh = (o.h / 2) * t.s;
      style = solidStyle([ccx, ccy, hw, hh], inner.angle);
      for (const part of ink) {
        item(part.ink, [ccx - hw, ccy - hh, ccx + hw, ccy + hh], () =>
          push(
            KIND.rectLine,
            ccx - hw,
            ccy - hh,
            2 * hw,
            2 * hh,
            o.border.width * t.s,
            (o.corner ?? 0) * t.s,
            1,
          ),
        );
      }
    }
  }

  /** @param {any} o @param {Xf} t @param {{swatches: Record<string, any>}} env */
  function shape(o, t, env) {
    const parts = inkOf(o, env.swatches, t);
    if (o.type === "line") {
      const pts = o.points;
      /** @type {[number, number][]} */
      const P = [];
      for (let i = 0; i < pts.length; i += 2) P.push(apply(t, pts[i], pts[i + 1]));
      const xs = P.map((q) => q[0]);
      const ys = P.map((q) => q[1]);
      const b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const r = ((o.weight ?? 1) * t.s) / 2;
      for (const part of parts) {
        style = styleFor(o, part, b, 0, t.s);
        item(part.ink, [b[0] - r, b[1] - r, b[2] + r, b[3] + r], () => {
          for (let i = 1; i < P.length; i++)
            push(KIND.segment, P[i - 1][0], P[i - 1][1], P[i][0], P[i][1], r, 0, 1);
          if (P.length === 1) push(KIND.segment, P[0][0], P[0][1], P[0][0], P[0][1], r, 0, 1);
          if (o.arrow) {
            const ends = o.arrow === "both" ? [1, 0] : o.arrow === "start" ? [0] : [1];
            for (const e of ends) {
              const [q, prev] = e ? [P[P.length - 1], P[P.length - 2]] : [P[0], P[1]];
              if (!prev) continue;
              const a = Math.atan2(q[1] - prev[1], q[0] - prev[0]);
              const L = r * 8 + 6 * t.s;
              const sp = 0.42;
              push(
                KIND.triangle,
                q[0] + Math.cos(a) * r * 1.6,
                q[1] + Math.sin(a) * r * 1.6,
                q[0] - Math.cos(a - sp) * L,
                q[1] - Math.sin(a - sp) * L,
                q[0] - Math.cos(a + sp) * L,
                q[1] - Math.sin(a + sp) * L,
                1,
              );
            }
          }
        });
      }
      return;
    }
    // Boxes: geometry around the box's center, unrotated; the shader turns it by `angle`.
    const [cx, cy] = apply(t, o.x + o.w / 2, o.y + o.h / 2);
    const hw = (o.w / 2) * t.s;
    const hh = (o.h / 2) * t.s;
    const angle = t.angle + (o.rotate ?? 0) * D2R;
    const b = [cx - hw, cy - hh, cx + hw, cy + hh];
    const st = o.stroke ? o.stroke * t.s : 0;
    for (const part of parts) {
      style = styleFor(o, part, [cx, cy, hw, hh], angle, t.s);
      item(part.ink, b, () => {
        if (o.type === "rect") {
          if (st) push(KIND.rectLine, b[0], b[1], 2 * hw, 2 * hh, st, (o.corner ?? 0) * t.s, 1);
          else push(KIND.rect, b[0], b[1], 2 * hw, 2 * hh, (o.corner ?? 0) * t.s, 0, 1);
        } else if (o.type === "ellipse") {
          if (st) push(KIND.ellipseLine, b[0], b[1], 2 * hw, 2 * hh, st, 0, 1);
          else push(KIND.ellipse, b[0], b[1], 2 * hw, 2 * hh, 0, 0, 1);
        } else {
          // Triangle: its points relative to the box, unrotated, in drawing coordinates.
          const local = o.points ?? [o.x + o.w / 2, o.y, o.x + o.w, o.y + o.h, o.x, o.y + o.h];
          const q = [];
          for (let i = 0; i < 6; i += 2)
            q.push(cx + (local[i] - o.x - o.w / 2) * t.s, cy + (local[i + 1] - o.y - o.h / 2) * t.s);
          if (!st) push(KIND.triangle, q[0], q[1], q[2], q[3], q[4], q[5], 1);
          else {
            for (const [i, j] of [
              [0, 1],
              [1, 2],
              [2, 0],
            ]) {
              push(KIND.segment, q[2 * i], q[2 * i + 1], q[2 * j], q[2 * j + 1], st / 2, 0, 1);
            }
          }
        }
      });
    }
  }

  /**
   * An object's ink, as one or more parts: one when its gradients share a kind, angle and ratio
   * (or it has none), else one per ink (the first carrying the knockout).
   * @param {any} o
   * @param {Record<string, any>} swatches
   * @param {Xf} t
   * @returns {{ink: Ink, ramp: null | {from: number, to: number, radial: boolean, angle: number}}[]}
   */
  function inkOf(o, swatches, t) {
    const src = o.inks ?? swatches[o.swatch ?? ""]?.inks ?? {};
    const amounts = new Array(ctx.drums).fill(0);
    /** @type {Map<number, any>} */
    const grads = new Map();
    for (const [key, v] of Object.entries(src)) {
      const d = /^\d+$/.test(key) ? Number(key) : ctx.drumOf(key);
      if (!(d >= 0 && d < ctx.drums)) continue;
      if (typeof v === "number") amounts[d] = v;
      else {
        // The gradient's amounts ride with the shape, so shapes with different gradients on the
        // same inks share a batch; the batch's amount is 1 (or 0 when it never inks).
        const peak = Math.max(v.from, v.to);
        amounts[d] = peak > 0 ? 1 : 0;
        if (peak > 0) grads.set(d, { from: v.from, to: v.to, radial: !!v.radial, angle: v.angle ?? 0 });
      }
    }
    const base = {
      mode: o.mode ?? "cover",
      knockout: !!o.knockout,
      overlap: (o.overlap ?? 0) * t.s,
      holdback: (o.holdback ?? 0) * t.s,
      pinned,
    };
    const g = [...grads.values()];
    const same = g.every(
      (x) => x.from === g[0].from && x.to === g[0].to && x.radial === g[0].radial && x.angle === g[0].angle,
    );
    const flat = amounts.some((v, i) => v > 0 && !grads.has(i));
    if (g.length === 0 || (same && !flat)) return [{ ink: { ...base, amounts }, ramp: g[0] ?? null }];
    // Split: each gradient ink on its own, the flat inks together.
    const parts = [];
    const flatAmounts = amounts.map((v, i) => (grads.has(i) ? 0 : v));
    if (flatAmounts.some((v) => v > 0)) parts.push({ ink: { ...base, amounts: flatAmounts }, ramp: null });
    for (const [d, r] of grads) {
      const a = new Array(ctx.drums).fill(0);
      a[d] = amounts[d];
      parts.push({ ink: { ...base, amounts: a, knockout: parts.length === 0 && base.knockout }, ramp: r });
    }
    return parts;
  }

  /**
   * The style row: rotation and center, fill (gradient or pattern), its box.
   * @param {any} o
   * @param {{ramp: any}} part
   * @param {number[]} b Center x, y and half size (or, for lines, a box x0, y0, x1, y1).
   * @param {number} angle Radians.
   * @param {number} scale Drawing px per artwork unit.
   */
  function styleFor(o, part, b, angle, scale) {
    const box =
      o.type === "line" ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) / 2, (b[3] - b[1]) / 2] : b;
    if (o.pattern) {
      const p = { ...DEFAULTS.pattern, ...o.pattern };
      const code = 3 + PATTERNS.indexOf(p.kind);
      const s = style0(box, angle);
      s.v.set(
        [code, p.strands, p.gaps, p.angle * D2R, p.spacing * scale, p.weight, p.origin[0], p.origin[1]],
        3,
      );
      return s;
    }
    const r = part.ramp;
    if (!r) return solidStyle(box, o.type === "line" ? 0 : angle);
    const s = style0(box, angle);
    s.v.set([r.radial ? FILL.radial : FILL.linear, r.from, r.to, r.angle * D2R, 0, 0, 0, 0], 3);
    return s;
  }
  /**
   * A mask shape's row: kind (0 rect, 1 ellipse, 3 triangle), center, half size, angle, corner,
   * and a triangle's points relative to the center (unturned).
   * @param {any} m @param {Xf} t
   */
  function maskShape(m, t) {
    const [cx, cy] = apply(t, m.x + m.w / 2, m.y + m.h / 2);
    const kind = m.type === "ellipse" ? 1 : m.type === "triangle" ? 3 : 0;
    const local = m.points ?? [m.x + m.w / 2, m.y, m.x + m.w, m.y + m.h, m.x, m.y + m.h];
    const q = [];
    for (let i = 0; i < 6; i += 2)
      q.push((local[i] - m.x - m.w / 2) * t.s, (local[i + 1] - m.y - m.h / 2) * t.s);
    masks.push(
      kind,
      cx,
      cy,
      (m.w / 2) * t.s,
      (m.h / 2) * t.s,
      t.angle + (m.rotate ?? 0) * D2R,
      (m.corner ?? 0) * t.s,
      ...q,
      0,
      0,
    );
  }

  return { data: data.subarray(0, n * STRIDE), count: n, items, masks: Float32Array.from(masks), kept };
}

/** @param {number[]} box center x, y, half w, half h @param {number} angle */
export function style0(box, angle) {
  // 12 angle, 13–14 center; 15 fill code, 16–17 from/to (or strands/gaps), 18 angle, 19 spacing,
  // 20 weight, 21–22 origin; 23–26 style box (center, half size).
  const v = new Float32Array(15);
  v[0] = angle;
  v[1] = box[0];
  v[2] = box[1];
  v[11] = box[0];
  v[12] = box[1];
  v[13] = box[2];
  v[14] = box[3];
  return { v };
}
/** @param {number[]} box @param {number} angle */
export function solidStyle(box, angle) {
  const s = style0(box, angle);
  s.v[4] = 1;
  s.v[5] = 1;
  return s;
}
