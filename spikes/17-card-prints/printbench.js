// Spike 17, third part: what printing per card costs in the print pass itself.
//
// Two print shaders, identical but for what the board needs, on one full-screen canvas:
//   - "fixed": as today's print: each slot's screen kind compiled in, the 2^N overprint colours as
//     uniforms;
//   - "per card": each pixel's row (from the board) picks the slots' screen kinds (all kinds
//     compiled in, chosen by branching), ruling and angle, and the 2^N overprint colours from a
//     table texture (32 reads a pixel for five slots).
// Both do the same per-slot work as today's print with every effect on: edge wobble (2 noise reads),
// raggedness (1), streaks and drift (1 each), mottle's solid test (8 reads of the slot around the
// pixel), the sheet's tooth and texture (3), and Yule–Nielsen Neugebauer over the 2^N colours.
// Inputs are synthetic: slot coverages with edges and tints, and a row map of card-sized regions.

const N = 5;
const M = 1 << N;

const VERT = `#version 300 es
in vec2 pos; out vec2 vUv;
void main() { vUv = pos * 0.5 + 0.5; gl_Position = vec4(pos, 0.0, 1.0); }`;

const common = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D slotsA; uniform sampler2D slotsB; uniform sampler2D noise; uniform sampler2D blue; uniform sampler2D bayer; uniform sampler2D lut;
uniform vec2 size; uniform float invN; uniform float nYN;
float nz(vec2 p, int c) { vec4 v = texture(noise, p / 256.0); return c == 0 ? v.r : c == 1 ? v.g : v.b; }
float dotRank(vec2 q) {
  vec2 f = fract(q) * 2.0 - 1.0; float fa = abs(f.x), fb = abs(f.y);
  float hole = step(1.0, fa + fb);
  float s = mix(fa * fa + fb * fb, (1.0 - fa) * (1.0 - fa) + (1.0 - fb) * (1.0 - fb), hole);
  float cut = acos(sqrt(0.5 / max(s, 0.5)));
  float area = 0.7853982 * s - s * cut + 0.7071068 * sqrt(max(s - 0.5, 0.0));
  return mix(area, 1.0 - area, hole);
}
float rankOf(int kind, vec2 px, float cell, float ang) {
  float c = cos(ang), s = sin(ang);
  vec2 q = vec2(c * px.x - s * px.y, s * px.x + c * px.y) / cell;
  if (kind == 1) return dotRank(q);
  if (kind == 2) { vec2 f = abs(fract(q) - 0.5) * 2.0; return max(f.x, f.y) * max(f.x, f.y); }      // square
  if (kind == 3) return texture(lut, fract(q)).r;                                                   // elliptical
  if (kind == 4) return abs(fract(q.y) - 0.5) * 2.0;                                                // line
  if (kind == 5) return texture(bayer, px / 8.0).r;                                                 // bayer
  if (kind == 6) return texture(blue, px / 64.0).r;                                                 // grain
  return 0.5;                                                                                       // solid
}
// One slot's ink coverage, with today's effects' work.
float slot(float v, vec2 px, vec2 uvOff, int kind, float cell, float ang, int i) {
  vec2 wob = vec2(nz(px * 0.15 + float(i) * 31.0, 1), nz(px * 0.15 + 17.3, 2)) - 0.5;
  vec2 uv = (px + wob * 0.6) / size;
  float rag = nz(px * 0.45 + float(i) * 7.0, 0) - 0.5;
  float st = nz(vec2(px.x * 0.01, px.y) + float(i), 1), dr = nz(px * 0.02 + float(i) * 3.0, 2);
  // Mottle's solid test: eight reads of the slot around the pixel.
  float near = 0.0;
  for (int k = 0; k < 8; k++) { float a = float(k) * 0.785398; vec2 at = uv + vec2(cos(a), sin(a)) * 9.0 / size; near += i < 4 ? texture(slotsA, at)[i] : texture(slotsB, at).r; }
  float solid = smoothstep(0.72, 0.98, min(near * 0.125, v));
  v = clamp(v * (1.0 + 0.05 * (st - 0.5) + 0.05 * (dr - 0.5)), 0.0, 1.0);
  if (kind == 0) return v * (1.0 - 0.1 * solid);
  float r = rankOf(kind, px, cell, ang);
  float d = v - r + rag * 0.05;
  return clamp(d / (fwidth(d) + 1e-4) + 0.5, 0.0, 1.0) * (1.0 - 0.1 * solid);
}
vec3 finish(vec3 acc, vec2 px) {
  vec3 lin = pow(acc, vec3(nYN));
  float fine = nz(px * 0.6, 1) * 0.5 + nz(vec2(px.x * 0.9, px.y * 0.09), 2) * 0.5;
  float ph = nz(px * 0.05, 0) * 0.4 + fine * 0.6;
  lin *= 1.0 + 0.07 * (ph - 0.5);
  return mix(lin * 12.92, pow(max(lin, vec3(0.0)), vec3(1.0 / 2.4)) * 1.055 - 0.055, step(vec3(0.0031308), lin));
}
`;

/** Today's shape: kinds compiled in, colours as uniforms. */
const FIXED = common + `
uniform vec3 P[${M}]; uniform vec3 scr[${N}];
void main() {
  vec2 px = floor(vUv * size) + 0.5;
  vec4 A = texture(slotsA, vUv), B = texture(slotsB, vUv);
  float a[${N}];
  a[0] = slot(A.r, px, vec2(0), 1, scr[0].y, scr[0].z, 0);
  a[1] = slot(A.g, px, vec2(0), 1, scr[1].y, scr[1].z, 1);
  a[2] = slot(A.b, px, vec2(0), 4, scr[2].y, scr[2].z, 2);
  a[3] = slot(A.a, px, vec2(0), 6, scr[3].y, scr[3].z, 3);
  a[4] = slot(B.r, px, vec2(0), 1, scr[4].y, scr[4].z, 4);
  vec3 acc = vec3(0.0);
  for (int m = 0; m < ${M}; m++) {
    float w = 1.0;
    for (int i = 0; i < ${N}; i++) w *= ((m >> i) & 1) == 1 ? a[i] : 1.0 - a[i];
    acc += pow(P[m], vec3(invN)) * w;
  }
  outColor = vec4(finish(acc, px), 1.0);
}`;

/** Per card: the row picks the kinds and the colours (a table: row × 2^N, already raised to 1/n). */
const PER_CARD = common + `
uniform sampler2D prim;      // ${M} × rows, RGBA32F: the overprint colours ^ (1/n)
uniform sampler2D scrTable;  // ${N} × rows: kind, cell, angle
void main() {
  vec2 px = floor(vUv * size) + 0.5;
  vec4 A = texture(slotsA, vUv), B = texture(slotsB, vUv);
  int row = int(B.b * 255.0);
  float a[${N}];
  float g[${N}] = float[${N}](A.r, A.g, A.b, A.a, B.r);
  for (int i = 0; i < ${N}; i++) {
    vec4 sc = texelFetch(scrTable, ivec2(i, row), 0);
    a[i] = slot(g[i], px, vec2(0), int(sc.x + 0.5), sc.y, sc.z, i);
  }
  vec3 acc = vec3(0.0);
  for (int m = 0; m < ${M}; m++) {
    float w = 1.0;
    for (int i = 0; i < ${N}; i++) w *= ((m >> i) & 1) == 1 ? a[i] : 1.0 - a[i];
    acc += texelFetch(prim, ivec2(m, row), 0).rgb * w;
  }
  outColor = vec4(finish(acc, px), 1.0);
}`;

const TABLE_ONLY = PER_CARD.replace("a[i] = slot(g[i], px, vec2(0), int(sc.x + 0.5), sc.y, sc.z, i);", "a[i] = slot(g[i], px, vec2(0), i == 2 ? 4 : i == 3 ? 6 : 1, sc.y, sc.z, i);");
const BRANCH_ONLY = PER_CARD.replace("acc += texelFetch(prim, ivec2(m, row), 0).rgb * w;", "acc += pow(P[m], vec3(invN)) * w;").replace("uniform sampler2D prim;", "uniform vec3 P[" + M + "]; uniform sampler2D prim;");

// Unrolled per-card variants: the slot work written out per slot (as today's generated shader is),
// so only the colour table, or only the per-pixel screen kind, differs from today's shape.
const unrolled = (kindExpr, colourExpr) => common + `
uniform vec3 P[${M}]; uniform vec3 scr[${N}];
uniform sampler2D prim; uniform sampler2D scrTable;
void main() {
  vec2 px = floor(vUv * size) + 0.5;
  vec4 A = texture(slotsA, vUv), B = texture(slotsB, vUv);
  int row = int(B.b * 255.0);
  float a[${N}];
${["A.r", "A.g", "A.b", "A.a", "B.r"].map((g, i) => `  { vec4 sc = ${kindExpr.includes("sc.") ? `texelFetch(scrTable, ivec2(${i}, row), 0)` : "vec4(0)"}; a[${i}] = slot(${g}, px, vec2(0), ${kindExpr.replaceAll("$i", String(i)).replaceAll("$k", String([1, 1, 4, 6, 1][i]))}, scr[${i}].y, scr[${i}].z, ${i}); }`).join("\n")}
  vec3 acc = vec3(0.0);
  for (int m = 0; m < ${M}; m++) {
    float w = 1.0;
    for (int i = 0; i < ${N}; i++) w *= ((m >> i) & 1) == 1 ? a[i] : 1.0 - a[i];
    acc += ${colourExpr} * w;
  }
  outColor = vec4(finish(acc, px), 1.0);
}`;
/** Per-card inks from a uniform array (8 ink sets on screen × 2^N colours), screens as today. */
const UNROLLED_UNIFORM = unrolled("$k", `PS[(row & 7) * ${M} + m]`).replace(`uniform vec3 P[${M}];`, `uniform vec3 P[${M}]; uniform vec3 PS[${8 * M}];`);
/** Per card, as it would be built: unrolled, screens chosen per pixel, inks from the uniform sets. */
const UNROLLED_BOTH = unrolled("int(sc.x + 0.5)", `PS[(row & 7) * ${M} + m]`).replace(`uniform vec3 P[${M}];`, `uniform vec3 P[${M}]; uniform vec3 PS[${8 * M}];`);
/** Per-card inks, screens as today (kinds compiled in). */
const UNROLLED_TABLE = unrolled("$k", "texelFetch(prim, ivec2(m, row), 0).rgb");
/** Per-card screen kinds, colours as today (uniforms). */
const UNROLLED_BRANCH = unrolled("int(sc.x + 0.5)", "pow(P[m], vec3(invN))");

/** Runs both shaders `n` times each on a W × H canvas; ms per frame (GPU finished), median of rounds. */
export function run(W, H, n = 40, rounds = 5) {
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  document.body.append(c);
  const gl = c.getContext("webgl2", { antialias: false, preserveDrawingBuffer: false });
  gl.getExtension("EXT_color_buffer_float");
  const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const prog = (f) => { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); return p; };
  const t0 = performance.now(); const fixed = prog(FIXED); gl.useProgram(fixed); gl.drawArrays(gl.POINTS, 0, 0); const fixedCompile = performance.now() - t0;
  const t1 = performance.now(); const perCard = prog(PER_CARD); gl.useProgram(perCard); gl.drawArrays(gl.POINTS, 0, 0); const perCardCompile = performance.now() - t1;
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  let seed = 3; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const tex = (w, h, data, fmt = gl.RGBA8, type = gl.UNSIGNED_BYTE, filter = gl.LINEAR, wrap = gl.REPEAT) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, gl.RGBA, type, data);
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, filter);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, wrap);
    return t;
  };
  // Card-sized regions (about 700 px), each with its row; inside, tints, solids and edges.
  const A = new Uint8Array(W * H * 4), B = new Uint8Array(W * H * 4);
  const cardRow = new Map();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const cx = Math.floor(x / 700), cy = Math.floor(y / 700), key = cx * 100 + cy;
    if (!cardRow.has(key)) cardRow.set(key, 1 + Math.floor(rnd() * 31));
    const o = (y * W + x) * 4, u = (x % 700) / 700, v = (y % 700) / 700;
    A[o] = u < 0.5 ? 255 : 90; A[o + 1] = v * 255; A[o + 2] = (Math.sin(x * 0.05) > 0.3) * 255; A[o + 3] = 60;
    B[o] = Math.hypot(u - 0.5, v - 0.5) < 0.3 ? 200 : 0; B[o + 1] = 0; B[o + 2] = cardRow.get(key); B[o + 3] = 255;
  }
  const noise = new Uint8Array(256 * 256 * 4).map(() => rnd() * 255), blue = new Uint8Array(64 * 64 * 4).map(() => rnd() * 255), bay = new Uint8Array(8 * 8 * 4).map(() => rnd() * 255), lutd = new Uint8Array(64 * 64 * 4).map(() => rnd() * 255);
  const prim = new Float32Array(M * 32 * 4).map(() => rnd());
  const scr = new Float32Array(N * 32 * 4);
  for (let r = 0; r < 32; r++) for (let i = 0; i < N; i++) scr.set([r === 0 ? 1 : Math.floor(rnd() * 7), 3.2 + rnd() * 3, rnd() * 1.5, 0], (r * N + i) * 4);
  const T = {
    slotsA: tex(W, H, A, gl.RGBA8, gl.UNSIGNED_BYTE, gl.LINEAR, gl.CLAMP_TO_EDGE), slotsB: tex(W, H, B, gl.RGBA8, gl.UNSIGNED_BYTE, gl.NEAREST, gl.CLAMP_TO_EDGE),
    noise: tex(256, 256, noise), blue: tex(64, 64, blue, gl.RGBA8, gl.UNSIGNED_BYTE, gl.NEAREST), bayer: tex(8, 8, bay, gl.RGBA8, gl.UNSIGNED_BYTE, gl.NEAREST), lut: tex(64, 64, lutd),
    prim: tex(M, 32, prim, gl.RGBA32F, gl.FLOAT, gl.NEAREST, gl.CLAMP_TO_EDGE), scrTable: tex(N, 32, scr, gl.RGBA32F, gl.FLOAT, gl.NEAREST, gl.CLAMP_TO_EDGE),
  };
  const bind = (p) => {
    gl.useProgram(p);
    const loc = gl.getAttribLocation(p, "pos"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    let unit = 0;
    for (const [name, t] of Object.entries(T)) { const l = gl.getUniformLocation(p, name); if (!l) continue; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(l, unit++); }
    gl.uniform2f(gl.getUniformLocation(p, "size"), W, H); gl.uniform1f(gl.getUniformLocation(p, "invN"), 1 / 1.6); gl.uniform1f(gl.getUniformLocation(p, "nYN"), 1.6);
    const P = gl.getUniformLocation(p, "P"); if (P) gl.uniform3fv(P, new Float32Array(M * 3).map(() => rnd()));
    const PS = gl.getUniformLocation(p, "PS"); if (PS) gl.uniform3fv(PS, new Float32Array(8 * M * 3).map(() => rnd()));
    const S = gl.getUniformLocation(p, "scr"); if (S) gl.uniform3fv(S, new Float32Array(N * 3).map((_, k) => (k % 3 === 1 ? 4 : 0.3)));
  };
  gl.viewport(0, 0, W, H);
  // gl.finish() doesn't wait for the GPU in Chromium: reading back a pixel does.
  const px1 = new Uint8Array(4);
  const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  const time = (p) => {
    bind(p);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); sync();
    // One draw, then wait: drawing the same opaque quad again in one pass lets a tile-based GPU
    // (Apple's) shade only the last one.
    const t = performance.now();
    for (let k = 0; k < n; k++) { gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); sync(); }
    return (performance.now() - t) / n;
  };
  const trivial = prog(`#version 300 es
precision highp float; in vec2 vUv; out vec4 outColor; void main() { outColor = vec4(vUv, 0.0, 1.0); }`);
  const tableOnly = prog(UNROLLED_TABLE), branchOnly = prog(UNROLLED_BRANCH), uniformSets = prog(UNROLLED_UNIFORM), both = prog(UNROLLED_BOTH);
  const res = { fixed: [], perCard: [], trivial: [], tableOnly: [], branchOnly: [], uniformSets: [], both: [] };
  for (let r = 0; r < rounds; r++) { res.trivial.push(time(trivial)); res.fixed.push(time(fixed)); res.perCard.push(time(perCard)); res.tableOnly.push(time(tableOnly)); res.branchOnly.push(time(branchOnly)); res.uniformSets.push(time(uniformSets)); res.both.push(time(both)); }
  const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  c.remove();
  return { trivial: +med(res.trivial).toFixed(2), fixed: +med(res.fixed).toFixed(2), perCard: +med(res.perCard).toFixed(2), tableOnly: +med(res.tableOnly).toFixed(2), branchOnly: +med(res.branchOnly).toFixed(2), uniformSets: +med(res.uniformSets).toFixed(2), both: +med(res.both).toFixed(2), compile: { fixed: +fixedCompile.toFixed(0), perCard: +perCardCompile.toFixed(0) } };
}
