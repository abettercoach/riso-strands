// Placed images that print nothing (images draft): one whose picture never loads places, draws
// without it and is hit by its box; and loadImage loads, shrinks and refuses pictures. Pictures
// are made here on a canvas. (Pictures drawn: pictures.spec.js.)
import { expect, test } from "@playwright/test";
import { SETUP, sketch } from "./helpers.js";

const dist = (/** @type {string} */ f) => new URL(f, import.meta.url).pathname;

test("an image whose picture doesn't load is accepted, prints nothing, and is hit by its box", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${SETUP()}
     const images = { cat: { src: "data:image/png;base64,iVBORw0KGgo=", width: 4, height: 4 } };
     const swatches = { a: { inks: { 0: 1 } } };
     const parsed = riso.artwork.parse(doc([
       { type: "image", image: "cat", x: 0, y: 0, w: 40, h: 40, separation: { style: "ink", inks: ["a"] } },
       { type: "rect", x: 60, y: 10, w: 20, h: 20, inks: { 0: 1 } },
     ], { images, swatches }));
     const card = art.place(parsed.artwork);
     art.draw();
     press.print();
     // (Its src is a PNG cut off after its header: it never decodes.) Placed unparsed too, parsed by
     // place(); and hit where the image is.
     art.place(doc([{ type: "image", image: "cat", x: 0, y: 0, w: 4, h: 4, separation: { style: "ink", inks: ["a"] } }], { images, swatches }), { x: 100, y: 40 });
     art.draw();
     return { errors: parsed.errors, image: drumAt(0, 20, 20), rect: drumAt(0, 70, 20), hit: art.hit(card, 20, 20) };`,
  );
  expect(r.errors).toEqual([]);
  expect(r.image).toBe(0);
  expect(r.rect).toBe(255);
  expect(r.hit.object.type).toBe("image");
});

/**
 * Runs `body` (an async function body with `riso` and `picture(w, h, type)`, a data URL of a white
 * picture with a red top-left quarter) in a page with the artwork package.
 * @param {import("@playwright/test").Page} page
 * @param {string} body
 */
async function withLoader(page, body) {
  await page.setContent("<!doctype html><meta charset=utf-8><body></body>");
  await page.addScriptTag({ path: dist("../../dist/riso-strands-artwork.js") });
  return page.evaluate(async (src) => {
    const picture = (/** @type {number} */ w, /** @type {number} */ h, type = "image/png") => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
      g.fillStyle = "#fff";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#f00";
      g.fillRect(0, 0, Math.ceil(w / 2), Math.ceil(h / 2));
      return c.toDataURL(type, 0.95);
    };
    /** The top-left and bottom-right pixels of a bitmap. @param {ImageBitmap} b */
    const corners = (b) => {
      const c = document.createElement("canvas");
      c.width = b.width;
      c.height = b.height;
      const g = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
      g.drawImage(b, 0, 0);
      return {
        topLeft: [...g.getImageData(1, 1, 1, 1).data],
        bottomRight: [...g.getImageData(b.width - 2, b.height - 2, 1, 1).data],
      };
    };
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    return new AsyncFunction("riso", "picture", "corners", src)(
      /** @type {any} */ (window).riso,
      picture,
      corners,
    );
  }, body);
}

test("loadImage loads PNG and JPEG data URLs the right way up, and shrinks the long side to the cap", async ({
  page,
}) => {
  const r = await withLoader(
    page,
    `const out = {};
     for (const type of ["image/png", "image/jpeg"]) {
       const { bitmap, width, height } = await riso.artwork.loadImage(picture(60, 40, type));
       out[type] = { width, height, bw: bitmap.width, ...corners(bitmap) };
     }
     const wide = await riso.artwork.loadImage(picture(300, 100), { imageSide: 64 });
     const tall = await riso.artwork.loadImage(picture(50, 200, "image/jpeg"), { imageSide: 64 });
     const small = await riso.artwork.loadImage(picture(30, 20), { imageSide: 64 });
     out.wide = { width: wide.width, height: wide.height, ...corners(wide.bitmap) };
     out.tall = [tall.width, tall.height];
     out.small = [small.width, small.height];
     out.cap = riso.artwork.LIMITS.imageSide;
     return out;`,
  );
  for (const type of ["image/png", "image/jpeg"]) {
    const p = r[type];
    expect([p.width, p.height, p.bw], type).toEqual([60, 40, 60]);
    // Red at the top left, white at the bottom right (JPEG to within its loss).
    expect(p.topLeft[0], type).toBeGreaterThan(240);
    expect(p.topLeft[1], type).toBeLessThan(20);
    expect(p.bottomRight[1], type).toBeGreaterThan(240);
  }
  expect([r.wide.width, r.wide.height]).toEqual([64, 21]);
  expect(r.wide.topLeft[1]).toBeLessThan(20);
  expect(r.wide.bottomRight[1]).toBeGreaterThan(240);
  expect(r.tall).toEqual([16, 64]);
  expect(r.small).toEqual([30, 20]);
  expect(r.cap).toBe(2048);
});

test("loadImage fetches http(s) URLs, and refuses what it should, always by rejecting", async ({ page }) => {
  // A picture made on a canvas, served at https://pictures.test/.
  await withLoader(page, "return 0;");
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 12;
    c.height = 8;
    /** @type {CanvasRenderingContext2D} */ (c.getContext("2d")).fillRect(0, 0, 6, 4);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.route("https://pictures.test/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/missing.png") return route.fulfill({ status: 404, body: "" });
    if (path === "/text.png") return route.fulfill({ body: "not a picture", contentType: "image/png" });
    return route.fulfill({
      body: Buffer.from(png, "base64"),
      contentType: "image/png",
      headers: { "access-control-allow-origin": "*" },
    });
  });
  const r = await withLoader(
    page,
    `const L = riso.artwork.loadImage;
     const fetched = await L("https://pictures.test/p.png");
     const ok = [fetched.width, fetched.height];
     const good = picture(40, 30);
     // A PNG cut off after its header: its size reads, its pixels don't decode.
     const bytes = Uint8Array.from(atob(good.split(",")[1]), (ch) => ch.charCodeAt(0));
     const cut = "data:image/png;base64," + btoa(String.fromCharCode(...bytes.subarray(0, 60)));
     const cases = {
       scheme: () => L("javascript:alert(1)"),
       notString: () => L(7),
       svg: () => L("data:image/svg+xml;base64,PHN2Zz4="),
       urlsOff: () => L("https://pictures.test/p.png", { imageUrls: false }),
       dataBytes: () => L(good, { imageBytes: 100 }),
       fetchedBytes: () => L("https://pictures.test/p.png", { imageBytes: 20 }),
       pixels: () => L(good, { imagePixels: 40 * 30 - 1 }),
       notPicture: () => L("data:image/png;base64," + btoa("hello, not a picture at all")),
       notPictureFetched: () => L("https://pictures.test/text.png"),
       missing: () => L("https://pictures.test/missing.png"),
       undecodable: () => L(cut),
     };
     const out = {};
     for (const [k, f] of Object.entries(cases)) {
       let thrown = false, promise = null;
       try { promise = f(); } catch { thrown = true; }
       let message = null;
       try { await promise; } catch (e) { message = String(e.message ?? e); }
       out[k] = { thrown, isPromise: promise instanceof Promise, message };
     }
     const atLimit = await L(good, { imagePixels: 40 * 30 });
     return { ok, out, atLimit: [atLimit.width, atLimit.height] };`,
  );
  expect(r.ok).toEqual([12, 8]);
  expect(r.atLimit).toEqual([40, 30]);
  const want = {
    scheme: /data:, http\(s\) or relative/,
    notString: /must be a string/,
    svg: /PNG, JPEG or WebP/,
    urlsOff: /only data: URLs/,
    dataBytes: /longer than 100 bytes/,
    fetchedBytes: /more than 20 bytes/,
    pixels: /more than 1199 pixels/,
    notPicture: /isn't a PNG, JPEG or WebP/,
    notPictureFetched: /isn't a PNG, JPEG or WebP/,
    missing: /404/,
    undecodable: /didn't decode/,
  };
  for (const [k, re] of Object.entries(want)) {
    expect(r.out[k].thrown, k).toBe(false);
    expect(r.out[k].isPromise, k).toBe(true);
    expect(r.out[k].message, k).toMatch(re);
  }
});

test("loadImage reads a body without a length only up to the byte limit, finds a JPEG's size past large segments, and holds a picture to its declared size and the budget", async ({
  page,
}) => {
  const r = await withLoader(
    page,
    `const L = riso.artwork.loadImage;
     const out = {};
     // A body that never ends, with no Content-Length: read until past the limit, then given up.
     let pulled = 0;
     const fetch0 = window.fetch;
     window.fetch = async () => new Response(new ReadableStream({
       pull(c) { pulled++; c.enqueue(new Uint8Array(64 * 1024)); },
     }), { headers: { "content-type": "image/png" } });
     out.endless = await Promise.race([
       L("https://pictures.test/endless.png", { imageBytes: 1 << 20 }).then(() => "loaded", (e) => e.message),
       new Promise((res) => setTimeout(() => res("still reading after 3 s"), 3000)),
     ]);
     out.pulled = pulled;
     window.fetch = fetch0;

     // A JPEG with 320 KB of APP2 segments (as an ICC profile would be) before its start of frame.
     const jpeg = Uint8Array.from(atob(picture(40, 30, "image/jpeg").split(",")[1]), (c) => c.charCodeAt(0));
     const seg = (n) => { const s = new Uint8Array(n + 4); s[0] = 0xff; s[1] = 0xe2; s[2] = (n + 2) >> 8; s[3] = (n + 2) & 255; return s; };
     const join = (parts) => { const t = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { t.set(p, i); i += p.length; } return t; };
     const b64 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
     const fat = join([jpeg.subarray(0, 2), ...Array.from({ length: 5 }, () => seg(65000)), jpeg.subarray(2)]);
     const fatUrl = "data:image/jpeg;base64," + b64(fat);
     out.fat = await L(fatUrl).then((x) => [x.width, x.height], (e) => e.message);
     // More segments than any picture has, each tiny: refused, not walked forever.
     const many = join([jpeg.subarray(0, 2), ...Array.from({ length: 2000 }, () => seg(2)), jpeg.subarray(2)]);
     out.many = await L("data:image/jpeg;base64," + b64(many)).then(() => "loaded", (e) => e.message);

     // The header's size is what counts.
     const good = picture(40, 30);
     out.declared = await L(good, {}, { size: [40, 30] }).then((x) => [x.width, x.height], (e) => e.message);
     out.lied = await L(good, {}, { size: [1, 1] }).then(() => "loaded", (e) => e.message);
     const budget = { pixels: 40 * 30 * 2 + 5 };
     out.budget = [];
     for (let i = 0; i < 3; i++) out.budget.push(await L(good, {}, { budget }).then(() => "loaded", (e) => e.message));
     out.left = budget.pixels;
     return out;`,
  );
  expect(r.endless).toMatch(/more than 1048576 bytes/);
  expect(r.pulled).toBeLessThan(40);
  expect(r.fat).toEqual([40, 30]);
  expect(r.many).toMatch(/isn't a PNG, JPEG or WebP/);
  expect(r.declared).toEqual([40, 30]);
  expect(r.lied).toMatch(/is 40 × 30, not the 1 × 1 the artwork says/);
  expect(r.budget.slice(0, 2)).toEqual(["loaded", "loaded"]);
  expect(r.budget[2]).toMatch(/past the artwork's pixels of images in all/);
  expect(r.left).toBe(5);
});
