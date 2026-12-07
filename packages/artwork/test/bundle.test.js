// The single-file build loads where shaping isn't needed (ADR-0017): in a bare Node `vm` context
// (no TextDecoder, no fonts), `riso.artwork.parse` works, and HarfBuzz isn't started.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

test("the single-file build parses artwork in a bare vm context, without starting the shaper", () => {
  const code = readFileSync(new URL("../dist/riso-strands-artwork.js", import.meta.url), "utf8");
  const context = vm.createContext({ console });
  context.globalThis = context;
  vm.runInContext(code, context);
  const parsed = context.riso.artwork.parse({
    schema: "riso-artwork",
    version: 1,
    units: "px",
    items: [{ type: "text", x: 0, y: 0, w: 100, h: 40, text: "Hello", inks: { 0: 1 } }],
  });
  assert.deepEqual([...parsed.errors], []);
  assert.equal(parsed.artwork.items.length, 1);
  assert.equal(typeof context.TextDecoder, "undefined");
});
