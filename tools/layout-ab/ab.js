// Artwork passes A/B: frames of an app's recorded session drawn by today's artwork renderer (into
// the press's drums) and by drumroll's two passes (card papers into depth, then every shape into
// every ink's plate). For each frame:
//   look   each ink's coverage, cut and pinned mark, new plates against today's drums;
//   print  drumroll's print of each against today's print (what reaches the screen);
//   time   GPU per frame (drained, BATCH frames, one read-back), and the CPU to build the frame.
// Pinned placements only (the app pins everything). See run.mjs.
import { createDrawing, ROW } from "../../packages/drumroll/src/draw/index.js";
import { createEngine, EFFECTS, plateLayout } from "../../packages/drumroll/src/index.js";
import { amountFor, batch } from "../../packages/artwork/src/render.js";
import { buildScene, MASK_FLOATS, STRIDE } from "../../packages/artwork/src/scene.js";
import { appFonts, applyPress, framesOf } from "../bench-app/replay.js";

const script = (/** @type {string} */ src) =>
  new Promise((ok, fail) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error(`couldn't load ${src}`));
    document.head.append(s);
  });
const tick = () => new Promise((r) => setTimeout(r, 0));
const quantile = (/** @type {number[]} */ a, /** @type {number} */ q) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};
const BATCH = 10;

/**
 * @param {{rec: string, frames?: number[], app?: string, iterations?: number, quality?: string,
 *   density?: number, width?: number, height?: number, say?: (s: string) => void}} o `density`:
 *   the canvas's pixel density, over the quality preset (a phone drawing a desktop-sized frame at
 *   its own pixel count).
 */
export async function ab({ rec: recUrl, frames: picks, app = "", iterations = 12, quality = "", density, width, height, say = () => {} }) {
  say("loading…");
  await script(new URL("../../packages/artwork/node_modules/p5/lib/p5.min.js", import.meta.url).href);
  await script(new URL("../../packages/riso-strands/dist/riso-strands.js", import.meta.url).href);
  await script(new URL("../../packages/artwork/dist/riso-strands-artwork.js", import.meta.url).href);
  const { riso, p5 } = /** @type {any} */ (globalThis);
  const cfg = await (await fetch(new URL("../bench-app/press.json", import.meta.url))).json();
  if (quality) cfg.display = { ...cfg.display, quality };
  const rec = await (await fetch(recUrl)).json();
  const all = framesOf(rec, 1);
  const chosen = (picks ?? [0.2, 0.4, 0.6, 0.8]).map((x) => all[x < 1 ? Math.floor(all.length * x) : x]);
  const fonts = await appFonts(app, rec.artworks);
  const W = width ?? rec.window[0];
  const H = height ?? rec.window[1];

  /** @type {any} */
  let p;
  await new Promise((ok) => {
    new p5((/** @type {any} */ pp) => {
      pp.setup = () => {
        const want = { full: devicePixelRatio, normal: 2, fast: 2, fastest: 1 }[cfg.display?.quality ?? "full"] ?? devicePixelRatio;
        pp.createCanvas(W, H, pp.WEBGL);
        pp.pixelDensity(density ?? Math.min(devicePixelRatio, want));
        pp.noLoop();
        p = pp;
        ok(undefined);
      };
      pp.draw = () => {};
    });
  });
  const press = riso.createPress(p, { inks: cfg.inks, paper: cfg.paper, screens: cfg.screens, seed: cfg.seed, units: "px", display: cfg.display });
  applyPress(press, cfg);
  press.time = 10;
  const art = riso.artwork(press, { atlasSize: cfg.atlasSize, defaultFont: cfg.defaultFont, fonts });
  const gl = /** @type {WebGL2RenderingContext} */ (p.drawingContext);
  const n = press.drums.length;
  const drawing = createDrawing(gl);
  const engine = createEngine(gl);
  const parsed = new Map();
  const artworkOf = (/** @type {string} */ id) => {
    if (!parsed.has(id)) parsed.set(id, riso.artwork.parse(rec.artworks[id]).artwork);
    return parsed.get(id);
  };
  /** @type {{id: string, pl: any}[]} */
  const slots = [];
  const place = (/** @type {any} */ f) => {
    f.scene.forEach((/** @type {any[]} */ [id, x, y, scale, rotate, pinned, fr], /** @type {number} */ j) => {
      const at = { x, y, scale, rotate, pinned: !!pinned, frame: !!fr };
      if (!slots[j]) slots[j] = { id, pl: art.place(artworkOf(id), at) };
      else {
        if (slots[j].id !== id) {
          slots[j].pl.set(artworkOf(id));
          slots[j].id = id;
        }
        slots[j].pl.move(at);
      }
    });
    while (slots.length > f.scene.length) /** @type {any} */ (slots.pop()).pl.remove();
    art.order(slots.map((s) => s.pl));
    if (f.view) Object.assign(press.view, f.view);
  };

  /** The frame for drumroll's passes, from today's scene builder, one placement at a time. */
  const buildFrame = () => {
    const v = press.view;
    const darkest = art.darkest();
    const ctx = {
      W: p.width,
      H: p.height,
      k: press.pxPerUnit() / press.density(),
      units: press.units,
      view: v,
      drums: n,
      darkest,
      drumOf: (/** @type {string} */ name) => press.drums.find((/** @type {any} */ d) => d.inkName === name)?.index ?? -1,
      drumDensity: press.drumDensity(),
      text: (/** @type {any} */ o, /** @type {any} */ t, /** @type {any} */ emit, /** @type {any} */ env) => art.type.emitText(o, t, emit, env),
    };
    art.type.frame();
    const C = art.placed.length;
    const scenes = art.placed.map((/** @type {any} */ pl) => buildScene([pl], ctx));
    /** @type {any[]} */
    const items = [];
    let count = 0;
    let maskCount = 0;
    for (const s of scenes) count += s.count;
    const flat = new Float32Array(count * STRIDE);
    const z = new Float32Array(count * 2);
    const masks = [];
    let at = 0;
    scenes.forEach((s, j) => {
      flat.set(s.data, at * STRIDE);
      const pinned = art.placed[j].pinned ? 1 : 0;
      for (let i = at; i < at + s.count; i++) {
        z[2 * i] = 1 - (j + 1) / (C + 1);
        z[2 * i + 1] = pinned;
      }
      for (let i = 0; i < s.count; i++) if (flat[(at + i) * STRIDE + 34] > 0.5) flat[(at + i) * STRIDE + 33] += maskCount;
      for (const it of s.items) items.push({ ...it, start: it.start + at });
      masks.push(s.masks);
      maskCount += s.masks.length / MASK_FLOATS;
      at += s.count;
    });
    // Batches as today's renderer makes them, laid out in order.
    const batches = batch(items, p.width, p.height);
    const instances = new Float32Array(count * STRIDE);
    const depth = new Float32Array(count * 2);
    /** @type {import("../../packages/drumroll/src/draw/drawing.js").Draw[]} */
    const draws = [];
    /** @type {{instance: number, run: number}[]} */
    const papers = [];
    let w = 0;
    let allPinned = true;
    for (const b of batches) {
      const start = w;
      let gradient = false;
      for (const it of b.items) {
        instances.set(flat.subarray(it.start * STRIDE, (it.start + it.count) * STRIDE), w * STRIDE);
        depth.set(z.subarray(2 * it.start, 2 * (it.start + it.count)), 2 * w);
        for (let i = 0; i < it.count; i++) {
          const fill = flat[(it.start + i) * STRIDE + 15];
          if (fill > 0.5 && fill < 2.5) gradient = true;
        }
        const ink = it.ink;
        if (!ink.pinned) allPinned = false;
        const o = it.start * STRIDE;
        if (ink.knockout && !ink.amounts.some((/** @type {number} */ a) => a > 0) && it.count === 1 && flat[o] === 0 && flat[o + 3] * flat[o + 4] >= 1600)
          papers.push({ instance: w, run: 0 });
        w += it.count;
      }
      const ink = b.ink;
      /** @type {Map<string, {inks: number[], amounts: number[], mode: string, grow: number, alphaRamp: boolean}>} */
      const groups = new Map();
      for (let j = 0; j < n; j++) {
        const a = amountFor(ink, j);
        if (a === undefined) continue;
        const inked = ink.amounts[j] > 0;
        const mode = ink.knockout || !inked ? "cover" : ink.mode;
        const held = ink.holdback > 0 && a > 0 && j !== darkest ? ink.holdback : 0;
        const grow = a === 0 && ink.overlap ? -ink.overlap : -held;
        const alphaRamp = a === 0 && gradient;
        const key = `${mode}|${grow}|${alphaRamp}`;
        let g = groups.get(key);
        if (!g) groups.set(key, (g = { inks: [], amounts: new Array(n).fill(0), mode, grow, alphaRamp }));
        g.inks.push(j);
        g.amounts[j] = a;
      }
      for (const g of groups.values()) {
        const px = 1 / ((ink.pinned ? 1 : v.zoom) * press.drumDensity());
        const d = { start, count: w - start, inks: g.inks, amounts: g.amounts, grow: g.grow, alphaRamp: g.alphaRamp, px };
        // A knockout fading with a gradient fades its ink, not its cut: two blends.
        if (g.mode === "cover" && g.alphaRamp) draws.push({ ...d, blend: "coverInk" }, { ...d, alphaRamp: false, blend: "marks" });
        else if (g.mode === "cover") draws.push({ ...d, blend: "cover" });
        else draws.push({ ...d, blend: /** @type {"add" | "invert"} */ (g.mode) }, { ...d, blend: "marks" });
      }
    }
    const all = new Float32Array(maskCount * MASK_FLOATS);
    let m = 0;
    for (const s of masks) {
      all.set(s, m);
      m += s.length;
    }
    const k = press.pxPerUnit() / press.density();
    return {
      frame: {
        css: /** @type {[number, number]} */ ([p.width, p.height]),
        instances,
        place: depth,
        view: /** @type {[number, number, number]} */ ([v.x * k, v.y * k, v.zoom]),
        draws,
        papers,
        masks: all,
        atlas: art.type.atlas?.color?.rawTexture?.().texture ?? null,
        spread: Math.max(0, Number(art.inkSpread) || 0) * k,
      },
      batches: batches.length,
      allPinned,
    };
  };

  const fb0 = press.drums[0].framebuffer;
  const pw = fb0.width * fb0.density;
  const ph = fb0.height * fb0.density;
  const targets = [drawing.plates(n, pw, ph), drawing.plates(n, pw, ph)];
  const readFb = gl.createFramebuffer();
  /** One texture's pixels (RGBA8). */
  const readTex = (/** @type {WebGLTexture} */ t) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, readFb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    const px = new Uint8Array(pw * ph * 4);
    gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  };
  const px1 = new Uint8Array(4);
  const wait = (/** @type {WebGLFramebuffer | null} */ f) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  /** How far apart channel `ca` of a and `cb` of b are (8-bit levels). */
  const compare = (/** @type {Uint8Array} */ a, /** @type {number} */ ca, /** @type {Uint8Array} */ b, /** @type {number} */ cb) => {
    let sum = 0;
    let max = 0;
    let over2 = 0;
    let over16 = 0;
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.abs(a[i + ca] - b[i + cb]);
      sum += d;
      if (d > max) max = d;
      if (d > 2) over2++;
      if (d > 16) over16++;
    }
    return { mean: +(sum / (a.length / 4)).toFixed(3), max, over2, over16 };
  };

  // The print config, as the press has it, with one plate per ink for the new plates.
  const printConfig = () => {
    const [effectList, boilList, pinnedS, cutS] = press.printerKey.split("|");
    return {
      inks: n,
      screens: press.screens,
      effects: effectList ? effectList.split(",").filter((/** @type {string} */ e) => EFFECTS.includes(e)) : [],
      boiling: boilList ? boilList.split(",") : [],
      pinned: pinnedS === "true",
      cut: cutS === "true",
      perInk: true,
    };
  };

  const results = [];
  let flipY = false;
  for (let fi = 0; fi < chosen.length; fi++) {
    const f = chosen[fi];
    say(`frame ${fi + 1}/${chosen.length}: drawing`);
    place(f);
    press.time = f.t / 1000;
    for (let i = 0; i < 600; i++) {
      art.lastKey = "";
      art.draw();
      press.print();
      if (!art.stats?.pending && i > 2) break;
      await new Promise((r) => setTimeout(r, 16));
    }
    art.lastKey = "";
    art.draw();
    const ink = press.drums.map((/** @type {any} */ d) => readTex(d.framebuffer.colorTexture));
    const marks = press.drums.map((/** @type {any} */ d) => readTex(d.marks.colorTexture));
    const t0 = performance.now();
    const built = buildFrame();
    const buildMs = performance.now() - t0;

    // The orientation of today's drums, settled once on the first frame: the closer of the two.
    if (fi === 0) {
      const tryFlip = (/** @type {boolean} */ fl) => {
        drawing.draw(targets[0], built.frame, { flipY: fl });
        return compare(readTex(targets[0].textures[0]), 0, ink[0], 0).mean;
      };
      flipY = tryFlip(true) < tryFlip(false);
    }
    if (new URLSearchParams(location.search).get("nodepth") === "1") built.frame.papers = [];
    drawing.draw(targets[0], built.frame, { flipY });
    const mine = targets[0].textures.map((t) => readTex(t));
    const pinToday = new Uint8Array(mine[0].length);
    for (let i = 0; i < pinToday.length; i += 4) pinToday[i] = Math.max(...marks.map((mk) => mk[i + 1]));
    const look = {
      ink: mine.slice(0, n).map((m, j) => compare(m, 0, ink[j], 0)),
      cut: mine.slice(0, n).map((m, j) => compare(m, 1, marks[j], 0)),
      pin: compare(mine[n], 1, pinToday, 0),
    };
    // The pinned mark: how often each side has it, and where they disagree.
    const pinStats = { mine: 0, today: 0, todayAny: 0, mineOnly: 0, todayOnly: 0 };
    for (let i = 0; i < mine[0].length; i += 4) {
      const a = mine[n][i + 1] > 127;
      const b = pinToday[i] > 127;
      const any = marks.some((mk) => mk[i + 1] > 127);
      pinStats.mine += +a;
      pinStats.today += +b;
      pinStats.todayAny += +any;
      pinStats.mineOnly += +(a && !b);
      pinStats.todayOnly += +(b && !a);
    }
    // Where the cut differs: per ink, the box of differing pixels and a few samples.
    const probe = mine.slice(0, n).map((m, j) => {
      const box = [1e9, 1e9, -1, -1];
      const samples = [];
      let seen = 0;
      for (let i = 0; i < m.length; i += 4) {
        if (Math.abs(m[i + 1] - marks[j][i]) <= 2) continue;
        const x = (i / 4) % pw;
        const y = Math.floor(i / 4 / pw);
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
        if (seen++ % 997 === 0 && samples.length < 12)
          samples.push({ x, y, mine: [m[i], m[i + 1]], today: [ink[j][i], marks[j][i], marks[j][i + 1], marks[j][i + 3]] });
      }
      return { box, samples };
    });

    // What reaches the screen: today's print, and drumroll's of the new plates.
    const size = [gl.drawingBufferWidth, gl.drawingBufferHeight];
    const readCanvas = () => {
      const px = new Uint8Array(size[0] * size[1] * 4);
      gl.readPixels(0, 0, size[0], size[1], gl.RGBA, gl.UNSIGNED_BYTE, px);
      return px;
    };
    press.lastKey = "";
    press.print();
    const A = readCanvas();
    const config = printConfig();
    // Wiped first, so a pass that draws nothing can't pass for a match.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(1, 0, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    engine.print({
      config,
      state: press.state,
      runs: [{ drums: press.state.drums, primaries: press.state.P }],
      plates: targets[0].textures,
      target: { fb: null, width: size[0], height: size[1] },
    });
    const B = readCanvas();
    const print = compare(A, 0, B, 0);
    for (const c of [1, 2]) {
      const o = compare(A, c, B, c);
      print.mean = Math.max(print.mean, o.mean);
      print.max = Math.max(print.max, o.max);
      print.over2 = Math.max(print.over2, o.over2);
      print.over16 = Math.max(print.over16, o.over16);
    }

    // Time: today's renderer (its CPU and GPU, as a frame runs them), the new passes' GPU alone
    // (the frame built once), and the new CPU build. Shuffled rounds.
    say(`frame ${fi + 1}/${chosen.length}: timing`);
    const drumFbs = press.drums.map((/** @type {any} */ d) => d.framebuffer.framebuffer ?? null);
    const drain = () => {
      for (const d of drumFbs) wait(d);
      for (const t of targets) wait(t.fb);
    };
    /** @type {Record<string, number[]>} */
    const ms = { today: [], new: [], "new, switching": [], "new, CPU build": [], "new, build and draw": [] };
    // The new passes with the draw buffers changed per draw (the way before) against left alone:
    // the plates must come out the same, byte for byte.
    drawing.draw(targets[0], built.frame, { flipY, switching: true });
    drawing.draw(targets[1], built.frame, { flipY });
    let switchingDiffers = 0;
    for (let j = 0; j < targets[0].textures.length; j++) {
      const a = readTex(targets[0].textures[j]);
      const b = readTex(targets[1].textures[j]);
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) switchingDiffers++;
    }
    for (let k = 0; k < iterations; k++) {
      for (const which of ["today", "new", "switching", "build", "both"].sort(() => Math.random() - 0.5)) {
        drain();
        const t = performance.now();
        if (which === "today") {
          for (let b = 0; b < BATCH; b++) {
            art.lastKey = "";
            art.draw();
          }
          wait(drumFbs.at(-1));
          ms.today.push((performance.now() - t) / BATCH);
        } else if (which === "new") {
          for (let b = 0; b < BATCH; b++) drawing.draw(targets[b % 2], built.frame, { flipY });
          wait(targets[(BATCH - 1) % 2].fb);
          ms.new.push((performance.now() - t) / BATCH);
        } else if (which === "switching") {
          for (let b = 0; b < BATCH; b++) drawing.draw(targets[b % 2], built.frame, { flipY, switching: true });
          wait(targets[(BATCH - 1) % 2].fb);
          ms["new, switching"].push((performance.now() - t) / BATCH);
        } else if (which === "both") {
          for (let b = 0; b < BATCH; b++) drawing.draw(targets[b % 2], buildFrame().frame, { flipY });
          wait(targets[(BATCH - 1) % 2].fb);
          ms["new, build and draw"].push((performance.now() - t) / BATCH);
        } else {
          for (let b = 0; b < BATCH; b++) buildFrame();
          ms["new, CPU build"].push((performance.now() - t) / BATCH);
        }
      }
      await tick();
    }
    const timing = Object.fromEntries(
      Object.entries(ms).map(([k, v]) => [k, { median: +quantile(v.slice(1), 0.5).toFixed(2), p90: +quantile(v.slice(1), 0.9).toFixed(2) }]),
    );
    results.push({
      t: f.t,
      placements: f.scene.length,
      instances: built.frame.instances.length / ROW,
      draws: built.frame.draws.length,
      batches: built.batches,
      papers: built.frame.papers.length,
      buildMs: +buildMs.toFixed(2),
      look,
      pinStats,
      probe,
      dump: new URLSearchParams(location.search).get("dump") === "1"
        ? { instances: Array.from(built.frame.instances), draws: built.frame.draws, css: built.frame.css }
        : undefined,
      print,
      timing,
      switchingDiffers,
    });
  }
  const glErr = gl.getError();
  return { size: [pw, ph], flipY, results, glError: glErr };
}
