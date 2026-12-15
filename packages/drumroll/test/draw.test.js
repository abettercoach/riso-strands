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
    // The clip is left out only when both half-sizes say there is none, and a kind is picked by
    // sel() as in the plain form, so a kind neither knows has no distance in either.
    assert.deepEqual(
      only(lines(own), lines(plain)),
      [
        "// A shape without a clip has both half-sizes at 1e9 or more: a box that never cuts. Any other",
        "// clip is worked out, as the plain form does.",
        "if (c0.z < 1.0e9 || c0.w < 1.0e9) {",
        "float ccs = ct.x;",
        "float csn = ct.y;",
        "// The kinds are picked as the plain form picks them, by sel(): type, and a kind this shader",
        "// doesn't know, have no distance in either form.",
        "float d = 0.0;",
        "if (sel(k, 0.0) > 0.5) {",
        "d = dRect;",
        "} else if (sel(k, 1.0) > 0.5) {",
        "d = dEll;",
        "} else if (sel(k, 2.0) > 0.5) {",
        "d = dSeg;",
        "} else if (sel(k, 3.0) > 0.5) {",
        "d = dTri;",
        "} else if (sel(k, 5.0) > 0.5) {",
        "d = dRectLine;",
        "} else if (sel(k, 6.0) > 0.5) {",
        "// Outlines: the shape inset by half the width, as a band.",
        "vec2 ihb = max(hb - r1 * 0.5, vec2(0.0));",
        "d = dEllLine;",
        "if (sel(k, 4.0) > 0.5) {",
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
      "if (c0.z < 1.0e9 || c0.w < 1.0e9) {",
      "float ccs = ct.x;",
      "if (clipD > 0.0) discard;",
      "if (c1.w > 0.5) {",
      "if (sel(k, 0.0) > 0.5) {",
      "float dRect = ",
      "d = dRect;",
      "} else if (sel(k, 1.0) > 0.5) {",
      "float dEll = ",
      "d = dEll;",
      "} else if (sel(k, 2.0) > 0.5) {",
      "float dSeg = ",
      "d = dSeg;",
      "} else if (sel(k, 3.0) > 0.5) {",
      "float dTri = ",
      "d = dTri;",
      "} else if (sel(k, 5.0) > 0.5) {",
      "float dRectLine = ",
      "d = dRectLine;",
      "} else if (sel(k, 6.0) > 0.5) {",
      "float dEllLine = ",
      "d = dEllLine;",
      "float hard = ",
      "if (sel(k, 4.0) > 0.5) {",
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

// The image variant (placed pictures): only draws of a picture take it; others' source is unchanged.
const READ = [
  "  // The picture's tone: its separation at this point of its box (past the box, a grow band",
  "  // repeats the edge of what shows).",
  "  float picture = texture(uImage, mix(g2.xy, g2.zw, clamp((wp - g0.yz) / max(vec2(g0.w, g1.x), vec2(0.000001)), 0.0, 1.0))).r;",
].join("\n");
const TONE = "  ramp = ramp * picture;\n";

test("image: off unless asked for, and without it neither form has any of it", () => {
  for (const inks of [1, 3, 5])
    for (const own of [false, true]) {
      assert.equal(shapeFragment(inks, { own }), shapeFragment(inks, { own, image: false }));
      assert.ok(!/uImage|picture/.test(shapeFragment(inks, { own })));
    }
});

test("image: either form with one read at the top of main() and the tone multiplied in", () => {
  for (const inks of [1, 3, 5])
    for (const own of [false, true]) {
      const plain = shapeFragment(inks, { own });
      const img = shapeFragment(inks, { own, image: true });
      // Taking the variant's three additions out gives the source without it, character for character.
      const back = img
        .replace("uniform sampler2D uImage;\n", "")
        .replace(`void main() {\n${READ}\n`, "void main() {\n")
        .replace(TONE, "");
      assert.equal(back, plain);
      // The read is main()'s first statement (uniform control flow, so its derivatives are
      // defined); the tone comes once the ramp is settled, before the writes.
      assert.ok(img.includes(`void main() {\n${READ}\n  float grow = uGrow;`));
      const tone = img.indexOf(TONE);
      assert.ok(tone > img.lastIndexOf("ramp = mix(") && tone < img.indexOf("float cutMark"));
      assert.equal(img.split("texture(uImage").length, 2);
    }
});

test("image of several inks: one read per texture at the top of main(), each ink its own channel", () => {
  for (const inks of [1, 3, 5, 6])
    for (const own of [false, true])
      for (const textures of /** @type {const} */ ([1, 2])) {
        const plain = shapeFragment(inks, { own });
        const img = shapeFragment(inks, { own, image: textures });
        // The reads are main()'s first statements, one a texture.
        const main = img.slice(img.indexOf("void main() {\n"));
        const first = main.split("\n").slice(1, 6).join("\n");
        assert.ok(first.includes("vec4 picture = texture(uImage, puv);"));
        assert.equal(first.includes("vec4 picture1 = texture(uImage1, puv);"), textures === 2);
        assert.equal(img.split("texture(uImage").length - 1, textures);
        assert.ok(!img.includes("ramp = ramp * picture"));
        // Each ink's write takes its own channel (ink j: texture j >> 2, channel j & 3), and an ink
        // past the textures takes none.
        for (let j = 0; j < inks; j++) {
          const want = j < 4 * textures ? `picture${j >> 2 || ""}.${"rgba"[j & 3]}` : "0.0";
          assert.ok(
            img.includes(`  o${j} = vec4(uAmount[${j}] * ramp * ${want} * mk,`),
            `${inks} inks, ink ${j}`,
          );
        }
        // Taking the additions out gives the source without a picture, character for character.
        const reads = main.slice("void main() {\n".length, main.indexOf("  float grow = uGrow;"));
        let back = img
          .replace("uniform sampler2D uImage;\n", "")
          .replace("uniform sampler2D uImage1;\n", "")
          .replace(reads, "");
        back = back.replace(/ \* (picture1?\.[rgba]|0\.0) \* mk,/g, " * mk,");
        assert.equal(back, plain);
      }
});
