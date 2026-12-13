// Placed images in the schema (proposed, images draft): the `images` table, the image object, its
// separation, and the limits for pictures.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, LIMITS, parse } from "../src/index.js";

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const card = (/** @type {any[]} */ items, extra = {}) => ({
  schema: "riso-artwork",
  version: 1,
  units: "px",
  swatches: { a: { inks: { 0: 1 } } },
  items: [{ type: "frame", w: 360, h: 360, items }],
  ...extra,
});
const pictured = (/** @type {any[]} */ items, /** @type {Record<string, any>} */ images = {}) =>
  card(items, { images: { cat: { src: PNG, width: 40, height: 30 }, ...images } });
const img = (/** @type {Record<string, any>} */ more = {}) => ({
  type: "image",
  image: "cat",
  x: 10,
  y: 10,
  w: 100,
  h: 80,
  separation: { style: "ink", inks: ["a"] },
  ...more,
});
const paths = (/** @type {any} */ r) => r.errors.map((/** @type {any} */ e) => e.path);

test("a table of pictures, and objects that place them", () => {
  const r = parse(
    JSON.stringify(
      pictured(
        [
          img({
            fit: "contain",
            corner: 6,
            rotate: 3,
            name: "photo",
            locked: true,
            stencil: "cut",
            mode: "cover",
            knockout: true,
            overlap: 0.5,
            separation: {
              style: "ink",
              inks: ["a"],
              density: 1.4,
              brightness: -0.2,
              contrast: 0.3,
              invert: true,
            },
          }),
          img({ image: "dog", fit: "stretch" }),
        ],
        {
          dog: { src: "https://example.test/dog.webp", width: 800, height: 600 },
          rel: { src: "pictures/bird.jpg", width: 10, height: 10 },
        },
      ),
    ),
  );
  assert.deepEqual(r.errors, []);
  const [a, b] = r.artwork.items[0].items;
  assert.equal(a.type, "image");
  assert.equal(a.fit, "contain");
  assert.equal(a.corner, 6);
  assert.deepEqual(a.separation, {
    style: "ink",
    inks: ["a"],
    density: 1.4,
    brightness: -0.2,
    contrast: 0.3,
    invert: true,
  });
  assert.equal(b.fit, "stretch");
  assert.deepEqual(r.artwork.images.cat, { src: PNG, width: 40, height: 30 });
  assert.equal(DEFAULTS.fit, "cover");
  assert.deepEqual(DEFAULTS.separation, { density: 1, brightness: 0, contrast: 0, invert: false });
});

test("bad image objects are rejected", () => {
  const bad = (/** @type {Record<string, any>} */ more) => paths(parse(pictured([img(more)])));
  const at = (/** @type {string} */ k) => `items[0].items[0].${k}`;
  assert.deepEqual(bad({ image: "nope" }), [at("image")]);
  assert.match(parse(pictured([img({ image: "nope" })])).errors[0].message, /no image "nope"/);
  assert.deepEqual(bad({ image: 3 }), [at("image")]);
  assert.deepEqual(bad({ fit: "fill" }), [at("fit")]);
  assert.deepEqual(bad({ x: "1" }), [at("x")]);
  assert.deepEqual(bad({ mode: "multiply" }), [at("mode")]);
  assert.deepEqual(bad({ separation: undefined }), [at("separation")]);
  const sep = (/** @type {Record<string, any>} */ s) =>
    bad({ separation: { style: "ink", inks: ["a"], ...s } });
  const sp = (/** @type {string} */ k) => at(`separation.${k}`);
  assert.deepEqual(sep({ style: "match" }), [sp("style")]);
  assert.deepEqual(sep({ inks: ["nope"] }), [sp("inks[0]")]);
  assert.deepEqual(sep({ inks: ["paper"] }), [sp("inks[0]")]);
  assert.deepEqual(sep({ inks: [] }), [sp("inks")]);
  assert.deepEqual(sep({ inks: ["a", "a"] }), [sp("inks")]);
  assert.deepEqual(sep({ inks: "a" }), [sp("inks")]);
  assert.deepEqual(sep({ density: 2.1 }), [sp("density")]);
  assert.deepEqual(sep({ density: -0.1 }), [sp("density")]);
  assert.deepEqual(sep({ brightness: 1.5 }), [sp("brightness")]);
  assert.deepEqual(sep({ contrast: -2 }), [sp("contrast")]);
  assert.deepEqual(sep({ invert: 1 }), [sp("invert")]);
  // Out of range is rejected in untrusted artwork too, not clamped.
  const untrusted = parse(pictured([img({ separation: { style: "ink", inks: ["a"], density: 3 } })]), {
    untrusted: true,
  });
  assert.equal(untrusted.artwork, null);
});

test("the table's sources, sizes and limits", () => {
  const table = (/** @type {any} */ im, /** @type {any} */ options = {}) =>
    parse(card([], { images: im }), options);
  const one = (/** @type {Record<string, any>} */ im, /** @type {any} */ options = {}) =>
    table({ p: { src: PNG, width: 10, height: 10, ...im } }, options);
  for (const src of [
    "data:image/jpeg;base64,/9j/4AAQ",
    "data:image/webp;base64,UklGRg==",
    "http://example.test/a.png",
    "HTTPS://example.test/a.png",
    "/a.png",
    "a/b.png?x=1",
  ])
    assert.deepEqual(one({ src }).errors, [], src);
  for (const src of [
    "data:image/gif;base64,R0lGOD",
    "data:image/svg+xml;base64,PHN2Zz4=",
    "data:image/png,rawbytes",
    "data:image/png;base64,not base64!",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "blob:https://example.test/1",
    "",
    7,
  ])
    assert.deepEqual(paths(one({ src })), ["images.p.src"], String(src));
  // An app can allow data: URLs only.
  const urls = one({ src: "https://example.test/a.png" }, { limits: { imageUrls: false } });
  assert.match(urls.errors[0].message, /only data:/);
  assert.deepEqual(one({ src: PNG }, { limits: { imageUrls: false } }).errors, []);
  // Sizes.
  assert.deepEqual(paths(one({ width: 0 })), ["images.p.width"]);
  assert.deepEqual(paths(one({ height: 2.5 })), ["images.p.height"]);
  assert.deepEqual(paths(one({ width: undefined })), ["images.p.width"]);
  assert.deepEqual(paths(table([])), ["images"]);
  assert.deepEqual(paths(table({ p: "x.png" })), ["images.p"]);
  // Limits: bytes of a data: URL, pixels per picture and in all, how many pictures.
  const long = `data:image/png;base64,${"A".repeat(LIMITS.imageBytes)}`;
  assert.match(one({ src: long }).errors[0].message, /longer than/);
  assert.match(one({ width: 5000, height: 5000 }).errors[0].message, /more than 16777216 pixels/);
  const big = { src: PNG, width: 4096, height: 4096 };
  assert.match(table({ a: big, b: big, c: big }).errors[0].message, /pixels of images in all/);
  assert.equal(table({ a: big, b: big }).errors.length, 0);
  const many = Object.fromEntries(
    Array.from({ length: 33 }, (_, i) => [`p${i}`, { src: PNG, width: 1, height: 1 }]),
  );
  assert.match(table(many).errors[0].message, /at most 32 images/);
  assert.equal(table(many, { limits: { images: 40 } }).errors.length, 0);
  assert.match(one({}, { limits: { imagePixels: 99 } }).errors[0].message, /more than 99 pixels/);
});

test("images in untrusted artwork: unknown fields dropped, the rest kept", () => {
  const r = parse(
    pictured(
      [img({ inks: { 0: 1 }, appNote: 1, separation: { style: "ink", inks: ["a"], dither: "atkinson" } })],
      { extra: { src: PNG, width: 2, height: 2, note: "x" } },
    ),
    { untrusted: true },
  );
  assert.deepEqual(r.errors, []);
  const o = r.artwork.items[0].items[0];
  assert.equal(o.inks, undefined);
  assert.equal(o.appNote, undefined);
  assert.deepEqual(o.separation, { style: "ink", inks: ["a"] });
  assert.deepEqual(r.artwork.images.extra, { src: PNG, width: 2, height: 2 });
  for (const p of [
    "items[0].items[0].inks",
    "items[0].items[0].appNote",
    "items[0].items[0].separation.dither",
  ])
    assert.ok(
      r.warnings.some((w) => w.path === p),
      p,
    );
});
