// The separation pass on the GPU: against the JS reference, its orientation, its mipmaps, that it
// runs only when something changed, and that it leaves the GL state as it found it.
import { expect, test } from "@playwright/test";
import { inPage } from "./helpers.js";

// A test picture: every channel varying, alpha 0 on some pixels, 255 on others, between on the rest.
const PICTURE = `
  const picture = (w, h) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        data[i] = (x * 53 + y * 7) & 255;
        data[i + 1] = (x * 11 + y * 29 + 40) & 255;
        data[i + 2] = ((x * 3) ^ (y * 17)) & 255;
        data[i + 3] = (x + y) % 5 === 0 ? 0 : (x * y) % 7 === 0 ? 255 : (x * 31 + y * 13) & 255;
      }
    return new ImageData(data, w, h);
  };
  // Straight alpha, exactly: no premultiplying on the way.
  const bitmap = (img) => createImageBitmap(img, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
`;

test("the GPU pass is the JS reference to within 1/255, at two sizes and with 1, 4 and 6 inks, in one R8 texture", async ({
  page,
}) => {
  const r = await inPage(
    page,
    `${PICTURE}
     const cases = [
       { inks: 1, settings: { style: "ink", inks: [0] } },
       { inks: 4, settings: { style: "ink", inks: [2], density: 1.5, brightness: 0.2, contrast: 0.4 } },
       { inks: 6, settings: { style: "ink", inks: [5], density: 0.7, brightness: -0.1, contrast: -0.3, invert: true } },
     ];
     const out = [];
     for (const [w, h] of [[64, 64], [37, 23]]) {
       const img = picture(w, h);
       const src = await bitmap(img);
       for (const c of cases) {
         const sep = d.createSeparation(gl);
         sep.update(src, c.settings, { inks: c.inks });
         const plates = sep.textures.map((t) => read(t, w, h));
         let worst = 0, transparent = 0, inked = 0, stray = 0;
         for (let p = 0; p < w * h; p++) {
           const px = img.data.subarray(p * 4, p * 4 + 4);
           if (px[3] === 0) transparent++;
           const ref = d.separatePixel([px[0] / 255, px[1] / 255, px[2] / 255, px[3] / 255], c.settings, c.inks);
           for (let i = 0; i < c.inks; i++) {
             const at = sep.inks[i];
             // An ink the style leaves at 0 has no channel; one ink is the red of one R8 texture,
             // so a read gives 0 in green and blue.
             const got = at ? plates[at.plate][p * 4 + "rgba".indexOf(at.comp)] : 0;
             if (at && (plates[at.plate][p * 4 + 1] || plates[at.plate][p * 4 + 2])) stray++;
             worst = Math.max(worst, Math.abs(got - Math.round(ref[i] * 255)));
             if (i === c.settings.inks[0] && got > 0) inked++;
             if (i !== c.settings.inks[0] && got !== 0) stray++;
           }
         }
         const channels = sep.inks.filter(Boolean).length;
         out.push({ w, h, inks: c.inks, textures: sep.textures.length, channels, size: [sep.width, sep.height], worst, transparent, inked, stray, error: gl.getError() });
         sep.dispose();
       }
     }
     return out;`,
  );
  expect(r).toHaveLength(6);
  for (const c of r) {
    const at = `${c.w}×${c.h}, ${c.inks} inks`;
    expect(c.worst, at).toBeLessThanOrEqual(1);
    expect(c.stray, at).toBe(0);
    // Style "ink" puts down one ink: one R8 texture, however many inks the press has.
    expect(c.textures, at).toBe(1);
    expect(c.channels, at).toBe(1);
    expect(c.size, at).toEqual([c.w, c.h]);
    expect(c.transparent, at).toBeGreaterThan(10);
    expect(c.inked, at).toBeGreaterThan((c.w * c.h) / 4);
    expect(c.error, at).toBe(0);
  }
});

test("posterize and channels on the GPU are the JS reference to within 1/255, with 1, 3 and 5 inks, packed as the print packs plates", async ({
  page,
}) => {
  const r = await inPage(
    page,
    `${PICTURE}
     const P = (bands, more = {}) => ({ style: "posterize", bands, ...more });
     const cases = [
       { inks: 1, settings: P([{ from: 0, ink: 0 }, { from: 0.5, ink: null }], { contrast: 0.2 }) },
       { inks: 3, settings: P([{ from: 0, ink: 2 }, { from: 0.3, ink: { 0: 1, 1: 0.5 } }, { from: 0.55, ink: 1 }, { from: 0.8, ink: null }], { density: { 1: 1.4 }, invert: true }) },
       { inks: 5, settings: P([{ from: 0, ink: 4 }, { from: 0.2, ink: 3 }, { from: 0.4, ink: 0 }, { from: 0.6, ink: { 1: 0.7 } }, { from: 0.85, ink: 2 }], { density: 0.8, brightness: 0.1 }) },
       { inks: 1, settings: { style: "channels", channels: { c: 0, m: 0, y: 0 } } },
       { inks: 3, settings: { style: "channels", channels: { c: 0, m: 1, y: 2 }, strength: { m: 0.6 }, density: { 2: 1.5 } } },
       { inks: 5, settings: { style: "channels", channels: { c: 0, m: 1, y: 2, k: 4 }, strength: { k: 1.3 }, contrast: -0.2 } },
     ];
     const out = [];
     const img = picture(48, 40);
     const src = await bitmap(img);
     for (const c of cases) {
       const sep = d.createSeparation(gl);
       sep.update(src, c.settings, { inks: c.inks });
       const plates = sep.textures.map((t) => read(t, 48, 40));
       let worst = 0, inked = 0;
       for (let p = 0; p < 48 * 40; p++) {
         const px = Array.from(img.data.subarray(p * 4, p * 4 + 4), (v) => v / 255);
         const ref = d.separatePixel(px, c.settings, c.inks);
         for (let i = 0; i < c.inks; i++) {
           const plate = i >> 2, comp = i & 3;
           const got = plates[plate][p * 4 + comp];
           worst = Math.max(worst, Math.abs(got - Math.round(ref[i] * 255)));
           if (got) inked++;
         }
       }
       out.push({ style: c.settings.style, inks: c.inks, textures: sep.textures.length, layout: sep.inks.map((x) => x && x.plate + x.comp), worst, inked, error: gl.getError() });
       sep.dispose();
     }
     return out;`,
  );
  expect(r).toHaveLength(6);
  for (const c of r) {
    const at = `${c.style}, ${c.inks} inks`;
    expect(c.worst, at).toBeLessThanOrEqual(1);
    expect(c.inked, at).toBeGreaterThan(300);
    expect(c.textures, at).toBe(c.inks > 4 ? 2 : 1);
    expect(c.error, at).toBe(0);
  }
  expect(r[2].layout).toEqual(["0r", "0g", "0b", "0a", "1r"]);
  expect(r[4].layout).toEqual(["0r", "0g", "0b"]);
});

test("posterize picks the same band on the GPU as the reference for every grey, at awkward edges, with and without tone settings: 0 differ", async ({
  page,
}) => {
  const r = await inPage(
    page,
    `${PICTURE}
     // Rows: each grey 0–255 opaque; a colour per grey; the grey at alpha 0–255.
     const W = 256, H = 3;
     const data = new Uint8ClampedArray(W * H * 4);
     for (let x = 0; x < W; x++) {
       data.set([x, x, x, 255], x * 4);
       data.set([x, 255 - x, (x * 7) & 255, 255], (W + x) * 4);
       data.set([x, x, x, (x * 3) & 255], (2 * W + x) * 4);
     }
     const img = new ImageData(data, W, H);
     const src = await bitmap(img);
     const hair = 1e-7;
     const edges = [
       [0.2, 0.25, 1 / 3, 0.6],
       [51 / 255, 102 / 255 + hair, 153 / 255 - hair, 204 / 255],
       [1 / 255, 128 / 255, 128 / 255 + hair, 254 / 255],
       [0.1, 0.5, 0.5 + hair, 0.9],
     ];
     const tones = [{}, { contrast: 0.2 }, { brightness: 0.1, contrast: 0.2 }, { brightness: -0.15, contrast: -0.3, invert: true }, { contrast: 1 }];
     const out = [];
     for (const e of edges)
       for (const t of tones) {
         // Five bands, each its own drum at 1: a byte says which band a pixel took.
         const settings = { style: "posterize", bands: [0, ...e].map((from, i) => ({ from, ink: i })), ...t };
         const sep = d.createSeparation(gl);
         sep.update(src, settings, { inks: 5 });
         const plates = sep.textures.map((tx) => read(tx, W, H));
         let differ = 0;
         const used = new Set();
         for (let p = 0; p < W * H; p++) {
           const ref = d.separatePixel(Array.from(img.data.subarray(p * 4, p * 4 + 4), (v) => v / 255), settings, 5);
           for (let i = 0; i < 5; i++) {
             const got = plates[i >> 2][p * 4 + (i & 3)];
             if (got !== Math.round(ref[i] * 255)) differ++;
             if (got) used.add(i);
           }
         }
         out.push({ e: e.map((x) => x.toFixed(9)).join(), t: JSON.stringify(t), differ, used: used.size });
         sep.dispose();
       }
     return out;`,
  );
  expect(r).toHaveLength(20);
  for (const c of r) {
    expect(c.differ, `${c.e} ${c.t}`).toBe(0);
    expect(c.used, `${c.e} ${c.t}: bands used`).toBeGreaterThanOrEqual(2);
  }
});

test("a float texture's values past 0–1 are clamped before posterizing, as the reference does", async ({
  page,
}) => {
  const r = await inPage(
    page,
    `const W = 8;
     // Greys past both ends, and colours whose luma lands in another band unclamped.
     const vals = [[-0.5, -0.5, -0.5], [2.5, 2.5, 2.5], [0.3, 0.3, 0.3], [3, 0, 0], [0, 0.9, 4], [1.6, 0.2, 0.2], [0.2, 0.8, -3], [0, 0.65, 0]];
     const data = new Float32Array(W * 4);
     vals.forEach((v, x) => data.set([...v, 1], x * 4));
     const t = gl.createTexture();
     gl.bindTexture(gl.TEXTURE_2D, t);
     gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, W, 1, 0, gl.RGBA, gl.FLOAT, data);
     gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
     gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
     // Bands that tell under-black and over-white from black and white.
     const settings = { style: "posterize", bands: [{ from: 0, ink: 0 }, { from: 0.5, ink: 1 }], contrast: 0.5 };
     const sep = d.createSeparation(gl);
     sep.update({ texture: t, width: W, height: 1 }, settings, { inks: 2 });
     const got = read(sep.textures[0], W, 1);
     const out = [];
     for (let x = 0; x < W; x++) {
       const ref = d.separatePixel([...vals[x], 1], settings, 2).map((a) => Math.round(a * 255));
       out.push({ v: vals[x].join(), got: [got[x * 4], got[x * 4 + 1]], ref });
     }
     return out;`,
  );
  for (const c of r) expect(c.got, c.v).toEqual(c.ref);
});

test("the picture's top is the separation's first row, from a canvas and from a texture", async ({
  page,
}) => {
  const r = await inPage(
    page,
    `// White, with red in the top-left corner.
     const c = document.createElement("canvas");
     c.width = 16;
     c.height = 8;
     const g = c.getContext("2d");
     g.fillStyle = "#fff";
     g.fillRect(0, 0, 16, 8);
     g.fillStyle = "#f00";
     g.fillRect(0, 0, 4, 4);
     const settings = { style: "ink", inks: [0] };
     const corners = (sep) => {
       const a = read(sep.texture, 16, 8);
       const at = (x, y) => a[(y * 16 + x) * 4];
       return { topLeft: at(1, 1), topRight: at(14, 1), bottomLeft: at(1, 6) };
     };
     const sep = d.createSeparation(gl);
     sep.update(c, settings);
     const fromCanvas = corners(sep);
     // A texture uploaded as GL renders are (bottom row first), said so with flipY; and one top first.
     const tex = (flip) => {
       const t = gl.createTexture();
       gl.bindTexture(gl.TEXTURE_2D, t);
       gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, flip);
       gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, c);
       gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
       // Mipmapped filtering with no mipmaps: incomplete unless the pass reads level 0 only.
       gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
       return t;
     };
     sep.update({ texture: tex(true), width: 16, height: 8, flipY: true }, settings);
     const fromFlipped = corners(sep);
     sep.update({ texture: tex(false), width: 16, height: 8 }, settings);
     const fromTexture = corners(sep);
     return { fromCanvas, fromFlipped, fromTexture };`,
  );
  const red = Math.round((1 - 0.2126) * 255);
  for (const k of ["fromCanvas", "fromFlipped", "fromTexture"]) {
    expect(Math.abs(r[k].topLeft - red), k).toBeLessThanOrEqual(1);
    expect(r[k].topRight, k).toBe(0);
    expect(r[k].bottomLeft, k).toBe(0);
  }
});

test("the separation has mipmaps, filtered trilinearly, at power-of-two and other sizes", async ({
  page,
}) => {
  const r = await inPage(
    page,
    `const half = (w, h) => {
       const data = new Uint8ClampedArray(w * h * 4).fill(255);
       for (let y = 0; y < h; y++) for (let x = 0; x < w / 2; x++) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
       return new ImageData(data, w, h);
     };
     const sep = d.createSeparation(gl);
     sep.update(await createImageBitmap(half(64, 64)), { style: "ink", inks: [0] });
     const l1 = read(sep.texture, 32, 32, 1);
     const top = read(sep.texture, 1, 1, 6);
     gl.bindTexture(gl.TEXTURE_2D, sep.texture);
     const min = gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER);
     const wrap = gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S);
     sep.update(await createImageBitmap(half(36, 22)), { style: "ink", inks: [0] });
     const odd = read(sep.texture, 1, 1, 5);
     return {
       left: l1[0], right: l1[31 * 4], top: top[0], odd: odd[0], error: gl.getError(),
       trilinear: min === gl.LINEAR_MIPMAP_LINEAR, clamped: wrap === gl.CLAMP_TO_EDGE,
     };`,
  );
  expect(r.error).toBe(0);
  expect(r.left).toBe(255);
  expect(r.right).toBe(0);
  expect(Math.abs(r.top - 128)).toBeLessThanOrEqual(3);
  expect(Math.abs(r.odd - 128)).toBeLessThanOrEqual(20);
  expect(r.trilinear).toBe(true);
  expect(r.clamped).toBe(true);
});

test("it runs only when the picture, its version or the settings change", async ({ page }) => {
  const r = await inPage(
    page,
    `${PICTURE}
     let draws = 0, uploads = 0;
     const drawArrays = gl.drawArrays.bind(gl);
     gl.drawArrays = (...a) => { draws++; return drawArrays(...a); };
     const texImage2D = gl.texImage2D.bind(gl);
     gl.texImage2D = (...a) => { uploads++; return texImage2D(...a); };
     const a = await bitmap(picture(20, 10));
     const b = await bitmap(picture(20, 10));
     const sep = d.createSeparation(gl);
     const steps = [];
     const step = (name, ran) => steps.push({ name, ran, draws, uploads });
     step("first", sep.update(a, { style: "ink", inks: [0] }));
     step("same again", sep.update(a, { style: "ink", inks: [0] }));
     step("equal settings, a new object, defaults spelled out", sep.update(a, { style: "ink", inks: [0], density: 1, brightness: 0, contrast: 0, invert: false }));
     for (let f = 0; f < 10; f++) sep.update(a, { style: "ink", inks: [0] });
     step("ten frames of nothing new", true);
     step("density", sep.update(a, { style: "ink", inks: [0], density: 0.5 }));
     step("another picture", sep.update(b, { style: "ink", inks: [0], density: 0.5 }));
     step("a version", sep.update(b, { style: "ink", inks: [0], density: 0.5 }, { version: 1 }));
     step("the same version", sep.update(b, { style: "ink", inks: [0], density: 0.5 }, { version: 1 }));
     step("more inks", sep.update(b, { style: "ink", inks: [0], density: 0.5 }, { version: 1, inks: 3 }));
     return steps;`,
  );
  const by = Object.fromEntries(r.map((s) => [s.name, s]));
  expect(by.first.ran).toBe(true);
  expect(by.first.draws).toBe(1);
  expect(by["same again"].ran).toBe(false);
  expect(by["equal settings, a new object, defaults spelled out"].ran).toBe(false);
  expect(by["ten frames of nothing new"].draws).toBe(1);
  expect(by["ten frames of nothing new"].uploads).toBe(by.first.uploads);
  expect(by.density.ran).toBe(true);
  expect(by.density.draws).toBe(2);
  expect(by["another picture"].draws).toBe(3);
  expect(by["a version"].draws).toBe(4);
  expect(by["the same version"].ran).toBe(false);
  expect(by["the same version"].draws).toBe(4);
  expect(by["more inks"].draws).toBe(5);
});

test("it leaves the GL state as it found it, and isn't misled by the caller's unpack settings", async ({
  page,
}) => {
  const r = await inPage(
    page,
    `${PICTURE}
     // A caller mid-frame: its framebuffer, viewport, program, textures, sampler, vertex array and
     // settings, all unlike the defaults.
     const fb = gl.createFramebuffer();
     gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
     const target = gl.createTexture();
     gl.bindTexture(gl.TEXTURE_2D, target);
     gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 8, 8, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
     gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
     const t0 = gl.createTexture(), t3 = gl.createTexture();
     gl.activeTexture(gl.TEXTURE0);
     gl.bindTexture(gl.TEXTURE_2D, t0);
     gl.activeTexture(gl.TEXTURE3);
     gl.bindTexture(gl.TEXTURE_2D, t3);
     const sampler = gl.createSampler();
     gl.bindSampler(0, sampler);
     const vs = gl.createShader(gl.VERTEX_SHADER);
     gl.shaderSource(vs, "#version 300 es\\nvoid main() { gl_Position = vec4(0.0); }");
     gl.compileShader(vs);
     const fs = gl.createShader(gl.FRAGMENT_SHADER);
     gl.shaderSource(fs, "#version 300 es\\nprecision mediump float; out vec4 o; void main() { o = vec4(1.0); }");
     gl.compileShader(fs);
     const prog = gl.createProgram();
     gl.attachShader(prog, vs);
     gl.attachShader(prog, fs);
     gl.linkProgram(prog);
     gl.useProgram(prog);
     const vao = gl.createVertexArray();
     gl.bindVertexArray(vao);
     const buf = gl.createBuffer();
     gl.bindBuffer(gl.ARRAY_BUFFER, buf);
     gl.viewport(1, 2, 3, 4);
     gl.enable(gl.SCISSOR_TEST);
     gl.scissor(1, 1, 2, 2);
     gl.enable(gl.BLEND);
     gl.enable(gl.DEPTH_TEST);
     gl.enable(gl.CULL_FACE);
     gl.disable(gl.DITHER);
     gl.colorMask(false, true, false, true);
     gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
     gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
     gl.pixelStorei(gl.UNPACK_ALIGNMENT, 2);
     const P = [
       "FRAMEBUFFER_BINDING", "READ_FRAMEBUFFER_BINDING", "VIEWPORT", "CURRENT_PROGRAM", "ACTIVE_TEXTURE",
       "VERTEX_ARRAY_BINDING", "ARRAY_BUFFER_BINDING", "COLOR_WRITEMASK", "SCISSOR_BOX",
       "UNPACK_FLIP_Y_WEBGL", "UNPACK_PREMULTIPLY_ALPHA_WEBGL", "UNPACK_ALIGNMENT", "UNPACK_ROW_LENGTH",
       "PIXEL_UNPACK_BUFFER_BINDING",
     ];
     const E = ["SCISSOR_TEST", "BLEND", "DEPTH_TEST", "STENCIL_TEST", "CULL_FACE", "DITHER", "RASTERIZER_DISCARD"];
     const snapshot = () => {
       const s = {};
       for (const k of P) { const v = gl.getParameter(gl[k]); s[k] = ArrayBuffer.isView(v) ? [...v] : v; }
       for (const k of E) s[k] = gl.isEnabled(gl[k]);
       const active = gl.getParameter(gl.ACTIVE_TEXTURE);
       for (const u of [0, 3]) {
         gl.activeTexture(gl.TEXTURE0 + u);
         s["unit" + u] = gl.getParameter(gl.TEXTURE_BINDING_2D);
         s["sampler" + u] = gl.getParameter(gl.SAMPLER_BINDING);
       }
       gl.activeTexture(active);
       return s;
     };
     const before = snapshot();
     const sep = d.createSeparation(gl);
     // The picture's top row is opaque black, its bottom row transparent black.
     const data = new Uint8ClampedArray(4 * 2 * 4);
     data.fill(0);
     for (let x = 0; x < 4; x++) data[x * 4 + 3] = 255;
     sep.update(await bitmap(new ImageData(data, 4, 2)), { style: "ink", inks: [0] });
     const after = snapshot();
     const same = [];
     for (const k of Object.keys(before)) if (before[k] !== after[k] && JSON.stringify(before[k]) !== JSON.stringify(after[k])) same.push(k);
     gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
     const a = read(sep.texture, 4, 2);
     return { changed: same, top: a[0], bottom: a[4 * 4], error: gl.getError() };`,
  );
  expect(r.changed).toEqual([]);
  expect(r.error).toBe(0);
  // Not flipped and not premultiplied by the caller's settings.
  expect(r.top).toBe(255);
  expect(r.bottom).toBe(0);
});

test("separations on a context share one program and one upload; one that fails throws, holds nothing and leaks nothing", async ({
  page,
}) => {
  const r = await inPage(
    page,
    `${PICTURE}
     const count = {};
     for (const f of ["createProgram", "compileShader", "createTexture", "deleteTexture", "texImage2D", "createFramebuffer"]) {
       const g = gl[f].bind(gl);
       gl[f] = (...a) => { count[f] = (count[f] ?? 0) + 1; return g(...a); };
     }
     const img = await bitmap(picture(64, 48));
     // 40 separations of one picture, each its own density, from one upload.
     const up = d.uploadPicture(gl, img);
     const seps = [];
     for (let i = 0; i < 40; i++) {
       const s = d.createSeparation(gl);
       s.update(up, { style: "ink", inks: [0], density: i / 20 });
       seps.push(s);
     }
     gl.deleteTexture(up.texture);
     const many = { ...count };
     // Each the reference, as one made from the bitmap itself.
     const lone = d.createSeparation(gl);
     lone.update(img, { style: "ink", inks: [0], density: 39 / 20 });
     const a = read(seps[39].texture, 64, 48), b = read(lone.texture, 64, 48);
     let differ = 0;
     for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differ++;
     lone.dispose();
     for (const s of seps) s.dispose();
     // All disposed: the shared things go too.
     const afterAll = { ...count };
     // A failure: the framebuffer refused.
     const fail = d.createSeparation(gl);
     fail.update(img, { style: "ink", inks: [0] });
     const made0 = count.createTexture - (count.deleteTexture ?? 0);
     const check = gl.checkFramebufferStatus.bind(gl);
     gl.checkFramebufferStatus = () => 0;
     let message = null;
     try { fail.update(img, { style: "ink", inks: [0], density: 0.5 }); } catch (e) { message = e.message; }
     gl.checkFramebufferStatus = check;
     const failed = { message, texture: fail.texture, width: fail.width, live: count.createTexture - count.deleteTexture - made0 + 1 };
     // It works again on the next update.
     fail.update(img, { style: "ink", inks: [0], density: 0.5 });
     failed.again = !!fail.texture;
     fail.dispose();
     return { many, afterAll, differ, failed, error: gl.getError() };`,
  );
  // One program, one framebuffer, and the picture uploaded once (40 separations' textures besides).
  expect(r.many.createProgram).toBe(1);
  expect(r.many.compileShader).toBe(2);
  expect(r.many.createFramebuffer).toBe(1);
  expect(r.many.texImage2D).toBe(1 + 40);
  expect(r.differ).toBe(0);
  expect(r.afterAll.deleteTexture).toBe(r.afterAll.createTexture);
  expect(r.failed.message).toMatch(/separation incomplete/);
  expect(r.failed.texture).toBe(null);
  expect(r.failed.width).toBe(0);
  expect(r.failed.live).toBe(0);
  expect(r.failed.again).toBe(true);
  expect(r.error).toBe(0);
});
