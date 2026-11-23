// riso.js v2 — GPU risograph filter for p5.js 2.x (p5.strands), measured inks
//
// Needs riso-spectra.js loaded first.
//
// INPUT: draw on a BLACK background with blendMode(ADD). Each RGB channel is
// one drum's separation (0 = no ink, 255 = full ink). Drums are printed in
// order A (red channel), then B (green), then C (blue). Order matters: an ink
// printed over another ink transfers less fully than onto bare paper.
//
// COLOR MODEL (runs on the CPU only when inks or settings change):
//   For each of the 8 ways the 3 inks can overlap, build a reflectance
//   spectrum from measured ink films, convert it to linear sRGB, and pass
//   the 8 colors to the shader as uniforms.
//     R(λ) = rs + (Rpaper(λ) − rs) · Π Tᵢ(λ)^(densityᵢ · transferᵢ)
//     Tᵢ   = (Rsolidᵢ − rs) / (Rpaper_sheetᵢ − rs)   film transmittance, there and back
//     rs   = surface reflection that never enters the ink    (fit: 0.035)
//     transfer = 1 for the first ink on a spot, `trap` for inks printed over it (fit: 0.70)
//   Fit against 8 measured two-ink overprints: mean ΔE2000 5.8 (6.8 leave-one-out),
//   versus 16.9 for multiplying sRGB colors.
//
// SHADER: Demichel weights from each drum's coverage pick and blend the 8
// colors (the Neugebauer model), in Yule–Nielsen space with exponent `yn`.

const RISO = {
  inks: ["fluorescentPink", "blue", "yellow"], // drum A, B, C; see RISO_SPECTRA.inks
  density: [1, 1, 1], // ink film thickness; 1 = as measured on an MZ770 (≈0.8 matches published swatches)
  paper: [245, 240, 228], // sRGB paper color, or "measured" for the brightened test sheet
  rs: 0.035,
  trap: 0.7,
  yn: 1.6, // Yule–Nielsen n: 1 = no optical dot gain; 1.5–2.5 typical for uncoated paper

  screenSize: 6, // halftone cell, device px
  angles: [15, 75, 0],
  offsets: [[0, 0], [2.5, -1.5], [-1.5, 2]], // misregistration, device px
  grain: 0.35,
  unevenness: 0.25,
  boilFps: 8,

  _key: "",
  _primaries: Array.from({ length: 8 }, () => [1, 1, 1]), // linear sRGB
};

// ---------- CPU: spectral → 8 Neugebauer primaries ----------

function _spectrumToLinearRGB(R) {
  const W = RISO_SPECTRA.W, M = RISO_SPECTRA.M;
  let X = 0, Y = 0, Z = 0;
  for (let i = 0; i < 36; i++) { X += W[i][0] * R[i]; Y += W[i][1] * R[i]; Z += W[i][2] * R[i]; }
  return M.map((m) => Math.max(0, m[0] * X + m[1] * Y + m[2] * Z));
}

const _srgbToLinear = (v) => {
  v /= 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};

function updateRisoPrimaries() {
  const key = JSON.stringify([RISO.inks, RISO.density, RISO.paper, RISO.rs, RISO.trap]);
  if (key === RISO._key) return;
  RISO._key = key;

  const { rs, trap } = RISO;
  const Rp = RISO_SPECTRA.paper; // reference sheet; physics happens on this
  const films = RISO.inks.map((id, d) => {
    const ink = RISO_SPECTRA.inks[id];
    if (!ink) throw new Error(`riso.js: no measured ink "${id}"`);
    return ink.solid.map((s, i) => (s - rs) / (ink.paper[i] - rs));
  });

  // von Kries-style paper swap: scale channels so measured paper → chosen paper
  const refPaper = _spectrumToLinearRGB(Rp);
  const gain = RISO.paper === "measured"
    ? [1, 1, 1]
    : RISO.paper.map((v, c) => _srgbToLinear(v) / refPaper[c]);

  for (let mask = 0; mask < 8; mask++) {
    const present = [0, 1, 2].filter((d) => mask & (1 << d));
    const R = new Array(36);
    for (let i = 0; i < 36; i++) {
      let T = 1;
      present.forEach((d, k) => {
        // a lone fluorescent ink keeps its glow (T > 1); in a stack it can only absorb
        let t = films[d][i];
        t = present.length === 1 ? Math.max(t, 1e-4) : Math.min(Math.max(t, 1e-4), 1);
        T *= Math.pow(t, RISO.density[d] * (k === 0 ? 1 : trap));
      });
      R[i] = rs + (Rp[i] - rs) * T;
    }
    RISO._primaries[mask] = _spectrumToLinearRGB(R).map((v, c) => Math.min(1, v * gain[c]));
  }
}

// ---------- GPU ----------

function makeRisoShader() {
  updateRisoPrimaries();
  return buildFilterShader(risoFilter);
}

function risoFilter() {
  const P0 = uniformVector3(() => RISO._primaries[0]); // paper
  const P1 = uniformVector3(() => RISO._primaries[1]); // A
  const P2 = uniformVector3(() => RISO._primaries[2]); // B
  const P3 = uniformVector3(() => RISO._primaries[3]); // A+B
  const P4 = uniformVector3(() => RISO._primaries[4]); // C
  const P5 = uniformVector3(() => RISO._primaries[5]); // A+C
  const P6 = uniformVector3(() => RISO._primaries[6]); // B+C
  const P7 = uniformVector3(() => RISO._primaries[7]); // A+B+C
  const invN = uniformFloat(() => 1 / RISO.yn);
  const nYN = uniformFloat(() => RISO.yn);
  const cell = uniformFloat(() => RISO.screenSize);
  const angA = uniformFloat(() => (RISO.angles[0] * Math.PI) / 180);
  const angB = uniformFloat(() => (RISO.angles[1] * Math.PI) / 180);
  const angC = uniformFloat(() => (RISO.angles[2] * Math.PI) / 180);
  const offA = uniformVector2(() => RISO.offsets[0]);
  const offB = uniformVector2(() => RISO.offsets[1]);
  const offC = uniformVector2(() => RISO.offsets[2]);
  const grainAmt = uniformFloat(() => RISO.grain);
  const uneven = uniformFloat(() => RISO.unevenness);
  const seed = uniformFloat(() =>
    RISO.boilFps > 0 ? Math.floor((millis() / 1000) * RISO.boilFps) % 97 : 0
  );

  filterColor.begin();
  const size = filterColor.canvasSize;
  const px = filterColor.texCoord * size;

  function hash(p) {
    return fract(sin(dot(p, [12.9898, 78.233])) * 43758.5453);
  }

  function drum(channel, angle, offset, layerSeed) {
    const uv = (px - offset) / size;
    const src = getTexture(filterColor.canvasContent, uv);
    let density = src.r;
    if (channel === 1) density = src.g;
    if (channel === 2) density = src.b;

    const drift = noise(px.x * 0.004 + layerSeed * 3.1, px.y * 0.004);
    density = density * (1 - uneven * 0.5 + uneven * drift);

    const c = cos(angle);
    const s = sin(angle);
    const rp = [c * px.x - s * px.y, s * px.x + c * px.y] / cell;
    const local = fract(rp) - 0.5;
    const dist = length(local);
    const radius = sqrt(density / 3.14159);
    const aa = 1 / cell;
    let cov = 1 - smoothstep(radius - aa, radius + aa, dist);
    cov = max(cov, smoothstep(0.75, 0.82, density));

    const n = hash(floor(px) + seed * 17.0 + layerSeed * 101.0);
    cov = cov * (1 - grainAmt * step(n, 0.5 * density + 0.1) * n);
    return cov;
  }

  const a = drum(0, angA, offA, 1);
  const b = drum(1, angB, offB, 2);
  const c = drum(2, angC, offC, 3);
  const ia = 1 - a;
  const ib = 1 - b;
  const ic = 1 - c;

  // Yule–Nielsen modified Neugebauer: blend the 8 primaries in R^(1/n) space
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

  // paper tooth, in linear light
  const tooth = hash(floor(px * 0.5) + 7.0);
  lin = lin * (1 - 0.05 * tooth);

  // linear → sRGB
  const lo = lin * 12.92;
  const hi = pow(lin, [1 / 2.4, 1 / 2.4, 1 / 2.4]) * 1.055 - 0.055;
  const enc = mix(lo, hi, step([0.0031308, 0.0031308, 0.0031308], lin));

  filterColor.set([enc, 1]);
  filterColor.end();
}
