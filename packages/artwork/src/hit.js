// Which object is under a point, and where an object is: the same geometry the shader draws,
// on the CPU. Points come in the placement's coordinates: the press's units on the sheet, or
// canvas pixels for a pinned placement.

const D2R = Math.PI / 180;
const INCHES = { px: 1 / 96, mm: 1 / 25.4, in: 1 };

/**
 * A placement's point → artwork units, and back.
 * @param {import("./artwork.js").Placed} pl
 * @param {string} pressUnits
 */
export function placementFrame(pl, pressUnits) {
  const art = pl.artwork;
  const s =
    (INCHES[/** @type {keyof typeof INCHES} */ (art.units ?? "px")] /
      INCHES[/** @type {keyof typeof INCHES} */ (pl.pinned ? "px" : pressUnits)]) *
    pl.scale;
  const root = art.items.length === 1 && art.items[0].type === "frame" ? art.items[0] : null;
  const cx = root ? (root.x ?? 0) + root.w / 2 : 0;
  const cy = root ? (root.y ?? 0) + root.h / 2 : 0;
  const a = (pl.rotate ?? 0) * D2R;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  return {
    /** Artwork units → placement coordinates. @param {number} x @param {number} y @returns {[number, number]} */
    out(x, y) {
      const dx = (x - cx) * s;
      const dy = (y - cy) * s;
      return [pl.x + cx * s + c * dx - sn * dy, pl.y + cy * s + sn * dx + c * dy];
    },
    /** Placement coordinates → artwork units. @param {number} x @param {number} y @returns {[number, number]} */
    in(x, y) {
      const dx = x - pl.x - cx * s;
      const dy = y - pl.y - cy * s;
      return [cx + (c * dx + sn * dy) / s, cy + (-sn * dx + c * dy) / s];
    },
    scale: s,
    root,
  };
}

/** A point in a frame's or shape's own unturned frame. @param {number[]} q @param {any} o */
function local(q, o) {
  const a = -(o.rotate ?? 0) * D2R;
  const cx = (o.x ?? 0) + o.w / 2;
  const cy = (o.y ?? 0) + o.h / 2;
  const dx = q[0] - cx;
  const dy = q[1] - cy;
  return [cx + Math.cos(a) * dx - Math.sin(a) * dy, cy + Math.sin(a) * dx + Math.cos(a) * dy];
}

/** @param {number} x @param {number} y @param {number} hw @param {number} hh @param {number} r */
function boxD(x, y, hw, hh, r) {
  const rr = Math.min(r, hw, hh);
  const qx = Math.abs(x) - hw + rr;
  const qy = Math.abs(y) - hh + rr;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
}

/** @param {number[]} q @param {number[]} t Triangle points. */
function inTriangle(q, t) {
  const s = (/** @type {number} */ i, /** @type {number} */ j) =>
    (t[2 * j] - t[2 * i]) * (q[1] - t[2 * i + 1]) - (t[2 * j + 1] - t[2 * i + 1]) * (q[0] - t[2 * i]);
  const a = s(0, 1);
  const b = s(1, 2);
  const c = s(2, 0);
  return (a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0);
}

/**
 * Is point q (in the shape's parent frame, artwork units) inside the shape?
 * @param {any} o
 * @param {number[]} q
 * @param {(o: any) => {x: number, y: number, width: number}[]} [lines] Laid-out text lines.
 */
export function inside(o, q, lines) {
  if (o.type === "line") {
    const r = (o.weight ?? 1) / 2;
    const p = o.points;
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2];
      const ay = p[i - 1];
      const bx = p[i] - ax;
      const by = p[i + 1] - ay;
      const h = Math.max(
        0,
        Math.min(1, ((q[0] - ax) * bx + (q[1] - ay) * by) / Math.max(bx * bx + by * by, 1e-12)),
      );
      if (Math.hypot(q[0] - ax - bx * h, q[1] - ay - by * h) <= r) return true;
    }
    return false;
  }
  const [x, y] = local(q, o);
  const cx = o.x + o.w / 2;
  const cy = o.y + o.h / 2;
  const st = o.stroke ?? 0;
  // A picture is hit by its box, whatever its `fit` leaves blank.
  if (o.type === "rect" || o.type === "frame" || o.type === "image") {
    const d = boxD(x - cx, y - cy, o.w / 2, o.h / 2, o.corner ?? 0);
    return st ? d <= 0 && d >= -st : d <= 0;
  }
  if (o.type === "ellipse") {
    const v = ((x - cx) / (o.w / 2)) ** 2 + ((y - cy) / (o.h / 2)) ** 2;
    if (!st) return v <= 1;
    const iw = Math.max(o.w / 2 - st, 1e-9);
    const ih = Math.max(o.h / 2 - st, 1e-9);
    return v <= 1 && ((x - cx) / iw) ** 2 + ((y - cy) / ih) ** 2 >= 1;
  }
  if (o.type === "triangle") {
    return inTriangle([x, y], o.points ?? [o.x + o.w / 2, o.y, o.x + o.w, o.y + o.h, o.x, o.y + o.h]);
  }
  if (o.type === "text") {
    if (!(x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h)) return false;
    if (!lines) return true;
    // By its laid-out lines: each line's box, from cap height to below the baseline.
    const size = o.size ?? 16;
    return lines(o).some(
      (l) =>
        x >= o.x + l.x &&
        x <= o.x + l.x + l.width &&
        y >= o.y + l.y - size * 0.85 &&
        y <= o.y + l.y + size * 0.25,
    );
  }
  return false;
}

/**
 * The topmost object at a point of a placement, respecting clips, masks and locks; mask shapes
 * aren't objects. Null when nothing is there.
 * @param {import("./artwork.js").Placed} pl
 * @param {number} x
 * @param {number} y
 * @param {string} pressUnits
 * @param {{byLines?: (o: any) => {x: number, y: number, width: number}[], locked?: boolean}} [options]
 */
export function hitTest(pl, x, y, pressUnits, options = {}) {
  const f = placementFrame(pl, pressUnits);
  /** @type {null | {object: any, path: number[], groups: any[]}} */
  let found = null;
  /**
   * @param {any[]} items
   * @param {number[]} q
   * @param {number[]} path
   * @param {any[]} groups
   * @param {boolean} shown Inside every clip and mask so far.
   */
  const walk = (items, q, path, groups, shown) => {
    items.forEach((o, i) => {
      const here = [...path, i];
      if (o.type === "group") {
        const masked = !o.mask?.length || o.mask.some((/** @type {any} */ m) => inside(m, q));
        walk(o.items ?? [], q, here, [...groups, o], shown && masked);
      } else if (o.type === "frame") {
        const isRoot = path.length === 0 && o === f.root;
        const clipped = (o.clip ?? true) && !(isRoot && pl.frame === false);
        const inFrame = inside({ ...o, x: o.x ?? 0, y: o.y ?? 0, type: "rect" }, q);
        // Into the frame's own coordinates: from its top-left, unturned.
        const [lx, ly] = local(q, { ...o, x: o.x ?? 0, y: o.y ?? 0 });
        walk(o.items ?? [], [lx - (o.x ?? 0), ly - (o.y ?? 0)], here, groups, shown && (!clipped || inFrame));
      } else if (shown && (options.locked || !o.locked) && inside(o, q, options.byLines)) {
        found = { object: o, path: here, groups };
      }
    });
  };
  walk(pl.artwork.items, f.in(x, y), [], [], true);
  return found;
}

/**
 * An object's box in its parent's artwork units, and its four corners where it prints (turned
 * by its own rotation, its frames' and the placement's), in the placement's coordinates.
 * @param {import("./artwork.js").Placed} pl
 * @param {number[]} path The object's path (from hitTest), indices into items.
 * @param {string} pressUnits
 */
export function boundsOf(pl, path, pressUnits) {
  const f = placementFrame(pl, pressUnits);
  /** @type {((x: number, y: number) => number[])[]} */
  const chain = [];
  let items = pl.artwork.items;
  let o = null;
  for (const i of path) {
    o = items[i];
    if (!o) return null;
    if (o.type === "frame" && i !== path[path.length - 1]) {
      const fr = o;
      const a = (fr.rotate ?? 0) * D2R;
      const cx = fr.w / 2;
      const cy = fr.h / 2;
      chain.push((x, y) => {
        const dx = x - cx;
        const dy = y - cy;
        return [
          (fr.x ?? 0) + cx + Math.cos(a) * dx - Math.sin(a) * dy,
          (fr.y ?? 0) + cy + Math.sin(a) * dx + Math.cos(a) * dy,
        ];
      });
    }
    items = o.items ?? [];
  }
  if (!o) return null;
  let box;
  if (o.type === "line") {
    const xs = o.points.filter((/** @type {number} */ _v, /** @type {number} */ k) => k % 2 === 0);
    const ys = o.points.filter((/** @type {number} */ _v, /** @type {number} */ k) => k % 2 === 1);
    box = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys),
    };
  } else box = { x: o.x ?? 0, y: o.y ?? 0, w: o.w ?? 0, h: o.h ?? 0 };
  const a = o.type === "line" ? 0 : (o.rotate ?? 0) * D2R;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const corners = [
    [box.x, box.y],
    [box.x + box.w, box.y],
    [box.x + box.w, box.y + box.h],
    [box.x, box.y + box.h],
  ].map(([x, y]) => {
    let q = [
      cx + Math.cos(a) * (x - cx) - Math.sin(a) * (y - cy),
      cy + Math.sin(a) * (x - cx) + Math.cos(a) * (y - cy),
    ];
    for (let k = chain.length - 1; k >= 0; k--) q = chain[k](q[0], q[1]);
    return f.out(q[0], q[1]);
  });
  return { box, corners };
}
