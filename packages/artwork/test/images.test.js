// Placed images in the schema (proposed, images draft): the `images` table, the image object, its
// separation, and the limits for pictures.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULTS, LIMITS, parse } from "../src/index.js";
import { MAX_DRUMS as SCHEMA_MAX_DRUMS, separationKey, separationTextures } from "../src/schema.js";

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

test("style ink with a density by swatch: one separation for each density it resolves to, as run time makes", () => {
  const swatches = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`s${i}`, { inks: { 0: 1 } }]));
  const density = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`s${i}`, (i + 1) / 100]));
  const items = (/** @type {number} */ n) =>
    Array.from({ length: n }, (_, i) => img({ separation: { style: "ink", inks: [`s${i}`], density } }));
  const at = (/** @type {number} */ n) =>
    parse(card(items(n), { swatches, images: { cat: { src: PNG, width: 40, height: 30 } } }));
  assert.deepEqual(at(16).errors, []);
  assert.match(at(17).errors[0]?.message ?? "", /at most 16 separations/);
  assert.equal(at(64).errors.length, 1);
  // Swatches that resolve to the same density are one separation (the control).
  const same = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`s${i}`, 0.5]));
  const r = parse(
    card(
      items(64).map((o) => ({ ...o, separation: { ...o.separation, density: same } })),
      { swatches, images: { cat: { src: PNG, width: 40, height: 30 } } },
    ),
  );
  assert.deepEqual(r.errors, []);
  // The key the schema counts by is the one run time holds by.
  assert.equal(
    separationKey({ style: "ink", inks: ["s1"], density: { s1: 0.5, s2: 0.7 } }),
    separationKey({ style: "ink", inks: ["s3"], density: 0.5 }),
  );
});

test("a band's unknown fields are dropped in untrusted artwork, as every object's are, and kept otherwise", () => {
  const sep = { style: "posterize", bands: [{ from: 0, ink: "a", note: "x" }] };
  const r = parse(pictured([img({ separation: sep })], {}), { untrusted: true });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.artwork.items[0].items[0].separation.bands, [{ from: 0, ink: "a" }]);
  assert.ok(r.warnings.some((w) => w.path === "items[0].items[0].separation.bands[0].note"));
  const t = parse(pictured([img({ separation: sep })], {}));
  assert.deepEqual(t.artwork.items[0].items[0].separation.bands, [{ from: 0, ink: "a", note: "x" }]);
});

test("a src is judged by the scheme fetch would use: no whitespace or control characters", () => {
  const one = (/** @type {any} */ src, /** @type {any} */ limits = {}) =>
    parse(card([], { images: { p: { src, width: 10, height: 10 } } }), { limits });
  for (const src of [
    " blob:https://example.test/1",
    "\tjavascript:alert(1)",
    "da\tta:image/svg+xml,<svg/>",
    "ja\nvascript:alert(1)",
    "data:image/png;base64,iVBO\nRw0KGgo=",
    "https://example.test/a b.png",
    "a.png\u0000",
    " blob:https://example.test/1",
    " https://example.test/a.png",
    "//example.test/a.png\r",
  ])
    assert.deepEqual(paths(one(src)), ["images.p.src"], JSON.stringify(src));
  // Scheme-relative and relative URLs resolve to http(s): allowed with URLs, refused without.
  for (const src of ["//example.test/a.png", "./a.png", "?x=1"]) {
    assert.deepEqual(one(src).errors, [], src);
    assert.match(one(src, { imageUrls: false }).errors[0].message, /only data:/, src);
  }
});

test('"__proto__" as an image id is refused, and the count holds', () => {
  const p1 = JSON.stringify({ src: PNG, width: 1, height: 1 });
  const json = `{"schema":"riso-artwork","version":1,"units":"px","items":[],"images":{"__proto__":${p1},"a":${p1},"b":${p1}}}`;
  const r = parse(json, { limits: { images: 2 } });
  assert.deepEqual(paths(r), ["images.__proto__"]);
  assert.equal(parse(json, { limits: { images: 5 } }).artwork, null);
  // Three other ids are counted as three.
  const r3 = parse(json.replace('"__proto__"', '"c"'), { limits: { images: 2 } });
  assert.match(r3.errors[0].message, /at most 2 images/);
});

test("separations are limited: how many distinct ones, and their pixels in all", () => {
  const tiny = { src: PNG, width: 1, height: 1 };
  const big = { src: PNG, width: 2048, height: 2048 };
  const withSeps = (
    /** @type {number} */ n,
    /** @type {any} */ images = { cat: big },
    /** @type {any} */ options = {},
  ) =>
    parse(
      card(
        Array.from({ length: n }, (_, i) =>
          img({ separation: { style: "ink", inks: ["a"], density: i / 512 } }),
        ),
        { images },
      ),
      options,
    );
  // One picture placed 512 times with 512 densities is 512 separations: refused, once.
  const r = withSeps(512, { cat: tiny });
  assert.equal(r.errors.filter((e) => /at most 16 separations/.test(e.message)).length, 1);
  assert.equal(withSeps(16, { cat: tiny }).errors.length, 0);
  assert.match(withSeps(16, { cat: tiny }, { limits: { separations: 15 } }).errors[0].message, /at most 15/);
  // The same picture and settings placed many times is one separation.
  assert.deepEqual(
    parse(
      card(
        Array.from({ length: 100 }, () => img()),
        { images: { cat: big } },
      ),
    ).errors,
    [],
  );
  // Two ids for one src, the same settings: one separation.
  const twice = parse(card([img(), img({ image: "dog" })], { images: { cat: big, dog: big } }), {
    limits: { separations: 1 },
  });
  assert.deepEqual(twice.errors, []);
  // Pixels: 2048² a separation; four fit in the 16 M default, five don't.
  assert.equal(withSeps(4).errors.length, 0);
  assert.equal(withSeps(5).errors.filter((e) => /pixels of separations in all/.test(e.message)).length, 1);
  // A picture declared past the long-side cap counts at its size once shrunk: 4096 × 2048 → 2048 × 1024.
  assert.equal(withSeps(8, { cat: { src: PNG, width: 4096, height: 2048 } }).errors.length, 0);
  assert.deepEqual(LIMITS.separations, 16);
  assert.deepEqual(LIMITS.separationPixels, 16777216);
});

// Five drums' swatches, for styles of several inks.
const five = {
  k: { inks: { 0: 1 } },
  b: { inks: { 1: 1 } },
  r: { inks: { 2: 1 } },
  y: { inks: { 3: 1 } },
  g: { inks: { 4: 1 } },
  named: { inks: { teal: 1 } },
};
const multi = (
  /** @type {any} */ separation,
  /** @type {any} */ options = {},
  images = { cat: { src: PNG, width: 40, height: 30 } },
) => parse(card([img({ separation })], { swatches: five, images }), options);
const sepPaths = (/** @type {any} */ r) =>
  paths(r).map((p) => p.replace("items[0].items[0].separation", "s"));

test("posterize: bands of a swatch or nothing, sorted, the first at 0, at most 8", () => {
  const bands = [
    { from: 0, ink: "k" },
    { from: 0.3, ink: null },
    { from: 0.6, ink: "r" },
  ];
  const ok = multi({ style: "posterize", bands, density: { k: 1.5 }, contrast: 0.2 });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.artwork.items[0].items[0].separation.bands, bands);
  const bad = (/** @type {any} */ s) => sepPaths(multi({ style: "posterize", ...s }));
  assert.deepEqual(bad({ bands: [bands[1], bands[0]] }), ["s.bands[0].from", "s.bands[1].from"]);
  assert.deepEqual(
    bad({
      bands: [
        { from: 0, ink: "k" },
        { from: 0, ink: "r" },
      ],
    }),
    ["s.bands[1].from"],
  );
  assert.deepEqual(bad({ bands: [{ from: 0.1, ink: "k" }] }), ["s.bands[0].from"]);
  assert.deepEqual(bad({ bands: Array.from({ length: 9 }, (_, i) => ({ from: i / 9, ink: "k" })) }), [
    "s.bands",
  ]);
  assert.deepEqual(bad({ bands: Array.from({ length: 8 }, (_, i) => ({ from: i / 8, ink: "k" })) }), []);
  assert.deepEqual(bad({ bands: [] }), ["s.bands"]);
  assert.deepEqual(bad({ bands: [{ from: 0, ink: "nope" }] }), ["s.bands[0].ink"]);
  assert.deepEqual(bad({ bands: [{ from: 0, ink: "paper" }] }), ["s.bands[0].ink"]);
  assert.deepEqual(
    bad({
      bands: [
        { from: 0, ink: "k" },
        { from: 1.2, ink: "r" },
      ],
    }),
    ["s.bands[1].from"],
  );
  assert.deepEqual(bad({ bands, inks: ["k"] }), ["s.inks"]);
  assert.deepEqual(bad({ bands, channels: { c: "k" } }), ["s.channels"]);
  assert.deepEqual(bad({ bands, density: { nope: 1 } }), ["s.density.nope"]);
  assert.deepEqual(bad({ bands, density: { k: 2.5 } }), ["s.density.k"]);
});

test("channels: c, m, y, k each to a swatch, with a strength; two channels may share an ink", () => {
  const ok = multi({ style: "channels", channels: { c: "b", m: "r", y: "y", k: "k" }, strength: { k: 0.8 } });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(multi({ style: "channels", channels: { c: "b", m: "b" } }).errors, []);
  const bad = (/** @type {any} */ s) => sepPaths(multi({ style: "channels", ...s }));
  assert.deepEqual(bad({ channels: {} }), ["s.channels"]);
  assert.deepEqual(bad({ channels: { r: "k" } }), ["s.channels.r"]);
  assert.deepEqual(bad({ channels: { c: "nope" } }), ["s.channels.c"]);
  assert.deepEqual(bad({ channels: { c: "paper" } }), ["s.channels.c"]);
  assert.deepEqual(bad({ channels: { c: "b" }, strength: { c: 3 } }), ["s.strength.c"]);
  assert.deepEqual(bad({ channels: { c: "b" }, strength: { r: 1 } }), ["s.strength.r"]);
  assert.deepEqual(bad({ channels: { c: "b" }, bands: [] }), ["s.bands"]);
  // "ink" takes neither.
  assert.deepEqual(sepPaths(multi({ style: "ink", inks: ["k"], strength: { c: 1 } })), ["s.strength"]);
  // Density by swatch on "ink" too.
  assert.deepEqual(multi({ style: "ink", inks: ["k"], density: { k: 0.5 } }).errors, []);
});

test("a separation of several inks counts its textures against the pixels in all", () => {
  const big = { cat: { src: PNG, width: 2048, height: 2048 } };
  const bands = (/** @type {string[]} */ ids) => ids.map((ink, i) => ({ from: i / ids.length, ink }));
  // Up to four drums: one texture, 4 M pixels; four such fit in the 16 M default.
  const at = (/** @type {any} */ sep) =>
    parse(
      card(
        Array.from({ length: 4 }, (_, i) => img({ separation: { ...sep, contrast: i / 10 } })),
        { swatches: five, images: big },
      ),
    ).errors.map((e) => e.message);
  assert.deepEqual(at({ style: "posterize", bands: bands(["k", "b", "y"]) }), []);
  // Drum 4 takes a second texture: 8 M each, the third is past.
  assert.match(at({ style: "posterize", bands: bands(["k", "g"]) })[0], /pixels of separations in all/);
  assert.match(at({ style: "channels", channels: { c: "g" } })[0], /pixels of separations in all/);
  // An ink named rather than numbered counts as two.
  assert.match(at({ style: "channels", channels: { c: "named" } })[0], /pixels of separations in all/);
});

test("the textures counted are those the separation can make: drums 0 to 5, a named ink as the last", async () => {
  const { MAX_DRUMS } = await import("drumroll");
  assert.equal(SCHEMA_MAX_DRUMS, MAX_DRUMS);
  const of = (/** @type {string[]} */ keys) =>
    separationTextures({ style: "posterize", bands: [{ from: 0, ink: "s" }] }, () => keys);
  assert.equal(of(["3"]), 1);
  assert.equal(of(["4"]), 2);
  assert.equal(of(["teal"]), 2);
  assert.equal(of(["teal", "0"]), 2);
  // Whatever order: a named ink doesn't stop the count.
  assert.equal(of(["0", "teal", "5"]), 2);
  // Past the last drum nothing draws it: nothing is made for it.
  assert.equal(of(["9"]), 1);
  assert.equal(
    separationTextures({ style: "ink" }, () => ["5"]),
    1,
  );
});
