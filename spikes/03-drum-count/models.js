// models.js — spike #4: three ways to mix N inks (3–6 drums), as generated p5.strands shaders.
// Global mode. Needs RISO_SPECTRA (../04-fps-baseline/riso-room/spectra.js).
//
//   neugebauer(N)      Riso Room's model, generalized: the CPU computes the color of all 2^N ink
//                      overlaps (spectral physics, print order, trapping); per pixel the shader
//                      blends them with Demichel weights in Yule–Nielsen space. O(N·2^N) per pixel.
//   spectral(N, K)     the same physics per pixel: multiply the inks' film transmittances band by
//                      band (K = 36 bands as measured, or 12 = averaged triples), then XYZ → RGB.
//                      A partly covered pixel is mixed by area: factor = mix(1, film, coverage).
//   passes(N)          one pass per drum, like a press: the sheet's state (transmittance in 12
//                      bands, with and without fluorescent glow, + how much ink is down) is kept in
//                      half-float buffers between passes. p5 framebuffers have one color output and
//                      alpha is treated as transparency, so state is stored 3 bands per buffer
//                      (alpha = 1) and each pass is 9 draws.
//
// All three use the same dot screen, so coverage is identical and only the color model differs.
// No texture effects (they cost the same per drum in every model; see spike 05).

const INKS6 = ["fluorescentPink", "blue", "yellow", "green", "fluorescentOrange", "black"];
const ANGLES6 = [15, 75, 0, 45, 30, 60];
const OFFS6 = [[0, 0], [2.5, -1.5], [-1.5, 2], [1, 1], [-2, -1], [0.5, -2]];
const CM = { rs: 0.035, trap: 0.7, yn: 1.6, paper: [245, 240, 228], density: [1, 1, 1, 1, 1, 1] };
let ORDER = [0, 1, 2, 3, 4, 5]; // print order (drum indices); set per test
let DRUMS = []; // p5.Framebuffers, coverage in R
let NUM_DRUMS = 3;

// ---------- CPU color model (as engine.js, for N inks) ----------
const srgbToLin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
function specToLin(R) {
  const W = RISO_SPECTRA.W, M = RISO_SPECTRA.M; let X = 0, Y = 0, Z = 0;
  for (let i = 0; i < 36; i++) { X += W[i][0] * R[i]; Y += W[i][1] * R[i]; Z += W[i][2] * R[i]; }
  return M.map((m) => Math.max(0, m[0] * X + m[1] * Y + m[2] * Z));
}
const film = (id) => { const ink = RISO_SPECTRA.inks[id]; return ink.solid.map((s, i) => (s - CM.rs) / (ink.paper[i] - CM.rs)); };
const paperGain = () => { const ref = specToLin(RISO_SPECTRA.paper); return CM.paper.map((v, c) => srgbToLin(v) / ref[c]); };

function primaries(N) {
  const films = INKS6.slice(0, N).map(film), gain = paperGain(), Rp = RISO_SPECTRA.paper, out = [];
  const order = ORDER.filter((d) => d < N);
  for (let mask = 0; mask < 1 << N; mask++) {
    const present = order.filter((L) => mask & (1 << L)), R = new Array(36);
    for (let i = 0; i < 36; i++) {
      let T = 1;
      present.forEach((L, k) => {
        let t = films[L][i];
        t = present.length === 1 ? Math.max(t, 1e-4) : Math.min(Math.max(t, 1e-4), 1);
        T *= Math.pow(t, CM.density[L] * (k === 0 ? 1 : CM.trap));
      });
      R[i] = CM.rs + (Rp[i] - CM.rs) * T;
    }
    out.push(specToLin(R).map((v, c) => Math.min(1, v * gain[c])));
  }
  return out;
}

// Uniform data for the spectral models, K = 36 or 12 bands, packed into vec4s.
function spectralData(N, K) {
  const step = 36 / K, films = INKS6.slice(0, N).map(film), W = RISO_SPECTRA.W, Rp = RISO_SPECTRA.paper;
  const band = (arr, k) => { let s = 0; for (let j = 0; j < step; j++) s += arr[k * step + j]; return s / step; };
  const groups = (f) => { const g = []; for (let k = 0; k < K; k += 4) g.push([0, 1, 2, 3].map((j) => f(k + j))); return g; };
  const groups3 = (fn) => { const g = []; for (let k = 0; k < K; k += 3) g.push([0, 1, 2].map((j) => fn(k + j))); return g; };
  return {
    TF3: films.map((t) => groups3((k) => Math.max(band(t, k), 1e-4))),
    TC3: films.map((t) => groups3((k) => Math.min(Math.max(band(t, k), 1e-4), 1))),
    RPS3: groups3((k) => band(Rp, k) - CM.rs),
    WX3: groups3((k) => band(W.map((w) => w[0]), k) * step),
    WY3: groups3((k) => band(W.map((w) => w[1]), k) * step),
    WZ3: groups3((k) => band(W.map((w) => w[2]), k) * step),
    TF: films.map((t) => groups((k) => Math.max(band(t, k), 1e-4))), // lone ink (fluorescent glow kept)
    TC: films.map((t) => groups((k) => Math.min(Math.max(band(t, k), 1e-4), 1))), // in a stack
    RPS: groups((k) => band(Rp, k) - CM.rs),
    WX: groups((k) => band(W.map((w) => w[0]), k) * step),
    WY: groups((k) => band(W.map((w) => w[1]), k) * step),
    WZ: groups((k) => band(W.map((w) => w[2]), k) * step),
    M: RISO_SPECTRA.M, GAIN: paperGain(),
  };
}
let SPEC = null, PRIM = null;

// ---------- shader source generation ----------
const f = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
function header(N) {
  let s = "";
  for (let i = 0; i < N; i++) s += `const d${i} = uniformTexture(() => DRUMS[${i}]);\n`;
  s += `const cell = uniformFloat(() => 6.0);
filterColor.begin();
const size = filterColor.canvasSize;
const px = filterColor.texCoord * size;
function dotScreen(v, ang) {
  const rp = [cos(ang) * px.x - sin(ang) * px.y, sin(ang) * px.x + cos(ang) * px.y] / cell;
  const r = sqrt(v / 3.14159);
  const cv = 1.0 - smoothstep(r - 0.15, r + 0.15, length(fract(rp) - 0.5));
  return max(cv * step(0.004, v), step(0.996, v));
}
`;
  for (let i = 0; i < N; i++)
    s += `const a${i} = dotScreen(getTexture(d${i}, (px - [${f(OFFS6[i][0])}, ${f(OFFS6[i][1])}]) / size).r, ${f((ANGLES6[i] * Math.PI) / 180)});\n`;
  return s;
}
const encode = `const lo = lin * 12.92;
const hi = pow(max(lin, [0.0, 0.0, 0.0]), [1.0 / 2.4, 1.0 / 2.4, 1.0 / 2.4]) * 1.055 - 0.055;
filterColor.set([mix(lo, hi, step([0.0031308, 0.0031308, 0.0031308], lin)), 1.0]);
filterColor.end();
`;

let YN_OFF = false; // reference variant: Neugebauer with Yule–Nielsen n = 1 (plain area mixing)
function neugebauerSource(N) {
  let s = header(N);
  for (let m = 0; m < 1 << N; m++) s += `const P${m} = uniformVector3(() => PRIM[${m}]);\n`;
  s += `const invN = uniformFloat(() => (YN_OFF ? 1 : 1 / CM.yn));\nconst nYN = uniformFloat(() => (YN_OFF ? 1 : CM.yn));\nconst e = [invN, invN, invN];\n`;
  for (let i = 0; i < N; i++) s += `const b${i} = 1.0 - a${i};\n`;
  s += "let acc = [0.0, 0.0, 0.0];\n";
  for (let m = 0; m < 1 << N; m++) {
    const w = [...Array(N).keys()].map((i) => (m & (1 << i) ? `a${i}` : `b${i}`)).join(" * ");
    s += `acc = acc + pow(P${m}, e) * (${w});\n`;
  }
  s += "const lin = pow(acc, [nYN, nYN, nYN]);\n" + encode;
  return `function () {\n${s}}`;
}

function spectralSource(N, K) {
  const G = K / 4, order = ORDER.filter((d) => d < N);
  let s = header(N);
  for (let i = 0; i < N; i++) for (let g = 0; g < G; g++)
    s += `const TF${i}_${g} = uniformVector4(() => SPEC.TF[${i}][${g}]);\nconst TC${i}_${g} = uniformVector4(() => SPEC.TC[${i}][${g}]);\n`;
  for (let g = 0; g < G; g++)
    s += `const RPS${g} = uniformVector4(() => SPEC.RPS[${g}]);\nconst WX${g} = uniformVector4(() => SPEC.WX[${g}]);\nconst WY${g} = uniformVector4(() => SPEC.WY[${g}]);\nconst WZ${g} = uniformVector4(() => SPEC.WZ[${g}]);\n`;
  s += `const M0 = uniformVector3(() => SPEC.M[0]);\nconst M1 = uniformVector3(() => SPEC.M[1]);\nconst M2 = uniformVector3(() => SPEC.M[2]);
const GAIN = uniformVector3(() => SPEC.GAIN);\nconst RS = uniformFloat(() => CM.rs);\nconst TRAP = uniformFloat(() => CM.trap);\n`;
  // print order: ink printed onto ink already down transfers less (trap)
  s += "let u = 0.0;\n";
  order.forEach((i) => {
    s += `const e${i} = ${f(CM.density[i])} * (1.0 - (1.0 - TRAP) * u);\nu = 1.0 - (1.0 - u) * (1.0 - a${i});\n`;
  });
  s += `const count = ${[...Array(N).keys()].map((i) => `a${i}`).join(" + ")};\nconst stacked = step(1.5, count);\n`;
  s += "let X = 0.0;\nlet Y = 0.0;\nlet Z = 0.0;\n";
  for (let g = 0; g < G; g++) {
    s += `let T${g} = [1.0, 1.0, 1.0, 1.0];\n`;
    for (let i = 0; i < N; i++) s += `T${g} = T${g} * mix([1.0, 1.0, 1.0, 1.0], pow(mix(TF${i}_${g}, TC${i}_${g}, stacked), [e${i}, e${i}, e${i}, e${i}]), a${i});\n`;
    s += `const R${g} = RS + RPS${g} * T${g};\nX = X + dot(WX${g}, R${g});\nY = Y + dot(WY${g}, R${g});\nZ = Z + dot(WZ${g}, R${g});\n`;
  }
  s += `const xyz = [X, Y, Z];
const lin = min(max([dot(M0, xyz), dot(M1, xyz), dot(M2, xyz)], [0.0, 0.0, 0.0]) * GAIN, [1.0, 1.0, 1.0]);
` + encode;
  return `function () {\n${s}}`;
}

// ---------- one pass per drum (12 bands, half-float state, 9 draws per pass) ----------
// State, 3 bands per buffer (alpha stays 1): TC0-3 = product of area-mixed films, clamped to ≤ 1
// (inks in a stack only absorb); TF0-3 = same with fluorescent glow kept (used where only one ink
// lands); U = (ink already down, ink count). A pass for drum i reads the drum + the previous state.
const PASS_KEYS = ["TC0", "TC1", "TC2", "TC3", "TF0", "TF1", "TF2", "TF3", "U"];
let PASS = { cur: 0, ang: 0, off: [0, 0], state: null };
function passSource(kind, g) {
  let s = `const dcur = uniformTexture(() => DRUMS[PASS.cur]);
const prevU = uniformTexture(() => PASS.state.U);
const ang = uniformFloat(() => PASS.ang);
const off = uniformVector2(() => PASS.off);
const TRAP = uniformFloat(() => CM.trap);
const dens = uniformFloat(() => CM.density[PASS.cur]);
const cell = uniformFloat(() => 6.0);
filterColor.begin();
const size = filterColor.canvasSize;
const px = filterColor.texCoord * size;
const rp = [cos(ang) * px.x - sin(ang) * px.y, sin(ang) * px.x + cos(ang) * px.y] / cell;
const v = getTexture(dcur, (px - off) / size).r;
const r = sqrt(v / 3.14159);
const cv = 1.0 - smoothstep(r - 0.15, r + 0.15, length(fract(rp) - 0.5));
const a = max(cv * step(0.004, v), step(0.996, v));
const pu = getTexture(prevU, filterColor.texCoord);
`;
  if (kind === "U") s += "filterColor.set([1.0 - (1.0 - pu.r) * (1.0 - a), pu.g + a, 0.0, 1.0]);\n";
  else s += `const prev = uniformTexture(() => PASS.state.${kind}${g});
const film = uniformVector3(() => SPEC.${kind}3[PASS.cur][${g}]);
const e = dens * (1.0 - (1.0 - TRAP) * pu.r);
const fac = mix([1.0, 1.0, 1.0], pow(film, [e, e, e]), a);
filterColor.set([getTexture(prev, filterColor.texCoord).rgb * fac, 1.0]);
`;
  s += "filterColor.end();\n";
  return `function () {\n${s}}`;
}
function passFinalSource() {
  let s = `const U = uniformTexture(() => PASS.state.U);
const RS = uniformFloat(() => CM.rs);
const M0 = uniformVector3(() => SPEC.M[0]);\nconst M1 = uniformVector3(() => SPEC.M[1]);\nconst M2 = uniformVector3(() => SPEC.M[2]);
const GAIN = uniformVector3(() => SPEC.GAIN);
filterColor.begin();
const tc = filterColor.texCoord;
const stacked = step(1.5, getTexture(U, tc).g);
let X = 0.0;\nlet Y = 0.0;\nlet Z = 0.0;
`;
  for (let g = 0; g < 4; g++)
    s += `const TC${g} = uniformTexture(() => PASS.state.TC${g});
const TF${g} = uniformTexture(() => PASS.state.TF${g});
const RPS${g} = uniformVector3(() => SPEC.RPS3[${g}]);\nconst WX${g} = uniformVector3(() => SPEC.WX3[${g}]);\nconst WY${g} = uniformVector3(() => SPEC.WY3[${g}]);\nconst WZ${g} = uniformVector3(() => SPEC.WZ3[${g}]);
const R${g} = RS + RPS${g} * mix(getTexture(TF${g}, tc).rgb, getTexture(TC${g}, tc).rgb, stacked);
X = X + dot(WX${g}, R${g});\nY = Y + dot(WY${g}, R${g});\nZ = Z + dot(WZ${g}, R${g});
`;
  s += `const xyz = [X, Y, Z];
const lin = min(max([dot(M0, xyz), dot(M1, xyz), dot(M2, xyz)], [0.0, 0.0, 0.0]) * GAIN, [1.0, 1.0, 1.0]);
` + encode;
  return `function () {\n${s}}`;
}

let passShaders = null;
function makePassState(w, h) {
  const mk = () => createFramebuffer({ width: w, height: h, density: 1, depth: false, antialias: false, format: HALF_FLOAT });
  const one = () => Object.fromEntries(PASS_KEYS.map((k) => [k, mk()]));
  return [one(), one()];
}
function removePassState(st) { st.forEach((s) => Object.values(s).forEach((fb) => fb.remove())); }
function runPasses(N, states, src) {
  if (!passShaders) {
    passShaders = { U: buildFilterShader(passSource("U")), final: buildFilterShader(passFinalSource()) };
    for (const k of ["TC", "TF"]) for (let g = 0; g < 4; g++) passShaders[k + g] = buildFilterShader(passSource(k, g));
  }
  let [prev, next] = states;
  // a blank sheet: transmittance 1 in every band, no ink down
  for (const k of PASS_KEYS) prev[k].draw(() => background(k === "U" ? 0 : 255));
  for (const i of ORDER.filter((d) => d < N)) {
    PASS.cur = i; PASS.ang = (ANGLES6[i] * Math.PI) / 180; PASS.off = OFFS6[i]; PASS.state = prev;
    for (const key of PASS_KEYS) next[key].draw(() => directPrint(passShaders[key], src));
    [prev, next] = [next, prev];
  }
  PASS.state = prev;
  directPrint(passShaders.final, src);
}
