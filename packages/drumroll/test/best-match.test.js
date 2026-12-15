// Best match's fixtures (tools/color-data/best_match.py → fixtures/best-match.json), checked with the
// JS colour model: the inputs it was built from, the colour each answer prints, and the bounds. The
// solver itself has no JS port yet; when it does, it is held to every amount here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deltaE2000, demichelMix, neugebauerPrimaries, srgb8ToLinear, xyzToLab } from "../src/color/index.js";

const fx = JSON.parse(readFileSync(new URL("fixtures/best-match.json", import.meta.url), "utf8"));
const M = fx.xyzFromLinear;
const wp = M.map((/** @type {number[]} */ row) => row[0] + row[1] + row[2]);
/** @param {number[]} rgb */
const lab = (rgb) =>
  xyzToLab(
    M.map((/** @type {number[]} */ row) => row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]),
    wp,
  );

test("best match fixtures: every ink set, the whole table, stable", () => {
  assert.deepEqual(
    fx.sets.map((/** @type {{name: string}} */ s) => s.name),
    ["black", "pink-blue", "yellow-pink-blue", "five", "five-black"],
  );
  for (const set of fx.sets) {
    assert.equal(set.amounts.length, fx.grid ** 3, set.name);
    // Re-solved with the primaries moved by 1e-6, no amount moved by as much as 1e-3.
    assert.ok(set.moved < 1e-3, `${set.name}: moved ${set.moved}`);
  }
});

test("best match fixtures: built from the JS model's primaries", () => {
  for (const set of fx.sets) {
    const got = neugebauerPrimaries({ inks: set.inks, paper: fx.paper });
    const want = set.primaries.flat();
    assert.equal(got.length, want.length);
    for (let i = 0; i < want.length; i++) assert.ok(Math.abs(got[i] - want[i]) < 1e-8, `${set.name}[${i}]`);
  }
});

test("best match fixtures: amounts in 0–1 under the ink limit", () => {
  for (const set of fx.sets) {
    set.amounts.forEach((/** @type {number[]} */ a, /** @type {number} */ i) => {
      assert.ok(
        a.every((x) => x >= 0 && x <= 1),
        `${set.name} point ${i}`,
      );
      assert.ok(a.reduce((s, x) => s + x, 0) <= fx.limit + 1e-4, `${set.name} point ${i}`);
    });
  }
});

test("best match fixtures: the colour a sample of answers prints, and its distance from the target", () => {
  const g = fx.grid;
  const paper = fx.paper.map(srgb8ToLinear);
  for (const set of fx.sets) {
    const P = set.primaries.flat();
    set.sample.forEach((/** @type {number} */ i, /** @type {number} */ k) => {
      const what = `${set.name} point ${i}`;
      const rgb = demichelMix(P, set.amounts[i], fx.yn);
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(rgb[c] - set.linearRGB[k][c]) < 1e-5, what);
      // The target: the grid point's sRGB on the paper (media-relative), r slowest, b fastest.
      const ijk = [Math.floor(i / (g * g)), Math.floor(i / g) % g, i % g];
      const target = lab(ijk.map((n, c) => srgb8ToLinear((n / (g - 1)) * 255) * paper[c]));
      assert.ok(Math.abs(deltaE2000(lab(rgb), target) - set.dE2000[k]) < 1e-3, what);
    });
  }
});

test("best match fixtures: white is the paper and prints no ink in an 8-bit table", () => {
  // The neighbour term leaves white about 0.001 of an ink; an RGBA8 table stores it as 0.
  for (const set of fx.sets) {
    const white = set.amounts[fx.grid ** 3 - 1];
    assert.ok(
      white.every((/** @type {number} */ x) => Math.round(x * 255) === 0),
      set.name,
    );
  }
});
