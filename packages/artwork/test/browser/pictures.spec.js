// Placed pictures drawn (images draft, slice 1b): the plates against the separation, each fit, a
// corner, turned, clipped and masked, drawn small (the mipmaps), and the pictures' life in the
// artwork: loading, ready, shared, kept rows, limits, settings changed, removed.
import { expect, test } from "@playwright/test";
import { sketch } from "./helpers.js";

// A press of one black drum, no screen, at one canvas pixel a drawing pixel; pictures made on a
// canvas (grey, opaque, so a PNG keeps them exactly); and readers of textures and plates.
const PRELUDE = (/** @type {number} */ w, /** @type {number} */ h) => `
  p.resizeCanvas(${w}, ${h});
  const press = riso.createPress(p, { inks: ["black"], screens: "solid", effects: false, units: "px" });
  for (const d of press.drums) d.offset = [0, 0];
  const art = riso.artwork(press);
  const gl = p.drawingContext;
  const png = (w, h, f) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    const im = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = f(x, y); im.data.set([v, v, v, 255], (y * w + x) * 4); }
    g.putImageData(im, 0, 0);
    return c.toDataURL("image/png");
  };
  const fb = gl.createFramebuffer();
  const read = (t, w, h) => {
    const before = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const a = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a);
    gl.bindFramebuffer(gl.FRAMEBUFFER, before);
    const out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = a[4 * i];
    return out;
  };
  // Ink 0's plate, top row first.
  const plate = () => read(art.plates.textures[0], art.plates.width, art.plates.height);
  const W = art.p.width;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const settle = async () => {
    for (let i = 0; i < 2000; i++) { art.draw(); if (!art.stats.pending) return; await tick(); }
    throw new Error("never settled");
  };
  const doc = (items, images) => ({ schema: "riso-artwork", version: 1, units: "px", swatches: { a: { inks: { 0: 1 } } }, images, items });
  const ink = { style: "ink", inks: ["a"] };
  // The separation an object draws from, read at level 0: [bytes, width, height].
  const separation = (pl, o) => {
    const s = art.pictures.lookup(o, pl);
    return [read(s.texture, s.width, s.height), s.width, s.height, s.texture];
  };
  // Bilinear on level 0, clamped to the edge, as the GPU's LINEAR filter.
  const bilinear = ([b, w, h], u, v) => {
    const x = u * w - 0.5, y = v * h - 0.5;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const at = (i, j) => b[Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i))];
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };
  // Compares the plate inside a box (cx, cy, half sizes, turn in degrees, corner radius) with the
  // separation at uv = uv0 + (local / size) · (uv1 − uv0), leaving out pixels within 1.5 px of the
  // box's edge.
  const compare = (pl0, sep, box, uv = [0, 0, 1, 1]) => {
    const [cx, cy, hw, hh, deg, r = 0] = box;
    const a = (deg ?? 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    let worst = 0, inside = 0;
    for (let y = 0; y < art.plates.height; y++)
      for (let x = 0; x < W; x++) {
        const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
        const lx = c * dx + s * dy, ly = -s * dx + c * dy;
        const qx = Math.abs(lx) - hw + r, qy = Math.abs(ly) - hh + r;
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
        if (d < -1.5) {
          const u = uv[0] + ((lx + hw) / (2 * hw)) * (uv[2] - uv[0]);
          const v = uv[1] + ((ly + hh) / (2 * hh)) * (uv[3] - uv[1]);
          worst = Math.max(worst, Math.abs(pl0[y * W + x] - bilinear(sep, u, v)));
          inside++;
        }
      }
    return { worst: Math.round(worst * 100) / 100, inside };
  };
`;

test("an unturned picture at one texel a pixel prints its separation to within 1/255", async ({ page }) => {
  const r = await sketch(
    page,
    `${PRELUDE(128, 64)}
     return (async () => {
       const src = png(40, 30, (x, y) => (x * 37 + y * 101) % 256);
       const pl = art.place(doc([{ type: "image", image: "p", x: 20, y: 10, w: 40, h: 30, fit: "stretch", separation: ink }], { p: { src, width: 40, height: 30 } }));
       await settle();
       const sep = separation(pl, pl.artwork.items[0]);
       const pp = plate();
       let worst = 0, inked = 0, outside = 0;
       for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
         const got = pp[y * 128 + x];
         if (x >= 20 && x < 60 && y >= 10 && y < 40) { worst = Math.max(worst, Math.abs(got - sep[0][(y - 10) * 40 + (x - 20)])); if (got) inked++; }
         else if (got) outside++;
       }
       return { worst, inked, outside, size: [sep[1], sep[2]], draws: art.buildFrame().frame.draws.filter((d) => d.image).length };
     })();`,
  );
  expect(r.size).toEqual([40, 30]);
  expect(r.worst).toBeLessThanOrEqual(1);
  expect(r.inked).toBeGreaterThan(1000);
  expect(r.outside).toBe(0);
  expect(r.draws).toBe(1);
});

test("each fit, a corner, turned, under a clip and under a mask: the plate is the separation", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(360, 140)}
     return (async () => {
       // A picture twice as wide as tall, its tone a plane (bilinear filtering of it is exact).
       const src = png(40, 20, (x, y) => 30 + 4 * x + 3 * y);
       const images = { p: { src, width: 40, height: 20 } };
       const at = (x, y, o) => ({ type: "image", image: "p", x, y, w: 40, h: 40, separation: ink, ...o });
       const pl = art.place(doc([
         at(10, 10, { fit: "cover" }),
         at(60, 10, { fit: "contain" }),
         at(110, 10, { fit: "stretch" }),
         at(160, 10, { fit: "stretch", corner: 12 }),
         at(210, 10, { fit: "stretch", rotate: 30 }),
         // A frame whose clip cuts the picture's right half; a group masked by an ellipse.
         { type: "frame", x: 260, y: 10, w: 20, h: 40, items: [at(0, 0, { fit: "stretch" })] },
         { type: "group", mask: [{ type: "ellipse", x: 310, y: 10, w: 40, h: 40 }], items: [at(310, 10, { fit: "stretch" })] },
       ], images));
       await settle();
       const sep = separation(pl, pl.artwork.items[0]);
       const pp = plate();
       const box = (x, y, w, h, deg, r) => [x + w / 2, y + h / 2, w / 2, h / 2, deg, r];
       const inkAt = (x, y) => pp[Math.floor(y) * W + Math.floor(x)];
       return {
         cover: compare(pp, sep, box(10, 10, 40, 40), [0.25, 0, 0.75, 1]),
         // Contain: the box shrunk to the picture's shape, 40 × 20, centred.
         contain: compare(pp, sep, box(60, 20, 40, 20)),
         containAbove: inkAt(80, 13), containBelow: inkAt(80, 47),
         stretch: compare(pp, sep, box(110, 10, 40, 40)),
         corner: { ...compare(pp, sep, box(160, 10, 40, 40, 0, 12)), tip: inkAt(161, 11) },
         turned: compare(pp, sep, box(210, 10, 40, 40, 30)),
         clipped: { left: inkAt(270, 30), right: inkAt(290, 30), uvLeft: Math.abs(inkAt(270, 30) - bilinear(sep, 10.5 / 40, 20.5 / 40)) },
         masked: { centre: Math.abs(inkAt(330, 30) - bilinear(sep, 20.5 / 40, 20.5 / 40)), corner: inkAt(312, 12) },
       };
     })();`,
  );
  for (const k of ["cover", "contain", "stretch", "corner", "turned"]) {
    expect(r[k].worst, k).toBeLessThanOrEqual(1.5);
    expect(r[k].inside, k).toBeGreaterThan(300);
  }
  expect(r.containAbove).toBe(0);
  expect(r.containBelow).toBe(0);
  expect(r.corner.tip).toBe(0); // the rounded corner leaves the box's corner blank
  expect(r.clipped.right).toBe(0);
  expect(r.clipped.uvLeft).toBeLessThanOrEqual(1.5);
  expect(r.masked.centre).toBeLessThanOrEqual(1.5);
  expect(r.masked.corner).toBe(0);
});

test("pass 2's own form draws pictures as the plain form does, byte for byte, at every zoom", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(300, 200)}
     return (async () => {
       const press3 = riso.createPress(p, { inks: ["black", "blue", "red"], screens: "dot", effects: false, units: "px" });
       const art3 = riso.artwork(press3);
       const src = png(48, 32, (x, y) => ((x * 13) ^ (y * 7)) & 255);
       const wide = png(64, 16, (x, y) => (x * 4 + ((y >> 2) & 1) * 60) & 255);
       const images = { p: { src, width: 48, height: 32 }, w: { src: wide, width: 64, height: 16 } };
       const swatches = { a: { inks: { 0: 1 } }, b: { inks: { 1: 0.8 } }, c: { inks: { 2: 1, 0: 0.3 } } };
       const d = (items) => ({ schema: "riso-artwork", version: 1, units: "px", swatches, images, items });
       const im = (o) => ({ type: "image", image: "p", w: 60, h: 40, separation: { style: "ink", inks: ["a"] }, ...o });
       art3.place(d([
         { type: "rect", x: -100, y: -100, w: 600, h: 500, inks: { 1: 0.3 } },
         im({ x: 10, y: 10, fit: "cover", corner: 8 }),
         im({ x: 80, y: 10, image: "w", fit: "contain", separation: { style: "ink", inks: ["b"], density: 1.4, contrast: 0.3 } }),
         im({ x: 150, y: 10, fit: "stretch", rotate: 25, knockout: true }),
         im({ x: 220, y: 10, separation: { style: "ink", inks: ["c"], invert: true }, mode: "add" }),
         { type: "ellipse", x: 30, y: 20, w: 50, h: 50, inks: { 2: 0.7 } },
         { type: "frame", x: 10, y: 70, w: 70, h: 50, corner: 10, rotate: 10, items: [im({ x: -10, y: -10, w: 100, h: 70 })] },
         { type: "group", mask: [{ type: "ellipse", x: 90, y: 70, w: 60, h: 50 }], items: [im({ x: 85, y: 65, w: 70, h: 60, image: "w" })] },
         { type: "text", x: 160, y: 80, w: 100, h: 30, text: "x", size: 12, inks: { 0: 1 } },
       ]));
       art3.place(d([im({ x: 0, y: 0, w: 50, h: 34 })]), { x: 220, y: 140, pinned: true, rotate: -8 });
       const gl3 = p.drawingContext;
       let imageShaders = 0, ownImage = 0;
       const source = gl3.shaderSource.bind(gl3);
       gl3.shaderSource = (sh, s) => { if (s.includes("uniform sampler2D uImage;")) { imageShaders++; if (s.includes("if (c0.z < 1.0e9")) ownImage++; } return source(sh, s); };
       for (let i = 0; i < 2000 && (art3.pictures.pending || art3.stats.pending !== false); i++) { art3.draw(); await tick(); }
       const plates = (own) => {
         art3._own = own;
         art3.lastKey = "";
         art3.draw();
         return art3.plates.textures.map((t) => read(t, art3.plates.width, art3.plates.height));
       };
       const differ = (a, b) => { let n = 0; a.forEach((x, j) => { for (let i = 0; i < x.length; i++) if (x[i] !== b[j][i]) n++; }); return n; };
       const out = [];
       for (const zoom of [3, 1.7, 1, 0.5, 0.2, 0.07]) {
         press3.view = { x: 150 - 150 / zoom, y: 80 - 100 / zoom, zoom };
         const a = plates(false), b = plates(true), c = plates(false);
         let set = 0;
         for (const x of a) for (let i = 0; i < x.length; i++) if (x[i]) set++;
         out.push({ zoom, differ: differ(a, b), control: differ(a, c), set });
       }
       const f = art3.buildFrame().frame;
       return { out, imageShaders, ownImage, imageDraws: f.draws.filter((x) => x.image).length, pending: art3.stats.pending };
     })();`,
  );
  expect(r.pending).toBe(false);
  expect(r.imageDraws).toBeGreaterThanOrEqual(6);
  expect(r.imageShaders).toBe(2); // the image variant of each form
  expect(r.ownImage).toBe(1);
  for (const z of r.out) {
    expect(z.control, `zoom ${z.zoom}: the same plates twice`).toBe(0);
    expect(z.differ, `zoom ${z.zoom}`).toBe(0);
    expect(z.set, `zoom ${z.zoom}: ink on the plates`).toBeGreaterThan(1000);
  }
});

test("drawn small, a picture prints its average (the mipmaps); without them it would alias", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(128, 64)}
     return (async () => {
       // A checkerboard of single pixels, 64 × 64, drawn into 7 × 7 px (9.14 texels a pixel, so a pixel lands anywhere among them): a box filter gives mid grey.
       const src = png(64, 64, (x, y) => ((x + y) & 1 ? 255 : 0));
       const pl = art.place(doc([{ type: "image", image: "p", x: 30, y: 20, w: 7, h: 7, fit: "stretch", separation: ink }], { p: { src, width: 64, height: 64 } }));
       await settle();
       const spread = () => {
         const pp = plate();
         let worst = 0;
         for (let y = 21; y < 26; y++) for (let x = 31; x < 36; x++) worst = Math.max(worst, Math.abs(pp[y * W + x] - 127.5));
         return worst;
       };
       const mipped = spread();
       // The same draw reading level 0 only.
       const t = separation(pl, pl.artwork.items[0])[3];
       gl.bindTexture(gl.TEXTURE_2D, t);
       gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
       art.lastKey = "";
       art.draw();
       const unmipped = spread();
       gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
       gl.bindTexture(gl.TEXTURE_2D, null);
       return { mipped, unmipped };
     })();`,
  );
  // Box-filtered reference: 127.5 everywhere; within 3 with mipmaps.
  expect(r.mipped).toBeLessThanOrEqual(3);
  expect(r.unmipped).toBeGreaterThan(40);
});

test("a picture's life: loading draws nothing, ready draws it next frame, shared, kept rows, limits, settings, removal", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(200, 100)}
     return (async () => {
       const out = {};
       // Loading takes 300 ms here: frames go by meanwhile.
       const f = window.fetch;
       window.fetch = (u, ...a) => new Promise((res) => setTimeout(res, 300)).then(() => f(u, ...a));
       let mips = 0;
       const gm = gl.generateMipmap.bind(gl);
       gl.generateMipmap = (t) => { mips++; return gm(t); };
       const one = png(20, 20, (x, y) => (x * 9 + y * 5) % 200);
       const two = png(20, 20, (x, y) => 255 - (x * 7 + y * 3));
       const images = { one: { src: one, width: 20, height: 20 }, two: { src: two, width: 20, height: 20 } };
       const at = (x, image, o) => ({ type: "image", image, x, y: 10, w: 20, h: 20, separation: ink, ...o });
       art.place(doc([{ type: "rect", x: 150, y: 10, w: 20, h: 20, inks: { 0: 1 } }]));
       const pl = art.place(doc([at(10, "one"), at(40, "one"), at(70, "two")], images));
       // Not ready: nothing drawn, nothing thrown, pending; a few frames, with rows kept.
       let kept = 0;
       for (let i = 0; i < 5; i++) { art.draw(); kept += art.stats.kept ?? 0; await tick(); art.lastKey = ""; }
       const before = plate();
       out.loading = { pending: art.stats.pending, ink: before[20 * 200 + 20], rect: before[20 * 200 + 160], kept };
       // Ready: the next frame draws it, with no draw called meanwhile.
       const v0 = art.version;
       while (art.pictures.pending) await new Promise((res) => setTimeout(res, 20));
       out.versionBumped = art.version > v0;
       art.draw();
       const after = plate();
       const frame = art.buildFrame().frame;
       const imageDraws = frame.draws.filter((d) => d.image);
       out.ready = { pending: art.stats.pending, ink: after[20 * 200 + 20], second: after[20 * 200 + 50], third: after[20 * 200 + 80], draws: imageDraws.length, textures: new Set(imageDraws.map((d) => d.image)).size, held: art.pictures.count(), mips };
       // Kept rows on and off: the same plates.
       art._reuse = true; art.lastKey = ""; art.draw(); art.lastKey = ""; art.draw();
       const keptOn = { plate: plate(), kept: art.stats.kept };
       art._reuse = false; art.lastKey = ""; art.draw();
       const off = plate();
       let differ = 0;
       for (let i = 0; i < off.length; i++) if (off[i] !== keptOn.plate[i]) differ++;
       out.reuse = { differ, kept: keptOn.kept };
       art._reuse = true;
       // Nothing changed: no separation runs, however many frames.
       const m0 = mips;
       for (let i = 0; i < 5; i++) { art.lastKey = ""; art.draw(); }
       out.idleMips = mips - m0;
       // Settings changed: the picture loaded again and separated, once; the old separation stands
       // by until then, and is let go after.
       const old = art.pictures.lookup(pl.artwork.items[0], pl).texture;
       pl.set(doc([at(10, "one", { separation: { ...ink, density: 0.5 } }), at(40, "one", { separation: { ...ink, density: 0.5 } }), at(70, "two")], images));
       out.changed = { pending: art.pictures.pending, held: art.pictures.count(), oldThere: gl.isTexture(old) };
       while (art.pictures.pending) await new Promise((res) => setTimeout(res, 20));
       out.changed.mips = mips - m0;
       out.changed.oldGone = !gl.isTexture(old);
       out.changed.heldAfter = art.pictures.count();
       for (let i = 0; i < 3; i++) { art.lastKey = ""; art.draw(); }
       out.changed.after = mips - m0;
       // Removed: its textures go.
       const t2 = art.pictures.lookup(pl.artwork.items[2], pl).texture;
       pl.remove();
       out.removed = { held: art.pictures.count(), gone: !gl.isTexture(t2) };
       // Limits: a table over them is refused when placed; a picture that decodes past them fails
       // to load, draws nothing and isn't pending.
       try { art.place(doc([at(10, "one")], { one: { src: one, width: 20, height: 20 } }), { limits: { imagePixels: 100 } }); out.refused = false; }
       catch (e) { out.refused = /more than 100 pixels/.test(e.message); }
       const liar = art.place(doc([at(10, "one")], { one: { src: one, width: 5, height: 5 } }), { limits: { imagePixels: 100 } });
       while (art.pictures.pending) await new Promise((res) => setTimeout(res, 20));
       art.draw();
       out.liar = { pending: art.stats.pending, ink: plate()[20 * 200 + 20], error: Object.values(art.pictures.errors())[0] ?? "" };
       liar.remove();
       window.fetch = f;
       return out;
     })();`,
  );
  expect(r.loading.pending).toBe(true);
  expect(r.loading.ink).toBe(0);
  expect(r.loading.rect).toBe(255);
  expect(r.loading.kept).toBeGreaterThan(0); // rows were kept while it loaded
  expect(r.versionBumped).toBe(true);
  expect(r.ready.pending).toBe(false);
  expect(r.ready.ink).toBeGreaterThan(0);
  expect(r.ready.second).toBeGreaterThan(0);
  expect(r.ready.third).toBeGreaterThan(0);
  expect(r.ready.draws).toBe(2); // two pictures, two draws: the one placed twice shares one
  expect(r.ready.textures).toBe(2);
  expect(r.ready.held).toEqual({ pictures: 2, separations: 2 });
  expect(r.ready.mips).toBe(2);
  expect(r.reuse.differ).toBe(0);
  expect(r.reuse.kept).toBeGreaterThan(0);
  expect(r.idleMips).toBe(0);
  expect(r.changed.pending).toBe(true);
  expect(r.changed.mips).toBe(1);
  expect(r.changed.held).toEqual({ pictures: 2, separations: 3 });
  expect(r.changed.oldThere).toBe(true);
  expect(r.changed.heldAfter).toEqual({ pictures: 2, separations: 2 });
  expect(r.changed.oldGone).toBe(true);
  expect(r.changed.after).toBe(1);
  expect(r.removed.held).toEqual({ pictures: 0, separations: 0 });
  expect(r.removed.gone).toBe(true);
  expect(r.refused).toBe(true);
  expect(r.liar.pending).toBe(false);
  expect(r.liar.ink).toBe(0);
  expect(r.liar.error).toMatch(/more than 100 pixels/);
});

test("pictures switched off draw what the artwork draws without them; switched back, what they drew; nothing made at a flip", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(300, 200)}
     return (async () => {
       const src = png(48, 32, (x, y) => ((x * 13) ^ (y * 7)) & 255);
       const images = { p: { src, width: 48, height: 32 } };
       const im = (o) => ({ type: "image", image: "p", w: 60, h: 40, separation: ink, ...o });
       // Cards with pictures among other things, and the same cards without the pictures.
       const card = (withPictures) => doc([
         { type: "rect", x: 0, y: 0, w: 140, h: 100, corner: 8, swatch: "paper", knockout: true },
         ...(withPictures ? [im({ x: 10, y: 10, corner: 6 })] : []),
         { type: "ellipse", x: 60, y: 30, w: 50, h: 50, inks: { 0: 0.6 } },
         { type: "group", mask: [{ type: "ellipse", x: 70, y: 50, w: 50, h: 40 }], items: [
           ...(withPictures ? [im({ x: 60, y: 45, fit: "contain" })] : []),
           { type: "rect", x: 100, y: 60, w: 30, h: 30, inks: { 0: 1 } },
         ] },
         ...(withPictures ? [im({ x: 80, y: 5, w: 50, h: 30, rotate: 20, fit: "stretch" })] : []),
       ], images);
       const put = (a, withPictures) => {
         a.place(doc([{ type: "rect", x: -200, y: -200, w: 800, h: 700, inks: { 0: 0.2 } }]));
         for (let i = 0; i < 4; i++) a.place(card(withPictures), { x: 10 + 60 * i, y: 10 + 25 * i, rotate: i * 11 });
         a.place(card(withPictures), { x: 150, y: 90, pinned: true, scale: 0.7 });
       };
       const snap = (a) => JSON.stringify(a.buildFrame().frame, (k, v) =>
         k === "atlas" ? null : ArrayBuffer.isView(v) ? Array.from(v) : v instanceof WebGLTexture ? "picture" : v);
       const platesOf = (a) => a.plates.textures.map((t) => Array.from(read(t, a.plates.width, a.plates.height)).join());
       put(art, true);
       await settle();
       for (let i = 0; i < 3; i++) art.draw();
       const on0 = { frame: snap(art), plates: platesOf(art) };
       const pictureDraws = JSON.parse(on0.frame).draws.filter((d) => d.image).length;

       // What may not happen at a flip: count it from here.
       const made = {};
       for (const f of ["createShader", "compileShader", "linkProgram", "createProgram", "createTexture", "texImage2D", "texStorage2D", "generateMipmap", "createFramebuffer"]) {
         const g = gl[f].bind(gl);
         gl[f] = (...a) => { made[f] = (made[f] ?? 0) + 1; return g(...a); };
       }
       const fetch0 = window.fetch;
       window.fetch = (...a) => { made.fetch = (made.fetch ?? 0) + 1; return fetch0(...a); };
       const bitmap0 = window.createImageBitmap;
       window.createImageBitmap = (...a) => { made.createImageBitmap = (made.createImageBitmap ?? 0) + 1; return bitmap0(...a); };
       let bound = 0;
       const bind = gl.bindTexture.bind(gl);
       // (All the image objects share one picture and settings, so one texture.)
       const textures = new Set([art.pictures.lookup(art.placed[1].artwork.items[1], art.placed[1]).texture]);
       gl.bindTexture = (t, x) => { if (textures.has(x)) bound++; return bind(t, x); };

       art._pictures = false;
       art.changed();
       art.draw();
       const off = { frame: snap(art), plates: platesOf(art), pending: art.stats.pending, bound };
       // Again from kept rows.
       art.lastKey = "";
       art.draw();
       off.kept = art.stats.kept;
       off.frameKept = snap(art);

       // 19 flips more, a frame each: 20 in a row from the first, ending on.
       for (let i = 0; i < 19; i++) { art._pictures = !art._pictures; art.changed(); art.draw(); }
       // Two frames: rows noted, then kept. (buildFrame() is a frame too.)
       for (let i = 0; i < 2; i++) { art.lastKey = ""; art.draw(); }
       const on1 = { frame: snap(art), plates: platesOf(art), kept: art.stats.kept };
       const madeAtFlips = { ...made };
       gl.bindTexture = bind;
       window.fetch = fetch0;
       window.createImageBitmap = bitmap0;

       // The same artwork without its image objects, on an artwork of its own.
       const bare = riso.artwork(press);
       put(bare, false);
       for (let i = 0; i < 3; i++) { bare.lastKey = ""; bare.draw(); }
       const none = { frame: snap(bare), plates: platesOf(bare) };
       const differ = (a, b) => { let n = 0; a.forEach((x, j) => { if (x !== b[j]) { const p = x.split(","), q = b[j].split(","); for (let i = 0; i < p.length; i++) if (p[i] !== q[i]) n++; } }); return n; };
       return {
         pictureDraws,
         offAsNone: off.frame === none.frame, offKeptAsNone: off.frameKept === none.frame, offPlates: differ(off.plates, none.plates),
         offPictureDraws: JSON.parse(off.frame).draws.filter((d) => d.image).length, offPending: off.pending, offBound: off.bound, offKept: off.kept,
         onAgain: on1.frame === on0.frame, onPlates: differ(on1.plates, on0.plates), onKept: on1.kept,
         onDiffersFromNone: on0.frame !== none.frame,
         instances: [JSON.parse(on0.frame).instances.length / 36, JSON.parse(none.frame).instances.length / 36],
         made: madeAtFlips,
       };
     })();`,
  );
  expect(r.pictureDraws).toBeGreaterThan(0);
  expect(r.onDiffersFromNone).toBe(true); // a control: pictures on draw something
  expect(r.offAsNone).toBe(true);
  expect(r.offKeptAsNone).toBe(true);
  expect(r.offPlates).toBe(0);
  expect(r.offPictureDraws).toBe(0);
  expect(r.offPending).toBe(false);
  expect(r.offBound).toBe(0);
  expect(r.offKept).toBeGreaterThan(0);
  expect(r.onAgain).toBe(true);
  expect(r.onPlates).toBe(0);
  expect(r.onKept).toBeGreaterThan(0);
  expect(r.made).toEqual({});
});

// Waits until no picture is loading.
const LOADED =
  "const loaded = async () => { while (art.pictures.pending) await new Promise((res) => setTimeout(res, 10)); };";

test("artwork from other people: separations limited when placed; the ones allowed share one program and one upload; declared sizes held to, two loads at a time", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(200, 100)}
     ${LOADED}
     return (async () => {
       const out = {};
       const src = png(64, 48, (x, y) => (x * 4 + y) & 255);
       const images = { p: { src, width: 64, height: 48 } };
       const at = (density) => ({ type: "image", image: "p", x: 0, y: 0, w: 20, h: 20, separation: { ...ink, density } });
       // 512 objects, 512 densities: refused when placed.
       try { art.place(doc(Array.from({ length: 512 }, (_, i) => at(i / 512)), images)); out.refused = null; }
       catch (e) { out.refused = e.message; }
       // 16 densities: allowed; one program and one upload of the picture for all of them.
       const count = { programs: 0, uploads: 0 };
       const cp = gl.createProgram.bind(gl);
       gl.createProgram = () => { count.programs++; return cp(); };
       const ti = gl.texImage2D.bind(gl);
       gl.texImage2D = (...a) => { if (a.length === 6 && typeof a[5] === "object" && a[5]) count.uploads++; return ti(...a); };
       art.place(doc(Array.from({ length: 16 }, (_, i) => at(i / 16)), images));
       await loaded();
       gl.createProgram = cp;
       gl.texImage2D = ti;
       out.count = count;
       out.held = art.pictures.count();

       // Six pictures declared 1 × 1 that are really 64 × 48: each refused, nothing drawn; and no
       // more than two loading at once.
       let now = 0, most = 0;
       const f = window.fetch;
       window.fetch = async (...a) => { now++; most = Math.max(most, now); await new Promise((res) => setTimeout(res, 30)); try { return await f(...a); } finally { now--; } };
       const liars = {};
       for (let i = 0; i < 6; i++) liars["l" + i] = { src: png(64, 48, (x, y) => (x + y + i) & 255), width: 1, height: 1 };
       const lying = art.place(doc(Object.keys(liars).map((id, i) => ({ type: "image", image: id, x: 30 + 25 * i, y: 50, w: 20, h: 20, separation: ink })), liars));
       await loaded();
       window.fetch = f;
       art.lastKey = "";
       art.draw();
       const pp = plate();
       let inked = 0;
       for (let y = 50; y < 70; y++) for (let x = 30; x < 180; x++) if (pp[y * W + x]) inked++;
       out.liars = { most, inked, errors: Object.values(art.pictures.errors()) };
       lying.remove();
       return out;
     })();`,
  );
  expect(r.refused).toMatch(/at most 16 separations/);
  expect(r.held).toEqual({ pictures: 1, separations: 16 });
  expect(r.count.programs).toBeLessThanOrEqual(1);
  expect(r.count.uploads).toBe(1);
  expect(r.liars.most).toBeLessThanOrEqual(2);
  expect(r.liars.inked).toBe(0);
  expect(r.liars.errors.length).toBe(6);
  for (const e of r.liars.errors) expect(e).toMatch(/is 64 × 48, not the 1 × 1 the artwork says/);
});

test("changed() reads pictures again: a setting edited in place, a picture swapped for another", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(120, 60)}
     ${LOADED}
     return (async () => {
       const a = png(20, 20, () => 128);
       const b = png(20, 20, () => 0);
       const pl = art.place(doc([{ type: "image", image: "a", x: 10, y: 10, w: 20, h: 20, separation: { ...ink } }], { a: { src: a, width: 20, height: 20 } }));
       await settle();
       const at = () => plate()[20 * W + 20];
       const out = { first: at() };
       // A field edited in place.
       pl.artwork.items[0].separation.density = 0.5;
       art.changed();
       await loaded();
       await settle();
       out.density = at();
       // Another picture, under a new id.
       pl.artwork.images.b = { src: b, width: 20, height: 20 };
       pl.artwork.items[0].image = "b";
       art.changed();
       await loaded();
       await settle();
       out.swapped = at();
       out.held = art.pictures.count();
       return out;
     })();`,
  );
  // Grey 128 at density 1, then half that; black is full ink.
  expect(r.first).toBeGreaterThan(110);
  expect(r.first).toBeLessThan(140);
  expect(Math.abs(r.density - r.first / 2)).toBeLessThanOrEqual(2);
  // Black at the density edited to 0.5.
  expect(Math.abs(r.swapped - 128)).toBeLessThanOrEqual(1);
  expect(r.held).toEqual({ pictures: 1, separations: 1 });
});

test("a separation that fails is an error and draws nothing; a context restored separates again", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(120, 60)}
     ${LOADED}
     return (async () => {
       const out = {};
       let unhandled = 0;
       window.addEventListener("unhandledrejection", (e) => { unhandled++; e.preventDefault(); });
       const check = gl.checkFramebufferStatus.bind(gl);
       gl.checkFramebufferStatus = (t) => (gl.getParameter(gl.FRAMEBUFFER_BINDING) && t ? 0 : check(t));
       const src = png(20, 20, () => 0);
       const pl = art.place(doc([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, separation: ink }], { p: { src, width: 20, height: 20 } }));
       await loaded();
       gl.checkFramebufferStatus = check;
       await new Promise((res) => setTimeout(res, 50));
       art.lastKey = "";
       art.draw();
       out.failed = { unhandled, ink: plate()[20 * W + 20], errors: Object.values(art.pictures.errors()), pending: art.stats.pending, lookup: art.pictures.lookup(pl.artwork.items[0], pl) };
       pl.remove();

       // Lost and restored: separated again.
       const good = art.place(doc([{ type: "image", image: "q", x: 10, y: 10, w: 20, h: 20, separation: ink }], { q: { src: png(20, 20, () => 0), width: 20, height: 20 } }));
       await loaded();
       const before = art.pictures.lookup(good.artwork.items[0], good).texture;
       const lose = gl.getExtension("WEBGL_lose_context");
       const restored = new Promise((res) => gl.canvas.addEventListener("webglcontextrestored", res, { once: true }));
       gl.canvas.addEventListener("webglcontextlost", (e) => e.preventDefault(), { once: true });
       lose.loseContext();
       await new Promise((res) => setTimeout(res, 50));
       lose.restoreContext();
       await restored;
       await new Promise((res) => setTimeout(res, 0));
       await loaded();
       const after = art.pictures.lookup(good.artwork.items[0], good);
       out.restored = { unhandled, changed: !!after && after.texture !== before, live: !!after && gl.isTexture(after.texture), errors: Object.values(art.pictures.errors()) };
       return out;
     })();`,
  );
  expect(r.failed.unhandled).toBe(0);
  expect(r.failed.ink).toBe(0);
  expect(r.failed.errors[0]).toMatch(/separation incomplete/);
  expect(r.failed.pending).toBe(false);
  expect(r.failed.lookup).toBe(null);
  expect(r.restored.unhandled).toBe(0);
  expect(r.restored.changed).toBe(true);
  expect(r.restored.live).toBe(true);
  expect(r.restored.errors).toEqual([]);
});

test("where each drum is drawn on its own, pictures aren't loaded", async ({ page }) => {
  const r = await sketch(
    page,
    `${PRELUDE(120, 60)}
     return (async () => {
       let fetched = 0;
       const f = window.fetch;
       const urls = [];
       // (Pictures only: the type engine fetches its own module.)
       window.fetch = (...a) => { if (String(a[0]).startsWith("data:image")) { fetched++; urls.push(String(a[0]).slice(0, 40)); } return f(...a); };
       art._plates = false;
       art.place(doc([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, separation: ink }], { p: { src: png(8, 8, () => 0), width: 8, height: 8 } }));
       art.draw();
       await new Promise((res) => setTimeout(res, 100));
       art.changed();
       art.draw();
       window.fetch = f;
       return { fetched, urls, held: art.pictures.count(), pending: art.stats.pending };
     })();`,
  );
  expect(r.urls).toEqual([]);
  expect(r.fetched).toBe(0);
  expect(r.held).toEqual({ pictures: 0, separations: 0 });
  expect(r.pending).toBe(false);
});

test("the first frame that draws a picture compiles nothing: its program is made when the picture becomes ready", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(120, 60)}
     ${LOADED}
     return (async () => {
       art.place(doc([{ type: "rect", x: 80, y: 10, w: 20, h: 20, inks: { 0: 1 } }]));
       art.draw();
       art.place(doc([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, separation: ink }], { p: { src: png(20, 20, () => 0), width: 20, height: 20 } }));
       art.draw();
       await loaded();
       let programs = 0;
       const cp = gl.createProgram.bind(gl);
       gl.createProgram = () => { programs++; return cp(); };
       art.draw();
       gl.createProgram = cp;
       return { programs, drawn: art.stats.drawn, ink: plate()[20 * W + 20], imageDraws: art.buildFrame().frame.draws.filter((d) => d.image).length };
     })();`,
  );
  expect(r.drawn).toBe(true);
  expect(r.imageDraws).toBe(1);
  expect(r.ink).toBe(255);
  expect(r.programs).toBe(0);
});

test("a picture's decoded pixels aren't kept once it's separated; new settings load it again", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(120, 60)}
     ${LOADED}
     return (async () => {
       const bitmaps = [];
       const cib = window.createImageBitmap;
       window.createImageBitmap = async (...a) => { const b = await cib(...a); bitmaps.push(b); return b; };
       let fetched = 0;
       const f = window.fetch;
       window.fetch = (...a) => { if (String(a[0]).startsWith("data:image")) fetched++; return f(...a); };
       const src = png(30, 20, () => 64);
       const pl = art.place(doc([{ type: "image", image: "p", x: 10, y: 10, w: 30, h: 20, separation: ink }], { p: { src, width: 30, height: 20 } }));
       await loaded();
       await settle();
       const out = { open: bitmaps.filter((b) => b.width > 0).length, made: bitmaps.length, fetched };
       // New settings: fetched and decoded again, separated once; drawn.
       pl.artwork.items[0].separation.invert = true;
       art.changed();
       await loaded();
       await settle();
       out.again = { fetched, open: bitmaps.filter((b) => b.width > 0).length, ink: plate()[15 * W + 20] };
       window.createImageBitmap = cib;
       window.fetch = f;
       return out;
     })();`,
  );
  expect(r.made).toBeGreaterThan(0);
  expect(r.open).toBe(0);
  expect(r.fetched).toBe(1);
  expect(r.again.fetched).toBe(2);
  expect(r.again.open).toBe(0);
  // Grey 64 inverted: little ink.
  expect(r.again.ink).toBeLessThan(80);
});

test("while new settings load, the last ready separation stays on screen: every frame draws the picture, and nothing is kept after the swap", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(120, 60)}
     ${LOADED}
     return (async () => {
       const src = png(20, 20, () => 0);
       const images = { p: { src, width: 20, height: 20 } };
       const card = (density) => doc([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, separation: { ...ink, density } }], images);
       const pl = art.place(card(1));
       await loaded();
       await settle();
       const first = art.pictures.lookup(pl.artwork.items[0], pl).texture;
       // Loading takes 400 ms from here; a slider dragged: 0.8, then 0.6 before 0.8 is ready.
       const f = window.fetch;
       window.fetch = (...a) => new Promise((res) => setTimeout(res, 400)).then(() => f(...a));
       const seen = [];
       const frame = async () => { art.draw(); seen.push(plate()[20 * W + 20]); await new Promise((res) => setTimeout(res, 16)); };
       pl.set(card(0.8));
       for (let i = 0; i < 3; i++) await frame();
       pl.set(card(0.6));
       const during = { held: art.pictures.count(), standing: pl.standby.size };
       while (art.pictures.pending) await frame();
       for (let i = 0; i < 3; i++) await frame();
       window.fetch = f;
       return { seen, during, after: { held: art.pictures.count(), standing: pl.standby.size, firstGone: !gl.isTexture(first) } };
     })();`,
  );
  // Full ink (density 1) until 0.6 is ready, then 0.6 of it; never nothing.
  expect(r.seen.length).toBeGreaterThan(8);
  expect(Math.min(...r.seen)).toBeGreaterThan(0);
  expect(r.seen[0]).toBe(255);
  expect(Math.abs(r.seen[r.seen.length - 1] - 153)).toBeLessThanOrEqual(1);
  for (const v of r.seen) expect([255, 153, 152, 154]).toContain(v);
  // While loading: the old one stands by beside the new settings.
  expect(r.during).toEqual({ held: { pictures: 1, separations: 2 }, standing: 1 });
  expect(r.after).toEqual({ held: { pictures: 1, separations: 1 }, standing: 0, firstGone: true });
});

// Separations of several inks (posterize, channels): a press of five drums, a colour picture.
const FIVE = `
  const press5 = riso.createPress(p, { inks: ["black", "blue", "red", "yellow", "green"], screens: "solid", effects: false, units: "px" });
  for (const d of press5.drums) d.offset = [0, 0];
  const art5 = riso.artwork(press5);
  const colour = (w, h) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const g = c.getContext("2d");
    const im = g.createImageData(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) im.data.set([(x * 37 + y * 11) & 255, (x * 7 + y * 53) & 255, (x * 91 ^ y * 29) & 255, 255], (y * w + x) * 4);
    g.putImageData(im, 0, 0);
    return { src: c.toDataURL("image/png"), pixels: Array.from(im.data) };
  };
  const swatches5 = { k: { inks: { 0: 1 } }, b: { inks: { 1: 1 } }, r: { inks: { 2: 0.8 } }, y: { inks: { 3: 1 } }, g: { inks: { 4: 1 } }, mix: { inks: { 0: 0.3, 2: 1 } } };
  const doc5 = (items, images) => ({ schema: "riso-artwork", version: 1, units: "px", swatches: swatches5, images, items });
  const settle5 = async () => {
    for (let i = 0; i < 2000; i++) { art5.draw(); if (!art5.stats.pending && !art5.pictures.pending) return; await tick(); }
    throw new Error("never settled");
  };
  const plates5 = () => art5.plates.textures.map((t) => read(t, art5.plates.width, art5.plates.height));
`;

// The separations the artwork asks for, in drumroll's terms (swatches as drum amounts, a swatch's
// density folded in), for the JS reference.
const CASES = [
  {
    name: "posterize, 3 drums",
    sep: {
      style: "posterize",
      bands: [
        { from: 0, ink: "mix" },
        { from: 0.3, ink: null },
        { from: 0.55, ink: "b" },
        { from: 0.8, ink: "r" },
      ],
      density: { r: 1.5 },
      contrast: 0.2,
    },
    ref: {
      style: "posterize",
      bands: [
        { from: 0, ink: { 0: 0.3, 2: 1 } },
        { from: 0.3, ink: null },
        { from: 0.55, ink: { 1: 1 } },
        { from: 0.8, ink: { 2: 1.2 } },
      ],
      contrast: 0.2,
    },
    inks: 3,
  },
  {
    name: "posterize, 5 drums",
    sep: {
      style: "posterize",
      bands: [
        { from: 0, ink: "g" },
        { from: 0.2, ink: "y" },
        { from: 0.4, ink: "k" },
        { from: 0.6, ink: "b" },
        { from: 0.85, ink: null },
      ],
      density: 0.8,
      invert: true,
    },
    ref: {
      style: "posterize",
      bands: [
        { from: 0, ink: { 4: 0.8 } },
        { from: 0.2, ink: { 3: 0.8 } },
        { from: 0.4, ink: { 0: 0.8 } },
        { from: 0.6, ink: { 1: 0.8 } },
        { from: 0.85, ink: null },
      ],
      invert: true,
    },
    inks: 5,
  },
  {
    name: "channels, 3 drums",
    sep: { style: "channels", channels: { c: "b", m: "r", y: "k" }, strength: { m: 0.7 }, brightness: 0.05 },
    ref: {
      style: "channels",
      channels: { c: { 1: 1 }, m: { 2: 0.8 }, y: { 0: 1 } },
      strength: { m: 0.7 },
      brightness: 0.05,
    },
    inks: 3,
  },
  {
    name: "channels, 5 drums",
    sep: { style: "channels", channels: { c: "b", m: "r", y: "y", k: "g" }, density: { g: 1.3 } },
    ref: { style: "channels", channels: { c: { 1: 1 }, m: { 2: 0.8 }, y: { 3: 1 }, k: { 4: 1.3 } } },
    inks: 5,
  },
];

test("posterize and channels print each drum's plate as the JS reference, to within 1/255, with 3 and 5 drums; the own form byte for byte the plain", async ({
  page,
}) => {
  const { separatePixel } = await import("drumroll/separate");
  const r = await sketch(
    page,
    `${PRELUDE(80, 50)}
     ${FIVE}
     return (async () => {
       const { src, pixels } = colour(40, 30);
       const images = { p: { src, width: 40, height: 30 } };
       let packedShaders = 0, ownPacked = 0;
       const source = gl.shaderSource.bind(gl);
       gl.shaderSource = (sh, s) => { if (s.includes("vec4 picture = texture(uImage, puv);")) { packedShaders++; if (s.includes("if (c0.z < 1.0e9")) ownPacked++; } return source(sh, s); };
       const out = [];
       for (const c of ${JSON.stringify(CASES)}) {
         const pl = art5.place(doc5([{ type: "image", image: "p", x: 20, y: 10, w: 40, h: 30, fit: "stretch", separation: c.sep }], images));
         await settle5();
         const s = art5.pictures.lookup(pl.artwork.items[0], pl);
         const built = art5.buildFrame().frame;
         const draws = built.draws.filter((d) => d.image);
         const plain = plates5();
         art5._own = true; art5.lastKey = ""; art5.draw();
         const own = plates5();
         art5._own = false; art5.lastKey = ""; art5.draw();
         const again = plates5();
         const differ = (a, b) => { let n = 0; a.forEach((x, j) => { for (let i = 0; i < x.length; i++) if (x[i] !== b[j][i]) n++; }); return n; };
         // Each drum's plate inside the box, row by row.
         const box = plain.map((pp) => { const o = []; for (let y = 10; y < 40; y++) for (let x = 20; x < 60; x++) o.push(pp[y * 80 + x]); return o; });
         let outside = 0;
         plain.forEach((pp) => { for (let y = 0; y < 50; y++) for (let x = 0; x < 80; x++) if ((x < 20 || x >= 60 || y < 10 || y >= 40) && pp[y * 80 + x]) outside++; });
         out.push({ name: c.name, box, outside, own: differ(plain, own), control: differ(plain, again), textures: s.packed, drums: s.drums, packed: draws.map((d) => d.packed), units: built.pictures, image1: draws.every((d) => !!d.image1 === (s.packed === 2)) });
         pl.remove();
       }
       return { out, pixels, packedShaders, ownPacked };
     })();`,
  );
  for (const [i, c] of r.out.entries()) {
    const want = CASES[i];
    let worst = 0;
    let inked = 0;
    for (let p = 0; p < 40 * 30; p++) {
      const px = r.pixels.slice(p * 4, p * 4 + 4).map((/** @type {number} */ v) => v / 255);
      const ref = separatePixel(px, want.ref, want.inks);
      for (let d = 0; d < 5; d++) {
        const got = c.box[d][p];
        const exp = d < want.inks ? Math.round(ref[d] * 255) : 0;
        worst = Math.max(worst, Math.abs(got - exp));
        if (got) inked++;
      }
    }
    expect(worst, c.name).toBeLessThanOrEqual(1);
    expect(inked, c.name).toBeGreaterThan(600);
    expect(c.outside, c.name).toBe(0);
    expect(c.control, c.name).toBe(0);
    expect(c.own, `${c.name}: own form against plain`).toBe(0);
    expect(c.textures, c.name).toBe(want.inks > 4 ? 2 : 1);
    expect(c.packed.length, c.name).toBeGreaterThan(0);
    for (const k of c.packed) expect(k, c.name).toBe(c.textures);
    expect(c.image1, c.name).toBe(true);
    expect(c.units, `${c.name}: the units counted where its draws were added`).toBe(c.textures);
  }
  expect(r.out[0].drums).toEqual([0, 1, 2]);
  expect(r.out[3].drums).toEqual([1, 2, 3, 4]);
  // The packed variant in 1 and 2 textures, each in both forms.
  expect(r.packedShaders).toBe(4);
  expect(r.ownPacked).toBe(2);
});

test("a separation of five or six inks counts its two textures: past the limit, nothing stands by", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(80, 50)}
     ${FIVE}
     return (async () => {
       const { src } = colour(20, 20);
       const images = { p: { src, width: 20, height: 20 } };
       const bands = (ids) => ids.map((ink, i) => ({ from: i / ids.length, ink }));
       const card = (ids, contrast) => doc5([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, separation: { style: "posterize", bands: bands(ids), contrast } }], images);
       // 20 × 20 pixels: one texture 400, two 800; two separations of two textures each are 1600.
       const limits = { separationPixels: 1599 };
       const f = window.fetch;
       const out = {};
       for (const [name, ids] of [["three", ["k", "b", "r"]], ["five", ["k", "g"]]]) {
         const pl = art5.place(card(ids, 0), { limits });
         await settle5();
         window.fetch = (...a) => new Promise((res) => setTimeout(res, 200)).then(() => f(...a));
         pl.set(card(ids, 0.3));
         out[name] = { standing: pl.standby.size, textures: art5.pictures.lookup(pl.artwork.items[0], pl)?.packed ?? 0 };
         await settle5();
         window.fetch = f;
         pl.remove();
       }
       return out;
     })();`,
  );
  expect(r.three).toEqual({ standing: 1, textures: 1 });
  expect(r.five).toEqual({ standing: 0, textures: 0 });
});

// Ink on drum d inside a box x0, y0, x1, y1 of the canvas.
const INKED = `
  const inked = (plates, d, [x0, y0, x1, y1]) => {
    let n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (plates[d][y * art5.plates.width + x]) n++;
    return n;
  };
`;

test("the press's inks moving is a change of settings: the picture follows its ink to its new drum; one whose ink comes onto the press loads then", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(90, 40)}
     ${FIVE}
     ${INKED}
     return (async () => {
       const { src } = colour(20, 20);
       const images = { p: { src, width: 20, height: 20 } };
       Object.assign(swatches5, { rd: { inks: { red: 1 } }, tl: { inks: { teal: 1 } } });
       const poster = (x, ink) => ({ type: "image", image: "p", x, y: 10, w: 20, h: 20, fit: "stretch", separation: { style: "posterize", bands: [{ from: 0, ink }] } });
       const pl = art5.place(doc5([poster(10, "rd"), { type: "rect", x: 40, y: 10, w: 10, h: 10, swatch: "rd" }, poster(60, "tl")], images));
       await settle5();
       const A = [12, 12, 28, 28], R = [42, 12, 48, 18], T = [62, 12, 78, 28];
       let pp = plates5();
       const before = { d1: inked(pp, 1, A), d2: inked(pp, 2, A), rect: inked(pp, 2, R), teal: inked(pp, 3, T), separations: art5.pictures.count().separations };
       // Red moves from drum 3 to drum 2, and teal comes onto the press in drum 4.
       press5.drums[1].ink = "red";
       press5.drums[2].ink = "blue";
       press5.drums[3].ink = "teal";
       const frames = [];
       for (let i = 0; i < 400; i++) {
         art5.draw();
         pp = plates5();
         frames.push(inked(pp, 1, A) + inked(pp, 2, A));
         if (i > 3 && !art5.pictures.pending && !art5.stats.pending) break;
         await new Promise((res) => setTimeout(res, 5));
       }
       pp = plates5();
       const after = { d1: inked(pp, 1, A), d2: inked(pp, 2, A), rect: inked(pp, 1, R), teal: inked(pp, 3, T), separations: art5.pictures.count().separations };
       art5.draw();
       return { before, after, blank: frames.filter((n) => n === 0).length, frames: frames.length, idle: art5.stats.drawn };
     })();`,
  );
  // Before: red is drum 3 (index 2); teal isn't on the press, so its picture isn't loaded.
  expect(r.before.d2).toBeGreaterThan(200);
  expect(r.before.d1).toBe(0);
  expect(r.before.rect).toBeGreaterThan(20);
  expect(r.before.teal).toBe(0);
  expect(r.before.separations).toBe(1);
  // After: the picture, and the shape, on red's new drum; teal's picture loaded and printed.
  expect(r.after.d1).toBeGreaterThan(200);
  expect(r.after.d2).toBe(0);
  expect(r.after.rect).toBeGreaterThan(20);
  expect(r.after.teal).toBeGreaterThan(200);
  expect(r.after.separations).toBe(2);
  // Settled, a frame where nothing changed draws nothing.
  expect(r.idle).toBe(false);
});

test("a separation that fails for its settings fails alone: the picture still draws with other settings, and a density map's inherited names aren't densities", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(90, 40)}
     ${FIVE}
     ${INKED}
     return (async () => {
       const { src } = colour(20, 20);
       const images = { p: { src, width: 20, height: 20 } };
       Object.assign(swatches5, { constructor: { inks: { 1: 1 } } });
       const A = [12, 12, 28, 28];
       const out = {};
       // A swatch named "constructor", with a density map that leaves it out.
       const named = art5.place(doc5([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, fit: "stretch", separation: { style: "posterize", bands: [{ from: 0, ink: "constructor" }], density: { k: 1 } } }], images));
       await settle5();
       out.named = { ink: inked(plates5(), 1, A), errors: Object.values(art5.pictures.errors()) };
       named.remove();
       await settle5();

       // A separation whose framebuffer is refused fails; the same picture with other settings,
       // made after, draws.
       const check = gl.checkFramebufferStatus.bind(gl);
       gl.checkFramebufferStatus = (t) => (gl.getParameter(gl.FRAMEBUFFER_BINDING) && t ? 0 : check(t));
       const img = (x, sep) => ({ type: "image", image: "p", x, y: 10, w: 20, h: 20, fit: "stretch", separation: sep });
       const bad = art5.place(doc5([img(10, { style: "posterize", bands: [{ from: 0, ink: "b" }] })], images));
       while (art5.pictures.pending) await tick();
       gl.checkFramebufferStatus = check;
       await settle5();
       out.failed = { ink: inked(plates5(), 1, A), errors: Object.values(art5.pictures.errors()).length };
       const good = art5.place(doc5([img(50, { style: "posterize", bands: [{ from: 0, ink: "b" }], contrast: 0.1 })], images));
       await settle5();
       out.other = { ink: inked(plates5(), 1, [52, 12, 68, 28]), still: inked(plates5(), 1, A), errors: Object.values(art5.pictures.errors()).length };
       return out;
     })();`,
  );
  expect(r.named.errors).toEqual([]);
  expect(r.named.ink).toBeGreaterThan(200);
  expect(r.failed.ink).toBe(0);
  expect(r.failed.errors).toBe(1);
  expect(r.other.ink).toBeGreaterThan(200);
  expect(r.other.still).toBe(0);
  expect(r.other.errors).toBe(1);
});

test("a separation holds no texture nothing reads: drums past the press's aren't separated", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(60, 40)}
     ${LOADED}
     return (async () => {
       // A press of one drum (PRELUDE); swatches on drums 0 and 5, and on 3 alone.
       const src = png(20, 20, (x) => x * 12);
       const images = { p: { src, width: 20, height: 20 } };
       const d = (items) => ({ schema: "riso-artwork", version: 1, units: "px", swatches: { both: { inks: { 0: 1, 5: 1 } }, far: { inks: { 3: 1 } } }, images, items });
       const img = (ink) => ({ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, separation: { style: "posterize", bands: [{ from: 0, ink }] } });
       const a = art.place(d([img("both")]));
       await loaded();
       await settle();
       const draws = () => art.buildFrame().frame.draws.filter((x) => x.image);
       const out = { textures: draws().map((x) => x.packed), count: art.pictures.count().separations };
       a.remove();
       const b = art.place(d([img("far")]));
       await loaded();
       await settle();
       out.far = { draws: draws().length, count: art.pictures.count().separations, pending: art.pictures.pending };
       return out;
     })();`,
  );
  expect(r.textures).toEqual([1]);
  expect(r.count).toBe(1);
  expect(r.far).toEqual({ draws: 0, count: 0, pending: false });
});

test("a picture's draws never fade a knockout with a gradient (alphaRamp): its rows are solid and its batch is its own; a shape's do", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(90, 40)}
     ${FIVE}
     return (async () => {
       const { src } = colour(20, 20);
       const images = { p: { src, width: 20, height: 20 } };
       Object.assign(swatches5, { fade: { inks: { 1: { from: 1, to: 0 } } } });
       const at = (x, more) => ({ type: "image", image: "p", x, y: 10, w: 20, h: 20, knockout: true, ...more });
       art5.place(doc5([
         { type: "rect", x: 0, y: 0, w: 90, h: 40, inks: { 0: 0.5, 2: 0.5, 3: 0.5 } },
         at(5, { separation: { style: "ink", inks: ["fade"] } }),
         at(30, { separation: { style: "posterize", bands: [{ from: 0, ink: "fade" }, { from: 0.5, ink: "g" }] } }),
         at(55, { separation: { style: "channels", channels: { c: "b", k: "fade" } } }),
         { type: "rect", x: 80, y: 10, w: 8, h: 8, swatch: "fade", knockout: true },
       ], images));
       await settle5();
       const draws = art5.buildFrame().frame.draws;
       const pics = draws.filter((d) => d.image);
       return {
         pictures: pics.length,
         packed: pics.filter((d) => d.packed).length,
         knockouts: pics.filter((d) => d.amounts.some((a, j) => a === 0 && d.inks.includes(j))).length,
         ramped: pics.filter((d) => d.alphaRamp).length,
         shapeRamped: draws.filter((d) => !d.image && d.alphaRamp).length,
       };
     })();`,
  );
  expect(r.pictures).toBeGreaterThanOrEqual(3);
  expect(r.packed).toBeGreaterThanOrEqual(2);
  expect(r.knockouts).toBeGreaterThanOrEqual(3);
  expect(r.ramped).toBe(0);
  // The control: a knockout shape in the same gradient swatch fades.
  expect(r.shapeRamped).toBeGreaterThan(0);
});

test("no row ever binds a deleted texture: new settings whose load or separation fails leave the last ready separation on screen", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(120, 60)}
     return (async () => {
       // Every texture bound, checked against those deleted. (isTexture() is false for a texture
       // made and not yet bound, so it can't tell.)
       const gone = new WeakSet();
       const del = gl.deleteTexture.bind(gl);
       gl.deleteTexture = (t) => { if (t) gone.add(t); return del(t); };
       let deleted = 0;
       const bind = gl.bindTexture.bind(gl);
       gl.bindTexture = (target, t) => { if (t && gone.has(t)) deleted++; return bind(target, t); };
       const src = png(20, 20, () => 0);
       const images = { p: { src, width: 20, height: 20 } };
       const card = (brightness) => doc([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, separation: { ...ink, brightness } }], images);
       const out = {};
       const f = window.fetch;
       const check = gl.checkFramebufferStatus.bind(gl);
       for (const how of ["load", "separation"]) {
         const pl = art.place(card(0));
         const other = art.place(doc([{ type: "rect", x: 60, y: 10, w: 10, h: 10, inks: { 0: 1 } }]));
         await settle();
         deleted = 0;
         gl.getError();
         if (how === "load") window.fetch = () => new Promise((res) => setTimeout(res, 100)).then(() => Promise.reject(new TypeError("offline")));
         else gl.checkFramebufferStatus = (t) => (gl.getParameter(gl.FRAMEBUFFER_BINDING) && t ? 0 : check(t));
         pl.set(card(0.3));
         // Frames while it loads: rows recorded with the separation standing by.
         let x = 0;
         const frame = () => { other.move({ x: ++x % 2 }); art.draw(); };
         frame();
         frame();
         while (art.pictures.pending) { frame(); await new Promise((res) => setTimeout(res, 10)); }
         window.fetch = f;
         gl.checkFramebufferStatus = check;
         for (let i = 0; i < 4; i++) { frame(); await new Promise((res) => setTimeout(res, 10)); }
         out[how] = { deleted, glError: gl.getError(), ink: plate()[20 * W + 20], errors: Object.keys(art.pictures.errors()).length, standing: pl.standby.size };
         pl.remove();
         other.remove();
         await settle();
       }
       return out;
     })();`,
  );
  for (const how of ["load", "separation"]) {
    expect(r[how].deleted, how).toBe(0);
    expect(r[how].glError, how).toBe(0);
    // What shows: the last ready separation, until something replaces it.
    expect(r[how].ink, how).toBe(255);
    expect(r[how].errors, how).toBe(1);
    expect(r[how].standing, how).toBe(1);
  }
});

test("run time holds no more separations than the limits, whatever parsing said: past them an object draws nothing", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(120, 60)}
     return (async () => {
       const src = png(20, 20, () => 0);
       const images = { p: { src, width: 20, height: 20 } };
       const at = (x, contrast) => ({ type: "image", image: "p", x, y: 10, w: 20, h: 20, separation: { ...ink, contrast } });
       const pl = art.place(doc([at(0, 0), at(30, 0.1), at(60, 0.2)], images));
       await settle();
       const out = { placed: art.pictures.count().separations };
       // The same parsed artwork held again within smaller limits.
       for (const limits of [{ separations: 2 }, { separationPixels: 2 * 400 }, { separations: 3 }]) {
         const held = art.pictures.hold(pl.artwork, limits);
         out[JSON.stringify(limits)] = { held: held.length, errors: Object.values(art.pictures.errors()) };
         art.pictures.release(held);
       }
       return out;
     })();`,
  );
  expect(r.placed).toBe(3);
  expect(r['{"separations":2}'].held).toBe(2);
  expect(r['{"separations":2}'].errors[0]).toMatch(/past the artwork's separation limits/);
  expect(r['{"separationPixels":800}'].held).toBe(2);
  // The control: within the limits, all are held and nothing is refused.
  expect(r['{"separations":3}']).toEqual({ held: 3, errors: [] });
});

test("a separation of several inks standing by prints no ink on a drum whose ink has moved; an ink by drum number, and inks that stayed, print on", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(60, 40)}
     ${FIVE}
     ${INKED}
     return (async () => {
       const { src } = colour(20, 20);
       const images = { p: { src, width: 20, height: 20 } };
       Object.assign(swatches5, { rd: { inks: { red: 1 } }, bl: { inks: { blue: 1 } }, yl: { inks: { 3: 1 } } });
       const bands = [{ from: 0, ink: "rd" }, { from: 0.33, ink: "bl" }, { from: 0.66, ink: "yl" }];
       art5.place(doc5([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, fit: "stretch", separation: { style: "posterize", bands } }], images));
       await settle5();
       const A = [10, 10, 30, 30];
       const count = () => { const pp = plates5(); return [1, 2, 3].map((d) => inked(pp, d, A)); };
       const before = count();
       // Blue and red swap drums; the new separation takes 300 ms to load.
       const f = window.fetch;
       window.fetch = (...a) => new Promise((res) => setTimeout(res, 300)).then(() => f(...a));
       press5.drums[1].ink = "red";
       press5.drums[2].ink = "blue";
       const during = [];
       while (art5.pictures.pending || during.length < 2) {
         art5.draw();
         during.push(count());
         await new Promise((res) => setTimeout(res, 20));
       }
       window.fetch = f;
       await settle5();
       return { before, during, after: count() };
     })();`,
  );
  const [d1, d2, d3] = r.before;
  expect(d1).toBeGreaterThan(20);
  expect(d2).toBeGreaterThan(20);
  expect(d3).toBeGreaterThan(20);
  // While the new one loads: nothing on the two drums whose inks moved; drum 4 (by number) prints.
  expect(r.during.length).toBeGreaterThan(3);
  for (const c of r.during) expect(c).toEqual([0, 0, d3]);
  // Then each ink on its new drum.
  expect(r.after).toEqual([d2, d1, d3]);
});

test("a frame whose picture draws don't say what units they take can't be drawn: units 2 and 3 keep what they held", async ({
  page,
}) => {
  const r = await sketch(
    page,
    `${PRELUDE(60, 40)}
     ${FIVE}
     return (async () => {
       const { src } = colour(20, 20);
       const images = { p: { src, width: 20, height: 20 } };
       art5.place(doc5([{ type: "image", image: "p", x: 10, y: 10, w: 20, h: 20, separation: { style: "channels", channels: { c: "b", k: "g" } } }], images));
       await settle5();
       const mine = [gl.createTexture(), gl.createTexture()];
       const bound = () => [2, 3].map((u) => { gl.activeTexture(gl.TEXTURE0 + u); return gl.getParameter(gl.TEXTURE_BINDING_2D); });
       const run = (strip) => {
         [2, 3].forEach((u, i) => { gl.activeTexture(gl.TEXTURE0 + u); gl.bindTexture(gl.TEXTURE_2D, mine[i]); });
         gl.activeTexture(gl.TEXTURE0);
         const f = art5.buildFrame().frame;
         if (strip) delete f.pictures;
         let threw = null;
         try { art5.drawing.draw(art5.plates, f, { flipY: true }); } catch (e) { threw = String(e.message); }
         const b = bound();
         return { units: f.pictures ?? 0, threw, kept: b[0] === mine[0] && b[1] === mine[1] };
       };
       return { declared: run(false), stripped: run(true) };
     })();`,
  );
  // The control: as the artwork builds it, it draws and both units are given back.
  expect(r.declared).toEqual({ units: 2, threw: null, kept: true });
  expect(r.stripped.threw).toMatch(/frame\.pictures/);
  expect(r.stripped.kept).toBe(true);
});
