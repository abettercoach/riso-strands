// The elliptical dot's threshold table (src/print/screens.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ellipticalSpot, ellipticalThresholds, LUT_SIZE } from "../src/print/screens.js";

test("elliptical thresholds rise from 0 to 1", () => {
  const t = ellipticalThresholds();
  assert.equal(t.length, LUT_SIZE);
  for (let k = 1; k < t.length; k++) assert.ok(t[k] >= t[k - 1], `threshold falls at ${k}`);
  assert.equal(t[0], 0);
  assert.equal(t[t.length - 1], 1);
});

test("elliptical dots chain near 40% and their holes part near 60%, as printers describe", () => {
  const t = ellipticalThresholds();
  // The tone at which the threshold first reaches a spot value.
  const tone = (/** @type {number} */ g) => t.findIndex((x) => x >= g) / (LUT_SIZE - 1);
  const chain = tone(ellipticalSpot(1 - 1e-6, 0));
  const part = tone(ellipticalSpot(0, 1 - 1e-6));
  assert.ok(Math.abs(chain - 0.39) < 0.02, `chains at ${chain}`);
  assert.ok(Math.abs(part - 0.61) < 0.02, `parts at ${part}`);
});
