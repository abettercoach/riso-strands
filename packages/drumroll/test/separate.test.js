// Separating a pixel into inks: the JS reference the GPU pass is tested against.
import assert from "node:assert/strict";
import { test } from "node:test";
import { separatePixel } from "../src/index.js";

const ink = (/** @type {object} */ more = {}) => ({
  style: /** @type {const} */ ("ink"),
  inks: [0],
  ...more,
});
const near = (/** @type {number} */ a, /** @type {number} */ b, eps = 1e-9) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`);

test("black prints full ink, white none, mid grey half", () => {
  assert.deepEqual(separatePixel([0, 0, 0, 1], ink(), 1), [1]);
  assert.deepEqual(separatePixel([1, 1, 1, 1], ink(), 1), [0]);
  near(separatePixel([0.5, 0.5, 0.5, 1], ink(), 1)[0], 0.5);
});

test("a colour separates by its Rec. 709 luma of the sRGB values", () => {
  near(separatePixel([1, 0, 0, 1], ink(), 1)[0], 1 - 0.2126);
  near(separatePixel([0, 1, 0, 1], ink(), 1)[0], 1 - 0.7152);
  near(separatePixel([0, 0, 1, 1], ink(), 1)[0], 1 - 0.0722);
  near(separatePixel([0.2, 0.4, 0.8, 1], ink(), 1)[0], 1 - (0.2126 * 0.2 + 0.7152 * 0.4 + 0.0722 * 0.8));
});

test("transparent is paper: alpha composites over white", () => {
  assert.deepEqual(separatePixel([0, 0, 0, 0], ink(), 1), [0]);
  near(separatePixel([0, 0, 0, 0.25], ink(), 1)[0], 0.25);
  near(separatePixel([0.5, 0.5, 0.5, 0.5], ink(), 1)[0], 0.25);
});

test("only inks[0] gets ink; the others none", () => {
  assert.deepEqual(separatePixel([0, 0, 0, 1], ink({ inks: [2] }), 4), [0, 0, 1, 0]);
  assert.deepEqual(separatePixel([0, 0, 0, 1], ink({ inks: [5] }), 6), [0, 0, 0, 0, 0, 1]);
});

test("density multiplies the amount, clamped to 1", () => {
  near(separatePixel([0.5, 0.5, 0.5, 1], ink({ density: 0.5 }), 1)[0], 0.25);
  near(separatePixel([0.75, 0.75, 0.75, 1], ink({ density: 2 }), 1)[0], 0.5);
  assert.equal(separatePixel([0.25, 0.25, 0.25, 1], ink({ density: 2 }), 1)[0], 1);
  assert.equal(separatePixel([0, 0, 0, 1], ink({ density: 0 }), 1)[0], 0);
});

test("brightness adds to the tone, clamped", () => {
  near(separatePixel([0.5, 0.5, 0.5, 1], ink({ brightness: 0.25 }), 1)[0], 0.25);
  near(separatePixel([0.5, 0.5, 0.5, 1], ink({ brightness: -0.25 }), 1)[0], 0.75);
  assert.equal(separatePixel([0, 0, 0, 1], ink({ brightness: 1 }), 1)[0], 0);
  assert.equal(separatePixel([1, 1, 1, 1], ink({ brightness: -1 }), 1)[0], 1);
});

test("contrast scales about mid grey, clamped; -1 is flat grey", () => {
  near(separatePixel([0.25, 0.25, 0.25, 1], ink({ contrast: 1 }), 1)[0], 1);
  near(separatePixel([0.4, 0.4, 0.4, 1], ink({ contrast: 1 }), 1)[0], 0.7);
  near(separatePixel([0.4, 0.4, 0.4, 1], ink({ contrast: -0.5 }), 1)[0], 0.55);
  for (const v of [0, 0.3, 1]) near(separatePixel([v, v, v, 1], ink({ contrast: -1 }), 1)[0], 0.5);
  near(separatePixel([0.5, 0.5, 0.5, 1], ink({ contrast: 0.7 }), 1)[0], 0.5);
});

test("invert prints the negative, after the tone settings", () => {
  assert.equal(separatePixel([0, 0, 0, 1], ink({ invert: true }), 1)[0], 0);
  assert.equal(separatePixel([1, 1, 1, 1], ink({ invert: true }), 1)[0], 1);
  assert.equal(separatePixel([0, 0, 0, 0], ink({ invert: true }), 1)[0], 1);
  near(separatePixel([0.5, 0.5, 0.5, 1], ink({ invert: true, brightness: 0.25 }), 1)[0], 0.75);
});

test("amounts stay within 0–1 for every setting at its limits", () => {
  for (const density of [0, 1, 2])
    for (const brightness of [-1, 0, 1])
      for (const contrast of [-1, 0, 1])
        for (const invert of [false, true])
          for (const v of [0, 0.1, 0.5, 0.9, 1]) {
            const [a] = separatePixel([v, v, v, v], ink({ density, brightness, contrast, invert }), 1);
            assert.ok(a >= 0 && a <= 1, `${a}`);
          }
});

test("bad settings throw: unknown style, an ink not in the press, values out of range", () => {
  const px = [0, 0, 0, 1];
  assert.throws(() => separatePixel(px, /** @type {any} */ ({ style: "match", inks: [0] }), 1), /unknown/);
  assert.throws(() => separatePixel(px, ink({ inks: [1] }), 1), /isn't one of the 1 inks/);
  assert.throws(() => separatePixel(px, ink({ inks: [] }), 1), /isn't one of/);
  assert.throws(() => separatePixel(px, ink({ density: 2.5 }), 1), /density/);
  assert.throws(() => separatePixel(px, ink({ brightness: -1.5 }), 1), /brightness/);
  assert.throws(() => separatePixel(px, ink({ contrast: Number.NaN }), 1), /contrast/);
});

// A grey pixel of tone t (0 black to 1 white).
const grey = (/** @type {number} */ t) => [t, t, t, 1];

test("posterize: each band one ink solid or nothing, edges exactly at from", () => {
  const bands = [
    { from: 0, ink: 0 },
    { from: 0.25, ink: 1 },
    { from: 0.5, ink: null },
    { from: 0.75, ink: { 2: 0.5, 0: 1 } },
  ];
  const P = (/** @type {object} */ more = {}) => ({
    style: /** @type {const} */ ("posterize"),
    bands,
    ...more,
  });
  assert.deepEqual(separatePixel(grey(0), P(), 3), [1, 0, 0]);
  assert.deepEqual(separatePixel(grey(0.2499), P(), 3), [1, 0, 0]);
  assert.deepEqual(separatePixel(grey(0.25), P(), 3), [0, 1, 0]);
  assert.deepEqual(separatePixel(grey(0.4999), P(), 3), [0, 1, 0]);
  // A band with no ink prints nothing.
  assert.deepEqual(separatePixel(grey(0.5), P(), 3), [0, 0, 0]);
  assert.deepEqual(separatePixel(grey(0.75), P(), 3), [1, 0, 0.5]);
  assert.deepEqual(separatePixel(grey(1), P(), 3), [1, 0, 0.5]);
  // Transparent is white; tone settings come first (invert: black falls in the last band).
  assert.deepEqual(separatePixel([0, 0, 0, 0], P(), 3), [1, 0, 0.5]);
  assert.deepEqual(separatePixel(grey(0), P({ invert: true }), 3), [1, 0, 0.5]);
  // Density, one for all or by ink, applied last and clamped.
  assert.deepEqual(separatePixel(grey(0.8), P({ density: 0.5 }), 3), [0.5, 0, 0.25]);
  assert.deepEqual(separatePixel(grey(0.8), P({ density: { 2: 2 } }), 3), [1, 0, 1]);
  assert.deepEqual(separatePixel(grey(0.8), P({ density: { 0: 0 } }), 3), [0, 0, 0.5]);
  // Rejected: unsorted, the first not at 0, more than 8, an ink past the press's, no bands.
  const bad = (/** @type {any} */ b, /** @type {RegExp} */ re) =>
    assert.throws(() => separatePixel(grey(0), P({ bands: b }), 3), re);
  bad(
    [
      { from: 0, ink: 0 },
      { from: 0.5, ink: 1 },
      { from: 0.4, ink: 2 },
    ],
    /sorted/,
  );
  bad(
    [
      { from: 0, ink: 0 },
      { from: 0.5, ink: 1 },
      { from: 0.5, ink: 2 },
    ],
    /sorted/,
  );
  bad([{ from: 0.1, ink: 0 }], /first starts at 0/);
  bad(
    Array.from({ length: 9 }, (_, i) => ({ from: i / 9, ink: 0 })),
    /1 to 8/,
  );
  bad([{ from: 0, ink: 3 }], /isn't one of the 3/);
  bad([], /1 to 8/);
  assert.equal(
    separatePixel(
      grey(0),
      P({ bands: Array.from({ length: 8 }, (_, i) => ({ from: i / 8, ink: 0 })) }),
      3,
    )[0],
    1,
  );
});

test("channels: c = 1 − r, m = 1 − g, y = 1 − b over white; black takes out the grey only when it goes somewhere", () => {
  const C = (/** @type {object} */ more = {}) => ({
    style: /** @type {const} */ ("channels"),
    channels: { c: 0, m: 1, y: 2, k: 3 },
    ...more,
  });
  const noK = { channels: { c: 0, m: 1, y: 2 } };
  // Pure colours.
  assert.deepEqual(separatePixel([1, 0, 0, 1], C(), 4), [0, 1, 1, 0]);
  assert.deepEqual(separatePixel([0, 1, 0, 1], C(), 4), [1, 0, 1, 0]);
  assert.deepEqual(separatePixel([0, 0, 1, 1], C(), 4), [1, 1, 0, 0]);
  assert.deepEqual(separatePixel([0, 1, 1, 1], C(), 4), [1, 0, 0, 0]);
  assert.deepEqual(separatePixel([1, 1, 1, 1], C(), 4), [0, 0, 0, 0]);
  // Greys: all black with k, all three without.
  assert.deepEqual(separatePixel(grey(0), C(), 4), [0, 0, 0, 1]);
  assert.deepEqual(separatePixel(grey(0.25), C(), 4), [0, 0, 0, 0.75]);
  assert.deepEqual(separatePixel(grey(0.25), C(noK), 4), [0.75, 0.75, 0.75, 0]);
  // A colour with grey in it: the grey to black.
  const mixed = separatePixel([0.2, 0.6, 0.6, 1], C(), 4);
  for (const [i, v] of [0.4, 0, 0, 0.4].entries()) near(mixed[i], v, 1e-12);
  // Transparent is white: no ink; half transparent black is half grey.
  assert.deepEqual(separatePixel([0, 0, 0, 0], C(), 4), [0, 0, 0, 0]);
  assert.deepEqual(separatePixel([0, 0, 0, 0.5], C(), 4), [0, 0, 0, 0.5]);
  // Strength, density by ink, a channel to several inks or none, two to one (they add, clamped).
  assert.deepEqual(separatePixel([0, 1, 1, 1], C({ strength: { c: 0.5 } }), 4), [0.5, 0, 0, 0]);
  assert.deepEqual(separatePixel([0, 1, 1, 1], C({ density: { 0: 0.25 } }), 4), [0.25, 0, 0, 0]);
  assert.deepEqual(separatePixel([0, 1, 1, 1], C({ channels: { c: { 0: 1, 2: 0.5 } } }), 3), [1, 0, 0.5]);
  assert.deepEqual(separatePixel([0, 0, 1, 1], C({ channels: { c: 0, m: 0 } }), 1), [1]);
  assert.deepEqual(separatePixel([0.5, 0.5, 1, 1], C({ channels: { c: 0, m: 0 } }), 1), [1]);
  assert.deepEqual(separatePixel([0.75, 0.75, 1, 1], C({ channels: { c: 0, m: 0 } }), 1), [0.5]);
  // Rejected: nothing goes anywhere, an unknown channel, a strength out of range.
  assert.throws(() => separatePixel(grey(0), C({ channels: {} }), 4), /none goes anywhere/);
  assert.throws(() => separatePixel(grey(0), C({ channels: { r: 0 } }), 4), /channel "r"/);
  assert.throws(() => separatePixel(grey(0), C({ strength: { c: 3 } }), 4), /strength\.c/);
});
