// The test board for spike 06: N objects (rounded rectangles and ellipses), each with a cut
// pattern and an ink amount per drum, moving every frame. Shared by the WebGL and WebGPU pages.
// Not library code.
//
// One object = 16 floats ("stride"), in this order:
//   0 cx   1 cy   2 rot   3 hw        center (px from the canvas center), turn (rad), half width
//   4 hh   5 r    6 kind  7 patAngle  half height, corner radius, 0 rect / 1 ellipse, stripe angle
//   8 patSpacing  9 patWeight         stripe period (px), share of each period that keeps ink (1 = solid)
//  10 a0  11 a1  12 a2                ink amount in drums 0, 1, 2 (0 = knocked out of that drum)
//  13–15 unused

(function () {
  "use strict";
  const STRIDE = 16;

  // Small repeatable random numbers, so every run and every page draws the same board.
  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createBoard(n, w, h, seed = 53) {
    const r = rng(seed);
    const data = new Float32Array(n * STRIDE);
    // Where each object wanders: a home, a radius and a speed.
    const motion = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE;
      const kind = r() < 0.5 ? 0 : 1;
      const hw = 12 + r() * 60;
      const hh = 12 + r() * 45;
      data[o + 3] = hw;
      data[o + 4] = hh;
      data[o + 5] = kind === 0 ? r() * Math.min(hw, hh) * 0.6 : 0;
      data[o + 6] = kind;
      data[o + 7] = r() * Math.PI;
      data[o + 8] = 4 + r() * 10;
      data[o + 9] = r() < 0.3 ? 1 : 0.3 + r() * 0.5;
      // Ink amounts: every object prints in drum 0; in drums 1 and 2 some are knocked out (0).
      data[o + 10] = 0.3 + r() * 0.7;
      data[o + 11] = r() < 0.4 ? 0 : r();
      data[o + 12] = r() < 0.6 ? 0 : 0.5 + r() * 0.5;
      const m = i * 6;
      motion[m] = (r() - 0.5) * w * 0.9;
      motion[m + 1] = (r() - 0.5) * h * 0.9;
      motion[m + 2] = 20 + r() * 80;
      motion[m + 3] = 0.3 + r() * 1.2;
      motion[m + 4] = r() * Math.PI * 2;
      motion[m + 5] = (r() - 0.5) * 2;
    }
    const board = { n, data, motion, stride: STRIDE };
    move(board, 0);
    return board;
  }

  // Every object moves and turns every frame (the worst case: a whole board being dragged).
  function move(board, t) {
    const { n, data, motion } = board;
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE;
      const m = i * 6;
      const a = motion[m + 4] + t * motion[m + 3];
      data[o] = motion[m] + Math.cos(a) * motion[m + 2];
      data[o + 1] = motion[m + 1] + Math.sin(a * 1.3) * motion[m + 2];
      data[o + 2] = motion[m + 5] * t;
    }
  }

  window.Board = { createBoard, move, STRIDE };
})();
