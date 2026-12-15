// Spike 15, in the page: one glyph's stamp, today's (a distance field of the outline drawn at a
// level, the library's own `field`) or an MSDF (msdfgen-ts, from HarfBuzz's outline), drawn at a
// size on screen by a small WebGL2 shader, against the outline filled by the canvas at that size.
// Loaded by measure.mjs from a static server at the repo root.

import * as hb from "/node_modules/harfbuzzjs/dist/index.mjs";
import { CUBIC, EdgeSegment, generateShapeMSDF, LINEAR, QUADRATIC } from "/node_modules/msdfgen-ts/dist/msdfgen-ts.js";
import { field } from "/packages/drumroll-layout/src/distance.js";

const fonts = new Map();
/** @param {string} name @param {string} url */
export async function loadFont(name, url) {
  const bytes = await (await fetch(url)).arrayBuffer();
  const face = new hb.Face(new hb.Blob(bytes), 0);
  fonts.set(name, { font: new hb.Font(face), upem: face.upem });
}

/** A glyph's id for a character. @param {string} name @param {string} ch */
export function gidOf(name, ch) {
  const { font } = fonts.get(name);
  const buf = new hb.Buffer();
  buf.addText(ch);
  buf.guessSegmentProperties();
  hb.shape(font, buf);
  return buf.getGlyphInfos()[0].codepoint;
}

/** The outline as path commands in ems, y up. */
function commands(name, gid) {
  const { font, upem } = fonts.get(name);
  const d = font.glyphToPath(gid);
  const out = [];
  const re = /([MLQCZ])([^MLQCZ]*)/g;
  let m;
  while ((m = re.exec(d))) {
    const n = m[2].trim() ? m[2].trim().split(/[\s,]+/).map((v) => Number(v) / upem) : [];
    out.push([m[1], n]);
  }
  return out;
}

/** HarfBuzz's outline as an msdfgen-ts shape (closed contours, ems, y up). */
function shapeOf(name, gid) {
  const contours = [];
  let cur = null;
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const [c, n] of commands(name, gid)) {
    if (c === "M") {
      cur = [];
      contours.push(cur);
      [x, y] = n;
      [sx, sy] = n;
    } else if (c === "L") {
      cur.push(new EdgeSegment(LINEAR, x, y, n[0], n[1], 0, 0, 0, 0));
      [x, y] = n;
    } else if (c === "Q") {
      cur.push(new EdgeSegment(QUADRATIC, x, y, n[0], n[1], n[2], n[3], 0, 0));
      [x, y] = [n[2], n[3]];
    } else if (c === "C") {
      cur.push(new EdgeSegment(CUBIC, x, y, n[0], n[1], n[2], n[3], n[4], n[5]));
      [x, y] = [n[4], n[5]];
    } else if (c === "Z") {
      if (x !== sx || y !== sy) cur.push(new EdgeSegment(LINEAR, x, y, sx, sy, 0, 0, 0, 0));
      x = sx;
      y = sy;
    }
  }
  return { contours: contours.filter((k) => k.length), inverseYAxis: false };
}

/** The outline as a Path2D, in ems, y up. */
function pathOf(name, gid) {
  const p = new Path2D();
  for (const [c, n] of commands(name, gid)) {
    if (c === "M") p.moveTo(n[0], n[1]);
    else if (c === "L") p.lineTo(n[0], n[1]);
    else if (c === "Q") p.quadraticCurveTo(n[0], n[1], n[2], n[3]);
    else if (c === "C") p.bezierCurveTo(n[0], n[1], n[2], n[3], n[4], n[5]);
    else p.closePath();
  }
  return p;
}

/**
 * A stamp: RGBA bytes (y down) and where it sits in ems (left, bottom, right, top), with its
 * distance range in texels (0.5 of value over `range` texels).
 */
export function stamp(kind, name, gid, ppem, pxrange, reachEm = 1 / 8) {
  const t0 = performance.now();
  if (kind === "msdf" || kind === "mtsdf") {
    // A negative pxrange (mtsdf only): its alpha is the exact distance, from the curves.
    const r = generateShapeMSDF(shapeOf(name, gid), ppem, Math.abs(pxrange));
    if (!r) return null;
    const px = new Uint8ClampedArray(r.w * r.h * 4);
    for (let y = 0; y < r.h; y++)
      for (let x = 0; x < r.w; x++) {
        const s = ((r.h - 1 - y) * r.w + x) * 3; // y-up rows to y-down
        const d = (y * r.w + x) * 4;
        for (let k = 0; k < 3; k++) px[d + k] = Math.round(Math.max(0, Math.min(1, r.msdf[s + k])) * 255);
        px[d + 3] = 255;
      }
    const st = { px, w: r.w, h: r.h, box: [r.planeLeft, r.planeBottom, r.planeRight, r.planeTop], reachTex: Math.abs(pxrange) / 2, alpha: false };
    if (kind === "mtsdf") {
      // A wider margin for the true distance (alpha), the MSDF in the middle (0 around it).
      const P = Math.ceil(ppem * reachEm) + 1;
      const w = st.w + 2 * P, h = st.h + 2 * P;
      const out = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < st.h; y++)
        for (let x = 0; x < st.w; x++)
          for (let k = 0; k < 3; k++) out[((y + P) * w + x + P) * 4 + k] = st.px[(y * st.w + x) * 4 + k];
      const box = [st.box[0] - P / ppem, st.box[1] - P / ppem, st.box[2] + P / ppem, st.box[3] + P / ppem];
      const f = (kind === "mtsdf" && pxrange < 0 ? exactField : trueField)(name, gid, ppem, reachEm, box, w, h);
      for (let i = 0; i < w * h; i++) out[i * 4 + 3] = f[i];
      return { px: out, w, h, box, reachTex: ppem * reachEm, alpha: true, ms: performance.now() - t0 };
    }
    st.ms = performance.now() - t0;
    return st;
  }
  // Today's: the outline drawn at the level, then the library's distance field (⅛ em each side).
  const { font, upem } = fonts.get(name);
  const x = font.glyphExtents(gid);
  const b = [x.xBearing / upem, (x.yBearing + x.height) / upem, (x.xBearing + x.width) / upem, x.yBearing / upem];
  const pad = Math.ceil(ppem * reachEm) + 1;
  const w = Math.ceil((b[2] - b[0]) * ppem) + 2 * pad;
  const h = Math.ceil((b[3] - b[1]) * ppem) + 2 * pad;
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#000";
  g.fillRect(0, 0, w, h);
  g.translate(pad - b[0] * ppem, pad + b[3] * ppem);
  g.scale(ppem, -ppem);
  g.fillStyle = "#fff";
  g.fill(pathOf(name, gid));
  const img = g.getImageData(0, 0, w, h).data;
  const cov = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) cov[i] = img[i * 4];
  const f = field(cov, w, h, ppem * reachEm);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = px[i * 4 + 3] = f[i];
  return {
    px,
    w,
    h,
    reachTex: ppem * reachEm,
    alpha: false,
    // The bitmap's edges in ems (it's rounded up on the right and bottom).
    box: [b[0] - pad / ppem, b[3] + pad / ppem - h / ppem, b[0] - pad / ppem + w / ppem, b[3] + pad / ppem],
    ms: performance.now() - t0,
  };
}

/** Today's distance field of the outline over a box (ems, y up; w × h texels), `reachEm` each side. */
function trueField(name, gid, ppem, reachEm, box, w, h) {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#000";
  g.fillRect(0, 0, w, h);
  g.scale(w / (box[2] - box[0]), -h / (box[3] - box[1]));
  g.translate(-box[0], -box[3]);
  g.fillStyle = "#fff";
  g.fill(pathOf(name, gid));
  const img = g.getImageData(0, 0, w, h).data;
  const cov = new Uint8ClampedArray(w * h);
  for (let i = 0; i < w * h; i++) cov[i] = img[i * 4];
  return field(cov, w, h, ppem * reachEm);
}

/** The exact distance to the outline's curves (msdfgen's own per-segment distance), its sign from
 * the canvas's nonzero fill test; `reachEm` each side, as bytes. */
function exactField(name, gid, ppem, reachEm, box, w, h) {
  const shape = shapeOf(name, gid);
  const segs = shape.contours.flat();
  const path = pathOf(name, gid);
  const g = new OffscreenCanvas(1, 1).getContext("2d");
  const out = new Uint8ClampedArray(w * h);
  const sd = { distance: 0, dot: 0, param: 0 };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const ex = box[0] + ((x + 0.5) / w) * (box[2] - box[0]);
      const ey = box[3] - ((y + 0.5) / h) * (box[3] - box[1]);
      let best = Infinity;
      for (const e of segs) {
        e.signedDistance(ex, ey, sd);
        const a = Math.abs(sd.distance);
        if (a < best) best = a;
      }
      const d = g.isPointInPath(path, ex, ey, "nonzero") ? best : -best;
      out[y * w + x] = Math.round(Math.max(0, Math.min(1, 0.5 + d / (2 * reachEm))) * 255);
    }
  return out;
}

let gl, prog, buf, tex;
function gpu(W, H) {
  if (!gl) {
    const c = document.createElement("canvas");
    gl = c.getContext("webgl2", { antialias: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, `#version 300 es
      in vec2 pos; in vec2 uv; out vec2 vuv;
      void main() { vuv = uv; gl_Position = vec4(pos, 0, 1); }`));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float; in vec2 vuv; uniform sampler2D tex; uniform float shift; uniform float useAlpha; out vec4 o;
      float median(float a, float b, float c) { return max(min(a, b), min(max(a, b), c)); }
      void main() {
        vec4 s = texture(tex, vuv);
        float d = mix(median(s.r, s.g, s.b), s.a, useAlpha) + shift;
        float cov = clamp((d - 0.5) / max(fwidth(d), 1e-5) + 0.5, 0.0, 1.0);
        o = vec4(cov, cov, cov, 1);
      }`));
    gl.linkProgram(prog);
    buf = gl.createBuffer();
    tex = gl.createTexture();
  }
  gl.canvas.width = W;
  gl.canvas.height = H;
  gl.viewport(0, 0, W, H);
}

/**
 * Draws `st` at `size` px per em with its origin at (ox, oy) on a W × H canvas (y down), and the
 * canvas's fill of the outline the same way; returns the two masks.
 */
export function draw(st, name, gid, size, ox, oy, W, H, gapEm = 0, ppem = 0) {
  gpu(W, H);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, st.w, st.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, st.px);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
  const [l, b, r, t] = st.box;
  // Screen px of the box (y down), to clip space; texels' centers line up with the box's edges.
  const X = (e) => ((ox + e * size) / W) * 2 - 1;
  const Y = (e) => 1 - ((oy - e * size) / H) * 2;
  const v = new Float32Array([X(l), Y(t), 0, 0, X(r), Y(t), 1, 0, X(l), Y(b), 0, 1, X(r), Y(b), 1, 1]);
  gl.useProgram(prog);
  // A gap moves the edge out by gapEm: in the field's units, 0.5 over its reach.
  const shift = gapEm ? Math.min(0.49, (gapEm * ppem) / (2 * st.reachTex)) : 0;
  gl.uniform1f(gl.getUniformLocation(prog, "shift"), shift);
  gl.uniform1f(gl.getUniformLocation(prog, "useAlpha"), gapEm && st.alpha ? 1 : 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
  for (const [n, o] of [["pos", 0], ["uv", 8]]) {
    const loc = gl.getAttribLocation(prog, n);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 16, o);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  const got = new Uint8Array(W * H * 4);
  gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, got);
  const mine = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) mine[y * W + x] = got[((H - 1 - y) * W + x) * 4] > 127 ? 1 : 0;
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext("2d");
  g.translate(ox, oy);
  g.scale(size, -size);
  g.fill(pathOf(name, gid));
  const ref = g.getImageData(0, 0, W, H).data;
  let want = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) want[i] = ref[i * 4 + 3] > 127 ? 1 : 0;
  if (gapEm) {
    // The exact grown shape: within the gap of the outline.
    const D = edt(want, W, H);
    const gp = gapEm * size;
    want = want.map((_, i) => (D[i] <= gp * gp ? 1 : 0));
  }
  return { mine, want };
}

/** Exact squared distance to the nearest 1 (Felzenszwalb). */
function edt(mask, W, H) {
  const INF = 1e20, N = Math.max(W, H);
  const f = new Float64Array(N), d = new Float64Array(N), v = new Int32Array(N), z = new Float64Array(N + 1);
  const one = (n) => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
  };
  const D = new Float64Array(W * H);
  for (let i = 0; i < W * H; i++) D[i] = mask[i] ? 0 : INF;
  for (let x = 0; x < W; x++) { for (let y = 0; y < H; y++) f[y] = D[y * W + x]; one(H); for (let y = 0; y < H; y++) D[y * W + x] = d[y]; }
  for (let y = 0; y < H; y++) { for (let x = 0; x < W; x++) f[x] = D[y * W + x]; one(W); for (let x = 0; x < W; x++) D[y * W + x] = d[x]; }
  return D;
}

/**
 * How the stamp's mask differs from the outline's: IoU, and for the wrong pixels how far each is
 * from the outline's edge (px): the worst, and how many are more than 1 px off.
 */
export function compare({ mine, want }, W, H) {
  const inside = edt(want, W, H);
  const outside = edt(want.map((v) => 1 - v), W, H);
  let both = 0, either = 0, off1 = 0, worst = 0;
  for (let i = 0; i < W * H; i++) {
    if (mine[i] && want[i]) both++;
    if (mine[i] || want[i]) either++;
    if (mine[i] !== want[i]) {
      const d = Math.sqrt(mine[i] ? inside[i] : outside[i]);
      worst = Math.max(worst, d);
      if (d > 1.5) off1++;
    }
  }
  return { iou: both / either, worst, off1 };
}
