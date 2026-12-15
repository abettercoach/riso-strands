// Runs (a placement's tint, its run number) are variants of the passes and the print: with no runs,
// every shader they compile is the one 0.3.0-fresh.5 compiled, character for character.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as draw from "../src/draw/glsl.js";
import { SCREENS } from "../src/print/screens.js";
import * as print from "../src/print/shader.js";
import { shaderDigests } from "./shader-list.js";

const FRESH5 = JSON.parse(readFileSync(new URL("./fixtures/shaders-fresh5.json", import.meta.url), "utf8"));

test("with no runs, every shader source is fresh.5's", () => {
  const now = shaderDigests({ draw, print, screens: SCREENS });
  assert.equal(now.count, FRESH5.count);
  assert.deepEqual(now.digests, FRESH5.digests);
});

test("the runs variants are other sources", () => {
  for (const inks of [1, 3, 6])
    for (const own of [false, true]) {
      assert.notEqual(draw.shapeFragment(inks, { own, runs: true }), draw.shapeFragment(inks, { own }));
      assert.ok(draw.shapeFragment(inks, { own, runs: true }).includes("ramp * vTint * mk"));
    }
  assert.notEqual(draw.shapeVertex(true, true), draw.shapeVertex(true));
  const config = /** @type {const} */ ({
    inks: 3,
    screens: ["grain", "dot", "line"],
    pinned: true,
    cut: true,
    perInk: true,
  });
  const runs = print.printFragment({ ...config, runs: 2 });
  assert.notEqual(runs, print.printFragment(config));
  // Any number of runs is the same source.
  assert.equal(print.printFragment({ ...config, runs: 400 }), runs);
  // One read of the marks plate gives the run (two bytes) and the pinned mark, scaled to the
  // plate's size; the run's info is one texel of the runs texture.
  assert.equal(
    runs.split("texelFetch(uPlate3, ivec2(px * vec2(textureSize(uPlate3, 0)) / size), 0)").length,
    2,
  );
  assert.ok(runs.includes("int run = int(mk.b * 255.0 + 0.5) + (int(mk.a * 255.0 + 0.5) << 8);"));
  assert.ok(runs.includes("float pin = step(0.5, mk.g);"));
  // The run's info is in the Runs block after its header; past what the block holds, in the runs
  // texture.
  const head = print.runHeader(3);
  assert.ok(runs.includes(`vec4 runInfo = runData[${head} + re];`));
  assert.ok(!runs.includes("uRuns"));
  const tex = print.printFragment({ ...config, runs: 2, runTexture: true });
  assert.equal(tex.split("texelFetch(uRuns, ").length, 2);
  // Each ink's rows are the press's (run 0's, at the block's fixed index) until the runs have rows of
  // their own; then two more vec4s a pixel, and an ink's five rows only where its run's are read.
  assert.ok(!/runData\[rb/.test(runs));
  const rows = print.printFragment({ ...config, runs: 2, runRows: true });
  assert.equal(rows.split(`runData[${head} + re`).length, 4);
  assert.equal(rows.split("if (rmode == 2) {").length, 4);
  const rowsTex = print.printFragment({ ...config, runs: 2, runRows: true, runTexture: true });
  assert.equal(rowsTex.split("texelFetch(uRuns, ").length, 4 + 3 * 6);
});

test("the print by run reads its run's values at fixed places, and the clip only near an edge", () => {
  const config = {
    inks: 3,
    screens: ["dot", "line", "bayer"],
    effects: [],
    boiling: [],
    perInk: true,
    cut: true,
  };
  const drawn = print.printFragment({ ...config, runs: 2, runDraw: true });
  // No run read at the pixel, nothing indexed by it: the run is a uniform, its rows run 0's place.
  assert.ok(drawn.includes("int run = int(drawData[1].y + 0.5);"));
  assert.ok(!/runData\[[^\]]*re/.test(drawn));
  assert.ok(drawn.includes(`vec4 runData[${3 * print.RUN_INK_VEC4 + 1}]`));
  assert.ok(!/(run|draw)Data\[[^\]]*[a-z]/.test(drawn.replace(/runData\[\d+\]|drawData\[\d+\]/g, "")));
  assert.equal(drawn.split("if (near && raw").length, 4);
  const noClip = print.printFragment({ ...config, runs: 2, runDraw: true, runSplit: { clip: false } });
  assert.ok(!noClip.includes("near"));
  // Each run's depth is exact in a float and apart from the next in a 24-bit depth buffer.
  for (const k of [0, 1, 255, 65535]) {
    const z = print.runDepth(k);
    assert.equal(Math.fround(z), z);
    assert.ok(
      Math.round(((z + 1) / 2) * 0xffffff) !== Math.round(((print.runDepth(k + 1) + 1) / 2) * 0xffffff),
    );
  }
});
