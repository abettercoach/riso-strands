// Packing numbers into 8-bit texels: about five significant digits, signs, zero.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pack, unpack } from "../src/pack.js";

test("packed numbers come back to about 1 part in 100,000", () => {
  const b = new Uint8Array(3);
  for (const v of [
    0,
    1,
    -1,
    0.5,
    1 / 3,
    Math.PI,
    -2.75,
    0.0001234,
    360,
    1919.123,
    -1079.877,
    12345.678,
    1e6,
    0.999999,
  ]) {
    pack(v, b, 0);
    const got = unpack(b, 0);
    if (v === 0) assert.equal(got, 0);
    else assert.ok(Math.abs(got - v) <= Math.abs(v) * 2 ** -17, `${v} came back as ${got}`);
  }
});
