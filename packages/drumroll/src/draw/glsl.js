// The artwork passes' shaders (docs/notes/fresh-architecture.md §4, passes 1 and 2), ported from
// the artwork package's shape shader (packages/artwork/src/shader.js) to plain GLSL ES 3.00: the
// same shapes, cut patterns, clips, masks and type, read from vertex attributes instead of 8-bit
// packed textures, written to every ink's plate in one draw.
//
// Instance row (36 floats, packages/artwork/src/scene.js): 0 kind, 1–4 geometry, 5–6 parameters,
// 7 coverage, 8–11 glyph texture coordinates, 12 angle, 13–14 center, 15 fill, 16–17 from / to,
// 18 pattern angle, 19 spacing, 20 weight, 21–22 origin, 23–26 style box, 27–32 clip, 33–34 masks
// (first, count), 35 stencil. As nine vec4 attributes i0–i8, plus iPlace: the placement's depth
// and whether it's pinned, and with runs its run number and tint.

/** Attribute locations: the corner, then the instance's nine vec4s, then its depth. */
export const LOC = { corner: 0, row: 1, depth: 10 };

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

// Shared by both passes: the instance's quad on the canvas.
const vertexCommon = (/** @type {boolean} */ runs) => `
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 i0;
layout(location = 2) in vec4 i1;
layout(location = 3) in vec4 i2;
layout(location = 4) in vec4 i3;
layout(location = 5) in vec4 i4;
layout(location = 6) in vec4 i5;
layout(location = 7) in vec4 i6;
layout(location = 8) in vec4 i7;
layout(location = 9) in vec4 i8;
layout(location = 10) in vec${runs ? 4 : 2} iPlace;
uniform vec2 uCss;   // the canvas, CSS px
uniform vec3 uView;  // the press's view: its corner (drawing px) and zoom
uniform float uFlipY;
vec4 place(vec2 q, float depth) {
  // Drawing coordinates are centred on the canvas, y down: CSS px when pinned, else under the view.
  vec2 css = q + 0.5 * uCss;
  if (iPlace.y < 0.5) css = (css - uView.xy) * uView.z;
  vec2 ndc = vec2(2.0 * css.x / uCss.x - 1.0, 1.0 - 2.0 * css.y / uCss.y);
  ndc.y *= uFlipY;
  return vec4(ndc, depth * 2.0 - 1.0, 1.0);
}
vec2 turn(vec2 w, float ang, vec2 cen) {
  vec2 d0 = w - cen;
  float cs = cos(ang);
  float sn = sin(ang);
  return vec2(cen.x + cs * d0.x - sn * d0.y, cen.y + sn * d0.x + cs * d0.y);
}
`;
const VERTEX_COMMON = vertexCommon(false);

/** Pass 1: a card's paper, inset by its corner, into the depth buffer (and its run). */
export const PAPER_VERTEX = `${HEAD}${VERTEX_COMMON}
uniform float uDepth;
void main() {
  vec2 a = i0.yz;
  vec2 b = vec2(i0.w, i1.x);
  float r = min(i1.y, 0.5 * min(b.x, b.y));
  vec2 w = mix(a + r, a + b - r, aCorner + 0.5);
  gl_Position = place(turn(w, i3.x, i3.yz), uDepth);
}
`;

/** The marks plate's blue and alpha: a run number's low and high bytes (16 bits). */
const RUN_BYTES = (/** @type {string} */ run) => `mod(${run}, 256.0) / 255.0, floor(${run} / 256.0) / 255.0`;

/**
 * Pass 1's fragment shader: the run into the marks plate (after the `inks` ink plates), and the
 * pinned mark of a paper pass 2 doesn't draw again inside its inset. `runs`: the run in two bytes.
 * @param {number} inks
 * @param {{runs?: boolean}} [o]
 */
export function paperFragment(inks, { runs = false } = {}) {
  // Every plate is written (the ink plates stay 0): see drawing.js on the draw buffers.
  let outs = "";
  let writes = "";
  for (let j = 0; j < inks; j++) {
    outs += `layout(location = ${j}) out vec4 o${j};\n`;
    writes += `  o${j} = vec4(0.0);\n`;
  }
  return `${HEAD}
uniform float uRun;
uniform float uPin;
${outs}layout(location = ${inks}) out vec4 oMarks;
void main() {
${writes}  oMarks = vec4(uPin, uPin, ${runs ? RUN_BYTES("uRun") : "uRun / 255.0, 0.0"});
}
`;
}

/**
 * Pass 1's second step, with runs: each paper whole (corners rounded, inside its clip), its run into
 * the marks plate wherever a pixel's centre is on it. Pass 1 wrote the run only inside the inset of
 * the papers it drew, which leaves a band as wide as the corner along every edge with the run of
 * what's under it, and nothing for a paper it didn't draw (small or clipped). Drawn back to front
 * at its pass-1 depth (test LESS), or its own: its own inset and nearer cards' keep what pass 1
 * wrote.
 */
export const RIM_VERTEX = `${HEAD}${vertexCommon(true)}
out vec2 rp;
out vec2 rq;
flat out vec3 rb;
flat out float rRun;
flat out vec4 rc0;
flat out vec2 rc1;
void main() {
  vec2 a = i0.yz;
  vec2 b = vec2(i0.w, i1.x);
  vec2 w = mix(a, a + b, aCorner + 0.5);
  rp = w - a - 0.5 * b;
  rb = vec3(0.5 * b, min(i1.y, 0.5 * min(b.x, b.y)));
  rRun = iPlace.z;
  rc0 = vec4(i6.w, i7.xyz);
  rc1 = vec2(i7.w, i8.x);
  rq = turn(w, i3.x, i3.yz);
  gl_Position = place(rq, iPlace.x);
}
`;

/** The second step's fragment shader: only the run's two bytes are written (the colour mask). */
export function rimFragment(/** @type {number} */ inks) {
  let outs = "";
  let writes = "";
  for (let j = 0; j < inks; j++) {
    outs += `layout(location = ${j}) out vec4 o${j};\n`;
    writes += `  o${j} = vec4(0.0);\n`;
  }
  return `${HEAD}
in vec2 rp;
in vec2 rq;
flat in vec3 rb;
flat in float rRun;
flat in vec4 rc0;
flat in vec2 rc1;
${outs}layout(location = ${inks}) out vec4 oMarks;
void main() {
  vec2 q = abs(rp) - (rb.xy - rb.z);
  if (length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) > rb.z) discard;
  if (rc0.z < 1.0e9 || rc0.w < 1.0e9) {
    // Its clip, as pass 2's (a frame's box, turned with it, round corners).
    vec2 cd = rq - rc0.xy;
    float ccs = cos(rc1.x);
    float csn = sin(rc1.x);
    vec2 cl = vec2(ccs * cd.x + csn * cd.y, ccs * cd.y - csn * cd.x);
    float ccr = min(rc1.y, min(rc0.z, rc0.w));
    vec2 cqq = abs(cl) - rc0.zw + ccr;
    if (length(max(cqq, 0.0)) + min(max(cqq.x, cqq.y), 0.0) - ccr > 0.0) discard;
  }
${writes}  oMarks = vec4(0.0, 0.0, ${RUN_BYTES("rRun")});
}
`;
}

/**
 * Pass 2's vertex shader. `own`: for shapeFragment's own form, with the clip's cos and sin worked
 * out here (once a corner, not once a pixel) and passed on.
 * @param {boolean} [own]
 */
export function shapeVertex(own = false, runs = false) {
  return `${HEAD}${runs ? vertexCommon(true) : VERTEX_COMMON}
uniform float uGrow;
uniform float uPx;
out vec2 wp;
out vec2 wq;
flat out vec4 g0;
flat out vec4 g1;
flat out vec4 g2;
flat out vec4 s0;
flat out vec4 s1;
flat out vec4 s2;
flat out vec4 c0;
flat out vec4 c1;
${own ? "flat out vec2 ct;\n" : ""}flat out float sm;
flat out float vPinned;
${runs ? "flat out float vTint;\n" : ""}void main() {
  vPinned = iPlace.y;${runs ? "\n  vTint = iPlace.w;" : ""}
  float kind = i0.x;
  vec2 a = i0.yz;
  vec2 b = vec2(i0.w, i1.x);
  vec2 c3 = i1.yz;
  float isSeg = 1.0 - step(0.5, abs(kind - 2.0));
  float isTri = 1.0 - step(0.5, abs(kind - 3.0));
  float isBox = 1.0 - isSeg - isTri;
  vec2 loSeg = min(a, b) - i1.y;
  vec2 hiSeg = max(a, b) + i1.y;
  vec2 loTri = min(min(a, b), c3);
  vec2 hiTri = max(max(a, b), c3);
  // Shapes reach out for their antialiasing and grow; type's stamps hold their own margin.
  float isType = 1.0 - step(0.5, abs(kind - 4.0));
  float pad = (1.5 * uPx + max(uGrow, 0.0)) * (1.0 - isType);
  vec2 lo = loSeg * isSeg + loTri * isTri + a * isBox - pad;
  vec2 hi = hiSeg * isSeg + hiTri * isTri + (a + b) * isBox + pad;
  vec2 w = mix(lo, hi, aCorner + 0.5);
  vec2 q = turn(w, i3.x, i3.yz);
  wp = w;
  wq = q;
  g0 = i0;
  g1 = i1;
  g2 = i2;
  s0 = vec4(i3.w, i4.xyz);
  s1 = vec4(i4.w, i5.xyz);
  s2 = vec4(i5.w, i6.xyz);
  c0 = vec4(i6.w, i7.xyz);
  c1 = vec4(i7.w, i8.xyz);
${own ? "  ct = vec2(cos(i7.w), sin(i7.w));\n" : ""}  sm = i8.w;
  gl_Position = place(q, iPlace.x);
}
`;
}

// Pass 2's main() in parts, which shapeFragment puts together in one of two forms.
/** The clip. `ccs`, `csn`: the cos and sin of its turn. */
const clipPart = (
  /** @type {string} */ ccs,
  /** @type {string} */ csn,
) => `  // The clip: a frame's box, turned with it, with round corners.
  vec2 cd = wq - c0.xy;
  float ccs = ${ccs};
  float csn = ${csn};
  vec2 cl = vec2(ccs * cd.x + csn * cd.y, ccs * cd.y - csn * cd.x);
  vec2 chb = c0.zw;
  float ccr = min(c1.y, min(chb.x, chb.y));
  vec2 cqq = abs(cl) - chb + ccr;
  float clipD = length(max(cqq, 0.0)) + min(max(cqq.x, cqq.y), 0.0) - ccr;
  if (clipD > 0.0) discard;
`;
const MASKS = `  // A group's mask shapes: what's inside any of them shows.
  if (c1.w > 0.5) {
    float md = 1e9;
    int first = int(c1.z + 0.5);
    int count = int(c1.w + 0.5);
    for (int i = 0; i < 64; i++) {
      if (i >= count) break;
      int row = first + i;
      float mkind = M(row, 0);
      vec2 mc = vec2(M(row, 1), M(row, 2));
      vec2 mhv = vec2(M(row, 3), M(row, 4));
      float mang = M(row, 5);
      float mcorner = M(row, 6);
      vec2 ta = vec2(M(row, 7), M(row, 8));
      vec2 tb = vec2(M(row, 9), M(row, 10));
      vec2 tc = vec2(M(row, 11), M(row, 12));
      vec2 md0 = wq - mc;
      float mcs = cos(mang);
      float msn = sin(mang);
      vec2 ml = vec2(mcs * md0.x + msn * md0.y, mcs * md0.y - msn * md0.x);
      vec2 mh = max(mhv, vec2(0.000001));
      float mr = min(mcorner, min(mh.x, mh.y));
      vec2 mq = abs(ml) - mh + mr;
      float dR = length(max(mq, 0.0)) + min(max(mq.x, mq.y), 0.0) - mr;
      float mk0 = length(ml / mh);
      float mk1 = max(length(ml / (mh * mh)), 0.000001);
      float dE = (mk0 * (mk0 - 1.0)) / mk1;
      vec2 te0 = tb - ta;
      vec2 te1 = tc - tb;
      vec2 te2 = ta - tc;
      float ts = sign(te0.x * te2.y - te0.y * te2.x);
      float s0t = ts * ((ml.x - ta.x) * te0.y - (ml.y - ta.y) * te0.x);
      float s1t = ts * ((ml.x - tb.x) * te1.y - (ml.y - tb.y) * te1.x);
      float s2t = ts * ((ml.x - tc.x) * te2.y - (ml.y - tc.y) * te2.x);
      float dT = -min(s0t, min(s1t, s2t));
      float isE = sel(mkind, 1.0);
      float isT = sel(mkind, 3.0);
      md = min(md, dR * (1.0 - isE - isT) + dE * isE + dT * isT);
    }
    if (md > 0.0) discard;
  }

`;
const SHAPE = `  float k = g0.x;
  vec2 A = g0.yz;
  vec2 B = vec2(g0.w, g1.x);
  // For a segment or a triangle, B is a point, not a size: abs keeps the box distances finite.
  vec2 hb = abs(B) * 0.5;
  vec2 ctr = A + hb;
  float r1 = g1.y;
  float r2 = g1.z;
  vec2 dl = wp - ctr;
`;
const RECT = `  float rr = min(r1, min(hb.x, hb.y));
  vec2 bq = abs(dl) - hb + rr;
  float dRect = length(max(bq, 0.0)) + min(max(bq.x, bq.y), 0.0) - rr;
`;
const ELLIPSE = `  vec2 sab = max(hb, vec2(0.000001));
  float k0 = length(dl / sab);
  float k1 = max(length(dl / (sab * sab)), 0.000001);
  float dEll = (k0 * (k0 - 1.0)) / k1;
`;
const INSET = `  // Outlines: the shape inset by half the width, as a band.
  vec2 ihb = max(hb - r1 * 0.5, vec2(0.0));
`;
const RECT_LINE = `  float irr = min(r2, min(ihb.x, ihb.y));
  vec2 iq = abs(dl) - ihb + irr;
  float dRectLine = abs(length(max(iq, 0.0)) + min(max(iq.x, iq.y), 0.0) - irr) - r1 * 0.5;
`;
const ELLIPSE_LINE = `  vec2 isab = max(ihb, vec2(0.000001));
  float ik0 = length(dl / isab);
  float ik1 = max(length(dl / (isab * isab)), 0.000001);
  float dEllLine = abs((ik0 * (ik0 - 1.0)) / ik1) - r1 * 0.5;
`;
const SEGMENT = `  // A segment with round ends.
  vec2 pa = wp - A;
  vec2 ba = B - A;
  float hseg = clamp(dot(pa, ba) / max(dot(ba, ba), 0.000001), 0.0, 1.0);
  float dSeg = length(pa - ba * hseg) - r1;
`;
const TRIANGLE = `  // A triangle.
  vec2 C = g1.yz;
  vec2 e0 = B - A;
  vec2 e1 = C - B;
  vec2 e2 = A - C;
  vec2 w0 = wp - A;
  vec2 w1 = wp - B;
  vec2 w2 = wp - C;
  vec2 q0 = w0 - e0 * clamp(dot(w0, e0) / max(dot(e0, e0), 0.000001), 0.0, 1.0);
  vec2 q1 = w1 - e1 * clamp(dot(w1, e1) / max(dot(e1, e1), 0.000001), 0.0, 1.0);
  vec2 q2 = w2 - e2 * clamp(dot(w2, e2) / max(dot(e2, e2), 0.000001), 0.0, 1.0);
  float tsg = sign(e0.x * e2.y - e0.y * e2.x);
  float m0 = min(dot(q0, q0), min(dot(q1, q1), dot(q2, q2)));
  float sg0 = tsg * (w0.x * e0.y - w0.y * e0.x);
  float sg1 = tsg * (w1.x * e1.y - w1.y * e1.x);
  float sg2 = tsg * (w2.x * e2.y - w2.y * e2.x);
  float inside = step(0.0, min(sg0, min(sg1, sg2)));
  float dTri = sqrt(m0) * (1.0 - 2.0 * inside);
`;
const EDGE = `  // Hard edges, as on a master; hairlines under about 2 pixels keep their antialiasing.
  float lineLike = sel(k, 2.0) + sel(k, 5.0) + sel(k, 6.0);
  float thin = lineLike * (1.0 - step(2.0 * px, r1 * (1.0 + sel(k, 2.0))));
  float hard = 1.0 - step(0.0, d - grow);
  float soft = clamp(0.5 - (d - grow) / px, 0.0, 1.0);
`;
const TYPE = `  // Type: a distance field from the atlas.
  vec2 uvA = g2.xy;
  vec2 uvB = g2.zw;
  vec2 guv = mix(uvA, uvB, clamp((wp - A) / max(B, vec2(0.000001)), 0.0, 1.0));
  vec4 tx = texture(uAtlas, guv);
  vec3 rgb = tx.rgb;
  float med = max(min(rgb.r, rgb.g), min(max(rgb.r, rgb.g), rgb.b));
  float band = g1.z;
  float bold = max(-band, 0.0);
  float moves = step(0.000001, abs(uSpread + grow) + abs(band));
  float gl0 = mix(med, tx.a, moves);
  float isMtsdf = 1.0 - step(0.0, g1.y);
  float gfw = max(fwidth(gl0), 0.00001);
  vec2 duv = abs(uvB - uvA) / max(B, vec2(0.000001));
  float reachUV = max(abs(g1.y), 0.0000001);
  float perPx = sqrt(duv.x * duv.y) / (2.0 * reachUV);
  float shift = clamp((uSpread + grow + bold) * perPx, -0.49, 0.49);
  float bandReach = clamp((band + uSpread + grow) * perPx, -0.49, 0.49);
  float glv = mix(gl0 + shift, 0.5 + bandReach - abs(gl0 - 0.5), step(0.000001, band));
  float glyphCov = clamp((glv - 0.5) / gfw + 0.5, 0.0, 1.0);
  float glyphCut = mix(glyphCov, step(0.5, glv), max(step(gfw, 4.0 / 24.0), isMtsdf));
`;
const FILL = `
  // Fill: 1 linear or 2 radial gradient (the amount changes), 3+ a cut pattern (the coverage).
  float fs = s0.x;
  vec2 sc = s2.xy;
  vec2 sh = max(s2.zw, vec2(0.000001));
`;
const GRADIENT = `  vec2 lq = (wp - sc) / sh;
  vec2 gdir = vec2(cos(s0.w), sin(s0.w));
  float tLin = clamp((dot(lq, gdir) / (abs(gdir.x) + abs(gdir.y))) * 0.5 + 0.5, 0.0, 1.0);
  float tRad = clamp(length(lq), 0.0, 1.0);
`;
const FILLS = `  float isRad = sel(fs, 2.0);
  float isGrad = step(0.5, fs) * (1.0 - step(2.5, fs));
`;
const RAMP = "mix(1.0, mix(s0.y, s0.z, mix(tLin, tRad, isRad)), isGrad)";
const END = `  if (fs > 2.5) {
    float pat = cutPattern(fs, wp - sc, s0, s1, sh, d, grow, px);
    m = m * mix(s0.z, s0.y, pat);
  }
  // The stencil: cut or screened as the object says, else type and hairlines cut.
  float cutMark = mix(clamp(sel(k, 4.0) + thin, 0.0, 1.0), sm, step(-0.5, sm));
  // A knockout fades with the object's gradient: it takes away as much as the object puts down.
  float mk = m * mix(1.0, ramp, uAlphaRamp);
`;
// A placed picture (images draft): a rect whose tone comes from its separation (one channel of
// ink amounts), at the instance's texture coordinates (8–11, which only glyphs use otherwise).
// Read once, first thing in main(), so the read's derivatives come from uniform control flow.
const PICTURE_READ = `  // The picture's tone: its separation at this point of its box (past the box, a grow band
  // repeats the edge of what shows).
  float picture = texture(uImage, mix(g2.xy, g2.zw, clamp((wp - g0.yz) / max(vec2(g0.w, g1.x), vec2(0.000001)), 0.0, 1.0))).r;
`;
const PICTURE_TONE = `  ramp = ramp * picture;
`;
/**
 * A picture separated into several inks: each texture read once at this point of its box.
 * @param {1 | 2} textures
 */
const packedRead = (
  textures,
) => `  // The picture's ink amounts, four an RGBA texture: its separation at this point of its box (past
  // the box, a grow band repeats the edge of what shows).
  vec2 puv = mix(g2.xy, g2.zw, clamp((wp - g0.yz) / max(vec2(g0.w, g1.x), vec2(0.000001)), 0.0, 1.0));
  vec4 picture = texture(uImage, puv);
${textures === 2 ? "  vec4 picture1 = texture(uImage1, puv);\n" : ""}`;

/** A part one level deeper. */
const deeper = (/** @type {string} */ part) => part.replace(/^(?=.)/gm, "  ");

/**
 * Pass 2's fragment shader for `inks` ink plates: each gets (ink · m, cut · m, 0, m), and the
 * marks plate after them (pinned · m, pinned · m, 0, m), blended by the draw (cover: ONE,
 * ONE_MINUS_SRC_ALPHA), the channels chosen by the draw's colour mask and draw buffers. The pinned
 * mark is in both red and green so that every shape writes it: a cover draw writes red and green,
 * a cut-only draw green.
 *
 * `own`: each pixel works out only what its own shape needs: the distance of its kind, type's
 * lookup for type, a gradient's ramp where there is one, the clip where the shape has one (its cos
 * and sin from shapeVertex(true)). The same lines under branches; what they leave out is
 * multiplied by 0 or never cuts in the other form, so the plates are the same.
 * `runs`: the placement's tint (shapeVertex(_, true)) multiplies the ink it puts down.
 * `from`, `plates`, `marks`: a group of the plates where the GPU can't take them all in one draw
 * (drawing.js): ink plates `from` to `from + plates - 1` at locations 0 on, and the marks plate
 * after them if `marks`.
 *
 * `image`: for draws of a placed picture only (either form): the tone is also multiplied by one
 * read of `uImage`. Without it the source is what it was, character for character. A number
 * instead of true: the picture's separation holds an amount for each ink, packed as the print
 * packs plates (ink j in texture j >> 2, channel j & 3) in that many textures, 1 or 2 (`uImage`,
 * `uImage1`): read once each, first thing, and each ink's tone multiplied by its own.
 * @param {number} inks
 * @param {{own?: boolean, runs?: boolean, from?: number, plates?: number, marks?: boolean, image?: boolean | 1 | 2}} [o]
 */
export function shapeFragment(
  inks,
  { own = false, runs = false, from = 0, plates = inks, marks = true, image = false } = {},
) {
  const packed = typeof image === "number" ? image : 0;
  let outs = "";
  let writes = "";
  const tint = runs ? " * vTint" : "";
  for (let l = 0; l < plates; l++) {
    const j = from + l;
    outs += `layout(location = ${l}) out vec4 o${l};\n`;
    const mine = !packed ? "" : j < 4 * packed ? ` * picture${j >> 2 || ""}.${"rgba"[j & 3]}` : " * 0.0";
    writes += `  o${l} = vec4(uAmount[${j}] * ramp${mine}${tint} * mk, cutMark * mk, 0.0, mk) * uOn[${j}];\n`;
  }
  if (marks) {
    outs += `layout(location = ${plates}) out vec4 oMarks;\n`;
    writes += `  oMarks = vec4(vPinned * mk, vPinned * mk, 0.0, mk) * uOn[${inks}];\n`;
  }
  const top = `${HEAD}
uniform float uAmount[${Math.max(inks, 1)}];
uniform float uOn[${inks + 1}];
uniform float uGrow;
uniform float uPx;
uniform float uSpread;
uniform float uAlphaRamp;
uniform sampler2D uAtlas;
uniform sampler2D uMasks;
${image ? "uniform sampler2D uImage;\n" : ""}${packed === 2 ? "uniform sampler2D uImage1;\n" : ""}in vec2 wp;
in vec2 wq;
flat in vec4 g0;
flat in vec4 g1;
flat in vec4 g2;
flat in vec4 s0;
flat in vec4 s1;
flat in vec4 s2;
flat in vec4 c0;
flat in vec4 c1;
${own ? "flat in vec2 ct;\n" : ""}flat in float sm;
flat in float vPinned;
${runs ? "flat in float vTint;\n" : ""}${outs}
float M(int row, int j) {
  return texelFetch(uMasks, ivec2(j >> 2, row), 0)[j & 3];
}
float h21(vec2 pp) {
  vec2 h = fract(pp * vec2(123.34, 456.21));
  h = h + dot(h, h + 45.32);
  return fract(h.x * h.y);
}
float vn(vec2 pp) {
  vec2 i = floor(pp);
  vec2 f = fract(pp);
  f = f * f * (3.0 - 2.0 * f);
  float a0 = h21(i);
  float a1 = h21(i + vec2(1.0, 0.0));
  float a2 = h21(i + vec2(0.0, 1.0));
  float a3 = h21(i + vec2(1.0, 1.0));
  return mix(mix(a0, a1, f.x), mix(a2, a3, f.x), f.y);
}
float fbm(vec2 pp) {
  return 0.5 * vn(pp) + 0.3 * vn(pp * 2.03 + 5.1) + 0.2 * vn(pp * 4.1 + 9.7);
}
// A cut line: ink where u is within half the weight of a whole number, with a hard edge.
float cutLine(float u, float wt, float cg) {
  float ww = clamp(wt + cg, 0.0, 1.0);
  float f = abs(fract(u) - 0.5);
  float aa = 0.5 * fwidth(u);
  return 1.0 - smoothstep(0.5 - ww * 0.5 - aa, 0.5 - ww * 0.5 + aa, 0.5 - f);
}
// Cut patterns, in the shape's own frame, wobbling a little as if cut by hand (schema.js PATTERNS,
// codes from 3).
float cutPattern(float code, vec2 qq, vec4 f0, vec4 f1, vec2 half_, float dist, float gr, float pxs) {
  float sp = max(f1.x, 0.5);
  float wt = clamp(f1.y, 0.02, 0.98);
  float gp = gr / sp;
  float cg = 2.0 * gp;
  vec2 dir = vec2(cos(f0.w), sin(f0.w));
  vec2 nrm = vec2(-dir.y, dir.x);
  vec2 qs = qq / sp;
  float wob = (vn(qs * 0.35) - 0.5) * 0.35;
  float vary = 0.7 + 0.6 * vn(qs * 0.18 + 7.0);
  vec2 org = (vec2(f1.z, f1.w) * 2.0 - 1.0) * half_;
  vec2 dd = qq - org;
  float an = atan(dd.y, dd.x);
  float r = length(dd);
  vec2 w2 = vec2(dot(qs, dir), dot(qs, nrm));
  float outv = 0.0;
  if (code < 3.5) {
    outv = cutLine(dot(qs, nrm) + wob, wt * vary, cg);
  } else if (code < 4.5) {
    outv = max(cutLine(dot(qs, nrm) + wob, wt * vary, cg), cutLine(dot(qs, dir) + wob, wt * (1.7 - vary), cg));
  } else if (code < 5.5) {
    outv = cutLine(-dist / sp + wob * 0.6, wt * vary, cg);
  } else if (code < 6.5) {
    vec2 cc = floor(qs);
    vec2 l = fract(qs) - 0.5 - (vec2(h21(cc), h21(cc + 17.0)) - 0.5) * 0.5;
    float rad = sqrt(wt / 3.14159) * (0.55 + 0.9 * h21(cc + 3.0));
    float e = length(l) - rad - gp;
    float aa = fwidth(e);
    outv = 1.0 - smoothstep(-aa, aa, e);
  } else if (code < 7.5) {
    float along = dot(qs, dir);
    float across = dot(qs, nrm);
    float u = across + 2.2 * vn(vec2(along * 0.05, across * 0.22)) + 0.5 * vn(qs * 0.6);
    outv = cutLine(u, wt * (0.35 + 1.1 * vn(vec2(along * 0.12, u * 0.9))), cg);
  } else if (code < 8.5) {
    vec2 wc = w2 / 4.0;
    vec2 cc = floor(wc);
    vec2 f = fract(wc);
    float hz = 1.0 - step(1.0, mod(cc.x + cc.y, 2.0));
    float ln = mix(cutLine(w2.x + wob * 0.2, wt, cg), cutLine(w2.y + wob * 0.2, wt, cg), hz);
    float e = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y));
    outv = ln * smoothstep(0.05, 0.09, e);
  } else if (code < 9.5) {
    outv = cutLine(fbm(qq / (sp * 14.0)) * 7.0, wt * 0.7, cg);
  } else if (code < 10.5) {
    vec2 e = dd * vec2(0.8, 1.0);
    outv = cutLine(length(e) / sp + 1.2 * vn(e / (sp * 6.0)) + 0.4 * vn(e / (sp * 2.0)), wt * vary, cg);
  } else if (code < 11.5) {
    float rowH = 2.4;
    float bw = 5.5;
    float row = floor(w2.y / rowH);
    float fy = fract(w2.y / rowH);
    float fx = fract(w2.x / bw + 0.5 * mod(row, 2.0));
    float mm = min(min(fx, 1.0 - fx) * bw, min(fy, 1.0 - fy) * rowH) + (vn(qs * 0.7) - 0.5) * 0.25;
    float mor = (1.0 - wt) * 0.6 + 0.08 - gp;
    float aa = fwidth(mm);
    outv = smoothstep(mor - aa, mor + aa, mm);
  } else if (code < 12.5) {
    float u = (r / sp) * 0.8 + 1.5 * vn(vec2(an * 2.0, r / (sp * 20.0)));
    float ring = cutLine(u, wt * (0.5 + 0.8 * vn(vec2(u * 0.7, an))), cg);
    float ck = abs(fract((an / 6.2832) * 5.0 + 0.3 * vn(vec2(r / (sp * 6.0), 1.0))) - 0.5);
    outv = ring * mix(1.0, smoothstep(0.006, 0.014, ck), step(sp * 6.0, r));
  } else if (code < 13.5) {
    outv = cutLine((an / 6.2832) * max(8.0, floor((length(half_) * 2.0) / sp)) + wob * 0.15, wt, cg);
  } else if (code < 14.5) {
    outv = cutLine(r / sp + wob * 0.4, wt * vary, cg);
  } else if (code < 15.5) {
    outv = cutLine(r / sp - an / 6.2832 + wob * 0.3, wt, cg);
  } else {
    outv = cutLine(w2.y + 0.7 * sin(w2.x * 0.45) + wob * 0.25, wt * vary, cg);
  }
  // Finer than a few pixels, a pattern averages to its tone and the drum's screen takes over.
  float pxsp = sp / pxs;
  float id4 = 1.0 - step(0.5, abs(code - 4.0));
  float id6 = 1.0 - step(0.5, abs(code - 6.0));
  float id11 = 1.0 - step(0.5, abs(code - 11.0));
  float avg = mix(mix(mix(wt, wt * (2.0 - wt), id4), min(1.0, wt), id6), 0.85, id11);
  return mix(avg, outv, smoothstep(3.0, 5.0, pxsp));
}
float sel(float k, float i) { return 1.0 - step(0.5, abs(k - i)); }
`;
  const read = packed ? packedRead(packed) : image ? PICTURE_READ : "";
  const tone = image && !packed ? PICTURE_TONE : "";
  if (!own)
    return `${top}void main() {
${read}  float grow = uGrow;
  float px = uPx;
${clipPart("cos(c1.x)", "sin(c1.x)")}${MASKS}${SHAPE}${RECT}${ELLIPSE}${INSET}${RECT_LINE}${ELLIPSE_LINE}${SEGMENT}${TRIANGLE}  float d = dRect * sel(k, 0.0) + dEll * sel(k, 1.0) + dSeg * sel(k, 2.0) + dTri * sel(k, 3.0)
    + dRectLine * sel(k, 5.0) + dEllLine * sel(k, 6.0);
${EDGE}${TYPE}  float m = mix(hard, soft, thin);
  m = mix(m, glyphCut, sel(k, 4.0)) * g1.w;
${FILL}${GRADIENT}${FILLS}  float ramp = ${RAMP};
${tone}${END}${writes}}
`;
  return `${top}void main() {
${read}  float grow = uGrow;
  float px = uPx;
  // A shape without a clip has both half-sizes at 1e9 or more: a box that never cuts. Any other
  // clip is worked out, as the plain form does.
  if (c0.z < 1.0e9 || c0.w < 1.0e9) {
${deeper(clipPart("ct.x", "ct.y"))}  }
${MASKS}${SHAPE}  // The kinds are picked as the plain form picks them, by sel(): type, and a kind this shader
  // doesn't know, have no distance in either form.
  float d = 0.0;
  if (sel(k, 0.0) > 0.5) {
${deeper(RECT)}    d = dRect;
  } else if (sel(k, 1.0) > 0.5) {
${deeper(ELLIPSE)}    d = dEll;
  } else if (sel(k, 2.0) > 0.5) {
${deeper(SEGMENT)}    d = dSeg;
  } else if (sel(k, 3.0) > 0.5) {
${deeper(TRIANGLE)}    d = dTri;
  } else if (sel(k, 5.0) > 0.5) {
${deeper(INSET + RECT_LINE)}    d = dRectLine;
  } else if (sel(k, 6.0) > 0.5) {
${deeper(INSET + ELLIPSE_LINE)}    d = dEllLine;
  }
${EDGE}  float m = mix(hard, soft, thin);
  if (sel(k, 4.0) > 0.5) {
${deeper(TYPE)}    m = mix(m, glyphCut, sel(k, 4.0));
  }
  m = m * g1.w;
${FILL}${FILLS}  float ramp = 1.0;
  if (isGrad > 0.5) {
${deeper(GRADIENT)}    ramp = ${RAMP};
  }
${tone}${END}${writes}}
`;
}
