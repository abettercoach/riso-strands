// Three ways to pack stamps into one square atlas, each with a way to make room. The bench replays
// a trace of what the type wanted in the atlas, frame by frame, through each.
//
// A packer: { place(id, w, h, frame) → true | false, touch(id, frame), evicted: id[] } where
// `evicted` lists what it removed to make room (the bench forgets those), and `place` may evict only
// what wasn't used this frame.

/**
 * The atlas today (packages/drumroll-layout/src/atlas.js): full-width shelves in heights of 8 px, a stamp
 * takes a shelf at most half again its height; when nothing fits, the shelf used longest ago (not
 * this frame) is emptied whole and reused at its height.
 * @param {number} A
 */
export function shelvesToday(A) {
  /** @type {{y: number, h: number, x: number, last: number, ids: number[]}[]} */
  const shelves = [];
  let top = 0;
  const where = new Map();
  const out = { evicted: /** @type {number[]} */ ([]) };
  function shelfFor(pw, ph, frame) {
    const hb = Math.min(A, Math.ceil(ph / 8) * 8);
    let best = null;
    for (const sh of shelves)
      if (sh.h >= ph && sh.h <= Math.max(hb * 1.5, hb + 16) && sh.x + pw <= A && (!best || sh.h < best.h)) best = sh;
    if (best) return best;
    if (top + hb <= A) {
      const sh = { y: top, h: hb, x: 0, last: frame, ids: [] };
      top += hb;
      shelves.push(sh);
      return sh;
    }
    for (const sh of shelves) if (sh.h >= ph && sh.x + pw <= A && (!best || sh.h < best.h)) best = sh;
    if (best) return best;
    let old = null;
    for (const sh of shelves)
      if (sh.last < frame && sh.h >= ph && (!old || sh.last < old.last || (sh.last === old.last && sh.h < old.h))) old = sh;
    if (!old) return null;
    for (const id of old.ids) {
      where.delete(id);
      out.evicted.push(id);
    }
    old.ids = [];
    old.x = 0;
    return old;
  }
  return Object.assign(out, {
    name: "shelves today",
    place(id, w, h, frame) {
      const sh = shelfFor(w, h, frame);
      if (!sh) return false;
      sh.x += w;
      sh.last = frame;
      sh.ids.push(id);
      where.set(id, sh);
      return true;
    },
    touch(id, frame) {
      const sh = where.get(id);
      if (sh) sh.last = frame;
    },
    free() {},
    itemLevel: false,
  });
}

/** Ranges [a, b) kept sorted, merged with their neighbours when freed. */
function ranges(a, b) {
  /** @type {number[][]} */
  const free = [[a, b]];
  return {
    free,
    /** Best fit: the smallest free range of at least n; returns its start or -1. */
    take(n) {
      let bi = -1;
      for (let i = 0; i < free.length; i++)
        if (free[i][1] - free[i][0] >= n && (bi < 0 || free[i][1] - free[i][0] < free[bi][1] - free[bi][0])) bi = i;
      if (bi < 0) return -1;
      const s = free[bi][0];
      free[bi][0] += n;
      if (free[bi][0] === free[bi][1]) free.splice(bi, 1);
      return s;
    },
    give(s, n) {
      let i = 0;
      while (i < free.length && free[i][0] < s) i++;
      free.splice(i, 0, [s, s + n]);
      if (i + 1 < free.length && free[i][1] === free[i + 1][0]) {
        free[i][1] = free[i + 1][1];
        free.splice(i + 1, 1);
      }
      if (i > 0 && free[i - 1][1] === free[i][0]) {
        free[i - 1][1] = free[i][1];
        free.splice(i, 1);
      }
    },
    /** Whether the whole span is free. */
    empty(len) {
      return free.length === 1 && free[0][1] - free[0][0] === len;
    },
  };
}

/**
 * Shelves as in Firefox's texture cache (étagère's simple allocator): the atlas in columns; per
 * column, shelves allocated from free vertical space and, within a shelf, items from free
 * horizontal space; a freed item's space merges with its neighbours, and an empty shelf is removed
 * and its height merged back, so space is reused at any height. Items are freed one at a time.
 * @param {number} A
 * @param {number} cols
 */
export function shelvesMerging(A, cols) {
  const W = Math.floor(A / cols);
  const columns = Array.from({ length: cols }, () => ranges(0, A));
  /** @type {{col: number, y: number, h: number, row: ReturnType<typeof ranges>, n: number}[]} */
  const shelves = [];
  const where = new Map();
  return {
    name: `shelves merging, ${cols} column${cols > 1 ? "s" : ""}`,
    evicted: [],
    itemLevel: true,
    place(id, w, h) {
      if (w > W || h > A) return false;
      const hb = Math.ceil(h / 8) * 8;
      // A shelf near its height with room: the shortest such.
      let best = null;
      let bx = -1;
      for (const sh of shelves) {
        if (sh.h < h || sh.h > Math.max(hb * 1.5, hb + 16)) continue;
        if (best && sh.h >= best.h) continue;
        const fits = sh.row.free.some(([a, b]) => b - a >= w);
        if (fits) best = sh;
      }
      if (best) bx = best.row.take(w);
      else {
        // A new shelf from the column with the tightest free vertical space.
        let bc = -1;
        let bs = Infinity;
        for (let c = 0; c < cols; c++)
          for (const [a, b] of columns[c].free) if (b - a >= hb && b - a < bs) ((bs = b - a), (bc = c));
        if (bc < 0) {
          // Any shelf with room, however tall.
          for (const sh of shelves)
            if (sh.h >= h && (!best || sh.h < best.h) && sh.row.free.some(([a, b]) => b - a >= w)) best = sh;
          if (!best) return false;
          bx = best.row.take(w);
        } else {
          const y = columns[bc].take(hb);
          best = { col: bc, y, h: hb, row: ranges(0, W), n: 0 };
          shelves.push(best);
          bx = best.row.take(w);
        }
      }
      best.n++;
      where.set(id, { sh: best, x: bx, w });
      return true;
    },
    touch() {},
    free(id) {
      const it = where.get(id);
      if (!it) return;
      where.delete(id);
      it.sh.row.give(it.x, it.w);
      it.sh.n--;
      if (it.sh.n === 0) {
        shelves.splice(shelves.indexOf(it.sh), 1);
        columns[it.sh.col].give(it.sh.y, it.sh.h);
      }
    },
    /**
     * The fewest pixels of stamps not used this frame whose removal makes room for w × h: a span
     * of a shelf near its height, or a run of whole shelves (and free space) in a column. Null if
     * nothing not in use can make room.
     * @param {number} w @param {number} h @param {number} frame @param {(id: number) => number} last
     * @returns {number[] | null}
     */
    makeRoom(w, h, frame, last) {
      if (w > W || h > A) return null;
      const hb = Math.ceil(h / 8) * 8;
      /** @type {number[] | null} */
      let best = null;
      let bestCost = Infinity;
      const items = [...where.entries()];
      // Within a shelf: a window of width w over free space and stamps not in use.
      for (const sh of shelves) {
        if (sh.h < h || sh.h > Math.max(hb * 1.5, hb + 16)) continue;
        const inShelf = items.filter(([, it]) => it.sh === sh).sort((a, b) => a[1].x - b[1].x);
        // Windows starting at an item's left edge or at a free range's start.
        for (const x0 of [...inShelf.map(([, it]) => it.x), ...sh.row.free.map(([fa]) => fa)]) {
          let cost = 0;
          const ids = [];
          let ok = true;
          for (const [id, it] of inShelf) {
            if (it.x + it.w <= x0 || it.x >= x0 + w) continue;
            if (last(id) >= frame) {
              ok = false;
              break;
            }
            cost += it.w * sh.h;
            ids.push(id);
          }
          if (ok && x0 + w <= W && cost < bestCost) ((bestCost = cost), (best = ids));
        }
      }
      // In a column: a run of height hb over free space and whole shelves not in use.
      for (let c = 0; c < cols; c++) {
        const inCol = shelves.filter((s) => s.col === c).sort((a, b) => a.y - b.y);
        const starts = [0, ...inCol.map((s) => s.y), ...columns[c].free.map(([a]) => a)];
        for (const y0 of starts) {
          if (y0 + hb > A) continue;
          let cost = 0;
          const ids = [];
          let ok = true;
          for (const s of inCol) {
            if (s.y + s.h <= y0 || s.y >= y0 + hb) continue;
            for (const [id, it] of items) {
              if (it.sh !== s) continue;
              if (last(id) >= frame) {
                ok = false;
                break;
              }
              cost += it.w * s.h;
              ids.push(id);
            }
            if (!ok) break;
          }
          if (ok && cost < bestCost) ((bestCost = cost), (best = ids));
        }
      }
      return best;
    },
  };
}

/**
 * Guillotine packing with merging (as guillotière): free rectangles are the leaves of a tree of
 * cuts; an item takes the best-fitting free leaf, cut once each way; when both halves of a cut are
 * free again they merge back, so freed space comes back whole.
 * @param {number} A
 */
export function guillotine(A) {
  /** @typedef {{x: number, y: number, w: number, h: number, kids: Node[] | null, used: boolean, up: Node | null}} Node */
  /** @type {Node} */
  const root = { x: 0, y: 0, w: A, h: A, kids: null, used: false, up: null };
  /** @type {Set<Node>} */
  const leaves = new Set([root]);
  const where = new Map();
  /** @param {Node} n @param {number} x @param {number} y @param {number} w @param {number} h */
  const kid = (n, x, y, w, h) => ({ x, y, w, h, kids: null, used: false, up: n });
  return {
    name: "guillotine merging",
    evicted: [],
    itemLevel: true,
    place(id, w, h) {
      // Best short-side fit: the free leaf whose shorter leftover side is smallest.
      let best = null;
      let bs = Infinity;
      for (const n of leaves) {
        if (n.w < w || n.h < h) continue;
        const s = Math.min(n.w - w, n.h - h);
        if (s < bs || (s === bs && best && n.w * n.h < best.w * best.h)) ((bs = s), (best = n));
      }
      if (!best) return false;
      leaves.delete(best);
      let n = best;
      // Cut along the shorter leftover, so the larger leftover stays one big rectangle.
      const rw = n.w - w;
      const rh = n.h - h;
      if (rw > 0 || rh > 0) {
        if (rw > rh) {
          // Vertical cut: [w × h item over w × rh] | [rw × n.h]
          const left = kid(n, n.x, n.y, w, n.h);
          const right = kid(n, n.x + w, n.y, rw, n.h);
          n.kids = [left, right];
          if (rw > 0) leaves.add(right);
          n = left;
          if (rh > 0) {
            const top = kid(n, n.x, n.y, w, h);
            const bottom = kid(n, n.x, n.y + h, w, rh);
            n.kids = [top, bottom];
            leaves.add(bottom);
            n = top;
          }
        } else {
          const topRow = kid(n, n.x, n.y, n.w, h);
          const bottom = kid(n, n.x, n.y + h, n.w, rh);
          n.kids = [topRow, bottom];
          if (rh > 0) leaves.add(bottom);
          n = topRow;
          if (rw > 0) {
            const left = kid(n, n.x, n.y, w, h);
            const right = kid(n, n.x + w, n.y, rw, h);
            n.kids = [left, right];
            leaves.add(right);
            n = left;
          }
        }
      }
      n.used = true;
      where.set(id, n);
      return true;
    },
    touch() {},
    free(id) {
      let n = where.get(id);
      if (!n) return;
      where.delete(id);
      n.used = false;
      leaves.add(n);
      // Merge up while every half of a cut is a free leaf (or empty).
      while (n.up) {
        const p = n.up;
        const ok = p.kids?.every((k) => (k.w === 0 || k.h === 0 ? true : !k.used && !k.kids));
        if (!ok) break;
        for (const k of p.kids ?? []) leaves.delete(k);
        p.kids = null;
        leaves.add(p);
        n = p;
      }
    },
  };
}

/**
 * Pages, as Firefox's texture cache once had regions: the atlas in pages of P × P; a stamp of a
 * page's size takes a page of its own, smaller ones share pages packed in merging shelves. Stamps
 * bigger than a page don't fit (they're tiled first).
 * @param {number} A
 * @param {number} P
 */
export function pages(A, P) {
  const n = Math.floor(A / P) ** 2;
  /** @type {(ReturnType<typeof shelvesMerging> | "whole" | null)[]} */
  const page = Array.from({ length: n }, () => null);
  const count = new Array(n).fill(0);
  const where = new Map();
  return {
    name: `pages of ${P}`,
    evicted: [],
    itemLevel: true,
    place(id, w, h) {
      if (w > P || h > P) return false;
      const big = w * h > (P * P) / 2;
      if (!big)
        // A shared page with room: the fullest first, so pages empty out and free up for tiles.
        for (const i of [...page.keys()].filter((i) => page[i] && page[i] !== "whole").sort((a, b) => count[b] - count[a])) {
          const pk = /** @type {any} */ (page[i]);
          if (pk.place(id, w, h)) {
            where.set(id, i);
            count[i]++;
            return true;
          }
        }
      const i = page.indexOf(null);
      if (i < 0) return false;
      if (big) page[i] = "whole";
      else {
        const pk = shelvesMerging(P, 1);
        pk.place(id, w, h);
        page[i] = pk;
      }
      where.set(id, i);
      count[i]++;
      return true;
    },
    touch() {},
    free(id) {
      const i = where.get(id);
      if (i === undefined) return;
      where.delete(id);
      const pk = page[i];
      if (pk && pk !== "whole") pk.free(id);
      if (--count[i] === 0) page[i] = null;
    },
  };
}
