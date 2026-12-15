// The print shader's source, without a GPU.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EFFECTS, printSource } from "../src/print/source.js";

test("five drums, pinned and cut, every effect: at most 16 textures (a GPU's minimum)", () => {
  for (const screen of /** @type {const} */ (["dot", "grain", "bayer", "line", "solid"])) {
    const src = printSource({
      drums: 5,
      screens: Array(5).fill(screen),
      effects: [...EFFECTS],
      boiling: [],
      pinned: true,
      cut: true,
    });
    const textures = (src.match(/uniformTexture\(/g) ?? []).length;
    assert.ok(textures <= 16, `${screen}: ${textures} textures`);
  }
});
