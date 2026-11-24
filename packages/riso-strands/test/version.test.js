// Unit tests run with Node's built-in runner (node:test), no browser (ADR-0004).
import assert from "node:assert/strict";
import { test } from "node:test";
import { VERSION } from "../src/index.js";

test("exports a semver version", () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
});
