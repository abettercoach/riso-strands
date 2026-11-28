// Test-only bundle entry: exposes internals the browser tests need, without adding them to the
// library's public API.
import { deltaE2000, linearToSrgb8, neugebauerPrimaries, srgb8ToLinear } from "../../src/color/index.js";
import { createPrinter } from "../../src/print/printer.js";
import { bayerTexture, ellipticalTexture } from "../../src/print/screens.js";

// @ts-expect-error test hook
window.__risoTest = {
  createPrinter,
  neugebauerPrimaries,
  linearToSrgb8,
  srgb8ToLinear,
  deltaE2000,
  ellipticalTexture,
  bayerTexture,
};
