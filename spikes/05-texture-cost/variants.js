// variants.js — spike #16: Riso Room's print shader with cheaper ways to get its 18 noise fields.
// Global mode, like engine.js (loaded first from ../04-fps-baseline/riso-room/).
//
// The shader body is engine.js's printFilter (Riso Room v3.1). Only the noise() calls change:
// each one goes through a field helper whose source is picked at build time:
//   STATIC_SRC: the 9 fields that never change (paper formation, fibers, per-drum rag + reach)
//     0 = noise() as in Riso Room, 1 = baked textures (BAKE_*), 2 = tileable noise texture (NT_IMG)
//   ANIM_SRC: the 9 fields that move with the seed (per-drum streak, drift, mottle)
//     0 = noise(), 2 = tileable noise texture, shifted by the seed
// Build-time switches are read from globals, the same way engine.js reads MODE_A/B/C.

let STATIC_SRC = 0, ANIM_SRC = 0;
let BAKE_A = null, BAKE_B = null, BAKE_C = null; // p5.Framebuffers, see bakeFields()
let NT_IMG = null; // tileable noise texture (p5.Image), see makeNoiseTexture()
const NT_PERIOD = 16; // the texture spans 16×16 noise units and repeats

function variantFilter() {
  const SS = STATIC_SRC;
  const AS = ANIM_SRC;
  const NTP = NT_PERIOD;
  const uR = uniformFloat(() => RT.R);
  const uOrigin = uniformVector2(() => [RT.ox, RT.oy]);
  const uPage = uniformVector2(() => [RT.pw, RT.ph]);
  const offA = uniformVector2(() => [SETTINGS.layers[0].offX, SETTINGS.layers[0].offY]);
  const rotA = uniformFloat(() => (SETTINGS.layers[0].rot * Math.PI) / 180);
  const angA = uniformFloat(() => (SETTINGS.layers[0].angle * Math.PI) / 180);
  const cellA = uniformFloat(() => SETTINGS.layers[0].cell);
  const dsA = uniformFloat(() => SETTINGS.layers[0].ditherScale);
  const visA = uniformFloat(() => (SETTINGS.layers[0].visible ? 1 : 0));
  const offB = uniformVector2(() => [SETTINGS.layers[1].offX, SETTINGS.layers[1].offY]);
  const rotB = uniformFloat(() => (SETTINGS.layers[1].rot * Math.PI) / 180);
  const angB = uniformFloat(() => (SETTINGS.layers[1].angle * Math.PI) / 180);
  const cellB = uniformFloat(() => SETTINGS.layers[1].cell);
  const dsB = uniformFloat(() => SETTINGS.layers[1].ditherScale);
  const visB = uniformFloat(() => (SETTINGS.layers[1].visible ? 1 : 0));
  const offC = uniformVector2(() => [SETTINGS.layers[2].offX, SETTINGS.layers[2].offY]);
  const rotC = uniformFloat(() => (SETTINGS.layers[2].rot * Math.PI) / 180);
  const angC = uniformFloat(() => (SETTINGS.layers[2].angle * Math.PI) / 180);
  const cellC = uniformFloat(() => SETTINGS.layers[2].cell);
  const dsC = uniformFloat(() => SETTINGS.layers[2].ditherScale);
  const visC = uniformFloat(() => (SETTINGS.layers[2].visible ? 1 : 0));
  const M0 = MODE_A;
  const M1 = MODE_B;
  const M2 = MODE_C;
  const P0 = uniformVector3(() => PRIMARIES[0]);
  const P1 = uniformVector3(() => PRIMARIES[1]);
  const P2 = uniformVector3(() => PRIMARIES[2]);
  const P3 = uniformVector3(() => PRIMARIES[3]);
  const P4 = uniformVector3(() => PRIMARIES[4]);
  const P5 = uniformVector3(() => PRIMARIES[5]);
  const P6 = uniformVector3(() => PRIMARIES[6]);
  const P7 = uniformVector3(() => PRIMARIES[7]);
  const invN = uniformFloat(() => 1 / SETTINGS.yn);
  const nYN = uniformFloat(() => SETTINGS.yn);
  const spread = uniformFloat(() => SETTINGS.spread);
  const streaks = uniformFloat(() => SETTINGS.streaks);
  const uneven = uniformFloat(() => SETTINGS.uneven);
  const starve = uniformFloat(() => SETTINGS.starve);
  const speckle = uniformFloat(() => SETTINGS.speckle);
  const tooth = uniformFloat(() => SETTINGS.tooth);
  const seed = uniformFloat(() => currentSeed());
  const bn = uniformTexture(() => BN_IMG);
  const bakeA = uniformTexture(() => BAKE_A || BN_IMG);
  const bakeB = uniformTexture(() => BAKE_B || BN_IMG);
  const bakeC = uniformTexture(() => BAKE_C || BN_IMG);
  const nt = uniformTexture(() => NT_IMG || BN_IMG);

  filterColor.begin();
  const size = filterColor.canvasSize;
  const px = floor(filterColor.texCoord * size) + 0.5 + uOrigin;
  const pu = px / uR;

  function hash(p) {
    return fract(sin(dot(p, [12.9898, 78.233])) * 43758.5453);
  }
  function chan(src, ch) {
    let v = src.r;
    if (ch === 1) v = src.g;
    if (ch === 2) v = src.b;
    return v;
  }
  function bayer2(a) {
    const f = floor(a);
    return fract(f.x * 0.5 + f.y * f.y * 0.75);
  }
  function bayer4(a) {
    return bayer2(a * 0.5) * 0.25 + bayer2(a);
  }
  function bayer8(a) {
    return bayer4(a * 0.5) * 0.25 + bayer2(a);
  }
  // One channel of the tileable noise texture at noise coordinates q (repeats every NTP units).
  function ntex(q, ch) {
    const s = getTexture(nt, q / NTP);
    let v = s.r;
    if (ch === 1) v = s.g;
    if (ch === 2) v = s.b;
    if (ch === 3) v = s.a;
    return v;
  }
  // Baked fields live in page space: look them up at page-unit position q.
  function bakedAt(q) {
    return (q * uR - uOrigin) / size;
  }

  // ---- paper surface (static) ----
  let formation = 0.0;
  let fine = 0.0;
  if (SS === 0) {
    formation = noise(pu.x * 0.05, pu.y * 0.05);
    fine = noise(pu.x * 0.6, pu.y * 0.6) * 0.5 + noise(pu.x * 0.9, pu.y * 0.09) * 0.5;
  }
  if (SS === 1) {
    const b = getTexture(bakeA, filterColor.texCoord);
    formation = b.r;
    fine = b.g;
  }
  if (SS === 2) {
    formation = ntex([pu.x * 0.05 + 3.7, pu.y * 0.05 + 1.3], 0);
    fine = ntex([pu.x * 0.6, pu.y * 0.6], 1) * 0.5 + ntex([pu.x * 0.9 + 5.1, pu.y * 0.09 + 9.4], 2) * 0.5;
  }
  const ph = formation * 0.4 + fine * 0.6;

  function layer(L, mode, uOff, uRot, uAng, uCell, uDs, uVis) {
    const c0 = uPage * 0.5;
    const q = px - c0;
    const cr = cos(uRot);
    const sr = sin(uRot);
    const spx = [cr * q.x - sr * q.y, sr * q.x + cr * q.y] + c0 - uOff * uR;
    const uv = (spx - uOrigin) / size;
    const inside = step(0.0, spx.x) * step(spx.x, uPage.x) * step(0.0, spx.y) * step(spx.y, uPage.y);
    const sp = spx / uR;
    let v = chan(getTexture(filterColor.canvasContent, uv), L) * inside * uVis;

    // static per-drum fields: solid-detection reach and edge raggedness
    let reachN = 0.0;
    let rag = 0.0;
    if (SS === 0) {
      reachN = noise(sp.x * 0.02 + L * 4.0, sp.y * 0.02);
      rag = noise(sp.x * 0.45 + L * 7.0, sp.y * 0.45) - 0.5;
    }
    if (SS === 1) {
      const bu = bakedAt(sp);
      reachN = chan(getTexture(bakeC, bu), L);
      rag = chan(getTexture(bakeB, bu), L) - 0.5;
    }
    if (SS === 2) {
      reachN = ntex([sp.x * 0.02 + L * 4.0, sp.y * 0.02], 3);
      rag = ntex([sp.x * 0.45 + L * 7.0, sp.y * 0.45 + 2.9], 3) - 0.5;
    }

    const reach = (6.0 + 6.0 * reachN) * uR;
    const ox = [reach, 0.0] / size;
    const oy = [0.0, reach] / size;
    const od = [reach * 0.7071, reach * 0.7071] / size;
    const oe = [reach * 0.7071, 0.0 - reach * 0.7071] / size;
    const m = (chan(getTexture(filterColor.canvasContent, uv + ox), L) +
      chan(getTexture(filterColor.canvasContent, uv - ox), L) +
      chan(getTexture(filterColor.canvasContent, uv + oy), L) +
      chan(getTexture(filterColor.canvasContent, uv - oy), L) +
      chan(getTexture(filterColor.canvasContent, uv + od), L) +
      chan(getTexture(filterColor.canvasContent, uv - od), L) +
      chan(getTexture(filterColor.canvasContent, uv + oe), L) +
      chan(getTexture(filterColor.canvasContent, uv - oe), L)) * 0.125;
    const solid = smoothstep(0.72, 0.98, min(m, v));

    v = clamp(v + spread * 4.0 * v * (1.0 - v), 0.0, 1.0);

    let cov = v;
    if (mode === 0) {
      const ca = cos(uAng);
      const sa = sin(uAng);
      const rp = [ca * sp.x - sa * sp.y, sa * sp.x + ca * sp.y] / uCell;
      const f = fract(rp) * 2.0 - 1.0;
      const a = abs(f.x);
      const b = abs(f.y);
      const s1 = 1.0 - (a * a + b * b);
      const s2 = (a - 1.0) * (a - 1.0) + (b - 1.0) * (b - 1.0) - 1.0;
      const spot = mix(s1, s2, step(1.0, a + b));
      const aa = 2.5 / (uCell * uR);
      cov = smoothstep(0.0 - aa, aa, spot - (1.0 - 2.0 * v) + rag * 0.2) * step(0.004, v);
      cov = max(cov, step(0.996, v));
    }
    if (mode === 1) {
      const ca = cos(uAng);
      const sa = sin(uAng);
      const ry = (sa * sp.x + ca * sp.y) / uCell;
      const f = fract(ry) * 2.0 - 1.0;
      const aa = 2.0 / (uCell * uR);
      cov = smoothstep(0.0 - aa, aa, v - abs(f) + rag * 0.12) * step(0.004, v);
      cov = max(cov, step(0.996, v));
    }
    if (mode === 2) {
      const th = bayer8(floor(sp / uDs));
      cov = step(th + 0.0078, v + rag * 0.04) * step(0.004, v);
    }
    if (mode === 3) {
      const g = mod(floor(sp / uDs) + [L * 17.0, L * 29.0], 64.0);
      const th = getTexture(bn, (g + 0.5) / 64.0).r;
      cov = step(th, v - 0.002 + rag * 0.03) * step(0.004, v);
    }

    // animated per-drum fields: roller streaks, density drift, starvation mottle
    let streak = 0.0;
    let drift = 0.0;
    let mot = 0.0;
    if (AS === 0) {
      streak = noise(sp.x * 0.04 + L * 13.0, sp.y * 0.0015 + seed * 0.37);
      drift = noise(sp.x * 0.003 + L * 5.0 + seed * 0.11, sp.y * 0.003);
      mot = noise(sp.x * 0.05 + seed * 1.7 + L * 3.0, sp.y * 0.05);
    }
    if (AS === 2) {
      streak = ntex([sp.x * 0.04 + L * 13.0, sp.y * 0.0015 + seed * 0.37], 0);
      drift = ntex([sp.x * 0.003 + L * 5.0 + seed * 0.11, sp.y * 0.003 + 6.1], 1);
      mot = ntex([sp.x * 0.05 + seed * 1.7 + L * 3.0, sp.y * 0.05 + 11.3], 2);
    }
    cov = cov * clamp(1.0 - streaks * max(streak - 0.45, 0.0) * 0.9 - uneven * max(0.55 - drift, 0.0) * 0.9, 0.0, 1.0);
    cov = cov * (1.0 - starve * solid * smoothstep(0.3, 0.8, mot) * 0.6);
    cov = cov * (1.0 - tooth * smoothstep(0.72, 0.95, 1.0 - fine) * 0.85);
    const pc = floor(sp * 0.8);
    const pin = hash(pc + seed * 17.0 + L * 101.0);
    const jx = hash(pc + [3.1, 7.7] + seed);
    const jy = hash(pc + [9.3, 1.9] + seed);
    const pctr = (pc + 0.5 + ([jx, jy] - 0.5) * 0.5) / 0.8;
    const speck = clamp((0.45 - length(sp - pctr)) * uR + 0.5, 0.0, 1.0);
    cov = cov * (1.0 - speckle * speck * step(pin, 0.006 + 0.03 * solid));
    return clamp(cov, 0.0, 1.0);
  }

  const a = layer(0, M0, offA, rotA, angA, cellA, dsA, visA);
  const b = layer(1, M1, offB, rotB, angB, cellB, dsB, visB);
  const c = layer(2, M2, offC, rotC, angC, cellC, dsC, visC);
  const ia = 1.0 - a;
  const ib = 1.0 - b;
  const ic = 1.0 - c;
  const e = [invN, invN, invN];
  let acc = pow(P0, e) * (ia * ib * ic);
  acc = acc + pow(P1, e) * (a * ib * ic);
  acc = acc + pow(P2, e) * (ia * b * ic);
  acc = acc + pow(P3, e) * (a * b * ic);
  acc = acc + pow(P4, e) * (ia * ib * c);
  acc = acc + pow(P5, e) * (a * ib * c);
  acc = acc + pow(P6, e) * (ia * b * c);
  acc = acc + pow(P7, e) * (a * b * c);
  let lin = pow(acc, [nYN, nYN, nYN]);
  lin = lin * (1.0 + tooth * 0.07 * (ph - 0.5));
  const lo = lin * 12.92;
  const hi = pow(max(lin, [0.0, 0.0, 0.0]), [1.0 / 2.4, 1.0 / 2.4, 1.0 / 2.4]) * 1.055 - 0.055;
  const enc = mix(lo, hi, step([0.0031308, 0.0031308, 0.0031308], lin));
  filterColor.set([enc, 1.0]);
  filterColor.end();
}

// ---------- baking the 9 static fields (once per size / scale / tile) ----------
// BAKE_A = (formation, fine) at page position; BAKE_B = rag for drums 0-2; BAKE_C = reach noise.
// Same noise() calls and coordinates as Riso Room, so the look is unchanged up to 8-bit rounding.
let BAKE_WHICH = 0;
function bakeFilter() {
  const W = BAKE_WHICH;
  const uR = uniformFloat(() => RT.R);
  const uOrigin = uniformVector2(() => [RT.ox, RT.oy]);
  filterColor.begin();
  const size = filterColor.canvasSize;
  const pu = (floor(filterColor.texCoord * size) + 0.5 + uOrigin) / uR;
  let out = [0.0, 0.0, 0.0, 1.0];
  if (W === 0) {
    const formation = noise(pu.x * 0.05, pu.y * 0.05);
    const fine = noise(pu.x * 0.6, pu.y * 0.6) * 0.5 + noise(pu.x * 0.9, pu.y * 0.09) * 0.5;
    out = [formation, fine, 0.0, 1.0];
  }
  if (W === 1) {
    out = [noise(pu.x * 0.45, pu.y * 0.45), noise(pu.x * 0.45 + 7.0, pu.y * 0.45), noise(pu.x * 0.45 + 14.0, pu.y * 0.45), 1.0];
  }
  if (W === 2) {
    out = [noise(pu.x * 0.02, pu.y * 0.02), noise(pu.x * 0.02 + 4.0, pu.y * 0.02), noise(pu.x * 0.02 + 8.0, pu.y * 0.02), 1.0];
  }
  filterColor.set(out);
  filterColor.end();
}

let bakeShaders = null;
function bakeFields(w, h) {
  if (!bakeShaders) bakeShaders = [0, 1, 2].map((k) => { BAKE_WHICH = k; return buildFilterShader(bakeFilter); });
  for (const fb of [BAKE_A, BAKE_B, BAKE_C]) if (fb) fb.remove();
  [BAKE_A, BAKE_B, BAKE_C] = [0, 1, 2].map(() => createFramebuffer({ width: w, height: h, density: 1, depth: false, antialias: false }));
  [BAKE_A, BAKE_B, BAKE_C].forEach((fb, k) => fb.draw(() => { clear(); filter(bakeShaders[k]); }));
}

// ---------- the tileable noise texture ----------
// Periodic 2D Perlin noise, 4 octaves, generated once on the CPU: 4 independent channels over a
// 16×16-unit tile. Values are rescaled to the mean and spread of p5's GPU noise (measured at
// startup), so effects keep about the same strength.
function makeNoiseTexture(size, target) {
  const t0 = performance.now();
  const out = new Float32Array(size * size * 4);
  for (let ch = 0; ch < 4; ch++) {
    let s = 1234 + ch * 9973;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const angles = Float32Array.from({ length: 256 * 256 }, () => rnd() * Math.PI * 2);
    const grad = (ix, iy, P, dx, dy) => { const a = angles[((ix % P) + P) % P + (((iy % P) + P) % P) * 256]; return Math.cos(a) * dx + Math.sin(a) * dy; };
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const perlin = (x, y, P) => {
      const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fade(fx), v = fade(fy);
      const n00 = grad(ix, iy, P, fx, fy), n10 = grad(ix + 1, iy, P, fx - 1, fy);
      const n01 = grad(ix, iy + 1, P, fx, fy - 1), n11 = grad(ix + 1, iy + 1, P, fx - 1, fy - 1);
      return (n00 + (n10 - n00) * u) + ((n01 + (n11 - n01) * u) - (n00 + (n10 - n00) * u)) * v;
    };
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const nx = (x / size) * NT_PERIOD, ny = (y / size) * NT_PERIOD;
      let sum = 0, amp = 1, freq = 1;
      for (let o = 0; o < 4; o++) { sum += amp * perlin(nx * freq, ny * freq, NT_PERIOD * freq); amp *= 0.5; freq *= 2; }
      out[(y * size + x) * 4 + ch] = sum;
    }
  }
  const stats = (k) => { let m = 0, q = 0, n = size * size; for (let i = 0; i < n; i++) m += out[i * 4 + k]; m /= n; for (let i = 0; i < n; i++) q += (out[i * 4 + k] - m) ** 2; return [m, Math.sqrt(q / n)]; };
  const img = createImage(size, size);
  img.loadPixels();
  for (let ch = 0; ch < 4; ch++) {
    const [m, sd] = stats(ch);
    for (let i = 0; i < size * size; i++) {
      const v = target.mean + ((out[i * 4 + ch] - m) / sd) * target.std;
      img.pixels[i * 4 + ch] = Math.max(0, Math.min(255, Math.round(v * 255)));
    }
  }
  img.updatePixels();
  return { img, ms: performance.now() - t0 };
}

// Mean and spread of p5's GPU noise() at 4 octaves, read back from a 256×256 sample.
let statShader = null;
function gpuNoiseStats() {
  if (!statShader) statShader = buildFilterShader(() => {
    filterColor.begin();
    const q = filterColor.texCoord * 40.0;
    const n = noise(q.x, q.y);
    filterColor.set([n, n, n, 1.0]);
    filterColor.end();
  });
  const fb = createFramebuffer({ width: 256, height: 256, density: 1, depth: false, antialias: false });
  fb.draw(() => { clear(); filter(statShader); });
  fb.loadPixels();
  let m = 0, q = 0; const n = 256 * 256;
  for (let i = 0; i < n; i++) m += fb.pixels[i * 4] / 255;
  m /= n;
  for (let i = 0; i < n; i++) q += (fb.pixels[i * 4] / 255 - m) ** 2;
  fb.remove();
  return { mean: m, std: Math.sqrt(q / n) };
}

// Draw a filter-style shader straight onto the canvas: one pass, no copies.
// (p5's filter() clears a buffer, runs the shader into it, clears the canvas and copies back.)
function directPrint(sh, src) {
  clear();
  push();
  noStroke();
  resetMatrix();
  shader(sh);
  sh.setUniform("tex0", src);
  sh.setUniform("canvasSize", [width, height]);
  sh.setUniform("texelSize", [1 / width, 1 / height]);
  plane(width, height);
  pop();
}
