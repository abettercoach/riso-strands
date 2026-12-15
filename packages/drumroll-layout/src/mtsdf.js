// A big glyph's stamp (ADR-0018): an MTSDF. Red, green and blue are a multi-channel distance field
// of the outline (msdfgen-ts, a port of msdfgen), whose median keeps corners sharp from a small
// stamp; alpha is the exact distance to the outline, reaching `reachEm` each side, for moving the edge
// (a paper gap, overlap, holdback, an outline, ink spread). Made from HarfBuzz's outline, so any font
// HarfBuzz reads works.

import { CUBIC, EdgeSegment, generateShapeMSDF, LINEAR, QUADRATIC } from "msdfgen-ts";

/** The MSDF's range, in texels each way across the edge (msdfgen's pxrange). */
const RANGE = 6;

/**
 * @typedef {{w: number, h: number, data: Uint8Array, rgba: true, box: number[]}} MtsdfField
 *   RGBA bytes, rows top first; `box`: its edges in ems, y up (left, bottom, right, top).
 */

/**
 * An outline's MTSDF at `ppem` texels per em, or null for a glyph with no outline.
 * @param {[string, number[]][]} commands The outline in ems, y up: M, L, Q, C (absolute) and Z.
 * @param {number} ppem
 * @param {number} reachEm
 * @returns {MtsdfField | null}
 */
export function mtsdfOf(commands, ppem, reachEm) {
  const shape = shapeOf(commands);
  if (!shape.contours.length) return null;
  // Merges overlapping contours (accents), normalizes and colours the edges, in place.
  const r = generateShapeMSDF(shape, ppem, RANGE);
  if (!r) return null;
  // A margin for the exact distance past the MSDF's own, so a move reaches as far as alpha does.
  const P = Math.max(0, Math.ceil(ppem * reachEm) + 1 - RANGE);
  const w = r.w + 2 * P;
  const h = r.h + 2 * P;
  const box = [
    r.planeLeft - P / ppem,
    r.planeBottom - P / ppem,
    r.planeRight + P / ppem,
    r.planeTop + P / ppem,
  ];
  const data = new Uint8Array(w * h * 4);
  /** @type {boolean[]} Inside, by the MSDF's median (msdfgen corrects its sign). */
  const inside = new Array(w * h).fill(false);
  for (let y = 0; y < r.h; y++)
    for (let x = 0; x < r.w; x++) {
      const s = ((r.h - 1 - y) * r.w + x) * 3; // rows bottom first to top first
      const d = ((y + P) * w + x + P) * 4;
      const [a, b, c] = [r.msdf[s], r.msdf[s + 1], r.msdf[s + 2]];
      data[d] = byte(a);
      data[d + 1] = byte(b);
      data[d + 2] = byte(c);
      inside[(y + P) * w + x + P] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c)) >= 0.5;
    }
  // Alpha: the exact distance to the (merged) outline at each texel's center, culled by the curves'
  // boxes, as far as the reach.
  const segs = shape.contours.flat();
  const boxes = segs.map(segBox);
  const sd = { distance: 0, dot: 0, param: 0 };
  const sx = (box[2] - box[0]) / w;
  const sy = (box[3] - box[1]) / h;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const ex = box[0] + (x + 0.5) * sx;
      const ey = box[3] - (y + 0.5) * sy;
      let best = reachEm;
      for (let i = 0; i < segs.length; i++) {
        const bb = boxes[i];
        const dx = Math.max(bb[0] - ex, 0, ex - bb[2]);
        const dy = Math.max(bb[1] - ey, 0, ey - bb[3]);
        if (dx * dx + dy * dy >= best * best) continue;
        segs[i].signedDistance(ex, ey, sd);
        const a = Math.abs(sd.distance);
        if (a < best) best = a;
      }
      const dist = inside[y * w + x] ? best : -best;
      data[(y * w + x) * 4 + 3] = byte(0.5 + dist / (2 * reachEm));
    }
  return { w, h, data, rgba: true, box };
}

/** @param {number} v 0–1 */
const byte = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255);

/**
 * A curve's box, from its control points (the curve lies within them).
 * @param {any} e
 */
function segBox(e) {
  const xs = [e.p0x, e.p1x];
  const ys = [e.p0y, e.p1y];
  if (e.type !== LINEAR) xs.push(e.p2x), ys.push(e.p2y);
  if (e.type === CUBIC) xs.push(e.p3x), ys.push(e.p3y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * HarfBuzz's outline as msdfgen's shape: closed contours of lines and curves.
 * @param {[string, number[]][]} commands
 */
function shapeOf(commands) {
  /** @type {any[][]} */
  const contours = [];
  /** @type {any[]} */
  let cur = [];
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  for (const [c, n] of commands) {
    if (c === "M") {
      cur = [];
      contours.push(cur);
      [x, y, sx, sy] = [n[0], n[1], n[0], n[1]];
    } else if (c === "L") {
      cur.push(new EdgeSegment(LINEAR, x, y, n[0], n[1], 0, 0, 0, 0));
      [x, y] = n;
    } else if (c === "Q") {
      cur.push(new EdgeSegment(QUADRATIC, x, y, n[0], n[1], n[2], n[3], 0, 0));
      [x, y] = [n[2], n[3]];
    } else if (c === "C") {
      cur.push(new EdgeSegment(CUBIC, x, y, n[0], n[1], n[2], n[3], n[4], n[5]));
      [x, y] = [n[4], n[5]];
    } else if (c === "Z") {
      if (x !== sx || y !== sy) cur.push(new EdgeSegment(LINEAR, x, y, sx, sy, 0, 0, 0, 0));
      [x, y] = [sx, sy];
    }
  }
  return { contours: contours.filter((k) => k.length), inverseYAxis: false };
}
