// The coverage map (ADR-0017): which cells of the canvas the paper of a later placement hides. Each cell keeps
// the index of the topmost placement whose paper covers all of it (−1: none), like a depth buffer
// of paper. Type in placement i is hidden where every cell under it holds an index above i, so
// paper from several placements together hides it, in any order of adding.
//
// Conservative both ways: a cell counts as covered only if it lies entirely inside a paper shape
// (convex), and a query takes every cell its bounding box touches. It can keep hidden type, never
// hide type that shows.

/**
 * @param {number} W Canvas width, CSS px.
 * @param {number} H
 * @param {number} cell Cell size, CSS px.
 */
export function createCoverage(W, H, cell) {
  const cols = Math.max(1, Math.ceil(W / cell));
  const rows = Math.max(1, Math.ceil(H / cell));
  const top = new Int32Array(cols * rows).fill(-1);
  let any = false;

  /**
   * Where a horizontal line crosses a convex polygon: [left, right], or null.
   * @param {number[]} q x, y pairs in order around the polygon
   * @param {number} y
   */
  function chord(q, y) {
    let lo = Infinity;
    let hi = -Infinity;
    const n = q.length / 2;
    for (let i = 0; i < n; i++) {
      const ax = q[2 * i];
      const ay = q[2 * i + 1];
      const bx = q[(2 * i + 2) % q.length];
      const by = q[(2 * i + 3) % q.length];
      if ((ay <= y && y <= by) || (by <= y && y <= ay)) {
        if (ay === by) {
          lo = Math.min(lo, ax, bx);
          hi = Math.max(hi, ax, bx);
        } else {
          const x = ax + ((y - ay) / (by - ay)) * (bx - ax);
          lo = Math.min(lo, x);
          hi = Math.max(hi, x);
        }
      }
    }
    return lo <= hi ? [lo, hi] : null;
  }

  /**
   * Whether every cell of columns c0 to c1, rows r0 to r1 holds paper from a placement above
   * `index`: a question hidden() noted, asked again.
   * @param {number} index
   * @param {number} c0 @param {number} c1 @param {number} r0 @param {number} r1
   */
  function above(index, c0, c1, r0, r1) {
    if (!any) return false;
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) if (top[r * cols + c] <= index) return false;
    return true;
  }

  return {
    cols,
    rows,
    cell,
    /** Forgets all paper. */
    clear() {
      if (any) top.fill(-1);
      any = false;
    },
    /**
     * Paper of placement `index`: a convex polygon in canvas px. Marks the cells entirely inside it.
     * @param {number} index
     * @param {number[]} q x, y pairs in order around the polygon
     */
    cover(index, q) {
      let y0 = Infinity;
      let y1 = -Infinity;
      for (let i = 1; i < q.length; i += 2) {
        y0 = Math.min(y0, q[i]);
        y1 = Math.max(y1, q[i]);
      }
      const r0 = Math.max(0, Math.ceil(y0 / cell));
      const r1 = Math.min(rows, Math.floor(y1 / cell));
      for (let r = r0; r < r1; r++) {
        // A cell row is inside where both its top and its bottom edge are (the shape is convex).
        const a = chord(q, r * cell);
        const b = chord(q, (r + 1) * cell);
        if (!a || !b) continue;
        const c0 = Math.max(0, Math.ceil(Math.max(a[0], b[0]) / cell));
        const c1 = Math.min(cols, Math.floor(Math.min(a[1], b[1]) / cell));
        for (let c = c0; c < c1; c++) {
          const k = r * cols + c;
          if (top[k] < index) top[k] = index;
        }
        if (c1 > c0) any = true;
      }
    },
    /**
     * Whether paper from placements above `index` hides every part of the box around these points
     * (canvas px) that lies on the canvas.
     * @param {number} index
     * @param {number[]} pts x, y pairs
     * @param {number[] | null} [note] Takes the question as asked of the cells, and its answer:
     *   c0, c1, r0, r1, 1 or 0 (nothing for a box off the canvas: that isn't the map's question).
     */
    hidden(index, pts, note) {
      if (!any && !note) return false;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        x0 = Math.min(x0, pts[i]);
        x1 = Math.max(x1, pts[i]);
        y0 = Math.min(y0, pts[i + 1]);
        y1 = Math.max(y1, pts[i + 1]);
      }
      x0 = Math.max(0, x0);
      y0 = Math.max(0, y0);
      x1 = Math.min(W, x1);
      y1 = Math.min(H, y1);
      if (x1 <= x0 || y1 <= y0) return false; // off the canvas: not this map's question
      const c0 = Math.floor(x0 / cell);
      const c1 = Math.min(cols - 1, Math.floor(x1 / cell));
      const r0 = Math.floor(y0 / cell);
      const r1 = Math.min(rows - 1, Math.floor(y1 / cell));
      const yes = above(index, c0, c1, r0, r1);
      if (note) note.push(c0, c1, r0, r1, yes ? 1 : 0);
      return yes;
    },
    above,
    /** For tests: the topmost placement covering each cell. */
    top,
  };
}
