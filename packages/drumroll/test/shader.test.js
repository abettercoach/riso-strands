// The print's shader, lean: the edges' fields are read at one point of the noise where they don't
// show, and nothing else in the shader changes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { printFragment } from "../src/print/shader.js";

/** @type {import("../src/print/shader.js").ShaderConfig} */
const APP = {
  inks: 3,
  screens: ["grain", "dot", "line"],
  effects: ["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift"],
  boiling: ["edges", "sheet"],
  pinned: true,
  cut: true,
  perInk: true,
};

test("lean: each of the edges' three fields per ink is placed in the noise by whether it shows", () => {
  const plain = printFragment({ ...APP, lean: false });
  const lean = printFragment(APP);
  assert.equal(printFragment({ ...APP, lean: true }), lean);
  assert.ok(!plain.includes("won") && !plain.includes("ron"));
  assert.equal(lean.split("float won = sign(A(fxWobble));").length, 2);
  assert.equal(lean.split("float ron = sign(A(fxEdges));").length, 2);
  for (let i = 0; i < APP.inks; i++) {
    assert.equal(lean.split(`sp${i} / tu * 0.15 * won + A(oWobble[${i}])`).length, 3);
    assert.equal(lean.split(`su${i} * 0.45 * ron + A(oEdges[${i}])`).length, 2);
  }
  // Nothing else differs: with the two factors taken out again it's the plain shader.
  const back = lean
    .replace(/\n {2}float won = sign\(A\(fxWobble\)\);\n {2}float ron = sign\(A\(fxEdges\)\);/, "")
    .replaceAll(" * won", "")
    .replaceAll(" * ron", "");
  assert.equal(back, plain);
});

test("lean: a print with no edges is the same shader", () => {
  const effects = (APP.effects ?? []).filter((e) => e !== "edges");
  assert.equal(printFragment({ ...APP, effects }), printFragment({ ...APP, effects, lean: false }));
});
