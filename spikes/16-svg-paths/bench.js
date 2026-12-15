// Spike 16, in the page: an SVG path's stamp, made by the library's own MTSDF maker (mtsdf.js,
// unchanged) at 128 px per em as big glyphs are, drawn at a size on screen by a small WebGL2 shader
// (spike 15's), against the browser filling or stroking the same `d` at that size.

import { CUBIC, EdgeSegment, LINEAR, QUADRATIC } from "msdfgen-ts";
import { mtsdfOf } from "/packages/drumroll-layout/src/mtsdf.js";
import { evenOddAsNonzero, parsePath } from "./svgpath.js";

/** Commands back to `d`, to check the parse against the browser's own. */
export const dOf = (cmds) => cmds.map(([c, n]) => c + n.map((v) => +v.toFixed(4)).join(" ")).join(" ");

/**
 * The path's stamp. Ems: the larger side of the viewBox; y up, the viewBox's bottom at 0.
 * @param {{vb: number[], d: string, rule?: string, stroke?: number}} t
 * @param {{reorient?: boolean, ppem?: number}} o
 */
export function stamp(t, o = {}) {
  const [vx, vy, vw, vh] = t.vb;
  const em = Math.max(vw, vh);
  let cmds = parsePath(t.d);
  if (t.rule === "evenodd" && o.reorient !== false) cmds = evenOddAsNonzero(cmds);
  const inEm = cmds.map(([c, n]) => [c, n.map((v, i) => (i % 2 === 0 ? (v - vx) / em : (vy + vh - v) / em))]);
  // The field reaches past half the stroke (or an eighth of an em, as type's does).
  const reach = Math.max(1 / 8, t.stroke ? (t.stroke / em) * 0.75 : 0);
  const ppem = o.ppem ?? 128;
  const t0 = performance.now();
  const f = t.stroke && o.own ? strokeField(inEm, ppem, reach) : mtsdfOf(inEm, ppem, reach);
  const ms = performance.now() - t0;
  return f && { ...f, px: f.data, reach, em, ms, cmds };
}

/**
 * A stroke's own field: alpha the distance to the open line itself (no contour is closed, no MSDF),
 * reaching `reach` ems, over the line's box grown by the reach. Same layout as mtsdfOf's.
 */
function strokeField(cmds, ppem, reach) {
  const segs = [];
  let x = 0, y = 0, sx = 0, sy = 0;
  for (const [c, n] of cmds) {
    if (c === "M") { [x, y, sx, sy] = [n[0], n[1], n[0], n[1]]; }
    else if (c === "L") { segs.push(new EdgeSegment(LINEAR, x, y, n[0], n[1], 0, 0, 0, 0)); [x, y] = n; }
    else if (c === "Q") { segs.push(new EdgeSegment(QUADRATIC, x, y, n[0], n[1], n[2], n[3], 0, 0)); [x, y] = [n[2], n[3]]; }
    else if (c === "C") { segs.push(new EdgeSegment(CUBIC, x, y, n[0], n[1], n[2], n[3], n[4], n[5])); [x, y] = [n[4], n[5]]; }
    else if (c === "Z" && (x !== sx || y !== sy)) { segs.push(new EdgeSegment(LINEAR, x, y, sx, sy, 0, 0, 0, 0)); [x, y] = [sx, sy]; }
  }
  const bb = (e) => { const xs = [e.p0x, e.p1x], ys = [e.p0y, e.p1y]; if (e.type !== LINEAR) xs.push(e.p2x), ys.push(e.p2y); if (e.type === CUBIC) xs.push(e.p3x), ys.push(e.p3y); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };
  const boxes = segs.map(bb);
  const box = [Math.min(...boxes.map((b) => b[0])) - reach, Math.min(...boxes.map((b) => b[1])) - reach, Math.max(...boxes.map((b) => b[2])) + reach, Math.max(...boxes.map((b) => b[3])) + reach];
  const w = Math.ceil((box[2] - box[0]) * ppem), h = Math.ceil((box[3] - box[1]) * ppem);
  box[2] = box[0] + w / ppem; box[3] = box[1] + h / ppem;
  const data = new Uint8Array(w * h * 4);
  const sd = { distance: 0, dot: 0, param: 0 };
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const ex = box[0] + (i + 0.5) / ppem, ey = box[3] - (j + 0.5) / ppem;
      let best = reach;
      for (let k = 0; k < segs.length; k++) {
        const b = boxes[k];
        const dx = Math.max(b[0] - ex, 0, ex - b[2]), dy = Math.max(b[1] - ey, 0, ey - b[3]);
        if (dx * dx + dy * dy >= best * best) continue;
        segs[k].signedDistance(ex, ey, sd);
        best = Math.min(best, Math.abs(sd.distance));
      }
      data[(j * w + i) * 4 + 3] = Math.round(Math.min(1, 0.5 + best / (2 * reach)) * 255);
    }
  return { w, h, data, rgba: true, box };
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
    // Fill: the median of red, green and blue, cut at 0.5. Stroke: alpha's distance to the line,
    // within half the width.
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float; in vec2 vuv; uniform sampler2D tex; uniform float half_; uniform float stroke; out vec4 o;
      float median(float a, float b, float c) { return max(min(a, b), min(max(a, b), c)); }
      void main() {
        vec4 s = texture(tex, vuv);
        float d = stroke > 0.5 ? 0.5 + half_ - abs(s.a - 0.5) : median(s.r, s.g, s.b);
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
 * Draws the stamp with the viewBox's top left at (ox, oy), `size` px per em, and the browser's
 * own fill (or stroke, with `caps`: "butt"/"miter" as SVG's defaults or "round") of `d` the same
 * way. Returns the two masks.
 */
export function draw(st, t, size, ox, oy, W, H, caps = "butt") {
  gpu(W, H);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, st.w, st.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, st.px);
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
  const [vx, vy, vw, vh] = t.vb;
  const [l, b, r, tp] = st.box;
  const X = (e) => ((ox + e * size) / W) * 2 - 1;
  const Y = (e) => 1 - ((oy + (vh / st.em - e) * size) / H) * 2;
  const v = new Float32Array([X(l), Y(tp), 0, 0, X(r), Y(tp), 1, 0, X(l), Y(b), 0, 1, X(r), Y(b), 1, 1]);
  gl.useProgram(prog);
  gl.uniform1f(gl.getUniformLocation(prog, "stroke"), t.stroke ? 1 : 0);
  gl.uniform1f(gl.getUniformLocation(prog, "half_"), t.stroke ? t.stroke / st.em / 2 / (2 * st.reach) : 0);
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
  const want = reference(t, size / st.em, ox, oy, W, H, caps);
  return { mine, want };
}

/** The browser's own drawing of `d` (or of `dAlt`), as a mask. */
export function reference(t, k, ox, oy, W, H, caps = "butt", dAlt) {
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext("2d");
  g.translate(ox, oy);
  g.scale(k, k);
  g.translate(-t.vb[0], -t.vb[1]);
  const p = new Path2D(dAlt ?? t.d);
  if (t.stroke) {
    g.lineWidth = t.stroke;
    g.lineCap = caps === "round" ? "round" : "butt";
    g.lineJoin = caps === "round" ? "round" : "miter";
    g.miterLimit = 4;
    g.stroke(p);
  } else g.fill(p, t.rule === "evenodd" ? "evenodd" : "nonzero");
  const ref = g.getImageData(0, 0, W, H).data;
  const want = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) want[i] = ref[i * 4 + 3] > 127 ? 1 : 0;
  return want;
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

/** IoU, and for the wrong pixels how far each is from the reference's edge: the worst, and how many are more than 1.5 px off. */
export function compare({ mine, want }, W, H) {
  const inside = edt(want, W, H);
  const outside = edt(want.map((v) => 1 - v), W, H);
  let both = 0, either = 0, off = 0, worst = 0;
  for (let i = 0; i < W * H; i++) {
    if (mine[i] && want[i]) both++;
    if (mine[i] || want[i]) either++;
    if (mine[i] !== want[i]) {
      const d = Math.sqrt(mine[i] ? inside[i] : outside[i]);
      worst = Math.max(worst, d);
      if (d > 1.5) off++;
    }
  }
  return { iou: either ? both / either : 1, worst, off };
}

/** A PNG (data URL) of the two masks: both black, stamp only red, reference only blue. */
export async function picture({ mine, want }, W, H) {
  const c = new OffscreenCanvas(W, H);
  const g = c.getContext("2d");
  const im = g.createImageData(W, H);
  for (let i = 0; i < W * H; i++) {
    const [r, gg, b] = mine[i] && want[i] ? [20, 20, 20] : mine[i] ? [230, 40, 40] : want[i] ? [40, 90, 230] : [245, 240, 230];
    im.data.set([r, gg, b, 255], i * 4);
  }
  g.putImageData(im, 0, 0);
  const blob = await c.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}
