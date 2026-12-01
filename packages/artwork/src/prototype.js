// Converts a card in the canvas prototype's object format to artwork (docs/artwork-schema.md,
// "From the prototype's format"). Meant to run once over stored cards; the app then keeps the
// artwork.

import { SCHEMA, VERSION } from "./schema.js";

/** The prototype's fill styles that are cut patterns, by their artwork names. */
const PATTERN_NAMES = {
  lines: "lines",
  cross: "crosshatch",
  contour: "contour",
  stipple: "stipple",
  wood: "woodgrain",
  ripple: "ripple",
  rays: "rays",
  waves: "waves",
  weave: "weave",
  topo: "topographic",
  fingerprint: "fingerprint",
  brick: "brick",
  rings: "rings",
  spiral: "spiral",
};
/** Where a pattern grows from, by the prototype's compass names. */
const ORIGINS = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  w: [0, 0.5],
  c: [0.5, 0.5],
  e: [1, 0.5],
  sw: [0, 1],
  s: [0.5, 1],
  se: [1, 1],
};

/**
 * @typedef {object} PrototypeOptions
 * @property {{id: string, a: number[]}[]} swatches The deck's swatch table.
 * @property {number} [unitsPerMm] Board units per millimeter (default 96 / 25.4).
 * @property {number} [darkest] The drum that prints darkest: what "dark" swatches, frame borders
 *   and rich blacks follow (default 0).
 * @property {number} [holdback] A rich black's default holdback, mm (default 0.6).
 * @property {number} [inset] Text padding (default 16, the prototype's).
 */

/**
 * @param {any} card `{ name, frame, objects }`
 * @param {PrototypeOptions} options
 * @returns {{artwork: any, notes: {path: string, message: string}[]}}
 */
export function fromPrototype(card, options) {
  const mm = options.unitsPerMm ?? 96 / 25.4;
  const darkest = options.darkest ?? 0;
  const holdDefault = options.holdback ?? 0.6;
  const inset = options.inset ?? 16;
  /** @type {{path: string, message: string}[]} */
  const notes = [];
  const table = new Map((options.swatches ?? []).map((s) => [s.id, s.a]));
  /** @type {Record<string, {inks: Record<string, number>}>} */
  const swatches = {};

  /** @param {number[]} a */
  const inksOf = (a) => Object.fromEntries(a.flatMap((v, i) => (v > 0 ? [[String(i), v]] : [])));
  /** @param {number} level */
  const darkAmounts = (level) => {
    const a = [0, 0, 0, 0, 0, 0].slice(0, Math.max(4, darkest + 1));
    a[darkest] = level;
    return a;
  };
  /** A swatch id's amounts, as the prototype resolves it. @param {string | undefined} id @param {string} path */
  const amountsOf = (id, path) => {
    if (id === "dark" || id === "darkh") {
      notes.push({ path, message: `"${id}" follows the darkest drum; converted for drum ${darkest}` });
      return darkAmounts(id === "dark" ? 1 : 0.4);
    }
    return table.get(id ?? "") ?? table.get("2") ?? [0, 1, 0, 0];
  };
  /** Adds a deck swatch to the artwork and returns its id. @param {string} id @param {number[]} a */
  const useSwatch = (id, a) => {
    if (a.every((v) => !(v > 0))) return "paper";
    swatches[id] ??= { inks: inksOf(a) };
    return id;
  };

  /** @param {any} o @param {string} path */
  function convert(o, path) {
    const t = { rect: "rect", ellipse: "ellipse", tri: "triangle", text: "text", line: "line", pen: "line" }[
      /** @type {string} */ (o.t)
    ];
    if (!t) {
      notes.push({ path, message: `"${o.t}" isn't artwork; left out` });
      return null;
    }
    /** @type {Record<string, any>} */
    const out = { type: t };
    if (t === "line") {
      out.points = [...o.pts];
      out.weight = o.wt ?? 1;
      if (o.head) out.arrow = "end";
    } else {
      Object.assign(out, { x: o.x, y: o.y, w: o.w, h: o.h });
      if (o.rot) out.rotate = o.rot;
      if (t === "rect" && o.r) out.corner = o.r;
      if (o.st) out.stroke = o.st;
      if (t === "triangle" && o.fy) out.points = [o.x, o.y, o.x + o.w, o.y, o.x + o.w / 2, o.y + o.h];
    }
    if (o.fx || o.fy) {
      if (t !== "triangle")
        notes.push({ path, message: "mirroring (fx / fy) isn't in the schema; left out" });
    }
    if (o.noClip) notes.push({ path, message: "noClip is the app's (place it unclipped); left out" });
    if (o.name) out.name = o.name;
    if (o.lock) out.locked = true;

    // Ink: the object's own amounts, or its swatch.
    const a = o.ink ?? amountsOf(o.sw, `${path}.sw`);
    const paper = a.every((/** @type {number} */ v) => !(v > 0));
    const fill = o.fill;
    const gradient = fill && (fill.style === "linear" || fill.style === "radial");
    const pat = fill && PATTERN_NAMES[/** @type {keyof typeof PATTERN_NAMES} */ (fill.style)];
    if (gradient && !paper) {
      const g = fill.style === "radial" ? { radial: true } : { angle: fill.angle ?? 90 };
      out.inks = Object.fromEntries(
        a.flatMap((/** @type {number} */ v, /** @type {number} */ i) =>
          v > 0 ? [[String(i), { from: v * (fill.from ?? 1), to: v * (fill.to ?? 1), ...g }]] : [],
        ),
      );
    } else if (o.ink) {
      out[paper ? "swatch" : "inks"] = paper ? "paper" : inksOf(a);
    } else {
      out.swatch = useSwatch(o.sw, a);
    }
    if (pat) {
      /** @type {Record<string, any>} */
      const p = { kind: pat, angle: fill.angle ?? 45, spacing: fill.sp ?? 8, weight: fill.wt ?? 0.4 };
      p.strands = fill.from ?? 1;
      p.gaps = fill.to ?? 0;
      if (fill.at && fill.at !== "c") p.origin = ORIGINS[/** @type {keyof typeof ORIGINS} */ (fill.at)];
      out.pattern = p;
    } else if (fill && !gradient) {
      notes.push({ path: `${path}.fill`, message: `unknown fill "${fill.style}"; left out` });
    }
    if (o.mode && o.mode !== "normal") out.mode = o.mode;
    if (o.ko) out.knockout = true;
    if (o.trap) out.overlap = o.trap * mm;
    // A rich black: the darkest drum near full, over other inks.
    const rich =
      a[darkest] >= 0.8 &&
      a.some((/** @type {number} */ v, /** @type {number} */ i) => i !== darkest && v > 0);
    if (rich && t !== "line") out.holdback = (o.hold ?? holdDefault) * mm;

    if (t === "text") {
      out.text = o.text ?? "";
      if (o.font) out.font = o.font;
      out.weight = o.weight ?? (o.bold ? 700 : 500);
      if (o.italic) out.italic = true;
      out.size = o.size ?? 16;
      if (o.align && o.align !== "left") out.align = o.align;
      if (o.valign === "middle") out.verticalAlign = "middle";
      if (o.caps) out.caps = true;
      if (o.tracking) out.tracking = o.tracking;
      if (o.leading && o.leading !== 1.25) out.leading = o.leading;
      if ((o.stretchX ?? 1) !== 1 || (o.stretchY ?? 1) !== 1)
        out.stretch = [o.stretchX ?? 1, o.stretchY ?? 1];
      out.inset = inset;
      if (o.outline > 0) {
        /** @type {Record<string, any>} */
        const ol = { width: o.outline };
        if (o.outlineSw) ol.swatch = useSwatch(o.outlineSw, amountsOf(o.outlineSw, `${path}.outlineSw`));
        if (o.outlineOnly) ol.only = true;
        out.outline = ol;
      }
    }
    return out;
  }

  // Masks: in each group, rect and ellipse shapes marked as masks clip the members drawn above the
  // lowest mask to their union, and don't print.
  const objects = card.objects ?? [];
  /** @type {Map<number, any[]>} */
  const masks = new Map();
  /** @type {Map<number, number>} */
  const lowest = new Map();
  objects.forEach((/** @type {any} */ o, /** @type {number} */ i) => {
    if (!(o.mask && o.g && (o.t === "rect" || o.t === "ellipse"))) return;
    const l = masks.get(o.g) ?? [];
    if (l.length >= 64) return;
    /** @type {Record<string, any>} */
    const m = { type: o.t, x: o.x, y: o.y, w: o.w, h: o.h };
    if (o.r && o.t === "rect") m.corner = o.r;
    if (o.rot) m.rotate = o.rot;
    l.push(m);
    masks.set(o.g, l);
    if (!lowest.has(o.g)) lowest.set(o.g, i);
  });

  // Flat group ids become nested groups: each run of a group's members in drawing order is one
  // group, split where the lowest mask sits (members below it aren't clipped).
  /** @type {any[]} */
  const items = [];
  /** @type {any} */
  let run = null;
  objects.forEach((/** @type {any} */ o, /** @type {number} */ i) => {
    const path = `objects[${i}]`;
    const isMask = o.mask && o.g && masks.get(o.g)?.length && (o.t === "rect" || o.t === "ellipse");
    if (isMask) return;
    const conv = convert(o, path);
    if (!conv) return;
    if (!o.g) {
      run = null;
      items.push(conv);
      return;
    }
    const clipped = masks.has(o.g) && i > /** @type {number} */ (lowest.get(o.g));
    if (!run || run.g !== o.g || run.clipped !== clipped) {
      /** @type {Record<string, any>} */
      const group = { type: "group", items: [] };
      if (o.gname) group.name = o.gname;
      if (clipped) group.mask = masks.get(o.g);
      run = { g: o.g, clipped, group };
      items.push(group);
    }
    run.group.items.push(conv);
  });

  const f = card.frame ?? { w: 360, h: 360 };
  /** @type {Record<string, any>} */
  const frame = { type: "frame", w: f.w, h: f.h };
  if (f.r) frame.corner = f.r;
  if (!f.noBorder) frame.border = { width: f.bw || 1, swatch: useSwatch("dark", darkAmounts(1)) };
  if (f.clip === false) frame.clip = false;
  frame.items = items;
  /** @type {Record<string, any>} */
  const artwork = { schema: SCHEMA, version: VERSION, units: "px" };
  if (card.name) artwork.name = card.name;
  if (Object.keys(swatches).length) artwork.swatches = swatches;
  artwork.items = [frame];
  return { artwork, notes };
}
