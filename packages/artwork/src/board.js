// The board (draft ADR "Artwork printed as separate runs on one board", step 1, #174).
//
// Instead of drawing every shape of every placement into every drum each frame, each placed
// artwork is drawn once into separations (tiles of T × T drum px at a level near its size on
// screen), kept, and every frame the board composites the visible tiles into the drums; the press
// then prints the drums as it always has.
//
//   frame:      O(D · k_vis · P) texture reads (k_vis: placements still visible over a pixel)
//   separation: one draw of one artwork, when its content or level is new
//
// A tile is two textures: A = slots 0–2 and coverage; B = slots 3–4, the cut mark, and each drum's
// state there (read unfiltered): left alone, covered, or covered and cut. A shape covers only the
// drums it inks or knocks out, so a placement over others leaves their other drums as they are.
// Separations are drawn into drums cleared to transparent, so the marks layer's alpha holds what
// the artwork covers (ink or paper): the coverage, max over the drums.

import { placementFrame } from "./hit.js";

const T = 512;
const INCHES = { px: 1 / 96, mm: 1 / 25.4, in: 1 };

const VERT = `#version 300 es
precision highp float;
in vec3 aPosition;
in vec2 aTexCoord;
uniform vec2 uScreen;                 // target size, px
uniform vec2 uP0; uniform vec2 uPx; uniform vec2 uPy;   // the quad: corner, and its two edges, px (y down)
out vec2 vUv;
void main() {
  // The corner from the vertex (p5's plane has four, a 2 × 2 grid), not its texture coordinates.
  vec2 corner = vec2(float(gl_VertexID % 2), float(gl_VertexID / 2));
  vUv = corner;
  vec2 p = uP0 + corner.x * uPx + corner.y * uPy + aPosition.xy * 0.0 + aTexCoord * 0.0;
  // y down in px to clip space as p5 stores its framebuffers (top rows first).
  gl_Position = vec4(p / uScreen * 2.0 - 1.0, 0.0, 1.0);
}`;

/** Drums → a tile: slots 0–2 and coverage. */
const COPY_A = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D d0; uniform sampler2D d1; uniform sampler2D d2;
uniform sampler2D m0; uniform sampler2D m1; uniform sampler2D m2; uniform sampler2D m3; uniform sampler2D m4;
uniform vec4 uRegion; uniform float uDrums;
out vec4 outColor;
float cover(vec2 uv) {
  float c = max(max(texture(m0, uv).a, uDrums > 1.5 ? texture(m1, uv).a : 0.0), uDrums > 2.5 ? texture(m2, uv).a : 0.0);
  return max(c, max(uDrums > 3.5 ? texture(m3, uv).a : 0.0, uDrums > 4.5 ? texture(m4, uv).a : 0.0));
}
void main() {
  vec2 uv = mix(uRegion.xy, uRegion.zw, vUv);
  outColor = vec4(texture(d0, uv).r, uDrums > 1.5 ? texture(d1, uv).r : 0.0, uDrums > 2.5 ? texture(d2, uv).r : 0.0, cover(uv));
}`;
/** Drums → a tile: slots 3–4, the cut mark, and each drum's state, 0 left alone, 1 covered, 2 covered and cut, in base 3. */
const COPY_B = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D d3; uniform sampler2D d4;
uniform sampler2D m0; uniform sampler2D m1; uniform sampler2D m2; uniform sampler2D m3; uniform sampler2D m4;
uniform vec4 uRegion; uniform float uDrums;
out vec4 outColor;
void main() {
  vec2 uv = mix(uRegion.xy, uRegion.zw, vUv);
  vec4 a = texture(m0, uv);
  vec4 b = uDrums > 1.5 ? texture(m1, uv) : vec4(0);
  vec4 c = uDrums > 2.5 ? texture(m2, uv) : vec4(0);
  vec4 d = uDrums > 3.5 ? texture(m3, uv) : vec4(0);
  vec4 e = uDrums > 4.5 ? texture(m4, uv) : vec4(0);
  float cut = max(max(max(a.r, b.r), max(c.r, d.r)), e.r);
  vec4 m[5] = vec4[5](a, b, c, d, e);
  float state = 0.0, place = 1.0;
  for (int k = 0; k < 5; k++) {
    state += place * (step(0.004, m[k].a) + step(0.004, m[k].r) * step(0.004, m[k].a));
    place *= 3.0;
  }
  outColor = vec4(uDrums > 3.5 ? texture(d3, uv).r : 0.0, uDrums > 4.5 ? texture(d4, uv).r : 0.0, cut, state / 255.0);
}`;
/**
 * A tile into one drum and its marks layer at once (two outputs, as #170 draws ink and marks),
 * premultiplied: the drum's value is already its ink times its coverage (drawn over nothing), so it
 * adds over what's under by (1 − c). `uMarks` 0: one output (the marks drawn in a second pass).
 */
const COMP = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D tA; uniform sampler2D tB;
uniform float uSlot; uniform float uPart; uniform float uPinned; uniform float uRunTint;
layout(location = 0) out vec4 outColor;
layout(location = 1) out vec4 outMarks;
void main() {
  vec4 a = texture(tA, vUv), b = texture(tB, vUv);
  // This drum's state here: the nearest texel's (filtering would mix them). Left alone, nothing
  // under it is covered; covered, by the placement's coverage.
  ivec2 sz = textureSize(tB, 0);
  int state = int(texelFetch(tB, clamp(ivec2(vUv * vec2(sz)), ivec2(0), sz - 1), 0).a * 255.0 + 0.5);
  int mineState = (state / int(pow(3.0, uSlot) + 0.5)) % 3;
  float c = a.a * float(mineState > 0);
  if (c <= 0.0) discard;
  float v = uSlot < 0.5 ? a.r : uSlot < 1.5 ? a.g : uSlot < 2.5 ? a.b : uSlot < 3.5 ? b.r : b.g;
  float mine = float(mineState == 2);
  vec4 marks = vec4(b.b * mine, uPinned * c, 0.0, c);
  // Tint: less ink, the coverage (paper) unchanged.
  v *= uRunTint;
  // The drum carries its marks too (cut in green, pinned in blue): a print of runs reads them there
  // and binds one marks layer instead of one a drum (GPUs have 16 texture units).
  outColor = uPart < 0.5 ? vec4(v, marks.r, marks.g, c) : marks;
  outMarks = marks;
}`;

/**
 * Each pixel's owner into the first drum's marks (blue, with alpha 1; no blending): the top placement where
 * it covers at least half the pixel, as a row of the runs table (0: on the press's sheet).
 */
const OWNER = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D tA; uniform sampler2D tB; uniform float uRow; uniform float uAll; uniform float uDrums;
out vec4 outColor;
void main() {
  if (texture(tA, vUv).a < 0.5) discard;
  // Not a run: it owns the pixel only where it covers every drum (its paper, a knockout), so an
  // overlay in some inks (a veil, a label, a card's ink edge) leaves the pixel to the card under it.
  if (uAll > 0.5) {
    ivec2 sz = textureSize(tB, 0);
    int state = int(texelFetch(tB, clamp(ivec2(vUv * vec2(sz)), ivec2(0), sz - 1), 0).a * 255.0 + 0.5);
    for (int k = 0; k < 5; k++) {
      if (float(k) >= uDrums) break;
      if (state % 3 == 0) discard;
      state /= 3;
    }
  }
  outColor = vec4(0.0, 0.0, uRow / 255.0, 1.0);
}`;
/** Rows the runs table holds (the owner mark is 8 bits, 0 for none); six texels a row. */
const ROWS = 255;

/** FNV-1a of a string, for keying content. @param {string} s */
function hashOf(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(36)}:${s.length}`;
}

/** @param {any} artwork */
const rootOf = (artwork) =>
  artwork.items.length === 1 && artwork.items[0].type === "frame" ? artwork.items[0] : null;

/**
 * The artwork's box in its own units, with room for what reaches past its shapes: a root frame's
 * own box; otherwise everything's boxes (a frame by its contents).
 * @param {any} artwork
 */
function boxOf(artwork) {
  const root = rootOf(artwork);
  if (root && root.clip !== false)
    return [(root.x ?? 0) - 8, (root.y ?? 0) - 8, (root.x ?? 0) + root.w + 8, (root.y ?? 0) + root.h + 8];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  /** @param {any[]} items @param {number} ox @param {number} oy */
  const walk = (items, ox, oy) => {
    for (const it of items) {
      if (it.points)
        for (let i = 0; i < it.points.length; i += 2) {
          x0 = Math.min(x0, ox + it.points[i]);
          x1 = Math.max(x1, ox + it.points[i]);
          y0 = Math.min(y0, oy + it.points[i + 1]);
          y1 = Math.max(y1, oy + it.points[i + 1]);
        }
      if (it.w !== undefined && it.type !== "frame") {
        // Turned objects reach out to their box's half diagonal around its center.
        const r = it.rotate ? Math.hypot(it.w, it.h) / 2 : 0;
        const cx = ox + (it.x ?? 0) + it.w / 2;
        const cy = oy + (it.y ?? 0) + it.h / 2;
        const hw = r || it.w / 2;
        const hh = r || (it.h * (it.type === "text" ? 2 : 1)) / 2;
        x0 = Math.min(x0, cx - hw);
        x1 = Math.max(x1, cx + hw);
        y0 = Math.min(y0, it.type === "text" ? oy + (it.y ?? 0) : cy - hh);
        y1 = Math.max(y1, it.type === "text" ? oy + (it.y ?? 0) + 2 * it.h : cy + hh);
      }
      if (it.type === "frame" && it.border) {
        x0 = Math.min(x0, ox + (it.x ?? 0));
        y0 = Math.min(y0, oy + (it.y ?? 0));
        x1 = Math.max(x1, ox + (it.x ?? 0) + it.w);
        y1 = Math.max(y1, oy + (it.y ?? 0) + it.h);
      }
      if (it.items)
        walk(
          it.items,
          ox + (it.type === "frame" ? (it.x ?? 0) : 0),
          oy + (it.type === "frame" ? (it.y ?? 0) : 0),
        );
    }
  };
  walk(artwork.items, 0, 0);
  if (!Number.isFinite(x0)) return [0, 0, 1, 1];
  return [x0 - 16, y0 - 16, x1 + 16, y1 + 16];
}

/**
 * Whether the artwork is a card: a root frame filled with paper (a rect covering the frame that
 * covers every drum: a knockout, or paper; no pattern, not added or inverted), so what's under it
 * doesn't show.
 * @param {any} artwork
 */
function opaque(artwork) {
  const root = rootOf(artwork);
  if (!root) return false;
  const inks = (/** @type {any} */ it) => it.inks ?? artwork.swatches?.[it.swatch ?? ""]?.inks ?? {};
  const paper = (/** @type {any} */ it) =>
    it.knockout || Object.values(inks(it)).every((v) => !(typeof v === "number" ? v > 0 : true));
  return (root.items ?? []).some(
    (/** @type {any} */ it) =>
      it.type === "rect" &&
      paper(it) &&
      !it.pattern &&
      !it.rotate &&
      !(it.mode === "add" || it.mode === "invert") &&
      (it.x ?? 0) <= 0.5 &&
      (it.y ?? 0) <= 0.5 &&
      (it.x ?? 0) + it.w >= root.w - 0.5 &&
      (it.y ?? 0) + it.h >= root.h - 0.5 &&
      !(it.stroke > 0),
  );
}

/**
 * @param {any} art The artwork's `Artwork` (render(), press, p, type).
 * @param {{budgetMB?: number, makeMs?: number, twoPasses?: boolean, exact?: boolean}} [options] `exact`
 *   (default true): a placement at rest is shown drawn exactly, not resampled.
 */
export function createBoard(art, options = {}) {
  const p = art.p;
  const press = art.press;
  const gl = /** @type {WebGL2RenderingContext} */ (p.drawingContext);
  const sh = (/** @type {string} */ f) => p.createShader(VERT, f);
  const copyA = sh(COPY_A);
  const copyB = sh(COPY_B);
  const comp = sh(COMP);
  const ownerSh = sh(OWNER);
  /** The runs table: two float texels a row. @type {any} */
  let table = null;
  const fb = (/** @type {number} */ w, /** @type {number} */ h) => {
    const f = p.createFramebuffer({
      width: w,
      height: h,
      density: 1,
      antialias: false,
      depth: false,
      textureFiltering: p.LINEAR,
    });
    f.pixelDensity(1);
    f.resize(w, h);
    return f;
  };
  /** @type {Map<string, {a: any, b: any, tw: number, th: number, last: number, soft: boolean}>} */
  const tiles = new Map();
  /** Levels made, per content key. @type {Map<string, Set<number>>} */
  const levels = new Map();
  /** @type {WeakMap<object, string>} */
  const keys = new WeakMap();
  const budget = (options.budgetMB ?? 256) * 1024 * 1024;
  const stats = { tiles: 0, bytes: 0, made: 0, makeMs: 0, evicted: 0, standIns: 0, hidden: 0, exact: 0 };
  let frameNo = 0;
  let fingerprint = "";

  /** Ink and marks textures known to make a complete framebuffer together (the check waits on the GPU). */
  const complete = new WeakMap();
  /** Begins the drum with its marks as a second attachment; false (and nothing begun) if it won't take it. @param {any} drum */
  function attach(drum) {
    const f = drum.framebuffer;
    const mk = drum.marks;
    if (
      options.twoPasses ||
      typeof gl.drawBuffers !== "function" ||
      mk.width !== f.width ||
      mk.height !== f.height ||
      mk.density !== f.density
    )
      return false;
    f.begin();
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, mk.colorTexture, 0);
    let good = complete.get(f.colorTexture) === mk.colorTexture;
    if (!good) {
      good = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      if (good) complete.set(f.colorTexture, mk.colorTexture);
    }
    if (!good) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
      f.end();
      return false;
    }
    return true;
  }
  function detach() {
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
  }

  /** @param {any} shader @param {number} W @param {number} H @param {number[]} p0 @param {number[]} px @param {number[]} py */
  const quad = (shader, W, H, p0, px, py) => {
    shader.setUniform("uScreen", [W, H]);
    shader.setUniform("uP0", p0);
    shader.setUniform("uPx", px);
    shader.setUniform("uPy", py);
    p.plane(1, 1);
  };

  /** What the separations depend on beyond the artwork: a change makes them all again. */
  const fingerprintNow = () =>
    JSON.stringify([
      press.drums.map((/** @type {any} */ d) => d.inkName ?? d.ink),
      art.darkest(),
      art.inkSpread,
      press.drumDensity(),
      press.units,
    ]);

  function clear() {
    for (const t of tiles.values()) {
      t.a.remove();
      t.b.remove();
    }
    tiles.clear();
    levels.clear();
    stats.bytes = 0;
  }

  /** @param {any} artwork */
  function keyOf(artwork) {
    let k = keys.get(artwork);
    if (!k) {
      k = hashOf(JSON.stringify(artwork));
      keys.set(artwork, k);
    }
    return k;
  }

  /**
   * One placement on screen: artwork units → drum px (y down), its size in drum px per unit, its
   * level, box and the tiles of that level on screen.
   * @param {any} pl @param {number} [forcedL]
   */
  function layout(pl, forcedL) {
    const dd = press.drumDensity();
    const DW = p.width * dd;
    const DH = p.height * dd;
    const f = placementFrame(pl, press.units);
    const v = press.view;
    const k = press.pxPerUnit() / press.density();
    const toDrum = (/** @type {number} */ u, /** @type {number} */ w) => {
      const [x, y] = f.out(u, w);
      return pl.pinned ? [x * dd, y * dd] : [(x - v.x) * k * v.zoom * dd, (y - v.y) * k * v.zoom * dd];
    };
    const perUnit = f.scale * (pl.pinned ? 1 : k * v.zoom) * dd;
    const L = forcedL ?? 2 ** (Math.round(Math.log2(Math.max(perUnit, 1e-6)) * 2) / 2);
    const bx = boxOf(pl.artwork);
    const W = Math.max(1, Math.ceil((bx[2] - bx[0]) * L));
    const H = Math.max(1, Math.ceil((bx[3] - bx[1]) * L));
    const out = [];
    for (let j = 0; j * T < H; j++)
      for (let i = 0; i * T < W; i++) {
        const tw = Math.min(T, W - i * T);
        const th = Math.min(T, H - j * T);
        const u0 = bx[0] + (i * T) / L;
        const v0 = bx[1] + (j * T) / L;
        const u1 = u0 + tw / L;
        const v1 = v0 + th / L;
        const cs = [toDrum(u0, v0), toDrum(u1, v0), toDrum(u1, v1), toDrum(u0, v1)];
        const xs = cs.map((c) => c[0]);
        const ys = cs.map((c) => c[1]);
        if (Math.max(...xs) < 0 || Math.min(...xs) > DW || Math.max(...ys) < 0 || Math.min(...ys) > DH)
          continue;
        out.push({ i, j, tw, th, cs, e: /** @type {any} */ (null) });
      }
    return { L, bx, tiles: out, toDrum, DW, DH };
  }

  /**
   * The placement drawn exactly as it is (its scale, turn and position to the fraction of a pixel),
   * in tiles square to the drums from a whole pixel: composited without resampling, as drawing
   * every shape would draw it. Its key holds what decides the pixels: the turn and size, and where
   * the artwork falls within a pixel.
   * @param {any} pl @param {ReturnType<typeof layout>} lay0
   */
  function exactLayout(pl, lay0) {
    const { toDrum, bx, DW, DH } = lay0;
    const cs0 = [toDrum(bx[0], bx[1]), toDrum(bx[2], bx[1]), toDrum(bx[2], bx[3]), toDrum(bx[0], bx[3])];
    const x0 = Math.floor(Math.min(...cs0.map((c) => c[0])));
    const y0 = Math.floor(Math.min(...cs0.map((c) => c[1])));
    const W = Math.ceil(Math.max(...cs0.map((c) => c[0]))) - x0;
    const H = Math.ceil(Math.max(...cs0.map((c) => c[1]))) - y0;
    const o = toDrum(0, 0);
    const e = toDrum(1, 0);
    const r4 = (/** @type {number} */ v) => Math.round(v * 1e4) / 1e4;
    const L = `X${JSON.stringify([o[0] - x0, o[1] - y0, e[0] - o[0], e[1] - o[1]].map(r4))}`;
    const out = [];
    for (let j = 0; j * T < H; j++)
      for (let i = 0; i * T < W; i++) {
        const tw = Math.min(T, W - i * T);
        const th = Math.min(T, H - j * T);
        const ax = x0 + i * T;
        const ay = y0 + j * T;
        if (ax + tw < 0 || ax > DW || ay + th < 0 || ay > DH) continue;
        const cs = [
          [ax, ay],
          [ax + tw, ay],
          [ax + tw, ay + th],
          [ax, ay + th],
        ];
        out.push({ i, j, tw, th, cs, e: /** @type {any} */ (null) });
      }
    /** The scratch placement for the block at tile (i0, j0): that corner at drum px (1, 1). */
    const scratchAt = (/** @type {number} */ i0, /** @type {number} */ j0) => {
      const dd = press.drumDensity();
      const units = INCHES[/** @type {keyof typeof INCHES} */ (pl.artwork.units ?? "px")] / INCHES.px;
      const probe = {
        artwork: pl.artwork,
        x: 0,
        y: 0,
        scale: Math.hypot(e[0] - o[0], e[1] - o[1]) / dd / units,
        rotate: pl.rotate ?? 0,
        pinned: true,
        frame: pl.frame,
      };
      const po = placementFrame(/** @type {any} */ (probe), press.units).out(0, 0);
      return {
        ...probe,
        x: (o[0] - (x0 + i0 * T) + 1) / dd - po[0],
        y: (o[1] - (y0 + j0 * T) + 1) / dd - po[1],
      };
    };
    return { L, bx, tiles: out, toDrum, DW, DH, scratchAt };
  }

  /** The drums an artwork prints with, a bit each (cached). @type {WeakMap<object, number>} */
  const masks = new WeakMap();
  /** @param {any} artwork */
  function inkMaskOf(artwork) {
    const known = masks.get(artwork);
    if (known !== undefined) return known;
    let m = 0;
    const drumOf = (/** @type {string} */ k) =>
      /^\d+$/.test(k) ? Number(k) : press.drums.findIndex((/** @type {any} */ d) => d.inkName === k);
    const add = (/** @type {any} */ inks) => {
      for (const [k, v] of Object.entries(inks ?? {})) {
        const d = drumOf(k);
        if (d >= 0 && (typeof v !== "number" || v > 0)) m |= 1 << d;
      }
    };
    /** @param {any[]} items */
    const walk = (items) => {
      for (const it of items ?? []) {
        add(it.inks ?? artwork.swatches?.[it.swatch ?? ""]?.inks);
        if (it.border) add(artwork.swatches?.[it.border.swatch ?? ""]?.inks);
        if (it.items) walk(it.items);
      }
    };
    walk(artwork.items);
    masks.set(artwork, m);
    return m;
  }

  /** How long each placement has stood still (draws), by what places it. @type {WeakMap<object, {sig: string, n: number}>} */
  const still = new WeakMap();

  /** A card's paper on screen (its root frame, inset past rounded corners), or null. @param {any} pl */
  function paperOf(pl) {
    if (!opaque(pl.artwork)) return null;
    const root = rootOf(pl.artwork);
    const { toDrum } = layout(pl, 1);
    const r = Math.min(root.corner ?? 0, root.w / 2, root.h / 2) + 2;
    const x0 = (root.x ?? 0) + r;
    const y0 = (root.y ?? 0) + r;
    const x1 = (root.x ?? 0) + root.w - r;
    const y1 = (root.y ?? 0) + root.h - r;
    return [toDrum(x0, y0), toDrum(x1, y0), toDrum(x1, y1), toDrum(x0, y1)];
  }
  /** @param {number[][]} q @param {number[]} pt */
  const inside = (q, [px, py]) => {
    for (let n = 0; n < 4; n++) {
      const [ax, ay] = q[n];
      const [bx, by] = q[(n + 1) % 4];
      if ((bx - ax) * (py - ay) - (by - ay) * (px - ax) < 0) return false;
    }
    return true;
  };

  /**
   * Makes tiles of one placement's artwork at level L: blocks of tiles the drums hold, one draw each.
   * @param {any} pl @param {string} key @param {number | string} L @param {number[]} bx @param {any[]} missing
   * @param {((i0: number, j0: number) => any) | undefined} [scratchAt] The scratch placement for a block (default:
   *   unturned at level L); a level isn't recorded for stand-ins when given.
   */
  function make(pl, key, L, bx, missing, scratchAt) {
    const dd = press.drumDensity();
    const DW = p.width * dd;
    const DH = p.height * dd;
    const perX = Math.max(1, Math.floor((DW - 2) / T));
    const perY = Math.max(1, Math.floor((DH - 2) / T));
    const units = INCHES[/** @type {keyof typeof INCHES} */ (pl.artwork.units ?? "px")] / INCHES.px;
    const todo = new Set(missing.map((t) => `${t.i},${t.j}`));
    while (todo.size) {
      const t0 = performance.now();
      const [i0, j0] = [...todo][0].split(",").map(Number);
      const block = missing.filter(
        (t) => todo.has(`${t.i},${t.j}`) && t.i >= i0 && t.i < i0 + perX && t.j >= j0 && t.j < j0 + perY,
      );
      // The artwork alone, unturned and pinned, the block's corner at drum px (1, 1).
      const Ln = /** @type {number} */ (L);
      const scratch = scratchAt
        ? scratchAt(i0, j0)
        : {
            artwork: pl.artwork,
            x: (1 - (bx[0] * Ln + i0 * T)) / dd,
            y: (1 - (bx[1] * Ln + j0 * T)) / dd,
            scale: Ln / dd / units,
            rotate: 0,
            pinned: true,
            frame: pl.frame,
          };
      // Turning about the root frame's center moves nothing when unturned: out(u) = x + u·s·units.
      art.render([scratch], { transparent: true });
      const soft = art.type.pending;
      const drums = press.drums;
      const D = drums.length;
      p.push();
      p.blendMode(p.REPLACE);
      p.noStroke();
      for (const t of block) {
        const px0 = 1 + (t.i - i0) * T;
        const py0 = 1 + (t.j - j0) * T;
        // p5 framebuffers sampled in a shader have their top rows at v = 0.
        const region = [px0 / DW, py0 / DH, (px0 + t.tw) / DW, (py0 + t.th) / DH];
        const A = fb(t.tw, t.th);
        const B = fb(t.tw, t.th);
        for (const [f, sd] of [
          [A, copyA],
          [B, copyB],
        ]) {
          f.begin();
          p.clear();
          p.shader(sd);
          for (let n = 0; n < 5; n++) {
            if (n < D) {
              sd.setUniform(`d${n}`, drums[n].framebuffer);
              sd.setUniform(`m${n}`, drums[n].marks);
            } else sd.setUniform(`m${n}`, drums[0].marks);
          }
          sd.setUniform("uRegion", region);
          sd.setUniform("uDrums", D);
          quad(sd, t.tw, t.th, [0, 0], [t.tw, 0], [0, t.th]);
          f.end();
        }
        tiles.set(`${key}|${L}|${t.i},${t.j}`, { a: A, b: B, tw: t.tw, th: t.th, last: frameNo, soft });
        stats.bytes += t.tw * t.th * 8;
        stats.made++;
        todo.delete(`${t.i},${t.j}`);
      }
      p.pop();
      if (!scratchAt)
        (levels.get(key) ?? levels.set(key, new Set()).get(key))?.add(/** @type {number} */ (L));
      stats.makeMs += performance.now() - t0;
    }
  }

  function evict() {
    if (stats.bytes <= budget) return;
    const old = [...tiles.entries()]
      .filter(([, t]) => t.last < frameNo)
      .sort((x, y) => x[1].last - y[1].last);
    for (const [k, t] of old) {
      if (stats.bytes <= budget) break;
      t.a.remove();
      t.b.remove();
      tiles.delete(k);
      stats.bytes -= t.tw * t.th * 8;
      stats.evicted++;
    }
  }

  const board = {
    stats,
    /** Tiles still to make, or made while type was pending: draw again. */
    pending: false,
    /**
     * Makes what's missing, then composites every placement's visible tiles into the drums.
     * @param {any[]} placed
     */
    draw(placed) {
      frameNo++;
      const fp = fingerprintNow();
      if (fp !== fingerprint) {
        clear();
        fingerprint = fp;
      }
      const t0 = performance.now();
      const budgetMs = options.makeMs ?? 8;
      const papers = placed.map(paperOf);
      let pending = false;
      const plan = placed.map((pl, n) => {
        const key = keyOf(pl.artwork) + (pl.frame === false ? "|nf" : "");
        /** @param {ReturnType<typeof layout>} lay */
        const visible = (lay) => {
          const before = lay.tiles.length;
          lay.tiles = lay.tiles.filter(
            (t) => !papers.some((q, m) => m > n && q && t.cs.every((c) => inside(q, c))),
          );
          stats.hidden += before - lay.tiles.length;
          return lay;
        };
        /** @type {any} */
        let lay = visible(/** @type {any} */ (layout(pl)));
        const has = (/** @type {any} */ ly, soft = true) =>
          ly.tiles.every((/** @type {any} */ t) => {
            const e = tiles.get(`${key}|${ly.L}|${t.i},${t.j}`);
            return e && (soft || !e.soft);
          });
        // At rest (placed the same for two draws), shown exactly as drawn; in motion, resampled.
        const v = press.view;
        const sig = JSON.stringify([
          pl.x,
          pl.y,
          pl.scale,
          pl.rotate,
          pl.pinned,
          pl.pinned ? 0 : [v.x, v.y, v.zoom],
          key,
        ]);
        const st = still.get(pl);
        const rest = st && st.sig === sig ? st.n + 1 : 0;
        still.set(pl, { sig, n: rest });
        let exact = false;
        if (rest >= 2 && options.exact !== false) {
          const ex = /** @type {any} */ (visible(/** @type {any} */ (exactLayout(pl, lay))));
          if (!has(ex, false) && performance.now() - t0 <= budgetMs) {
            const missing = ex.tiles.filter((/** @type {any} */ t) => {
              const e = tiles.get(`${key}|${ex.L}|${t.i},${t.j}`);
              return !e || e.soft;
            });
            for (const t of missing) {
              const old = tiles.get(`${key}|${ex.L}|${t.i},${t.j}`);
              if (old) {
                old.a.remove();
                old.b.remove();
                stats.bytes -= old.tw * old.th * 8;
                tiles.delete(`${key}|${ex.L}|${t.i},${t.j}`);
              }
            }
            make(pl, key, ex.L, ex.bx, missing, ex.scratchAt);
            stats.exact++;
          }
          if (has(ex, false)) {
            lay = ex;
            exact = true;
          } else pending = true;
        } else if (options.exact !== false) pending = true;
        if (!exact && !has(lay, false)) {
          // Past this frame's budget, a level already made stands in (scaled), refined next frames.
          const over = performance.now() - t0 > budgetMs;
          let stand = null;
          if (over || has(lay)) {
            const tried = [...(levels.get(key) ?? [])].sort(
              (a, b) => Math.abs(Math.log2(a / lay.L)) - Math.abs(Math.log2(b / lay.L)),
            );
            for (const L2 of tried) {
              const ly = L2 === lay.L ? lay : visible(layout(pl, L2));
              if (has(ly)) {
                stand = ly;
                break;
              }
            }
          }
          if (stand && over) {
            lay = stand;
            stats.standIns++;
            pending = true;
          } else {
            const missing = lay.tiles.filter((/** @type {any} */ t) => {
              const e = tiles.get(`${key}|${lay.L}|${t.i},${t.j}`);
              return !e || e.soft;
            });
            for (const t of missing) {
              const old = tiles.get(`${key}|${lay.L}|${t.i},${t.j}`);
              if (old) {
                old.a.remove();
                old.b.remove();
                stats.bytes -= old.tw * old.th * 8;
                tiles.delete(`${key}|${lay.L}|${t.i},${t.j}`);
              }
            }
            make(pl, key, lay.L, lay.bx, missing);
          }
        }
        for (const t of lay.tiles) {
          const e = tiles.get(`${key}|${lay.L}|${t.i},${t.j}`);
          if (e) {
            e.last = frameNo;
            if (e.soft) pending = true;
          }
          t.e = e;
        }
        return { pl, lay };
      });
      // Composite: per drum, its ink then its marks, every placement's tiles in order, premultiplied.
      const dd = press.drumDensity();
      const DW = p.width * dd;
      const DH = p.height * dd;
      for (const drum of press.drums) {
        const both = attach(drum);
        for (const part of both ? [0] : [0, 1]) {
          const target = part ? drum.marks : drum.framebuffer;
          if (!both || part) target.begin();
          if (both) gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
          p.push();
          p.background(0);
          p.noStroke();
          p.shader(comp);
          p.blendMode(p.BLEND);
          p._renderer._applyBlendMode();
          gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          comp.setUniform("uSlot", drum.index);
          comp.setUniform("uPart", part);
          for (const { pl, lay } of plan) {
            comp.setUniform("uPinned", pl.pinned ? 1 : 0);
            comp.setUniform("uRunTint", Math.min(1, Math.max(0, pl.run?.tint ?? 1)));
            for (const t of lay.tiles) {
              if (!t.e) continue;
              comp.setUniform("tA", t.e.a);
              comp.setUniform("tB", t.e.b);
              const [c0, c1, , c3] = t.cs;
              quad(comp, DW, DH, c0, [c1[0] - c0[0], c1[1] - c0[1]], [c3[0] - c0[0], c3[1] - c0[1]]);
            }
          }
          p.pop();
          if (both) detach();
          target.end();
        }
        drum.touch();
      }
      // Placements printed as their own runs (on their own sheet, or in their own inks): their
      // frames into the runs table, their ink sets for the print, and every card's owner row into
      // the first drum's marks, in drawing order.
      const pd = press.density();
      /** @type {number[]} */
      const rows = [];
      /** @type {Map<string, {inks: (string | undefined)[], registration?: any[], screenSpec?: any[], paper?: any, boxes: number[][]}>} */
      const sets = new Map();
      const rowOf = plan.map(({ pl, lay }) => {
        /** @type {any[]} */
        const inks = pl.run?.inks ?? [];
        const reg = pl.run?.registration;
        const scr = pl.run?.screens;
        const ownScr = Array.isArray(scr) && scr.length > 0;
        const paper = pl.run?.paper;
        const ownPaper = paper !== undefined && JSON.stringify(paper) !== JSON.stringify(press.paper);
        const ownInks = inks.some((n, i) => n && n !== (press.drums[i]?.inkName ?? null));
        const ownReg = Array.isArray(reg) && reg.length > 0;
        if ((!pl.run?.ownSheet && !ownInks && !ownReg && !ownScr && !ownPaper) || rows.length >= ROWS * 12)
          return 0;
        let set = 0;
        if (ownInks || ownReg || ownScr || ownPaper) {
          const named = press.drums.map(
            (/** @type {any} */ _d, /** @type {number} */ i) => inks[i] ?? undefined,
          );
          const key = JSON.stringify([
            named,
            ownReg ? reg : null,
            ownScr ? scr : null,
            ownPaper ? paper : null,
          ]);
          if (!sets.has(key))
            sets.set(key, {
              inks: named,
              ...(ownReg ? { registration: reg } : {}),
              ...(ownScr ? { screenSpec: scr } : {}),
              ...(ownPaper ? { paper } : {}),
              boxes: [],
            });
          set = [...sets.keys()].indexOf(key) + 1;
          // Where it is on the canvas: its visible tiles' bounds (css px).
          const xs = lay.tiles.flatMap((/** @type {any} */ t) =>
            t.cs.map((/** @type {number[]} */ c) => c[0] / dd),
          );
          const ys = lay.tiles.flatMap((/** @type {any} */ t) =>
            t.cs.map((/** @type {number[]} */ c) => c[1] / dd),
          );
          if (xs.length)
            sets
              .get(key)
              ?.boxes.push([
                Math.min(...xs) - 1,
                Math.min(...ys) - 1,
                Math.max(...xs) + 1,
                Math.max(...ys) + 1,
              ]);
        }
        const o = lay.toDrum(0, 0);
        const e = lay.toDrum(1, 0);
        const k = pd / dd;
        const dx = (e[0] - o[0]) * k;
        const dy = (e[1] - o[1]) * k;
        const len = Math.hypot(dx, dy) || 1;
        const perUnit = INCHES[/** @type {keyof typeof INCHES} */ (pl.artwork.units ?? "px")] / INCHES.px;
        // Colour only, alpha 1: p5 keeps framebuffer colour premultiplied by its alpha.
        rows.push(o[0] * k, o[1] * k, len / (pd * perUnit), 1, dx / len, dy / len, 0, 1);
        rows.push(set, pl.run?.ownSheet ? 1 : 0, inkMaskOf(pl.artwork), 1);
        return rows.length / 12;
      });
      if (rows.length && !table) {
        table = p.createFramebuffer({
          width: ROWS * 6,
          height: 1,
          density: 1,
          textureFiltering: p.NEAREST,
          antialias: false,
          depth: false,
        });
        press.runs = { table };
      }
      if (press.runs && press.runs.table === table) press.runs.sets = [...sets.values()];
      if (table) {
        // 8-bit RGB, each value in 24-bit fixed point (float textures can't be rendered to on every
        // GPU: not on iPhones); alpha 255, as p5's getTexture divides colour by alpha.
        const px = new Uint8Array(ROWS * 6 * 4);
        const put = (/** @type {number} */ at, /** @type {number} */ v) => {
          const q = Math.max(0, Math.min(16777215, Math.round(v)));
          px.set([(q >> 16) & 255, (q >> 8) & 255, q & 255, 255], at * 4);
        };
        for (let r = 0; r * 12 < rows.length && r < ROWS; r++) {
          const [ox, oy, s, , c, sn, , , set, own, mask] = rows.slice(r * 12, r * 12 + 12);
          put(r * 6, (ox + 32768) * 256);
          put(r * 6 + 1, (oy + 32768) * 256);
          put(r * 6 + 2, s * 262144);
          put(r * 6 + 3, (c + 1) * 8388608);
          put(r * 6 + 4, (sn + 1) * 8388608);
          px.set([set, own, mask, 255], (r * 6 + 5) * 4);
        }
        table.pixels = px;
        table.updatePixels();
      }
      // The owner goes in the first drum's marks (blue, alpha 1: p5's getTexture divides colour by
      // alpha). Where no card covers, it's 0 (the marks were cleared by the composite).
      if (rows.length) {
        const m = press.drums[0].marks;
        m.begin();
        p.push();
        p.noStroke();
        p.shader(ownerSh);
        p.blendMode(p.REPLACE);
        p._renderer._applyBlendMode();
        gl.disable(gl.BLEND);
        gl.colorMask(false, false, true, true);
        // Runs own what they cover; anything else owns only where it covers every drum.
        ownerSh.setUniform("uDrums", press.drums.length);
        plan.forEach(({ lay }, n) => {
          ownerSh.setUniform("uRow", rowOf[n]);
          ownerSh.setUniform("uAll", rowOf[n] ? 0 : 1);
          for (const t of lay.tiles) {
            if (!t.e) continue;
            ownerSh.setUniform("tA", t.e.a);
            ownerSh.setUniform("tB", t.e.b);
            const [c0, c1, , c3] = t.cs;
            quad(ownerSh, DW, DH, c0, [c1[0] - c0[0], c1[1] - c0[1]], [c3[0] - c0[0], c3[1] - c0[1]]);
          }
        });
        gl.colorMask(true, true, true, true);
        gl.enable(gl.BLEND);
        p.pop();
        m.end();
      }
      evict();
      // A print variant (a run's screens) still compiling: draw again until it's in.
      board.pending = pending || !!press.printer?.pending;
      stats.tiles = tiles.size;
      return { board: true, tiles: plan.reduce((s, x) => s + x.lay.tiles.length, 0), made: stats.made };
    },
    clear,
    remove() {
      clear();
      table?.remove();
      if (press.runs?.table === table) press.runs = null;
    },
  };
  return board;
}
