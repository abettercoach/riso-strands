// Reading a stamp's coverage back from a canvas (ADR-0016, ADR-0017).
import assert from "node:assert/strict";
import { test } from "node:test";
import { coverageOf } from "../src/distance.js";

/** @param {number[]} reds */
const img = (reds) => ({
  width: reds.length,
  height: 1,
  data: new Uint8ClampedArray(reds.flatMap((r) => [r, r, r, 255])),
});

test("read-back noise near empty and full is cleared; antialiased edges are kept", () => {
  assert.deepEqual(
    [...coverageOf(/** @type {any} */ (img([0, 1, 2, 3, 128, 252, 253, 254, 255])))],
    [0, 0, 0, 3, 128, 252, 255, 255, 255],
  );
});
