// ===== Riso engine: measured ink color model + p5.strands print shader =====
//
// Settings live in S (see app). Each layer = one drum = one channel of the
// packed separation texture (layer 0 → R, 1 → G, 2 → B). S.order lists layer
// indices in print order; order changes how inks trap in overlaps.

const SCREENS = { dot: 0, line: 1, bayer: 2, grain: 3 };
let BN_IMG = null; // 64×64 blue-noise threshold map (p5.Image)
let MODE_A = 0, MODE_B = 0, MODE_C = 0; // screen per layer, fixed at shader build

// ---------- blue noise: void-and-cluster (Ulichney 1993) ----------
function makeBlueNoise(N = 64, sigma = 1.9) {
  const size = N * N, R = Math.ceil(sigma * 3.5), K = [];
  for (let dy = -R; dy <= R; dy++)
    for (let dx = -R; dx <= R; dx++)
      K.push(dx, dy, Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma)));
  const bits = new Uint8Array(size), E = new Float32Array(size);
  const add = (i, s) => {
    const x = i % N, y = (i / N) | 0;
    for (let k = 0; k < K.length; k += 3)
      E[((y + K[k + 1] + N) % N) * N + ((x + K[k] + N) % N)] += s * K[k + 2];
  };
  const tight = () => { let b = -1, v = -1e9; for (let i = 0; i < size; i++) if (bits[i] && E[i] > v) { v = E[i]; b = i; } return b; };
  const voidest = () => { let b = -1, v = 1e9; for (let i = 0; i < size; i++) if (!bits[i] && E[i] < v) { v = E[i]; b = i; } return b; };
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  let ones = 0;
  while (ones < size * 0.1) { const i = (rnd() * size) | 0; if (!bits[i]) { bits[i] = 1; add(i, 1); ones++; } }
  for (let guard = 0; guard < size; guard++) {
    const t = tight(); bits[t] = 0; add(t, -1);
    const v = voidest();
    if (v === t) { bits[t] = 1; add(t, 1); break; }
    bits[v] = 1; add(v, 1);
  }
  const protoBits = bits.slice(), protoE = E.slice(), rank = new Int32Array(size);
  for (let r = ones - 1; r >= 0; r--) { const t = tight(); bits[t] = 0; add(t, -1); rank[t] = r; }
  bits.set(protoBits); E.set(protoE);
  for (let r = ones; r < size; r++) { const v = voidest(); bits[v] = 1; add(v, 1); rank[v] = r; }
  return Float32Array.from(rank, (r) => (r + 0.5) / size);
}

// ---------- CPU: 8 Neugebauer primaries from measured spectra ----------
function spectrumToLinearRGB(R) {
  const W = RISO_SPECTRA.W, M = RISO_SPECTRA.M;
  let X = 0, Y = 0, Z = 0;
  for (let i = 0; i < 36; i++) { X += W[i][0] * R[i]; Y += W[i][1] * R[i]; Z += W[i][2] * R[i]; }
  return M.map((m) => Math.max(0, m[0] * X + m[1] * Y + m[2] * Z));
}
const srgbToLinear = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const linearToSrgb8 = (v) => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));

const PRIMARIES = Array.from({ length: 8 }, () => [1, 1, 1]);
let primariesKey = "";

function inkFilm(id, rs) {
  const ink = RISO_SPECTRA.inks[id];
  return ink.solid.map((s, i) => (s - rs) / (ink.paper[i] - rs));
}

// spectrum of one overlap: `present` = layer indices in print order
function overlapSpectrum(present, films, density, rs, trap) {
  const Rp = RISO_SPECTRA.paper, R = new Array(36);
  for (let i = 0; i < 36; i++) {
    let T = 1;
    present.forEach((L, k) => {
      let t = films[L][i];
      // a lone fluorescent ink keeps its glow (T > 1); in a stack it only absorbs
      t = present.length === 1 ? Math.max(t, 1e-4) : Math.min(Math.max(t, 1e-4), 1);
      T *= Math.pow(t, density[L] * (k === 0 ? 1 : trap));
    });
    R[i] = rs + (Rp[i] - rs) * T;
  }
  return R;
}

function paperGain(paper) {
  const ref = spectrumToLinearRGB(RISO_SPECTRA.paper);
  return paper.map((v, c) => srgbToLinear(v) / ref[c]);
}

function updatePrimaries(S) {
  const key = JSON.stringify([S.layers.map((l) => [l.ink, l.density]), S.order, S.paper, S.rs, S.trap]);
  if (key === primariesKey) return false;
  primariesKey = key;
  const films = S.layers.map((l) => inkFilm(l.ink, S.rs));
  const density = S.layers.map((l) => l.density);
  const gain = paperGain(S.paper);
  for (let mask = 0; mask < 8; mask++) {
    const present = S.order.filter((L) => mask & (1 << L));
    const R = overlapSpectrum(present, films, density, S.rs, S.trap);
    const lin = spectrumToLinearRGB(R);
    for (let c = 0; c < 3; c++) PRIMARIES[mask][c] = Math.min(1, lin[c] * gain[c]);
  }
  return true;
}

// swatch color of a single ink on the current paper (for the UI)
function inkSwatch(id, S, density = 1) {
  const R = overlapSpectrum([0], [inkFilm(id, S.rs)], [density], S.rs, S.trap);
  const g = paperGain(S.paper);
  return spectrumToLinearRGB(R).map((v, c) => linearToSrgb8(v * g[c]));
}

// ---------- GPU: the print ----------
function makePrintShader() {
  [MODE_A, MODE_B, MODE_C] = SETTINGS.layers.map((l) => SCREENS[l.screen]);
  return buildFilterShader(printFilter);
}
function printShaderKey() {
  return SETTINGS.layers.map((l) => l.screen).join();
}

// Render target. The document is in units of 1/120 inch; R is device pixels per unit.
// ox/oy place this canvas inside the full page (export renders the page in tiles).
let RT = { R: 1, ox: 0, oy: 0, w: 1, h: 1, pw: 1, ph: 1 };
function printFilter() {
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

  filterColor.begin();
  const size = filterColor.canvasSize;
  const px = floor(filterColor.texCoord * size) + 0.5 + uOrigin; // exact pixel centers in page space, so tiles agree bit for bit
  const pu = px / uR; // page units (1/120 in): texture and screens live here, so they keep their physical size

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

  // uncoated paper surface: blotchy formation + fibers running across the sheet
  const formation = noise(pu.x * 0.05, pu.y * 0.05); // cloudy fiber clumping, shading only
  const fine = noise(pu.x * 0.6, pu.y * 0.6) * 0.5 + noise(pu.x * 0.9, pu.y * 0.09) * 0.5; // fiber-scale relief
  const ph = formation * 0.4 + fine * 0.6;

  function layer(L, mode, uOff, uRot, uAng, uCell, uDs, uVis) {
    // misregistration: this pass's sheet sits rotated and shifted on the drum
    const c0 = uPage * 0.5;
    const q = px - c0;
    const cr = cos(uRot);
    const sr = sin(uRot);
    const spx = [cr * q.x - sr * q.y, sr * q.x + cr * q.y] + c0 - uOff * uR;
    const uv = (spx - uOrigin) / size;
    const inside = step(0.0, spx.x) * step(spx.x, uPage.x) * step(0.0, spx.y) * step(spx.y, uPage.y);
    const sp = spx / uR;
    let v = chan(getTexture(filterColor.canvasContent, uv), L) * inside * uVis;

    // is this a big solid? (riso starves ink across large solids)
    // eight reads at a reach that wanders with low-frequency noise, so the edge of the
    // starved area is ragged rather than a straight inset line at print resolution
    const reach = (6.0 + 6.0 * noise(sp.x * 0.02 + L * 4.0, sp.y * 0.02)) * uR;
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


    // dot gain: ink spreads into the paper, most at midtones (largest dot perimeter)
    v = clamp(v + spread * 4.0 * v * (1.0 - v), 0.0, 1.0);

    // fiber-scale raggedness on every edge
    const rag = noise(sp.x * 0.45 + L * 7.0, sp.y * 0.45) - 0.5;

    let cov = v;
    if (mode === 0) {
      // amplitude-modulated Euclidean dot: round → checkerboard at 50% → inverted round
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
      // line screen
      const ca = cos(uAng);
      const sa = sin(uAng);
      const ry = (sa * sp.x + ca * sp.y) / uCell;
      const f = fract(ry) * 2.0 - 1.0;
      const aa = 2.0 / (uCell * uR);
      cov = smoothstep(0.0 - aa, aa, v - abs(f) + rag * 0.12) * step(0.004, v);
      cov = max(cov, step(0.996, v));
    }
    if (mode === 2) {
      // ordered dither, 8×8 Bayer
      const th = bayer8(floor(sp / uDs));
      cov = step(th + 0.0078, v + rag * 0.04) * step(0.004, v);
    }
    if (mode === 3) {
      // FM grain: blue-noise threshold, like riso's grain/stochastic screen
      const g = mod(floor(sp / uDs) + [L * 17.0, L * 29.0], 64.0);
      const th = getTexture(bn, (g + 0.5) / 64.0).r;
      cov = step(th, v - 0.002 + rag * 0.03) * step(0.004, v);
    }

    // ink film thickness varies; the stencil doesn't. Roller streaks run along the
    // feed direction, density drifts slowly across the sheet.
    const streak = noise(sp.x * 0.04 + L * 13.0, sp.y * 0.0015 + seed * 0.37);
    const drift = noise(sp.x * 0.003 + L * 5.0 + seed * 0.11, sp.y * 0.003);
    cov = cov * clamp(1.0 - streaks * max(streak - 0.45, 0.0) * 0.9 - uneven * max(0.55 - drift, 0.0) * 0.9, 0.0, 1.0);
    // ink starvation: mottled, lighter patches inside big solids
    const mot = noise(sp.x * 0.05 + seed * 1.7 + L * 3.0, sp.y * 0.05);
    cov = cov * (1.0 - starve * solid * smoothstep(0.3, 0.8, mot) * 0.6);
    // ink can't reach the valleys of uncoated paper
    cov = cov * (1.0 - tooth * smoothstep(0.72, 0.95, 1.0 - fine) * 0.85);
    // pinholes: specks where the stencil or the paper dropped ink, new on every pull
    // a round speck about 0.2 mm across, placed at random inside each 1.25-unit cell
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

  // Yule–Nielsen modified Neugebauer: Demichel weights over the 8 overlap colors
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

  // paper surface shading
  lin = lin * (1.0 + tooth * 0.07 * (ph - 0.5));

  const lo = lin * 12.92;
  const hi = pow(max(lin, [0.0, 0.0, 0.0]), [1.0 / 2.4, 1.0 / 2.4, 1.0 / 2.4]) * 1.055 - 0.055;
  const enc = mix(lo, hi, step([0.0031308, 0.0031308, 0.0031308], lin));
  filterColor.set([enc, 1.0]);
  filterColor.end();
}
