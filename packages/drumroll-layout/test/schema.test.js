// The schema: parsing, unknown fields, limits for untrusted artwork, versions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LIMITS, parse } from "../src/index.js";

const card = (/** @type {any[]} */ items, extra = {}) => ({
  schema: "riso-artwork",
  version: 1,
  units: "px",
  swatches: { a: { inks: { 0: 1 } } },
  items: [{ type: "frame", w: 360, h: 360, corner: 8, items }],
  ...extra,
});

test("valid artwork parses, and fields the package doesn't know are kept", () => {
  const a = card([
    { type: "rect", x: 0, y: 0, w: 360, h: 360, swatch: "a", appNote: "keep me" },
    {
      type: "text",
      x: 10,
      y: 20,
      w: 300,
      h: 80,
      text: "belonging",
      size: 40,
      inks: { 1: { from: 1, to: 0, angle: 90 } },
      knockout: true,
      overlap: -1.1,
      stretch: [1.2, 1],
      outline: { width: 3, swatch: "a" },
    },
    {
      type: "group",
      mask: [{ type: "ellipse", x: 30, y: 30, w: 300, h: 300 }],
      items: [
        {
          type: "ellipse",
          x: 0,
          y: 0,
          w: 20,
          h: 20,
          swatch: "paper",
          pattern: { kind: "rings", origin: [0, 1] },
        },
      ],
    },
    { type: "sticker", anything: 1 },
  ]);
  const r = parse(JSON.stringify(a));
  assert.deepEqual(r.errors, []);
  assert.equal(r.artwork.items[0].items[0].appNote, "keep me");
  assert.deepEqual(r.artwork.items[0].items[3], { type: "sticker", anything: 1 });
  assert.deepEqual(r.artwork.items[0].items[1].inks, { 1: { from: 1, to: 0, angle: 90 } });
});

test("stencil: cut or screened, on any object", () => {
  const ok = parse(
    JSON.stringify(
      card([
        { type: "text", x: 0, y: 0, w: 100, h: 40, text: "big", size: 30, stencil: "screened" },
        { type: "group", stencil: "cut", items: [{ type: "rect", x: 0, y: 0, w: 10, h: 10, swatch: "a" }] },
      ]),
    ),
  );
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.artwork.items[0].items[0].stencil, "screened");
  assert.equal(ok.artwork.items[0].items[1].stencil, "cut");
  const bad = parse(JSON.stringify(card([{ type: "rect", x: 0, y: 0, w: 10, h: 10, stencil: "line" }])));
  assert.ok(bad.errors.some((e) => e.path.endsWith("stencil")));
});

test("untrusted artwork: unknown fields and types dropped, values clamped, limits enforced", () => {
  const r = parse(
    card([
      { type: "rect", x: 0, y: 0, w: 1e9, h: 10, inks: { 0: 3 }, appNote: 1 },
      { type: "sticker" },
      { type: "text", x: 0, y: 0, w: 10, h: 10, text: "x", weight: 5000 },
    ]),
    { untrusted: true },
  );
  assert.deepEqual(r.errors, []);
  const [rect, text] = r.artwork.items[0].items;
  assert.equal(rect.appNote, undefined);
  assert.equal(rect.w, 360 * LIMITS.span);
  assert.equal(rect.inks[0], 1);
  assert.equal(text.weight, 1000);
  assert.equal(r.artwork.items[0].items.length, 2);
  assert.ok(r.warnings.length >= 4);

  const many = Array.from({ length: 600 }, () => ({ type: "rect", x: 0, y: 0, w: 1, h: 1 }));
  assert.match(parse(card(many), { untrusted: true }).errors[0].message, /more than 512 objects/);
  const long = { type: "text", x: 0, y: 0, w: 1, h: 1, text: "a".repeat(2001) };
  assert.match(parse(card([long]), { untrusted: true }).errors[0].message, /longer than 2000/);
  assert.equal(parse(card(many), { untrusted: true, limits: { objects: 1000 } }).errors.length, 0);
});

test("errors: bad values, unknown swatches, newer versions, not JSON", () => {
  const bad = parse(
    card([{ type: "rect", x: Number.NaN, y: 0, w: 1, h: 1, swatch: "nope", mode: "multiply" }]),
  );
  assert.equal(bad.artwork, null);
  assert.deepEqual(
    bad.errors.map((e) => e.path),
    ["items[0].items[0].swatch", "items[0].items[0].mode", "items[0].items[0].x"],
  );
  assert.match(parse(card([], { version: 2 })).errors[0].message, /newer/);
  assert.match(parse("{oops").errors[0].message, /not JSON/);
  assert.match(parse({ schema: "other", items: [] }).errors[0].message, /riso-artwork/);
  const deep = /** @type {any} */ ({ type: "group", items: [] });
  let g = deep;
  for (let i = 0; i < 10; i++) g = g.items[0] = { type: "group", items: [] };
  assert.match(parse(card([deep])).errors[0].message, /nested deeper/);
});

test('"__proto__" as a swatch id is refused, and the count of 64 holds', () => {
  const sw = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`s${i}`, { inks: { 0: 1 } }]));
  const json = JSON.stringify({ schema: "riso-artwork", version: 1, units: "px", swatches: sw, items: [] });
  const r = parse(json.replace('{"s0"', '{"__proto__":{"inks":{"0":1}},"s0"'));
  assert.deepEqual(
    r.errors.map((e) => e.path),
    ["swatches.__proto__"],
  );
  assert.equal(r.artwork, null);
  // A 65th swatch under another id is past the limit.
  const r65 = parse(json.replace('{"s0"', '{"extra":{"inks":{"0":1}},"s0"'));
  assert.match(r65.errors[0].message, /at most 64 swatches/);
});

test("a drum index is 0 to 5, as the message says: 6 to 9 are refused", () => {
  const at = (/** @type {string} */ k) =>
    parse(card([{ type: "rect", x: 0, y: 0, w: 10, h: 10, inks: { [k]: 1 } }])).errors.map((e) => e.path);
  for (const k of ["0", "3", "5", "teal"]) assert.deepEqual(at(k), [], k);
  for (const k of ["6", "9", "10"]) assert.deepEqual(at(k), [`items[0].items[0].inks.${k}`], k);
});
