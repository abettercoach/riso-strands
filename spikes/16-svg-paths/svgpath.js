// Spike 16: SVG path data (the `d` attribute) to the commands glyph stamps take: absolute M, L, Q,
// C and Z. Relative commands, H, V, S, T and A are resolved; arcs become cubics (SVG 1.1 F.6.5,
// endpoint to center, then at most 90° per cubic). Coordinates stay in the SVG's units, y down.

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/**
 * @param {string} d
 * @returns {[string, number[]][]}
 */
export function parsePath(d) {
  const toks = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? [];
  /** @type {[string, number[]][]} */
  const out = [];
  let i = 0;
  let cmd = "";
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  // The last control point, for S and T.
  let cx = 0;
  let cy = 0;
  let prev = "";
  const num = () => {
    const t = toks[i++];
    if (t === undefined || /[a-z]/i.test(t)) throw new Error(`svg path: number expected at token ${i - 1}`);
    return Number(t);
  };
  // Arc flags may be written without separators ("a10 10 0 1110 10"): split a flag off a token.
  const flag = () => {
    const t = toks[i];
    if (t === "0" || t === "1") return i++, Number(t);
    if (t && /^[01]/.test(t)) {
      toks[i] = t.slice(1);
      return Number(t[0]);
    }
    return num();
  };
  while (i < toks.length) {
    if (/[a-z]/i.test(toks[i])) cmd = toks[i++];
    else if (!cmd) throw new Error("svg path: starts without a command");
    const C = cmd.toUpperCase();
    const rel = cmd !== C;
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    if (C === "Z") {
      out.push(["Z", []]);
      [x, y] = [sx, sy];
      prev = "Z";
      continue;
    }
    if (C === "M") {
      x = ox + num();
      y = oy + num();
      [sx, sy] = [x, y];
      out.push(["M", [x, y]]);
      cmd = rel ? "l" : "L"; // further pairs are lines
    } else if (C === "L") {
      x = ox + num();
      y = oy + num();
      out.push(["L", [x, y]]);
    } else if (C === "H") {
      x = ox + num();
      out.push(["L", [x, y]]);
    } else if (C === "V") {
      y = oy + num();
      out.push(["L", [x, y]]);
    } else if (C === "C") {
      const a = [ox + num(), oy + num(), ox + num(), oy + num(), ox + num(), oy + num()];
      out.push(["C", a]);
      [cx, cy, x, y] = [a[2], a[3], a[4], a[5]];
    } else if (C === "S") {
      const [r1x, r1y] = prev === "C" || prev === "S" ? [2 * x - cx, 2 * y - cy] : [x, y];
      const a = [ox + num(), oy + num(), ox + num(), oy + num()];
      out.push(["C", [r1x, r1y, ...a]]);
      [cx, cy, x, y] = a;
    } else if (C === "Q") {
      const a = [ox + num(), oy + num(), ox + num(), oy + num()];
      out.push(["Q", a]);
      [cx, cy, x, y] = a;
    } else if (C === "T") {
      const [qx, qy] = prev === "Q" || prev === "T" ? [2 * x - cx, 2 * y - cy] : [x, y];
      const a = [ox + num(), oy + num()];
      out.push(["Q", [qx, qy, ...a]]);
      [cx, cy, x, y] = [qx, qy, a[0], a[1]];
    } else if (C === "A") {
      const rx = Math.abs(num());
      const ry = Math.abs(num());
      const rot = num();
      const large = flag();
      const sweep = flag();
      const ex = ox + num();
      const ey = oy + num();
      for (const c of arcToCubics(x, y, rx, ry, rot, large, sweep, ex, ey)) out.push(c);
      [x, y] = [ex, ey];
    } else throw new Error(`svg path: unknown command ${cmd}`);
    prev = C === "M" ? "" : C;
    if (ARGS[C] === undefined) throw new Error(`svg path: ${cmd}`);
  }
  return out;
}

/** @returns {[string, number[]][]} */
function arcToCubics(x1, y1, rx, ry, deg, large, sweep, x2, y2) {
  if (x1 === x2 && y1 === y2) return [];
  if (!rx || !ry) return [["L", [x2, y2]]];
  const phi = (deg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  // Radii too small for the endpoints grow (F.6.6).
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cxp = (k * rx * y1p) / ry;
  const cyp = (-k * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
  const step = dt / n;
  const kk = (4 / 3) * Math.tan(step / 4);
  const pt = (t) => [cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos];
  const dpt = (t) => [-rx * Math.sin(t) * cos - ry * Math.cos(t) * sin, -rx * Math.sin(t) * sin + ry * Math.cos(t) * cos];
  /** @type {[string, number[]][]} */
  const out = [];
  for (let s = 0; s < n; s++) {
    const a = t1 + s * step;
    const b = a + step;
    const [p0x, p0y] = pt(a);
    const [p3x, p3y] = s === n - 1 ? [x2, y2] : pt(b);
    const [d0x, d0y] = dpt(a);
    const [d3x, d3y] = dpt(b);
    out.push(["C", [p0x + kk * d0x, p0y + kk * d0y, p3x - kk * d3x, p3y - kk * d3y, p3x, p3y]]);
  }
  return out;
}

/**
 * Contours as polygons (curves flattened), for winding and nesting.
 * @param {[string, number[]][]} cmds
 */
export function contoursOf(cmds) {
  /** @type {{start: number, end: number, poly: number[][]}[]} */
  const list = [];
  let cur = null;
  let x = 0;
  let y = 0;
  cmds.forEach(([c, n], k) => {
    if (c === "M") {
      if (cur) cur.end = k;
      cur = { start: k, end: cmds.length, poly: [[n[0], n[1]]] };
      list.push(cur);
      [x, y] = n;
      return;
    }
    if (!cur) return;
    const push = (px, py) => cur.poly.push([px, py]);
    if (c === "L") push(n[0], n[1]);
    else if (c === "Q") for (let t = 1; t <= 8; t++) { const u = t / 8, v = 1 - u; push(v * v * x + 2 * v * u * n[0] + u * u * n[2], v * v * y + 2 * v * u * n[1] + u * u * n[3]); }
    else if (c === "C") for (let t = 1; t <= 12; t++) { const u = t / 12, v = 1 - u; push(v * v * v * x + 3 * v * v * u * n[0] + 3 * v * u * u * n[2] + u * u * u * n[4], v * v * v * y + 3 * v * v * u * n[1] + 3 * v * u * u * n[3] + u * u * u * n[5]); }
    if (c === "L") [x, y] = n;
    else if (c === "Q") [x, y] = [n[2], n[3]];
    else if (c === "C") [x, y] = [n[4], n[5]];
  });
  return list;
}

const area = (poly) => {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
};
const insidePoly = (poly, px, py) => {
  let w = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) w = !w;
  }
  return w;
};

/**
 * For the even-odd rule: each contour turned to wind by its nesting depth (even: one way, odd:
 * the other), so a nonzero fill of the result (what the stamps do) fills what even-odd would.
 * Exact for contours that don't cross each other; a self-crossing contour (a pentagram) keeps its
 * nonzero fill.
 * @param {[string, number[]][]} cmds
 */
export function evenOddAsNonzero(cmds) {
  const cs = contoursOf(cmds);
  const out = [];
  for (const c of cs) {
    // A point just inside the contour's own edge: its first vertex nudged toward the centroid.
    const [x0, y0] = c.poly[0];
    let mx = 0, my = 0;
    for (const [px, py] of c.poly) { mx += px; my += py; }
    mx /= c.poly.length; my /= c.poly.length;
    const px = x0 + (mx - x0) * 1e-3, py = y0 + (my - y0) * 1e-3;
    const depth = cs.filter((o) => o !== c && insidePoly(o.poly, px, py)).length;
    const want = depth % 2 === 0 ? 1 : -1;
    const seg = cmds.slice(c.start, c.end);
    out.push(...(Math.sign(area(c.poly)) === want ? seg : reverse(seg)));
  }
  return out;
}

/** One contour's commands, reversed. @param {[string, number[]][]} seg */
function reverse(seg) {
  // Points along the contour with the command that reaches each.
  const pts = [];
  let x = 0, y = 0;
  const closed = seg[seg.length - 1]?.[0] === "Z";
  for (const [c, n] of seg) {
    if (c === "M") { [x, y] = n; pts.push({ c: "M", to: [x, y] }); }
    else if (c === "L") { pts.push({ c, from: [x, y], to: [n[0], n[1]] }); [x, y] = n; }
    else if (c === "Q") { pts.push({ c, from: [x, y], k: [n[0], n[1]], to: [n[2], n[3]] }); [x, y] = [n[2], n[3]]; }
    else if (c === "C") { pts.push({ c, from: [x, y], k: [n[0], n[1], n[2], n[3]], to: [n[4], n[5]] }); [x, y] = [n[4], n[5]]; }
  }
  const segs = pts.slice(1);
  const end = segs.length ? segs[segs.length - 1].to : pts[0].to;
  /** @type {[string, number[]][]} */
  const out = [["M", [...end]]];
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i];
    if (s.c === "L") out.push(["L", [...s.from]]);
    else if (s.c === "Q") out.push(["Q", [s.k[0], s.k[1], ...s.from]]);
    else out.push(["C", [s.k[2], s.k[3], s.k[0], s.k[1], ...s.from]]);
  }
  if (closed) out.push(["Z", []]);
  return out;
}
