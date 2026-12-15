// The JS color model against the Python reference (tools/color-data/gen.py → fixtures/color.json).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  deltaE2000,
  INKS,
  inkFilm,
  linearToSrgb8,
  neugebauerPrimaries,
  overlapSpectrum,
  spectrumToLab,
  spectrumToLinearRGB,
  srgb8ToLinear,
} from "../src/color/index.js";

const fx = JSON.parse(readFileSync(new URL("fixtures/color.json", import.meta.url), "utf8"));

/** @param {ArrayLike<number>} got @param {ArrayLike<number>} want @param {number} tol @param {string} what */
function close(got, want, tol, what) {
  assert.equal(got.length, want.length, `${what}: length`);
  for (let i = 0; i < want.length; i++) {
    assert.ok(Math.abs(got[i] - want[i]) <= tol, `${what}[${i}]: ${got[i]} vs ${want[i]}`);
  }
}

test("ink table: 77 inks, 9 measured, 36 bands each, provenance on every ink", () => {
  const inks = Object.values(INKS);
  assert.equal(inks.length, 77);
  assert.equal(inks.filter((i) => i.measured).length, 9);
  for (const ink of inks) {
    assert.equal(ink.solid.length, 36);
    assert.equal(ink.paper.length, 36);
    assert.ok(ink.source.length > 0);
  }
});

test("single-ink swatches match the reference: spectrum, linear RGB, Lab", () => {
  for (const [id, want] of Object.entries(fx.swatches)) {
    const R = overlapSpectrum([{ film: inkFilm(id), density: 1 }]);
    close(R, want.spectrum, 1e-12, `${id} spectrum`);
    close(spectrumToLinearRGB(R), want.linearRGB, 1e-12, `${id} linear RGB`);
    close(spectrumToLab(R), want.lab, 1e-9, `${id} Lab`);
  }
});

test("Neugebauer primaries for 1–6 drums, orders, densities and papers match the reference", () => {
  for (const c of fx.primaries) {
    const got = neugebauerPrimaries({ inks: c.inks, density: c.density, order: c.order, paper: c.paper });
    assert.equal(got.length, 3 << c.inks.length);
    close(got, c.primaries.flat(), 1e-6, `${c.inks.join("+")} order ${c.order}`);
  }
});

test("print order changes overlaps but not single inks", () => {
  const a = neugebauerPrimaries({ inks: ["blue", "yellow"], order: [0, 1] });
  const b = neugebauerPrimaries({ inks: ["blue", "yellow"], order: [1, 0] });
  close(a.subarray(0, 9), b.subarray(0, 9), 0, "paper and single inks");
  assert.ok(Math.abs(a[9] - b[9]) + Math.abs(a[10] - b[10]) + Math.abs(a[11] - b[11]) > 0.01);
});

test("ΔE2000 matches colour-science", () => {
  for (const { a, b, dE2000 } of fx.deltaE2000) {
    assert.ok(Math.abs(deltaE2000(a, b) - dE2000) < 1e-9, `${a} / ${b}`);
  }
});

test("measured two-ink overprints: same predictions and mean ΔE2000 (the fit's 5.8)", () => {
  let sum = 0;
  for (const r of fx.overprints) {
    const film = (/** @type {number[]} */ s) => s.map((v, i) => (v - fx.rs) / (r.paper[i] - fx.rs));
    const R = overlapSpectrum(
      [
        { film: film(r.under), density: 1 },
        { film: film(r.over), density: 1 },
      ],
      r.paper,
    );
    const lab = spectrumToLab(R);
    close(lab, r.predictedLab, 1e-9, r.name);
    sum += deltaE2000(lab, spectrumToLab(r.stack));
  }
  const mean = sum / fx.overprints.length;
  assert.ok(Math.abs(mean - fx.overprintMeanDE2000) < 1e-9);
  assert.ok(Math.abs(mean - 5.8) < 0.1, `mean ΔE2000 ${mean}`);
});

test("sRGB helpers round-trip 8-bit values", () => {
  for (let v = 0; v <= 255; v++) assert.equal(linearToSrgb8(srgb8ToLinear(v)), v);
});

test("bad input fails loudly", () => {
  assert.throws(() => neugebauerPrimaries({ inks: [] }), /1 to 6 drums/);
  assert.throws(() => neugebauerPrimaries({ inks: Array(7).fill("blue") }), /1 to 6 drums/);
  assert.throws(() => neugebauerPrimaries({ inks: ["blue", "red"], order: [0, 0] }), /order/);
  assert.throws(() => neugebauerPrimaries({ inks: ["nope"] }), /unknown ink "nope"\.$/);
  assert.throws(() => neugebauerPrimaries({ inks: ["fluorescentPnk"] }), /Did you mean "fluorescentPink"\?/);
});
