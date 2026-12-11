// The overprint table against the Demichel mix today's print computes.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deltaE2000,
  demichelMix,
  neugebauerPrimaries,
  overprintTable,
  sampleOverprintTable,
  xyzToLab,
} from "../src/index.js";

const SETS = [
  ["blue"],
  ["fluorescentPink", "blue"],
  ["fluorescentPink", "blue", "yellow"],
  ["black", "black", "black", "black"],
  ["black", "fluorescentPink", "blue", "yellow", "teal"],
  ["black", "fluorescentPink", "blue", "yellow", "teal", "orange"],
];

let seed = 1;
const rnd = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
/** Coverages: random, plus every solid/paper corner and the antialiased edges between them. */
function coverages(n) {
  const out = [];
  for (let i = 0; i < 3000; i++) out.push(Array.from({ length: n }, () => rnd()));
  for (let m = 0; m < 1 << n; m++) {
    out.push(Array.from({ length: n }, (_, k) => (m & (1 << k) ? 1 : 0)));
    out.push(Array.from({ length: n }, (_, k) => (m & (1 << k) ? 1 : rnd() < 0.5 ? 0 : rnd())));
  }
  return out;
}

/** Linear sRGB → CIELAB (D65), for ΔE. */
function lab(rgb) {
  const [r, g, b] = rgb;
  const xyz = [
    0.4124 * r + 0.3576 * g + 0.1805 * b,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    0.0193 * r + 0.1192 * g + 0.9505 * b,
  ];
  return xyzToLab(xyz, [0.95047, 1, 1.08883]);
}

test("the table mixes exactly as the Demichel sum, 1 to 6 inks", () => {
  for (const inks of SETS) {
    const primaries = neugebauerPrimaries({ inks });
    const table = overprintTable(primaries);
    assert.equal(table.blocks, 1 << Math.max(0, inks.length - 3));
    for (const a of coverages(inks.length)) {
      const want = demichelMix(primaries, a);
      const got = sampleOverprintTable(table, a);
      for (let c = 0; c < 3; c++)
        assert.ok(Math.abs(got[c] - want[c]) < 1e-5, `${inks}: ${a} → ${got} vs ${want}`);
    }
  }
});

test("8-bit filter weights stay under ΔE2000 0.5 (a GPU's texture unit rounds them)", () => {
  const report = [];
  for (const inks of SETS) {
    const primaries = neugebauerPrimaries({ inks });
    const table = overprintTable(primaries);
    let worst = 0;
    let sum = 0;
    const all = coverages(inks.length);
    for (const a of all) {
      // The plates hold coverage in 8 bits already: compare at the coverage the print reads.
      const a8 = a.map((v) => Math.round(v * 255) / 255);
      const e = deltaE2000(
        lab(demichelMix(primaries, a8)),
        lab(sampleOverprintTable(table, a8, { weightBits: 8 })),
      );
      worst = Math.max(worst, e);
      sum += e;
    }
    report.push(`${inks.join("+")}: mean ${(sum / all.length).toFixed(3)}, worst ${worst.toFixed(3)}`);
    assert.ok(worst < 0.5, `${inks}: worst ΔE ${worst}`);
  }
  console.log(`ΔE2000, 8-bit weights vs exact:\n  ${report.join("\n  ")}`);
});
