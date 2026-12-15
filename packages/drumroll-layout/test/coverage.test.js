// The coverage map never hides what shows: checked against exact point-in-polygon on random
// turned cards (ADR-0017).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createCoverage } from "../src/coverage.js";

let seed = 7;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};

/** A card: a turned rectangle, as x, y pairs in order. */
function card(cx, cy, hw, hh, a) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const q = [];
  for (const [x, y] of [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ])
    q.push(cx + c * x - s * y, cy + s * x + c * y);
  return q;
}
/** Exactly inside a convex polygon (either winding). */
function inside(q, x, y) {
  let sign = 0;
  for (let i = 0; i < q.length; i += 2) {
    const ax = q[i];
    const ay = q[i + 1];
    const bx = q[(i + 2) % q.length];
    const by = q[(i + 3) % q.length];
    const z = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (z !== 0) {
      if (sign && Math.sign(z) !== sign) return false;
      sign = Math.sign(z);
    }
  }
  return true;
}
function board(n, W, H) {
  return Array.from({ length: n }, () =>
    card(rnd() * W, rnd() * H, 30 + rnd() * 120, 30 + rnd() * 120, (rnd() - 0.5) * 0.6),
  );
}

test("a cell is marked only if it lies entirely inside the paper that marked it", () => {
  const W = 800;
  const H = 500;
  for (const cell of [8, 16, 32]) {
    const cards = board(60, W, H);
    const cov = createCoverage(W, H, cell);
    cards.forEach((q, i) => {
      cov.cover(i, q);
    });
    for (let r = 0; r < cov.rows; r++)
      for (let c = 0; c < cov.cols; c++) {
        const i = cov.top[r * cov.cols + c];
        if (i < 0) continue;
        for (const [x, y] of [
          [c, r],
          [c + 1, r],
          [c, r + 1],
          [c + 1, r + 1],
        ])
          assert.ok(inside(cards[i], x * cell, y * cell), `cell ${c},${r} (${cell} px) outside card ${i}`);
      }
  }
});

test("type it calls hidden is hidden everywhere, by paper of a later placement", () => {
  const W = 800;
  const H = 500;
  const cards = board(80, W, H);
  const cov = createCoverage(W, H, 16);
  cards.forEach((q, i) => {
    cov.cover(i, q);
  });
  let hiddenCount = 0;
  for (let k = 0; k < 4000; k++) {
    const index = Math.floor(rnd() * cards.length);
    const pts = card(rnd() * W, rnd() * H, 5 + rnd() * 40, 3 + rnd() * 15, (rnd() - 0.5) * 0.6);
    if (!cov.hidden(index, pts)) continue;
    hiddenCount++;
    // Every point of the box (on the canvas) is inside some later card.
    const xs = pts.filter((_, i) => i % 2 === 0);
    const ys = pts.filter((_, i) => i % 2 === 1);
    for (let x = Math.max(0, Math.min(...xs)); x <= Math.min(W, Math.max(...xs)); x += 2)
      for (let y = Math.max(0, Math.min(...ys)); y <= Math.min(H, Math.max(...ys)); y += 2)
        assert.ok(
          cards.some((q, j) => j > index && inside(q, x, y)),
          `point ${x},${y} shows, yet type of card ${index} was called hidden`,
        );
  }
  assert.ok(hiddenCount > 200, `only ${hiddenCount} hidden: the test doesn't exercise much`);
});

test("paper of several cards together hides what none hides alone", () => {
  const cov = createCoverage(400, 200, 8);
  // Two cards side by side, a word under the seam between them.
  cov.cover(1, card(100, 100, 100, 80, 0));
  cov.cover(2, card(300, 100, 100, 80, 0));
  const word = card(200, 100, 40, 10, 0);
  assert.equal(cov.hidden(0, word), true);
  assert.equal(cov.hidden(1, word), false); // card 1's own type isn't hidden by card 1
});
