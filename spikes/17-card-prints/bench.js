// Spike 17, in the page: cards printed as separate prints on one board.
//
// Three layers, against today's single press:
//   1. Separations, per artwork and size, cached: the library's own artwork drawing makes one
//      artwork's drums (at its size on screen, unturned), copied into two textures: slots 0–3 in
//      RGBA, and slot 4, the cut mark and the artwork's coverage in the second.
//   2. The board, every frame: each placement is one quad sampling its separation (turned, scaled,
//      each slot shifted by that card's own misregistration), into screen-size slot textures, with
//      the card's row in a table of ink sets and screens.
//   3. The print, one full-screen pass: per pixel, the row's inks and screens (screen kind chosen by
//      branching), the cut mark, and an approximate colour (ink colours multiplied, not the
//      library's measured model).
// Loaded by measure.mjs on a page with p5, riso-strands and the artwork build.

const ROWS = 32;
const SLOTS = 5;

const VERT = `#version 300 es
precision highp float;
in vec3 aPosition;
in vec2 aTexCoord;
uniform vec2 uScreen;      // target size, px
uniform vec2 uCenter;      // quad center, px (y down)
uniform vec2 uSize;        // quad size, px
uniform float uAngle;      // radians, clockwise on screen
uniform float uFlipY;
out vec2 vUv;
void main() {
  // The quad's corner from its vertex (p5's plane: four vertices, a 2 × 2 grid), not its texture
  // coordinates, whose range p5 may scale.
  vec2 corner = vec2(float(gl_VertexID % 2), float(gl_VertexID / 2));
  vUv = corner;
  vec2 q = (corner - 0.5) * uSize + aPosition.xy * 0.0 + aTexCoord * 0.0;
  float c = cos(uAngle), s = sin(uAngle);
  vec2 p = uCenter + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  vec2 clip = p / uScreen * 2.0 - 1.0;
  gl_Position = vec4(clip.x, mix(-clip.y, clip.y, uFlipY), 0.0, 1.0);
}`;

// Layer 1: a region of the drums (and their marks) into the separation's two textures.
const COPY_A = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D d0; uniform sampler2D d1; uniform sampler2D d2; uniform sampler2D d3;
uniform vec4 uRegion;      // u0, v0, u1, v1 in the drums
out vec4 outColor;
void main() {
  vec2 uv = mix(uRegion.xy, uRegion.zw, vUv);
  outColor = vec4(texture(d0, uv).r, texture(d1, uv).r, texture(d2, uv).r, texture(d3, uv).r);
}`;
const COPY_B = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D d4;
uniform sampler2D m0; uniform sampler2D m1; uniform sampler2D m2; uniform sampler2D m3; uniform sampler2D m4;
uniform vec4 uRegion;
out vec4 outColor;
void main() {
  vec2 uv = mix(uRegion.xy, uRegion.zw, vUv);
  vec4 a = texture(m0, uv), b = texture(m1, uv), c = texture(m2, uv), d = texture(m3, uv), e = texture(m4, uv);
  float cut = max(max(max(a.r, b.r), max(c.r, d.r)), e.r);
  outColor = vec4(texture(d4, uv).r, cut, 0.0, 1.0);
}`;

// Layer 2: one placement into the board's slot textures. Coverage decides where it covers.
// The artwork's coverage: drawn again with every object full on drum 0 (ink or paper alike).
const COPY_C = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D d0;
uniform vec4 uRegion;
out vec4 outColor;
void main() { vec2 uv = mix(uRegion.xy, uRegion.zw, vUv); float c = texture(d0, uv).r; outColor = vec4(c, c, c, 1.0); }`;

const COMP = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D sepA; uniform sampler2D sepB; uniform sampler2D sepC;
uniform vec2 uTexel;       // 1 / separation size
uniform vec2 uShift[5];    // each slot's misregistration, separation texels
uniform float uPart;       // 0: slots 0–3; 1: slot 4, cut, row
uniform float uRow;
out vec4 outColor;
void main() {
  float cov = texture(sepC, vUv).r;
  if (cov < 0.5) discard;
  if (uPart < 0.5) {
    outColor = vec4(texture(sepA, vUv + uShift[0] * uTexel).r, texture(sepA, vUv + uShift[1] * uTexel).g,
                    texture(sepA, vUv + uShift[2] * uTexel).b, texture(sepA, vUv + uShift[3] * uTexel).a);
  } else {
    vec4 b = texture(sepB, vUv + uShift[4] * uTexel);
    outColor = vec4(b.r, texture(sepB, vUv).g, (uRow + 0.5) / 255.0, 1.0);
  }
}`;

// Layer 3: the print.
const PRINT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D compA; uniform sampler2D compB;
uniform vec3 uInk[${ROWS * SLOTS}];     // ink colour per row and slot
uniform vec3 uScr[${ROWS * SLOTS}];     // screen kind, cell (px), angle (rad) per row and slot
uniform vec3 uPaper;
out vec4 outColor;
float bayer8(vec2 p) {
  ivec2 i = ivec2(mod(floor(p), 8.0));
  int x = i.x, y = i.y, v = 0;
  for (int b = 0; b < 3; b++) {
    int xb = (x >> (2 - b)) & 1, yb = (y >> (2 - b)) & 1;
    v = (v << 2) | ((xb ^ yb) << 1) | yb;
  }
  return (float(v) + 0.5) / 64.0;
}
float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
// Coverage of one slot's ink at this pixel, by its screen.
float screened(float g, vec3 scr, vec2 px, bool cut) {
  if (cut) return smoothstep(0.45, 0.55, g);
  int kind = int(scr.x + 0.5);
  if (kind == 0 || g <= 0.0) return g >= 1.0 ? 1.0 : (kind == 0 ? g : 0.0);
  float c = cos(scr.z), s = sin(scr.z);
  vec2 q = vec2(c * px.x + s * px.y, -s * px.x + c * px.y) / scr.y;
  float t;                                   // the screen's threshold here, 0–1
  if (kind == 1) { vec2 f = fract(q) - 0.5; t = length(f) * 1.41421; }                       // dot
  else if (kind == 2) { t = abs(fract(q.y) - 0.5) * 2.0; }                                    // line
  else if (kind == 3) { vec2 f = abs(fract(q) - 0.5) * 2.0; t = max(f.x, f.y); }              // square
  else if (kind == 4) { return step(bayer8(px / max(1.0, scr.y / 8.0)), g); }                 // bayer
  else { return step(hash(floor(px / 1.5)), g); }                                             // grain
  float d = g - t * t;                        // area-true enough for a spike
  float w = fwidth(d) * 0.7 + 1e-4;
  return clamp(d / w + 0.5, 0.0, 1.0);
}
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y); // the board's textures are stored bottom row first
  vec4 a = texture(compA, uv);
  vec4 b = texture(compB, uv);
  int row = int(b.b * 255.0);
  bool cut = b.g > 0.5;
  vec2 px = gl_FragCoord.xy;
  float g[5] = float[5](a.r, a.g, a.b, a.a, b.r);
  vec3 col = uPaper;
  for (int k = 0; k < 5; k++) {
    int i = row * 5 + k;
    float c = screened(g[k], uScr[i], px, cut);
    col *= mix(vec3(1.0), uInk[i], c);
  }
  outColor = vec4(col, 1.0);
}`;

/**
 * @param {any} p A p5 instance with a WEBGL canvas.
 * @param {any} press @param {any} art
 * @param {{rowOf: (aid: string) => number, rows: {inks: number[][], screens: number[][], shift: number[][]}[], paper: number[]}} o
 */
export function createBoard(p, press, art, o) {
  const dpr = p.pixelDensity();
  const SW = p.width * dpr, SH = p.height * dpr;
  const dd = press.drumDensity();
  const DW = p.width * dd, DH = p.height * dd;
  const sh = (f) => p.createShader(VERT, f);
  const copyA = sh(COPY_A), copyB = sh(COPY_B), copyC = sh(COPY_C), comp = sh(COMP), print = sh(PRINT);
  const fb = (w, h) => p.createFramebuffer({ width: w, height: h, density: 1, antialias: false, depth: false, textureFiltering: p.LINEAR });
  const compA = fb(p.width * dpr, p.height * dpr), compB = fb(p.width * dpr, p.height * dpr);
  compA.pixelDensity(1); compB.pixelDensity(1); compA.resize(SW, SH); compB.resize(SW, SH);
  /** @type {Map<string, {a: any, b: any, w: number, h: number, L: number, bx: number[]}>} */
  const cache = new Map();
  const stats = { made: 0, makeMs: 0, clamped: 0, bytes: 0, frameBytesMax: 0 };
  let sepPl = null;

  const quad = (shader, W, H, cx, cy, w, h, angle, flipY) => {
    shader.setUniform("uScreen", [W, H]);
    shader.setUniform("uCenter", [cx, cy]);
    shader.setUniform("uSize", [w, h]);
    shader.setUniform("uAngle", angle);
    shader.setUniform("uFlipY", flipY);
    p.plane(1, 1);
  };

  /** The artwork's box in its own units (root frame, else everything's boxes), with a margin. */
  function boxOf(artwork) {
    const root = artwork.items.length === 1 && artwork.items[0].type === "frame" ? artwork.items[0] : null;
    if (root) return [(root.x ?? 0) - 6, (root.y ?? 0) - 6, (root.x ?? 0) + root.w + 6, (root.y ?? 0) + root.h + 6];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const walk = (items, ox, oy) => {
      for (const it of items) {
        if (it.points) for (let i = 0; i < it.points.length; i += 2) { x0 = Math.min(x0, ox + it.points[i]); x1 = Math.max(x1, ox + it.points[i]); y0 = Math.min(y0, oy + it.points[i + 1]); y1 = Math.max(y1, oy + it.points[i + 1]); }
        if (it.w !== undefined) { x0 = Math.min(x0, ox + (it.x ?? 0)); y0 = Math.min(y0, oy + (it.y ?? 0)); x1 = Math.max(x1, ox + (it.x ?? 0) + it.w); y1 = Math.max(y1, oy + (it.y ?? 0) + it.h * (it.type === "text" ? 2 : 1)); }
        if (it.items) walk(it.items, ox + (it.type === "frame" ? it.x ?? 0 : 0), oy + (it.type === "frame" ? it.y ?? 0 : 0));
      }
    };
    walk(artwork.items, 0, 0);
    if (!isFinite(x0)) return [0, 0, 1, 1];
    return [x0 - 12, y0 - 12, x1 + 12, y1 + 12];
  }

  /** The artwork with everything it draws full on drum 0, in cover mode: where it covers what's under it. */
  function coverageOf(artwork) {
    const walk = (items) => items.map((it) => {
      const o = { ...it };
      if (o.items) o.items = walk(o.items);
      if (o.type !== "group" && o.type !== "frame") { delete o.swatch; delete o.pattern; delete o.mode; delete o.knockout; delete o.overlap; delete o.holdback; o.inks = { 0: 1 }; if (o.outline) o.outline = { ...o.outline, swatch: "cov" }; }
      if (o.type === "frame") { o.fill = undefined; if (o.border) o.border = { ...o.border, swatch: "cov" }; }
      return o;
    });
    return { ...artwork, swatches: { ...(artwork.swatches || {}), cov: { inks: { 0: 1 } } }, items: walk(artwork.items) };
  }

  /** Layer 1: the artwork's separation at L device px per unit (made once, kept). */
  function separation(aid, artwork, scale, frame) {
    const bx = boxOf(artwork);
    const bw = bx[2] - bx[0], bh = bx[3] - bx[1];
    // Half-octave levels at or above the size on screen, as type's stamps.
    let L = 2 ** (Math.ceil(Math.log2(scale * dpr) * 2 - 1e-9) / 2);
    const fit = Math.min((DW - 4) / bw, (DH - 4) / bh, 4096 / Math.max(bw, bh));
    const clamped = L > fit;
    if (clamped) L = fit;
    const key = `${aid}|${L.toFixed(3)}|${frame ? 1 : 0}`;
    const hit = cache.get(key);
    if (hit) return hit;
    if (clamped) stats.clamped++;
    const t0 = performance.now();
    const s = L / dd; // pinned px per unit in the drums
    const opts = { x: -bx[0] * s + 1, y: -bx[1] * s + 1, scale: s, rotate: 0, pinned: true, frame: !!frame };
    // set() replaces only the artwork; move() places it.
    if (!sepPl) sepPl = art.place(artwork, opts);
    else { sepPl.set(artwork); sepPl.move(opts); }
    art.draw();
    const w = Math.max(1, Math.ceil(bw * L)), h = Math.max(1, Math.ceil(bh * L));
    const A = fb(w, h), B = fb(w, h);
    A.pixelDensity(1); B.pixelDensity(1); A.resize(w, h); B.resize(w, h);
    // The drums' region: from (1, 1) px (pinned px × dd) to (1 + bw·s) px, y down in the drums.
    // Framebuffer textures start at the bottom: the drums' top rows are at v = 1.
    const u0 = (1 * dd) / DW, u1 = u0 + (bw * L) / DW;
    const vTop = 1 - (1 * dd) / DH, vBottom = vTop - (bh * L) / DH;
    const region = [u0, vBottom, u1, vTop];
    const drums = press.drums;
    p.push();
    p.blendMode(p.REPLACE);
    p.noStroke();
    A.begin(); p.clear(); p.shader(copyA);
    for (let i = 0; i < 4; i++) copyA.setUniform(`d${i}`, drums[i].framebuffer);
    copyA.setUniform("uRegion", region);
    quad(copyA, w, h, w / 2, h / 2, w, h, 0, 1);
    A.end();
    B.begin(); p.clear(); p.shader(copyB);
    copyB.setUniform("d4", drums[4].framebuffer);
    for (let i = 0; i < 5; i++) copyB.setUniform(`m${i}`, drums[i].marks);
    copyB.setUniform("uRegion", region);
    quad(copyB, w, h, w / 2, h / 2, w, h, 0, 1);
    B.end();
    p.pop();
    // Coverage: the same placement, everything full on drum 0.
    sepPl.set(coverageOf(artwork));
    art.draw();
    const C = fb(w, h);
    C.pixelDensity(1); C.resize(w, h);
    p.push();
    p.blendMode(p.REPLACE);
    p.noStroke();
    C.begin(); p.clear(); p.shader(copyC);
    copyC.setUniform("d0", press.drums[0].framebuffer);
    copyC.setUniform("uRegion", region);
    quad(copyC, w, h, w / 2, h / 2, w, h, 0, 1);
    C.end();
    p.pop();
    const sep = { a: A, b: B, c: C, w, h, L, bx };
    cache.set(key, sep);
    stats.made++;
    stats.bytes += w * h * 4 * 3;
    stats.makeMs += performance.now() - t0;
    return sep;
  }

  /** Layers 2 and 3: the board and its print. `placed`: the recording's [aid, x, y, scale, rotate, pinned, frame]. */
  function frame(placed, artworks) {
    const seps = placed.map(([aid, , , scale, , , fr]) => separation(aid, artworks[aid], scale, fr));
    stats.frameBytesMax = Math.max(stats.frameBytesMax, [...new Set(seps)].reduce((t, x) => t + x.w * x.h * 12, 0));
    p.push();
    p.blendMode(p.REPLACE);
    p.noStroke();
    for (const part of [0, 1]) {
      const target = part ? compB : compA;
      target.begin();
      p.clear();
      p.shader(comp);
      placed.forEach(([aid, x, y, scale, rotate], j) => {
        const sep = seps[j];
        const art0 = artworks[aid];
        const root = art0.items.length === 1 && art0.items[0].type === "frame" ? art0.items[0] : null;
        const cx = root ? (root.x ?? 0) + root.w / 2 : 0, cy = root ? (root.y ?? 0) + root.h / 2 : 0;
        // Screen px of the box's center: the placement turns about the root frame's center.
        const bcx = (sep.bx[0] + sep.bx[2]) / 2, bcy = (sep.bx[1] + sep.bx[3]) / 2;
        const a = ((rotate || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
        const dx = bcx - cx, dy = bcy - cy;
        const sx = (x + scale * (cx + ca * dx - sa * dy)) * dpr, sy = (y + scale * (cy + sa * dx + ca * dy)) * dpr;
        const w = (sep.bx[2] - sep.bx[0]) * scale * dpr, h = (sep.bx[3] - sep.bx[1]) * scale * dpr;
        const row = o.rowOf(aid);
        comp.setUniform("sepA", sep.a);
        comp.setUniform("sepB", sep.b);
        comp.setUniform("sepC", sep.c);
        comp.setUniform("uTexel", [1 / sep.w, 1 / sep.h]);
        comp.setUniform("uShift", o.rows[row].shift.flat());
        comp.setUniform("uPart", part);
        comp.setUniform("uRow", row);
        quad(comp, SW, SH, sx, sy, w, h, a, 1);
      });
      target.end();
    }
    p.shader(print);
    print.setUniform("compA", compA);
    print.setUniform("compB", compB);
    print.setUniform("uInk", o.rows.flatMap((r) => r.inks.flat()));
    print.setUniform("uScr", o.rows.flatMap((r) => r.screens.flat()));
    print.setUniform("uPaper", o.paper);
    quad(print, SW, SH, SW / 2, SH / 2, SW, SH, 0, 1);
    p.pop();
  }

  return { frame, stats, cache, separation, compA, compB };
}
