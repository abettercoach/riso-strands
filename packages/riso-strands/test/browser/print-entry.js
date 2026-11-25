// Test-only bundle entry: exposes internals the browser tests need, without adding them to the
// library's public API.
import { linearToSrgb8, neugebauerPrimaries } from "../../src/color/index.js";
import { createPrinter } from "../../src/print/printer.js";

// @ts-expect-error test hook
window.__risoTest = { createPrinter, neugebauerPrimaries, linearToSrgb8 };
