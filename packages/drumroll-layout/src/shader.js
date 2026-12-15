// @ts-nocheck: a p5.strands callback, transpiled by p5 (its assignments and operators on shader values aren't JavaScript's).
// The artwork shader: every shape drawn as an instance of one quad, its data read from a float
// texture at its instance index (spike 06), written into a drum with the batch's ink amount.
// Edges are hard, as on a master; patterns are cut into the shape.
//
// Instance row (floats, see scene.js): 0 kind, 1–4 geometry, 5–6 parameters, 7 coverage,
// 8–11 glyph texture coordinates, 12 angle, 13–14 center, 15 fill, 16–17 from / to, 18 pattern
// angle, 19 spacing, 20 weight, 21–22 origin, 23–26 style box (center, half size), 27–32 clip
// (center, half size, angle, corner), 33–34 masks (first, count), 35 stencil (−1 by kind: type
// and hairlines cut; 0 screened; 1 cut).
//
// It draws a drum's ink (gray, its coverage), or with `st.marks` the drum's marks layer: red the
// cut drawing's coverage, green pinned (ADR-0016).

import { MASK_FLOATS, STRIDE } from "./scene.js";

/**
 * @param {any} p
 * @param {any} st `{ data, rows, first, amount, grow, spread, px, pin, atlas }`
 */
export function buildObjectShader(p, st) {
  // Only free names (p, st) survive minifying, so constants travel on st.
  st.stride = STRIDE;
  st.maskFloats = MASK_FLOATS;
  const shader = p.buildColorShader(objectShader, { p, st });
  // A second output, the marks layer, written in the same pass as the ink where the renderer can
  // (two colour attachments): p5.strands declares one output, so its source gets a second, and
  // writes `risoMarks` to it, premultiplied as p5 writes the first. `marksTwo` says whether it took.
  const src = shader._fragSrc;
  const out = "out vec4 outColor;";
  const end = /HOOK_afterFragment\(\);\s*\}\s*$/;
  if (typeof src === "string" && src.split(out).length === 2 && end.test(src)) {
    shader._fragSrc = src
      .replace(out, "layout(location = 0) out vec4 outColor;\nlayout(location = 1) out vec4 outMarks;")
      .replace(end, "HOOK_afterFragment();\n  outMarks = vec4(risoMarks.rgb * risoMarks.a, risoMarks.a);\n}");
    shader.marksTwo = true;
  } else shader.marksTwo = false;
  return shader;
}

// The p5.strands callback: it sees only `p` and `st` (its scope). The
// data is packed one number per 8-bit texel (pack.js); `dec` unpacks it.
function objectShader() {
  const data = p.uniformTexture(() => st.data);
  const rows = p.uniformFloat(() => st.rows);
  const first = p.uniformFloat(() => st.first);
  const amount = p.uniformFloat(() => st.amount);
  const grow = p.uniformFloat(() => st.grow);
  const px = p.uniformFloat(() => st.px);
  const spread = p.uniformFloat(() => st.spread);
  const pin = p.uniformFloat(() => st.pin);
  const marksPass = p.uniformFloat(() => st.marks);
  const atlas = p.uniformTexture(() => st.atlas);
  const masks = p.uniformTexture(() => st.masks);
  const maskRows = p.uniformFloat(() => st.maskRows);

  let wp = p.sharedVec2(); // position in the shape's own, unturned frame
  let wq = p.sharedVec2(); // position in drawing coordinates
  let g0 = p.sharedVec4(); // kind, ax, ay, bx
  let g1 = p.sharedVec4(); // by, p1, p2, coverage
  let g2 = p.sharedVec4(); // glyph u0, v0, u1, v1
  let s0 = p.sharedVec4(); // fill, from, to, pattern angle
  let s1 = p.sharedVec4(); // spacing, weight, origin x, origin y
  let s2 = p.sharedVec4(); // style box: center, half size
  let c0 = p.sharedVec4(); // clip: center, half size
  let c1 = p.sharedVec4(); // clip: angle, corner, masks first, count
  let sm = p.sharedVec2(); // stencil
  // The marks layer's colour, the second output where the ink and marks are drawn in one pass.
  let risoMarks = p.sharedVec4("risoMarks");

  p.objectInputs.begin();
  const v = (p.instanceIndex + first + 0.5) / rows;
  const D = (/** @type {number} */ j) => dec(p.getTexture(data, p.vec2((j + 0.5) / st.stride, v)));
  const T = (/** @type {number} */ k) => p.vec3(D(k * 3), D(k * 3 + 1), D(k * 3 + 2));
  const t0 = T(0); // kind, ax, ay
  const t1 = T(1); // bx, by, p1
  const t2 = T(2); // p2, coverage, u0
  const t3 = T(3); // v0, u1, v1
  const t4 = T(4); // angle, center
  const t5 = T(5); // fill, from, to
  const t6 = T(6); // pattern angle, spacing, weight
  const t7 = T(7); // origin, style center x
  const t8 = T(8); // style center y, half size
  const t9 = T(9); // clip center, half w
  const t10 = T(10); // clip half h, angle, corner
  const t11 = T(11); // masks first, count
  const kind = t0.x;
  const a = p.vec2(t0.y, t0.z);
  const b = p.vec2(t1.x, t1.y);
  const c3 = p.vec2(t1.z, t2.x);
  // The quad covers the shape's box: two points and a radius for a segment, three points for a
  // triangle, else a corner and a size.
  const isSeg = 1 - p.step(0.5, p.abs(kind - 2));
  const isTri = 1 - p.step(0.5, p.abs(kind - 3));
  const isBox = 1 - isSeg - isTri;
  const loSeg = p.min(a, b) - t1.z;
  const hiSeg = p.max(a, b) + t1.z;
  const loTri = p.min(p.min(a, b), c3);
  const hiTri = p.max(p.max(a, b), c3);
  // Shapes reach out for their antialiasing and grow. Type doesn't: its stamps hold their margin and
  // a field reaching past the grow, and a tile's quad must end where its neighbour's begins (past
  // its edge its field would be smeared from the edge).
  const isType = 1 - p.step(0.5, p.abs(kind - 4));
  const pad = (1.5 * px + p.max(grow, 0)) * (1 - isType);
  const lo = loSeg * isSeg + loTri * isTri + a * isBox - pad;
  const hi = hiSeg * isSeg + hiTri * isTri + (a + b) * isBox + pad;
  const corner = p.vec2(p.objectInputs.position.x + 0.5, p.objectInputs.position.y + 0.5);
  const w = p.mix(lo, hi, corner);
  const ang = t4.x;
  const cen = p.vec2(t4.y, t4.z);
  const d0 = w - cen;
  const cs = p.cos(ang);
  const sn = p.sin(ang);
  const q = p.vec2(cen.x + cs * d0.x - sn * d0.y, cen.y + sn * d0.x + cs * d0.y);
  wp = w;
  wq = q;
  g0 = p.vec4(kind, a.x, a.y, b.x);
  g1 = p.vec4(b.y, t1.z, t2.x, t2.y);
  g2 = p.vec4(t2.z, t3.x, t3.y, t3.z);
  s0 = p.vec4(t5.x, t5.y, t5.z, t6.x);
  s1 = p.vec4(t6.y, t6.z, t7.x, t7.y);
  s2 = p.vec4(t7.z, t8.x, t8.y, t8.z);
  c0 = p.vec4(t9.x, t9.y, t9.z, t10.x);
  c1 = p.vec4(t10.y, t10.z, t11.x, t11.y);
  sm = p.vec2(t11.z, 0);
  p.objectInputs.position.x = q.x;
  p.objectInputs.position.y = q.y;
  p.objectInputs.end();

  p.finalColor.begin();
  // The clip: a frame's box, turned with it, with round corners.
  const cd = wq - p.vec2(c0.x, c0.y);
  const ccs = p.cos(c1.x);
  const csn = p.sin(c1.x);
  const cl = p.vec2(ccs * cd.x + csn * cd.y, ccs * cd.y - csn * cd.x);
  const chb = p.vec2(c0.z, c0.w);
  const ccr = p.min(c1.y, p.min(chb.x, chb.y));
  const cqq = p.abs(cl) - chb + ccr;
  const clipD = p.length(p.max(cqq, 0)) + p.min(p.max(cqq.x, cqq.y), 0) - ccr;
  if (clipD > 0) {
    p.discard();
  }
  // A group's mask shapes: what's inside any of them shows.
  if (c1.w > 0.5) {
    let md = 1000000000;
    for (let i = 0; i < 64; i++) {
      if (i < c1.w) {
        const mv = (c1.z + i + 0.5) / maskRows;
        const M = (/** @type {number} */ j) =>
          dec(p.getTexture(masks, p.vec2((j + 0.5) / st.maskFloats, mv)));
        const m0 = p.vec4(M(0), M(1), M(2), 0); // kind, center
        const m1 = p.vec4(M(3), M(4), M(5), 0); // half size, angle
        const m2 = p.vec4(M(6), M(7), M(8), 0); // corner, triangle a
        const m3 = p.vec4(M(9), M(10), M(11), 0); // triangle b, c.x
        const m4 = p.vec4(M(12), 0, 0, 0); // triangle c.y
        const md0 = wq - p.vec2(m0.y, m0.z);
        const mcs = p.cos(m1.z);
        const msn = p.sin(m1.z);
        const ml = p.vec2(mcs * md0.x + msn * md0.y, mcs * md0.y - msn * md0.x);
        const mh = p.max(p.vec2(m1.x, m1.y), p.vec2(0.000001, 0.000001));
        const mr = p.min(m2.x, p.min(mh.x, mh.y));
        const mq = p.abs(ml) - mh + mr;
        const dR = p.length(p.max(mq, 0)) + p.min(p.max(mq.x, mq.y), 0) - mr;
        const mk0 = p.length(ml / mh);
        const mk1 = p.max(p.length(ml / (mh * mh)), 0.000001);
        const dE = (mk0 * (mk0 - 1)) / mk1;
        const ta = p.vec2(m2.y, m2.z);
        const tb = p.vec2(m3.x, m3.y);
        const tc = p.vec2(m3.z, m4.x);
        const te0 = tb - ta;
        const te1 = tc - tb;
        const te2 = ta - tc;
        const ts = p.sign(te0.x * te2.y - te0.y * te2.x);
        const s0t = ts * ((ml.x - ta.x) * te0.y - (ml.y - ta.y) * te0.x);
        const s1t = ts * ((ml.x - tb.x) * te1.y - (ml.y - tb.y) * te1.x);
        const s2t = ts * ((ml.x - tc.x) * te2.y - (ml.y - tc.y) * te2.x);
        const dT = 0 - p.min(s0t, p.min(s1t, s2t));
        const isE = 1 - p.step(0.5, p.abs(m0.x - 1));
        const isT = 1 - p.step(0.5, p.abs(m0.x - 3));
        const dm = dR * (1 - isE - isT) + dE * isE + dT * isT;
        md = p.min(md, dm);
      }
    }
    if (md > 0) {
      p.discard();
    }
  }

  const k = g0.x;
  const A = p.vec2(g0.y, g0.z);
  const B = p.vec2(g0.w, g1.x);
  // For a segment or a triangle, B is a point, not a size: abs keeps the box distances finite,
  // since an Inf or NaN there would survive its 0 weight below and fill the quad.
  const hb = p.abs(B) * 0.5;
  const ctr = A + hb;
  const r1 = g1.y;
  const r2 = g1.z;
  // Signed distances (negative inside), one per kind; the kind picks one.
  const dl = wp - ctr;
  const bq = p.abs(dl) - hb + p.min(r1, p.min(hb.x, hb.y));
  const rr = p.min(r1, p.min(hb.x, hb.y));
  const dRect = p.length(p.max(bq, 0)) + p.min(p.max(bq.x, bq.y), 0) - rr;
  const sab = p.max(hb, p.vec2(0.000001, 0.000001));
  const k0 = p.length(dl / sab);
  const k1 = p.max(p.length(dl / (sab * sab)), 0.000001);
  const dEll = (k0 * (k0 - 1)) / k1;
  // Outlines: the shape inset by half the width, as a band.
  const ihb = p.max(hb - r1 * 0.5, p.vec2(0, 0));
  const irr = p.min(r2, p.min(ihb.x, ihb.y));
  const iq = p.abs(dl) - ihb + irr;
  const dRectLine = p.abs(p.length(p.max(iq, 0)) + p.min(p.max(iq.x, iq.y), 0) - irr) - r1 * 0.5;
  const isab = p.max(ihb, p.vec2(0.000001, 0.000001));
  const ik0 = p.length(dl / isab);
  const ik1 = p.max(p.length(dl / (isab * isab)), 0.000001);
  const dEllLine = p.abs((ik0 * (ik0 - 1)) / ik1) - r1 * 0.5;
  // A segment with round ends.
  const pa = wp - A;
  const ba = B - A;
  const hseg = p.clamp(p.dot(pa, ba) / p.max(p.dot(ba, ba), 0.000001), 0, 1);
  const dSeg = p.length(pa - ba * hseg) - r1;
  // A triangle.
  const C = p.vec2(g1.y, g1.z);
  const e0 = B - A;
  const e1 = C - B;
  const e2 = A - C;
  const w0 = wp - A;
  const w1 = wp - B;
  const w2 = wp - C;
  const q0 = w0 - e0 * p.clamp(p.dot(w0, e0) / p.max(p.dot(e0, e0), 0.000001), 0, 1);
  const q1 = w1 - e1 * p.clamp(p.dot(w1, e1) / p.max(p.dot(e1, e1), 0.000001), 0, 1);
  const q2 = w2 - e2 * p.clamp(p.dot(w2, e2) / p.max(p.dot(e2, e2), 0.000001), 0, 1);
  const tsg = p.sign(e0.x * e2.y - e0.y * e2.x);
  const m0 = p.min(p.dot(q0, q0), p.min(p.dot(q1, q1), p.dot(q2, q2)));
  const sg0 = tsg * (w0.x * e0.y - w0.y * e0.x);
  const sg1 = tsg * (w1.x * e1.y - w1.y * e1.x);
  const sg2 = tsg * (w2.x * e2.y - w2.y * e2.x);
  const inside = p.step(0, p.min(sg0, p.min(sg1, sg2)));
  const dTri = p.sqrt(m0) * (1 - 2 * inside);
  const sel = (/** @type {number} */ i) => 1 - p.step(0.5, p.abs(k - i));
  const d =
    dRect * sel(0) + dEll * sel(1) + dSeg * sel(2) + dTri * sel(3) + dRectLine * sel(5) + dEllLine * sel(6);
  // Hard edges, as on a master; hairlines under about 2 pixels keep their antialiasing.
  const lineLike = sel(2) + sel(5) + sel(6);
  const thin = lineLike * (1 - p.step(2 * px, r1 * (1 + sel(2))));
  const hard = 1 - p.step(0, d - grow);
  const soft = p.clamp(0.5 - (d - grow) / px, 0, 1);
  // Type: a distance field from the atlas (below).
  const uvA = p.vec2(g2.x, g2.y);
  const uvB = p.vec2(g2.z, g2.w);
  const guv = p.mix(uvA, uvB, p.clamp((wp - A) / p.max(B, p.vec2(0.000001, 0.000001)), 0, 1));
  // A stamp's edge is the median of red, green and blue (an MTSDF's sharp corners; a gray stamp's
  // value), its alpha the distance for moving the edge (ADR-0018). Slot 5 is the alpha's reach,
  // negative for an MTSDF.
  const tx = p.getTexture(atlas, guv);
  // p5's getTexture divides colour by alpha when alpha is above 0 (it takes textures as
  // premultiplied); the atlas isn't, so multiply it back.
  const rgb = p.mix(tx.rgb, tx.rgb * tx.a, p.step(0.000001, tx.a));
  const med = p.max(p.min(rgb.r, rgb.g), p.min(p.max(rgb.r, rgb.g), rgb.b));
  const band = g1.z;
  // Slot 6 negative: a synthesized bold, moving the edge out by its size (drawing px).
  const bold = p.max(-band, 0);
  const moves = p.step(0.000001, p.abs(spread + grow) + p.abs(band));
  const gl0 = p.mix(med, tx.a, moves);
  const isMtsdf = 1 - p.step(0, g1.y);
  // Type stamps are distance fields (edge at 0.5; at the usual reach of ⅛ em, the distance changes by
  // 4 / (device px per em) per device px at every level): coverage is the distance across one device px. Type bigger than 24
  // device px per em is cut hard, as on a master; smaller keeps its antialiased edge. Ink spread
  // moves the edge out by its distance, and overlap and holdback (grow) move it out or in: each a
  // shift of the cut by the distance in the field's own units (0.5 over its reach, slot 5, in
  // atlas units), exact as far as the field reaches (text.js makes it reach past the move).
  const gfw = p.max(p.fwidth(gl0), 0.00001);
  const duv = p.abs(uvB - uvA) / p.max(B, p.vec2(0.000001, 0.000001));
  const reachUV = p.max(p.abs(g1.y), 0.0000001);
  // Field units per drawing px. Never past the field's reach: there the field is flat, and the whole
  // stamp would pass the cut. An outline (slot 6: half its width, drawing px) is the band within
  // that distance of the letters' edge, moved the same way.
  const perPx = p.sqrt(duv.x * duv.y) / (2 * reachUV);
  const shift = p.clamp((spread + grow + bold) * perPx, -0.49, 0.49);
  const bandReach = p.clamp((band + spread + grow) * perPx, -0.49, 0.49);
  const gl = p.mix(gl0 + shift, 0.5 + bandReach - p.abs(gl0 - 0.5), p.step(0.000001, band));
  const glyphCov = p.clamp((gl - 0.5) / gfw + 0.5, 0, 1);
  // An MTSDF is only for type at 128 device px per em and up: always cut hard.
  const glyphCut = p.mix(glyphCov, p.step(0.5, gl), p.max(p.step(gfw, 4 / 24), isMtsdf));
  let m = p.mix(hard, soft, thin);
  m = p.mix(m, glyphCut, sel(4)) * g1.w;

  // Fill: 1 linear or 2 radial gradient (the amount changes), 3+ a cut pattern (the coverage).
  const fs = s0.x;
  const sc = p.vec2(s2.x, s2.y);
  const sh = p.max(p.vec2(s2.z, s2.w), p.vec2(0.000001, 0.000001));
  const lq = (wp - sc) / sh;
  const gdir = p.vec2(p.cos(s0.w), p.sin(s0.w));
  const tLin = p.clamp((p.dot(lq, gdir) / (p.abs(gdir.x) + p.abs(gdir.y))) * 0.5 + 0.5, 0, 1);
  const tRad = p.clamp(p.length(lq), 0, 1);
  const isRad = 1 - p.step(0.5, p.abs(fs - 2));
  const isGrad = p.step(0.5, fs) * (1 - p.step(2.5, fs));
  const ramp = p.mix(1, p.mix(s0.y, s0.z, p.mix(tLin, tRad, isRad)), isGrad);

  let pat = 1;
  if (fs > 2.5) {
    pat = cutPattern(fs, wp - sc, s0, s1, sh, d, grow, px);
    m = m * p.mix(s0.z, s0.y, pat);
  }
  // A knockout (amount 0 on a drum the object doesn't ink) fades with the object's gradient: it
  // takes away as much as the object puts down.
  const ko = 1 - p.step(0.000001, amount);
  // Red: coverage. Green over blue: the pinned mark (blue 0, so the mark is green alone).
  // The stencil: cut or screened as the object says, else type and hairlines cut.
  const cutMark = p.mix(p.clamp(sel(4) + thin, 0, 1), sm.x, p.step(-0.5, sm.x));
  const ink = amount * ramp;
  const marksColor = p.vec4(cutMark, pin, 0.0, m);
  risoMarks = marksColor;
  p.finalColor.set(p.mix(p.vec4(ink, ink, ink, m * p.mix(1, ramp, ko)), marksColor, marksPass));
  p.finalColor.end();

  // Cut patterns, in the shape's own frame (they turn with it), wobbling a little as if cut by
  // hand. Codes follow PATTERNS in schema.js, from 3.
  function cutPattern(
    /** @type {any} */ code,
    /** @type {any} */ qq,
    /** @type {any} */ f0,
    /** @type {any} */ f1,
    /** @type {any} */ half,
    /** @type {any} */ dist,
    /** @type {any} */ gr,
    /** @type {any} */ pxs,
  ) {
    const sp = p.max(f1.x, 0.5);
    const wt = p.clamp(f1.y, 0.02, 0.98);
    const gp = gr / sp;
    const cg = 2 * gp; // a trap grows or shrinks each strand, not just the outline
    const dir = p.vec2(p.cos(f0.w), p.sin(f0.w));
    const nrm = p.vec2(0 - dir.y, dir.x);
    const qs = qq / sp;
    const wob = (vn(qs * 0.35) - 0.5) * 0.35;
    const vary = 0.7 + 0.6 * vn(qs * 0.18 + 7);
    const org = (p.vec2(f1.z, f1.w) * 2 - 1) * half;
    const dd = qq - org;
    const an = p.atan(dd.y, dd.x);
    const r = p.length(dd);
    const w2 = p.vec2(p.dot(qs, dir), p.dot(qs, nrm));
    const id = (/** @type {number} */ i) => 1 - p.step(0.5, p.abs(code - i));
    let out = 0;
    if (code < 3.5) {
      out = cut(p.dot(qs, nrm) + wob, wt * vary, cg);
    } else if (code < 4.5) {
      out = p.max(cut(p.dot(qs, nrm) + wob, wt * vary, cg), cut(p.dot(qs, dir) + wob, wt * (1.7 - vary), cg));
    } else if (code < 5.5) {
      out = cut((0 - dist) / sp + wob * 0.6, wt * vary, cg);
    } else if (code < 6.5) {
      const cc = p.floor(qs);
      const l = p.fract(qs) - 0.5 - (p.vec2(h21(cc), h21(cc + 17)) - 0.5) * 0.5;
      const rad = p.sqrt(wt / 3.14159) * (0.55 + 0.9 * h21(cc + 3));
      const e = p.length(l) - rad - gp;
      const aa = p.fwidth(e);
      out = 1 - p.smoothstep(0 - aa, aa, e);
    } else if (code < 7.5) {
      const along = p.dot(qs, dir);
      const across = p.dot(qs, nrm);
      const u = across + 2.2 * vn(p.vec2(along * 0.05, across * 0.22)) + 0.5 * vn(qs * 0.6);
      out = cut(u, wt * (0.35 + 1.1 * vn(p.vec2(along * 0.12, u * 0.9))), cg);
    } else if (code < 8.5) {
      const wc = w2 / 4;
      const cc = p.floor(wc);
      const f = p.fract(wc);
      const hz = 1 - p.step(1, p.mod(cc.x + cc.y, 2));
      const ln = p.mix(cut(w2.x + wob * 0.2, wt, cg), cut(w2.y + wob * 0.2, wt, cg), hz);
      const e = p.min(p.min(f.x, 1 - f.x), p.min(f.y, 1 - f.y));
      out = ln * p.smoothstep(0.05, 0.09, e);
    } else if (code < 9.5) {
      out = cut(fbm(qq / (sp * 14)) * 7, wt * 0.7, cg);
    } else if (code < 10.5) {
      const e = dd * p.vec2(0.8, 1);
      out = cut(p.length(e) / sp + 1.2 * vn(e / (sp * 6)) + 0.4 * vn(e / (sp * 2)), wt * vary, cg);
    } else if (code < 11.5) {
      const rowH = 2.4;
      const bw = 5.5;
      const row = p.floor(w2.y / rowH);
      const fy = p.fract(w2.y / rowH);
      const fx = p.fract(w2.x / bw + 0.5 * p.mod(row, 2));
      const mm = p.min(p.min(fx, 1 - fx) * bw, p.min(fy, 1 - fy) * rowH) + (vn(qs * 0.7) - 0.5) * 0.25;
      const mor = (1 - wt) * 0.6 + 0.08 - gp;
      const aa = p.fwidth(mm);
      out = p.smoothstep(mor - aa, mor + aa, mm);
    } else if (code < 12.5) {
      const u = (r / sp) * 0.8 + 1.5 * vn(p.vec2(an * 2, r / (sp * 20)));
      const ring = cut(u, wt * (0.5 + 0.8 * vn(p.vec2(u * 0.7, an))), cg);
      const ck = p.abs(p.fract((an / 6.2832) * 5 + 0.3 * vn(p.vec2(r / (sp * 6), 1))) - 0.5);
      out = ring * p.mix(1, p.smoothstep(0.006, 0.014, ck), p.step(sp * 6, r));
    } else if (code < 13.5) {
      out = cut((an / 6.2832) * p.max(8, p.floor((p.length(half) * 2) / sp)) + wob * 0.15, wt, cg);
    } else if (code < 14.5) {
      out = cut(r / sp + wob * 0.4, wt * vary, cg);
    } else if (code < 15.5) {
      out = cut(r / sp - an / 6.2832 + wob * 0.3, wt, cg);
    } else {
      out = cut(w2.y + 0.7 * p.sin(w2.x * 0.45) + wob * 0.25, wt * vary, cg);
    }
    // Finer than a few pixels, a pattern averages to its tone and the drum's screen takes over.
    const pxsp = sp / pxs;
    const avg = p.mix(p.mix(p.mix(wt, wt * (2 - wt), id(4)), p.min(1, wt), id(6)), 0.85, id(11));
    return p.mix(avg, out, p.smoothstep(3, 5, pxsp));
  }

  // A cut line: ink where u is within half the weight of a whole number, with a hard edge.
  function cut(/** @type {any} */ u, /** @type {any} */ wt, /** @type {any} */ cg) {
    const ww = p.clamp(wt + cg, 0, 1);
    const f = p.abs(p.fract(u) - 0.5);
    const aa = 0.5 * p.fwidth(u);
    return 1 - p.smoothstep(0.5 - ww * 0.5 - aa, 0.5 - ww * 0.5 + aa, 0.5 - f);
  }
  // One packed number: sign, 6-bit exponent (0: zero), 17-bit mantissa.
  function dec(/** @type {any} */ c) {
    const b = p.floor(c.xyz * 255 + 0.5);
    const sgn = p.step(127.5, b.x);
    const r = b.x - 128 * sgn;
    const E = p.floor(r / 2);
    const m = (r - 2 * E) * 65536 + b.y * 256 + b.z;
    return (1 + m / 131072) * p.pow(2, E - 32) * (1 - 2 * sgn) * p.step(0.5, E);
  }
  function h21(/** @type {any} */ pp) {
    let h = p.fract(pp * p.vec2(123.34, 456.21));
    h = h + p.dot(h, h + 45.32);
    return p.fract(h.x * h.y);
  }
  function vn(/** @type {any} */ pp) {
    const i = p.floor(pp);
    let f = p.fract(pp);
    f = f * f * (3 - 2 * f);
    const a0 = h21(i);
    const a1 = h21(i + p.vec2(1, 0));
    const a2 = h21(i + p.vec2(0, 1));
    const a3 = h21(i + p.vec2(1, 1));
    return p.mix(p.mix(a0, a1, f.x), p.mix(a2, a3, f.x), f.y);
  }
  function fbm(/** @type {any} */ pp) {
    return 0.5 * vn(pp) + 0.3 * vn(pp * 2.03 + 5.1) + 0.2 * vn(pp * 4.1 + 9.7);
  }
}
