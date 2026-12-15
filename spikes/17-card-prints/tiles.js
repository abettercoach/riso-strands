// Spike 17, second part: the board with its memory bounded.
//
// As bench.js, but separations are:
//   - tiles of T × T device px at the artwork's level, made only where on screen; tiles a block of
//     the drums can hold are made with one library draw (and one for coverage);
//   - two textures a tile (8 bytes a pixel): slots 0–3; slot 4, the cut mark, coverage in alpha;
//   - keyed by the artwork's content (the app rebuilds equal artworks as new objects);
//   - kept within a byte budget, least recently used out;
//   - boxed tight to what an artwork draws (a big root frame, as the app's screen overlays use,
//     counts only its contents).

const T = 512;
const ROWS = 32;

const VERT = `#version 300 es
precision highp float;
in vec3 aPosition;
in vec2 aTexCoord;
uniform vec2 uScreen; uniform vec2 uCenter; uniform vec2 uSize; uniform float uAngle;
out vec2 vUv;
void main() {
  vec2 corner = vec2(float(gl_VertexID % 2), float(gl_VertexID / 2));
  vUv = corner;
  vec2 q = (corner - 0.5) * uSize + aPosition.xy * 0.0 + aTexCoord * 0.0;
  float c = cos(uAngle), s = sin(uAngle);
  vec2 p = uCenter + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  vec2 clip = p / uScreen * 2.0 - 1.0;
  gl_Position = vec4(clip.x, clip.y, 0.0, 1.0);
}`;
const COPY_A = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D d0; uniform sampler2D d1; uniform sampler2D d2; uniform sampler2D d3;
uniform vec4 uRegion;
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
  float cut = max(max(max(texture(m0, uv).r, texture(m1, uv).r), max(texture(m2, uv).r, texture(m3, uv).r)), texture(m4, uv).r);
  outColor = vec4(texture(d4, uv).r, cut, 0.0, 0.0);
}`;
// Coverage into alpha only (the copy runs with the colour mask on alpha).
const COPY_C = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D d0;
uniform vec4 uRegion;
out vec4 outColor;
void main() { vec2 uv = mix(uRegion.xy, uRegion.zw, vUv); outColor = vec4(0.0, 0.0, 0.0, texture(d0, uv).r); }`;
const COMP = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D sepA; uniform sampler2D sepB;
uniform vec2 uTexel; uniform vec2 uShift[5]; uniform float uPart; uniform float uRow;
out vec4 outColor;
void main() {
  if (texture(sepB, vUv).a < 0.5) discard;
  if (uPart < 0.5) {
    outColor = vec4(texture(sepA, vUv + uShift[0] * uTexel).r, texture(sepA, vUv + uShift[1] * uTexel).g,
                    texture(sepA, vUv + uShift[2] * uTexel).b, texture(sepA, vUv + uShift[3] * uTexel).a);
  } else {
    outColor = vec4(texture(sepB, vUv + uShift[4] * uTexel).r, texture(sepB, vUv).g, (uRow + 0.5) / 255.0, 1.0);
  }
}`;

/** The print stand-in: as bench.js's. */
const PRINT = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D compA; uniform sampler2D compB;
uniform vec3 uInk[${ROWS * 5}]; uniform vec3 uScr[${ROWS * 5}]; uniform vec3 uPaper;
out vec4 outColor;
float bayer8(vec2 p) { ivec2 i = ivec2(mod(floor(p), 8.0)); int x = i.x, y = i.y, v = 0;
  for (int b = 0; b < 3; b++) { int xb = (x >> (2 - b)) & 1, yb = (y >> (2 - b)) & 1; v = (v << 2) | ((xb ^ yb) << 1) | yb; }
  return (float(v) + 0.5) / 64.0; }
float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
float screened(float g, vec3 scr, vec2 px, bool cut) {
  if (cut) return smoothstep(0.45, 0.55, g);
  int kind = int(scr.x + 0.5);
  if (kind == 0 || g <= 0.0) return g >= 1.0 ? 1.0 : (kind == 0 ? g : 0.0);
  float c = cos(scr.z), s = sin(scr.z);
  vec2 q = vec2(c * px.x + s * px.y, -s * px.x + c * px.y) / scr.y;
  float t;
  if (kind == 1) { vec2 f = fract(q) - 0.5; t = length(f) * 1.41421; }
  else if (kind == 2) { t = abs(fract(q.y) - 0.5) * 2.0; }
  else if (kind == 3) { vec2 f = abs(fract(q) - 0.5) * 2.0; t = max(f.x, f.y); }
  else if (kind == 4) { return step(bayer8(px / max(1.0, scr.y / 8.0)), g); }
  else { return step(hash(floor(px / 1.5)), g); }
  float d = g - t * t; float w = fwidth(d) * 0.7 + 1e-4;
  return clamp(d / w + 0.5, 0.0, 1.0);
}
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  vec4 a = texture(compA, uv), b = texture(compB, uv);
  int row = int(b.b * 255.0); bool cut = b.g > 0.5; vec2 px = gl_FragCoord.xy;
  float g[5] = float[5](a.r, a.g, a.b, a.a, b.r);
  vec3 col = uPaper;
  for (int k = 0; k < 5; k++) { int i = row * 5 + k; col *= mix(vec3(1.0), uInk[i], screened(g[k], uScr[i], px, cut)); }
  outColor = vec4(col, 1.0);
}`;

function hashOf(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + ":" + s.length;
}

/**
 * @param {any} p @param {any} press @param {any} art
 * @param {{rowOf: (aid: string) => number, rows: any[], paper: number[], budgetMB: number}} o
 */
export function createTileBoard(p, press, art, o) {
  const dpr = p.pixelDensity();
  const SW = p.width * dpr, SH = p.height * dpr;
  const dd = press.drumDensity();
  const DW = p.width * dd, DH = p.height * dd;
  const gl = p.drawingContext;
  const sh = (f) => p.createShader(VERT, f);
  const copyA = sh(COPY_A), copyB = sh(COPY_B), copyC = sh(COPY_C), comp = sh(COMP), print = sh(PRINT);
  const fb = (w, h) => { const f = p.createFramebuffer({ width: w, height: h, density: 1, antialias: false, depth: false, textureFiltering: p.LINEAR }); f.pixelDensity(1); f.resize(w, h); return f; };
  const compA = fb(SW, SH), compB = fb(SW, SH);
  /** @type {Map<string, {a: any, b: any, tw: number, th: number, last: number}>} */
  const tiles = new Map();
  const budget = o.budgetMB * 1024 * 1024;
  const stats = { tilesMade: 0, draws: 0, makeMs: 0, evicted: 0, bytes: 0, peakBytes: 0, frameBytesMax: 0, cardMs: 0, otherMs: 0, cardBytesMax: 0, otherBytesMax: 0 };
  const keyOf = new Map();
  let sepPl = null;
  let frameNo = 0;

  const quad = (shader, W, H, cx, cy, w, h, angle) => {
    shader.setUniform("uScreen", [W, H]); shader.setUniform("uCenter", [cx, cy]); shader.setUniform("uSize", [w, h]); shader.setUniform("uAngle", angle);
    p.plane(1, 1);
  };
  const rootOf = (a) => (a.items.length === 1 && a.items[0].type === "frame" ? a.items[0] : null);
  /** The artwork's box: a card's root frame; otherwise only what it draws (frames count by their contents). */
  function boxOf(artwork) {
    const root = rootOf(artwork);
    if (root && root.w * root.h < 600 * 600) return [(root.x ?? 0) - 6, (root.y ?? 0) - 6, (root.x ?? 0) + root.w + 6, (root.y ?? 0) + root.h + 6];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const walk = (items, ox, oy) => {
      for (const it of items) {
        if (it.points) for (let i = 0; i < it.points.length; i += 2) { x0 = Math.min(x0, ox + it.points[i]); x1 = Math.max(x1, ox + it.points[i]); y0 = Math.min(y0, oy + it.points[i + 1]); y1 = Math.max(y1, oy + it.points[i + 1]); }
        if (it.w !== undefined && it.type !== "frame") { x0 = Math.min(x0, ox + (it.x ?? 0)); y0 = Math.min(y0, oy + (it.y ?? 0)); x1 = Math.max(x1, ox + (it.x ?? 0) + it.w); y1 = Math.max(y1, oy + (it.y ?? 0) + it.h * (it.type === "text" ? 2 : 1)); }
        if (it.items) walk(it.items, ox + (it.type === "frame" ? it.x ?? 0 : 0), oy + (it.type === "frame" ? it.y ?? 0 : 0));
      }
    };
    walk(artwork.items, 0, 0);
    if (!isFinite(x0)) return [0, 0, 1, 1];
    return [x0 - 12, y0 - 12, x1 + 12, y1 + 12];
  }
  function coverageOf(artwork) {
    const walk = (items) => items.map((it) => {
      const c = { ...it };
      if (c.items) c.items = walk(c.items);
      if (c.type !== "group" && c.type !== "frame") { delete c.swatch; delete c.pattern; delete c.mode; delete c.knockout; delete c.overlap; delete c.holdback; c.inks = { 0: 1 }; if (c.outline) c.outline = { ...c.outline, swatch: "cov" }; }
      if (c.type === "frame" && c.border) c.border = { ...c.border, swatch: "cov" };
      return c;
    });
    return { ...artwork, swatches: { ...(artwork.swatches || {}), cov: { inks: { 0: 1 } } }, items: walk(artwork.items) };
  }

  /** One placement's tiles on screen: level, box, and per tile its index, size and screen quad. */
  const levelOf = (scale) => 2 ** ((o.nearest ? Math.round(Math.log2(scale * dpr) * 2) : Math.ceil(Math.log2(scale * dpr) * 2 - 1e-9)) / 2);
  function layout(artwork, [, x, y, scale, rotate], forcedL) {
    const bx = boxOf(artwork);
    const L = forcedL ?? levelOf(scale);
    const W = Math.max(1, Math.ceil((bx[2] - bx[0]) * L)), H = Math.max(1, Math.ceil((bx[3] - bx[1]) * L));
    const root = rootOf(artwork);
    const cx = root ? (root.x ?? 0) + root.w / 2 : 0, cy = root ? (root.y ?? 0) + root.h / 2 : 0;
    const a = ((rotate || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    // Artwork units to screen device px.
    const toScreen = (u, v) => [(x + scale * (cx + ca * (u - cx) - sa * (v - cy))) * dpr, (y + scale * (cy + sa * (u - cx) + ca * (v - cy))) * dpr];
    const out = [];
    for (let j = 0; j * T < H; j++)
      for (let i = 0; i * T < W; i++) {
        const tw = Math.min(T, W - i * T), th = Math.min(T, H - j * T);
        const u0 = bx[0] + (i * T) / L, v0 = bx[1] + (j * T) / L, u1 = u0 + tw / L, v1 = v0 + th / L;
        const cs = [toScreen(u0, v0), toScreen(u1, v0), toScreen(u1, v1), toScreen(u0, v1)];
        const xs = cs.map((c) => c[0]), ys = cs.map((c) => c[1]);
        if (Math.max(...xs) < 0 || Math.min(...xs) > SW || Math.max(...ys) < 0 || Math.min(...ys) > SH) continue;
        const [sx, sy] = toScreen((u0 + u1) / 2, (v0 + v1) / 2);
        out.push({ i, j, tw, th, sx, sy, w: (tw / L) * scale * dpr, h: (th / L) * scale * dpr, a, cs });
      }
    return { L, bx, tiles: out };
  }

  /** Makes the missing tiles of one artwork at level L: blocks of tiles the drums hold, one draw each (and one for coverage). */
  function make(artwork, key, L, bx, frameOpt, missing) {
    const perX = Math.max(1, Math.floor((DW - 2) / T)), perY = Math.max(1, Math.floor((DH - 2) / T));
    const todo = new Set(missing.map((t) => `${t.i},${t.j}`));
    const s = L / dd;
    const cover = coverageOf(artwork);
    while (todo.size) {
      const [i0, j0] = [...todo][0].split(",").map(Number);
      const block = missing.filter((t) => todo.has(`${t.i},${t.j}`) && t.i >= i0 && t.i < i0 + perX && t.j >= j0 && t.j < j0 + perY);
      const opts = { x: (-bx[0] * L - i0 * T + 1) / dd, y: (-bx[1] * L - j0 * T + 1) / dd, scale: s, rotate: 0, pinned: true, frame: !!frameOpt };
      const t0 = performance.now();
      let made = null;
      for (const pass of ["ink", "cover"]) {
        if (!sepPl) sepPl = art.place(pass === "ink" ? artwork : cover, opts);
        else { sepPl.set(pass === "ink" ? artwork : cover); sepPl.move(opts); }
        art.draw();
        if (!made) made = block.map((t) => ({ t, a: fb(t.tw, t.th), b: fb(t.tw, t.th) }));
        stats.draws++;
        if (globalThis.__log) { const f = press.drums[pass === "ink" ? 1 : 0].framebuffer; f.loadPixels(); let n = 0; for (let q = 0; q < f.pixels.length; q += 4) if (f.pixels[q] > 20) n++;
          console.log("DRAW", pass, "block", i0, j0, "opts", opts.x.toFixed(1), opts.y.toFixed(1), "drum ink px", n, "placed", art.placed.length, JSON.stringify(sepPl && { x: sepPl.x, y: sepPl.y, s: sepPl.scale })); }
        p.push(); p.blendMode(p.REPLACE); p.noStroke();
        for (const m of made) {
          const px0 = 1 + (m.t.i - i0) * T, py0 = 1 + (m.t.j - j0) * T;
          // The drums' top rows are at v = 0 here (sampled as p5 framebuffers).
          const region = [px0 / DW, py0 / DH, (px0 + m.t.tw) / DW, (py0 + m.t.th) / DH];
          if (globalThis.__log && pass === "ink") console.log("TILE", m.t.i, m.t.j, "block", i0, j0, "L", L.toFixed(2), "opts", opts.x.toFixed(1), opts.y.toFixed(1), "px", px0, py0, m.t.tw, m.t.th);
          if (pass === "ink") {
            m.a.begin(); p.clear(); p.shader(copyA);
            for (let k = 0; k < 4; k++) copyA.setUniform(`d${k}`, press.drums[k].framebuffer);
            copyA.setUniform("uRegion", region); quad(copyA, m.t.tw, m.t.th, m.t.tw / 2, m.t.th / 2, m.t.tw, m.t.th, 0); m.a.end();
            m.b.begin(); p.clear(); p.shader(copyB);
            copyB.setUniform("d4", press.drums[4].framebuffer);
            for (let k = 0; k < 5; k++) copyB.setUniform(`m${k}`, press.drums[k].marks);
            copyB.setUniform("uRegion", region); quad(copyB, m.t.tw, m.t.th, m.t.tw / 2, m.t.th / 2, m.t.tw, m.t.th, 0); m.b.end();
          } else {
            m.b.begin(); p.shader(copyC); gl.colorMask(false, false, false, true);
            copyC.setUniform("d0", press.drums[0].framebuffer);
            copyC.setUniform("uRegion", region); quad(copyC, m.t.tw, m.t.th, m.t.tw / 2, m.t.th / 2, m.t.tw, m.t.th, 0);
            gl.colorMask(true, true, true, true); m.b.end();
          }
        }
        p.pop();
        if (globalThis.__log) for (const m of made) { const f = pass === "ink" ? m.a : m.b, ch = pass === "ink" ? 1 : 3; f.loadPixels(); let n = 0; for (let q = 0; q < f.pixels.length; q += 4) if (f.pixels[q + ch] > 20) n++; console.log("COPIED", pass, m.t.i, m.t.j, n); }
      }
      for (const m of made) {
        tiles.set(`${key}|${L}|${m.t.i},${m.t.j}`, { a: m.a, b: m.b, tw: m.t.tw, th: m.t.th, last: frameNo });
        stats.bytes += m.t.tw * m.t.th * 8; stats.tilesMade++;
        todo.delete(`${m.t.i},${m.t.j}`);
      }
      stats.makeMs += performance.now() - t0;
      const rt = rootOf(artwork); stats[rt && rt.w * rt.h < 600 * 600 ? "cardMs" : "otherMs"] += performance.now() - t0;
    }
    stats.peakBytes = Math.max(stats.peakBytes, stats.bytes);
  }

  function evict() {
    if (stats.bytes <= budget) return;
    const old = [...tiles.entries()].filter(([, t]) => t.last < frameNo).sort((x, y) => x[1].last - y[1].last);
    for (const [k, t] of old) {
      if (stats.bytes <= budget) break;
      t.a.remove(); t.b.remove(); tiles.delete(k);
      stats.bytes -= t.tw * t.th * 8; stats.evicted++;
    }
  }

  /** Levels made so far, per content key. */
  const levels = new Map();
  /** The screen quad of a card's paper (its root frame), for hiding what's under it. */
  function paperOf(artwork, pl) {
    const root = rootOf(artwork);
    if (!root || root.w * root.h >= 600 * 600) return null;
    const [, x, y, scale, rotate] = pl;
    const cx = (root.x ?? 0) + root.w / 2, cy = (root.y ?? 0) + root.h / 2, a = ((rotate || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    const at = (u, v) => [(x + scale * (cx + ca * (u - cx) - sa * (v - cy))) * dpr, (y + scale * (cy + sa * (u - cx) + ca * (v - cy))) * dpr];
    const r = Math.min(root.corner ?? 0, root.w / 2) + 2; // inside the rounded corners
    return [at(root.x + r, root.y + r), at(root.x + root.w - r, root.y + r), at(root.x + root.w - r, root.y + root.h - r), at(root.x + r, root.y + root.h - r)];
  }
  const inside = (q, [px, py]) => { for (let k = 0; k < 4; k++) { const [ax, ay] = q[k], [bx2, by2] = q[(k + 1) % 4]; if ((bx2 - ax) * (py - ay) - (by2 - ay) * (px - ax) < 0) return false; } return true; };

  function frame(placed, artworks) {
    frameNo++;
    const t0 = performance.now();
    const papers = placed.map((pl) => (o.occlude ? paperOf(artworks[pl[0]], pl) : null));
    const plan = placed.map((pl, n) => {
      const aid = pl[0], artwork = artworks[aid];
      let key = keyOf.get(aid);
      if (!key) {
        // With o.amountsAsData, ink amounts don't make new tiles: they'd be a per-placement value in
        // the table (a fade), as ink sets are. Tiles keep the amounts they were made with here.
        const json = o.amountsAsData ? JSON.stringify(artwork, (k, v) => (k === "inks" && v && typeof v === "object" ? Object.fromEntries(Object.keys(v).map((n2) => [n2, typeof v[n2] === "number" ? (v[n2] > 0 ? 1 : 0) : "g"])) : v)) : JSON.stringify(artwork);
        key = hashOf(json) + (pl[6] ? "|f" : ""); keyOf.set(aid, key);
      }
      // Tiles hidden under a later card's paper aren't needed.
      const visible = (lay) => { lay.tiles = lay.tiles.filter((t) => !papers.some((q, m) => m > n && q && t.cs.every((c) => inside(q, c)))); return lay; };
      let lay = visible(layout(artwork, pl));
      const has = (ly) => ly.tiles.every((t) => tiles.has(`${key}|${ly.L}|${t.i},${t.j}`));
      if (!has(lay)) {
        // Over this frame's budget, a level already made stands in (scaled), refined next frames.
        const over = o.makeBudgetMs !== undefined && performance.now() - t0 > o.makeBudgetMs;
        let stand = null;
        if (over) for (const L2 of [...(levels.get(key) ?? [])].sort((p2, q2) => Math.abs(Math.log2(p2 / lay.L)) - Math.abs(Math.log2(q2 / lay.L)))) {
          const ly = visible(layout(artwork, pl, L2));
          if (has(ly)) { stand = ly; break; }
        }
        if (stand) { lay = stand; stats.standIns = (stats.standIns ?? 0) + 1; }
        else {
          make(artwork, key, lay.L, lay.bx, pl[6], lay.tiles.filter((t) => !tiles.has(`${key}|${lay.L}|${t.i},${t.j}`)));
          (levels.get(key) ?? levels.set(key, new Set()).get(key)).add(lay.L);
        }
      }
      let bytes = 0;
      for (const t of lay.tiles) { const e = tiles.get(`${key}|${lay.L}|${t.i},${t.j}`); e.last = frameNo; t.e = e; bytes += t.tw * t.th * 8; }
      return { aid, lay, bytes };
    });
    stats.frameBytesMax = Math.max(stats.frameBytesMax, plan.reduce((s, x) => s + x.bytes, 0));
    const isCard = (x) => { const rt = rootOf(artworks[x.aid]); return rt && rt.w * rt.h < 600 * 600; };
    stats.cardBytesMax = Math.max(stats.cardBytesMax, plan.filter(isCard).reduce((s, x) => s + x.bytes, 0));
    stats.otherBytesMax = Math.max(stats.otherBytesMax, plan.filter((x) => !isCard(x)).reduce((s, x) => s + x.bytes, 0));
    p.push(); p.blendMode(p.REPLACE); p.noStroke();
    for (const part of [0, 1]) {
      const target = part ? compB : compA;
      target.begin(); p.clear(); p.shader(comp);
      for (const { aid, lay } of plan) {
        const row = o.rowOf(aid);
        for (const t of lay.tiles) {
          comp.setUniform("sepA", t.e.a); comp.setUniform("sepB", t.e.b);
          comp.setUniform("uTexel", [1 / t.tw, 1 / t.th]);
          comp.setUniform("uShift", o.rows[row].shift.flat());
          comp.setUniform("uPart", part); comp.setUniform("uRow", row);
          quad(comp, SW, SH, t.sx, t.sy, t.w, t.h, t.a);
        }
      }
      target.end();
    }
    p.shader(print);
    print.setUniform("compA", compA); print.setUniform("compB", compB);
    print.setUniform("uInk", o.rows.flatMap((r) => r.inks.flat()));
    print.setUniform("uScr", o.rows.flatMap((r) => r.screens.flat()));
    print.setUniform("uPaper", o.paper);
    quad(print, SW, SH, SW / 2, SH / 2, SW, SH, 0);
    p.pop();
    evict();
  }

  return { frame, stats, tiles };
}
