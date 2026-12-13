// Pass 2's shaders in their own form (`own`): the plain form's lines, with each kind's distance,
// type's lookup and a gradient's ramp under a branch of their own, the clip only for a shape that
// has one, and the clip's cos and sin from the vertex shader.
import assert from "node:assert/strict";
import { test } from "node:test";
import { shapeFragment, shapeVertex } from "../src/draw/glsl.js";

/** main()'s lines, trimmed. */
const lines = (/** @type {string} */ s) =>
  s
    .slice(s.indexOf("void main() {"))
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
/** The lines `a` has more often than `b`, each as many times as it has it more, sorted. */
const only = (/** @type {string[]} */ a, /** @type {string[]} */ b) => {
  const left = new Map();
  for (const l of b) left.set(l, (left.get(l) ?? 0) + 1);
  return a
    .filter((l) => {
      const n = left.get(l) ?? 0;
      if (n) left.set(l, n - 1);
      return !n;
    })
    .sort();
};

test("own: off unless asked for, and the plain shaders have none of it", () => {
  for (const inks of [1, 3, 5]) {
    assert.equal(shapeFragment(inks), shapeFragment(inks, { own: false }));
    assert.ok(!/\bct\b/.test(shapeFragment(inks)));
    assert.notEqual(shapeFragment(inks, { own: true }), shapeFragment(inks));
  }
  assert.equal(shapeVertex(), shapeVertex(false));
  assert.ok(!/\bct\b/.test(shapeVertex()));
});

test("own: the fragment shader is the plain one's lines, under branches", () => {
  for (const inks of [1, 3, 5]) {
    const plain = shapeFragment(inks);
    const own = shapeFragment(inks, { own: true });
    // What the plain form does for every pixel and the own form doesn't.
    assert.deepEqual(
      only(lines(plain), lines(own)),
      [
        "float ccs = cos(c1.x);",
        "float csn = sin(c1.x);",
        "float d = dRect * sel(k, 0.0) + dEll * sel(k, 1.0) + dSeg * sel(k, 2.0) + dTri * sel(k, 3.0)",
        "+ dRectLine * sel(k, 5.0) + dEllLine * sel(k, 6.0);",
        "m = mix(m, glyphCut, sel(k, 4.0)) * g1.w;",
        "float ramp = mix(1.0, mix(s0.y, s0.z, mix(tLin, tRad, isRad)), isGrad);",
      ].sort(),
    );
    // What the own form adds: the branches (four that close by themselves), what each leaves in
    // `d`, `m` and `ramp`, and the outline's inset once more (each outline works out its own).
    assert.deepEqual(
      only(lines(own), lines(plain)),
      [
        "// A shape without a clip has half-sizes of 1e9, and its clip never cuts.",
        "if (c0.z < 1.0e8) {",
        "float ccs = ct.x;",
        "float csn = ct.y;",
        "float d = 0.0;",
        "if (k < 0.5) {",
        "d = dRect;",
        "} else if (k < 1.5) {",
        "d = dEll;",
        "} else if (k < 2.5) {",
        "d = dSeg;",
        "} else if (k < 3.5) {",
        "d = dTri;",
        "} else if (k < 4.5) {",
        "} else if (k < 5.5) {",
        "d = dRectLine;",
        "} else {",
        "// Outlines: the shape inset by half the width, as a band.",
        "vec2 ihb = max(hb - r1 * 0.5, vec2(0.0));",
        "d = dEllLine;",
        "if (k > 3.5 && k < 4.5) {",
        "m = mix(m, glyphCut, sel(k, 4.0));",
        "m = m * g1.w;",
        "float ramp = 1.0;",
        "if (isGrad > 0.5) {",
        "ramp = mix(1.0, mix(s0.y, s0.z, mix(tLin, tRad, isRad)), isGrad);",
        "}",
        "}",
        "}",
        "}",
      ].sort(),
    );
    // Each part sits under its own branch.
    const order = [
      "if (c0.z < 1.0e8) {",
      "float ccs = ct.x;",
      "if (clipD > 0.0) discard;",
      "if (c1.w > 0.5) {",
      "if (k < 0.5) {",
      "float dRect = ",
      "d = dRect;",
      "} else if (k < 1.5) {",
      "float dEll = ",
      "d = dEll;",
      "} else if (k < 2.5) {",
      "float dSeg = ",
      "d = dSeg;",
      "} else if (k < 3.5) {",
      "float dTri = ",
      "d = dTri;",
      "} else if (k < 4.5) {",
      "} else if (k < 5.5) {",
      "float dRectLine = ",
      "d = dRectLine;",
      "} else {",
      "float dEllLine = ",
      "d = dEllLine;",
      "float hard = ",
      "if (k > 3.5 && k < 4.5) {",
      "vec4 tx = texture(uAtlas, guv);",
      "m = mix(m, glyphCut, sel(k, 4.0));",
      "m = m * g1.w;",
      "if (isGrad > 0.5) {",
      "vec2 gdir = ",
      "ramp = mix(",
      "if (fs > 2.5) {",
      `o${inks - 1} = `,
    ];
    let at = own.indexOf("void main() {");
    for (const part of order) {
      const next = own.indexOf(part, at);
      assert.ok(next > at, `"${part}" in its place`);
      at = next;
    }
    assert.equal(own.split("flat in vec2 ct;\n").length, 2);
  }
});

test("own: the vertex shader works out the clip's cos and sin and passes them on", () => {
  const own = shapeVertex(true);
  assert.equal(own.split("flat out vec2 ct;\n").length, 2);
  assert.equal(own.split("  ct = vec2(cos(i7.w), sin(i7.w));\n").length, 2);
  // Nothing else differs.
  assert.equal(
    own.replace("flat out vec2 ct;\n", "").replace("  ct = vec2(cos(i7.w), sin(i7.w));\n", ""),
    shapeVertex(),
  );
});
