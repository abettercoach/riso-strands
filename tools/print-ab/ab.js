// Today's print pass (p5.strands, riso-strands) against drumroll's (raw WebGL2), on the same drums:
// one frame of an app's recorded session drawn by today's artwork into today's press, then printed
// both ways onto the canvas and compared pixel for pixel; then each pass timed alone, alternating,
// the GPU finished after each (a one-pixel read-back). With `runs` > 1, drumroll's pass is also timed
// with that many runs on screen, each its own inks, screens' ruling and angle, and registration.

import { createEngine, EFFECTS, neugebauerPrimaries, plateLayout } from "../../packages/drumroll/src/index.js";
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
const quantile = (/** @type {number[]} */ a, /** @type {number} */ p) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))];

/**
 * @param {{rec: string, frame?: number, app?: string, iterations?: number, runs?: number,
 *   width?: number, height?: number, base?: string, quality?: string, pictures?: boolean,
 *   breakdown?: boolean, runsSplit?: boolean, bake?: boolean, say?: (s: string) => void}} o
 *   `bake`: also time the print's baked fields (still, baked again, not baked, by zoom).
 */
export async function ab({
  rec: recUrl,
  frame = -1,
  app = "",
  iterations = 40,
  runs = 8,
  width,
  height,
  base = "",
  quality = "",
  pictures = true,
  breakdown: doBreakdown = true,
  runsSplit: doRunsSplit = false,
  bake: doBake = false,
  say = () => {},
}) {
  say("loading…");
  await script(new URL("../../packages/drumroll-layout/node_modules/p5/lib/p5.min.js", import.meta.url).href);
  await script(new URL("../../packages/drumroll-p5/dist/drumroll-p5.js", import.meta.url).href);
  await script(new URL("../../packages/drumroll-layout/dist/drumroll-layout.js", import.meta.url).href);
  const { riso, p5 } = /** @type {any} */ (globalThis);
  const cfg = await (await fetch(new URL("../bench-app/press.json", import.meta.url))).json();
  if (quality) cfg.display = { ...cfg.display, quality };
  const rec = await (await fetch(recUrl)).json();
  const frames = framesOf(rec, 1);
  const f = frames[frame < 0 ? Math.floor(frames.length * 0.6) : frame];
  const fonts = await appFonts(app, rec.artworks);
  const W = width ?? rec.window[0];
  const H = height ?? rec.window[1];

  /** @type {any} */
  let p;
  await new Promise((ok) => {
    new p5((/** @type {any} */ pp) => {
      pp.setup = () => {
        // The canvas at the density the press prints at (its quality preset), so both passes print
        // the same pixels.
        const want = { full: devicePixelRatio, normal: 2, fast: 2, fastest: 1 }[cfg.display?.quality ?? "full"] ?? devicePixelRatio;
        pp.createCanvas(W, H, pp.WEBGL);
        pp.pixelDensity(Math.min(devicePixelRatio, want));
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
  for (const [id, x, y, scale, rotate, pinned, fr] of f.scene)
    art.place(riso.artwork.parse(rec.artworks[id]).artwork, { x, y, scale, rotate, pinned: !!pinned, frame: !!fr });
  if (f.view) Object.assign(press.view, f.view);
  say("drawing the frame…");
  for (let i = 0; i < 600; i++) {
    art.lastKey = "";
    art.draw();
    press.print();
    if (!art.stats?.pending && i > 2) break;
    await new Promise((r) => setTimeout(r, 16));
  }
  const gl = /** @type {WebGL2RenderingContext} */ (p.drawingContext);
  const size = [gl.drawingBufferWidth, gl.drawingBufferHeight];
  const read = () => {
    const px = new Uint8Array(size[0] * size[1] * 4);
    gl.readPixels(0, 0, size[0], size[1], gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  };

  // Today's print, on the canvas.
  press.lastKey = "";
  press.print();
  const A = read();

  // drumroll's, from the same drums packed into plates, with the same state.
  const engine = createEngine(gl);
  const [effectList, boilList, pinnedS, cutS] = press.printerKey.split("|");
  const config = {
    inks: press.drums.length,
    screens: press.screens,
    effects: effectList ? effectList.split(",").filter((/** @type {string} */ e) => EFFECTS.includes(e)) : [],
    boiling: boilList ? boilList.split(",") : [],
    pinned: pinnedS === "true",
    cut: cutS === "true",
  };
  // `unpin=1`: everything on the sheet (as a sketch draws), ignoring the pinned marks.
  if (new URLSearchParams(location.search).get("unpin") === "1") config.pinned = false;
  const drumTex = press.drums.map((/** @type {any} */ d) => d.framebuffer.colorTexture);
  const markTex = press.drums.map((/** @type {any} */ d) => d.marks.colorTexture);
  const pw = press.drums[0].framebuffer.width * press.drums[0].framebuffer.density;
  const ph = press.drums[0].framebuffer.height * press.drums[0].framebuffer.density;
  /** @param {WebGLTexture | null} idTex */
  const channels = (idTex) => {
    // In the engine's own plate layout.
    const L = plateLayout({ ...config, runs: idTex ? 2 : 1 });
    /** @type {{tex: WebGLTexture, comp: string}[][]} */
    const out = Array.from({ length: L.plates * 4 }, () => []);
    const at = (/** @type {{plate: number, comp: string}} */ c) => c.plate * 4 + "rgba".indexOf(c.comp);
    L.ink.forEach((c, i) => out[at(c)].push({ tex: drumTex[i], comp: "r" }));
    L.cuts.forEach((c, i) => out[at(c)].push({ tex: markTex[i], comp: "r" }));
    if (L.pin) for (const t of markTex) out[at(L.pin)].push({ tex: t, comp: "g" });
    if (L.run && idTex) out[at(L.run)].push({ tex: idTex, comp: "r" });
    return out;
  };
  const plates = engine.pack(channels(null), pw, ph);
  const runOf = () => ({ drums: press.state.drums, primaries: press.state.P });
  const printNew = (/** @type {any} */ target, /** @type {any[]} */ rs = [runOf()], /** @type {WebGLTexture[]} */ pl = plates) =>
    engine.print({ config, state: press.state, runs: rs, plates: pl, target });
  // Wipe the canvas first, so a pass that draws nothing can't pass for a match.
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.clearColor(1, 0, 1, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  while (gl.getError() !== gl.NO_ERROR);
  printNew({ fb: null, width: size[0], height: size[1] });
  const glError = gl.getError();
  const B = read();

  // How far apart: per pixel, the largest channel difference.
  if (base) return compareEngines({ base, gl, p, press, config, size, pw, ph, drumTex, markTex, runOf, A, B, read, image: imageOf(size), iterations, say });

  // The same with the effects' fields baked (the print is still: nothing boils).
  const stillConfig = { ...config, still: true };
  const printStill = (/** @type {any} */ target) => engine.print({ config: stillConfig, state: press.state, runs: [runOf()], plates, target });
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.clear(gl.COLOR_BUFFER_BIT);
  printStill({ fb: null, width: size[0], height: size[1] });
  const C = read();

  /** How far apart two pictures are: per pixel, the largest channel difference. */
  const compare = (/** @type {Uint8Array} */ X, /** @type {Uint8Array} */ Y) => {
    let sum = 0;
    let max = 0;
    let over2 = 0;
    let over16 = 0;
    const diff = new Uint8ClampedArray(X.length);
    for (let k = 0; k < X.length; k += 4) {
      const d = Math.max(Math.abs(X[k] - Y[k]), Math.abs(X[k + 1] - Y[k + 1]), Math.abs(X[k + 2] - Y[k + 2]));
      sum += d;
      if (d > max) max = d;
      if (d > 2) over2++;
      if (d > 16) over16++;
      diff[k] = diff[k + 1] = diff[k + 2] = 255 - Math.min(255, d * 8);
      diff[k + 3] = 255;
    }
    const n = X.length / 4;
    return { look: { meanDiff: +(sum / n).toFixed(4), maxDiff: max, pixelsOver2: over2, pixelsOver16: over16, pixels: n }, diff };
  };
  const ab0 = compare(A, B);
  const diff = ab0.diff;
  const stillVsLive = compare(B, C);
  const stillVsToday = compare(A, C);
  const npx = A.length / 4;
  const image = (/** @type {Uint8Array | Uint8ClampedArray} */ px) => {
    const c = document.createElement("canvas");
    c.width = size[0];
    c.height = size[1];
    const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
    const img = ctx.createImageData(size[0], size[1]);
    // readPixels is bottom row first.
    for (let y = 0; y < size[1]; y++) img.data.set(px.subarray((size[1] - 1 - y) * size[0] * 4, (size[1] - y) * size[0] * 4), y * size[0] * 4);
    ctx.putImageData(img, 0, 0);
    return c.toDataURL("image/png");
  };
  const look = { "drumroll vs today": ab0.look, "baked vs drumroll": stillVsLive.look, "baked vs today": stillVsToday.look };

  // Timing, as throughput: with the GPU idle, BATCH prints of one pass back to back, rotating over
  // three targets of its own (a GPU may skip a full, opaque draw the next one covers: Apple's
  // hidden-surface removal), then one read-back of the last; the time over BATCH. Passes alternate
  // in shuffled order, a new pull each round. (The GPU timer extension gives nonsense on ANGLE/Metal.)
  const BATCH = Number(new URLSearchParams(location.search).get("batch") ?? 30);
  const rawTarget = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size[0], size[1], 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fb: f, width: size[0], height: size[1], flipY: false };
  };
  const newTargets = [rawTarget(), rawTarget(), rawTarget()];
  const oldTargets = [0, 1, 2].map(() => p.createFramebuffer({ antialias: false, depth: false, density: p.pixelDensity() }));
  const px1 = new Uint8Array(4);
  /** Waits for the GPU to finish the drawing into `f`, and everything queued before it. */
  const wait = (/** @type {WebGLFramebuffer | null} */ f) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  };
  /** Every target: a read-back may wait only for work on its own target. */
  const drain = () => {
    for (const f of [press.cache.framebuffer, ...newTargets.map((t) => t.fb), ...oldTargets.map((t) => t.framebuffer)]) wait(f);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  /** @type {number[]} */
  const issueOf = [];
  /** CPU time to issue each batch, per print, in the order timed. */
  /** @type {number[]} */
  const issue = [];
  /** @param {(b: number) => WebGLFramebuffer | null} fn Print number b; returns its target. */
  const time = (fn) => {
    drain();
    const t = performance.now();
    let last = null;
    for (let b = 0; b < BATCH; b++) last = fn(b);
    issue.push((performance.now() - t) / BATCH);
    wait(last);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return (performance.now() - t) / BATCH;
  };

  // Several runs: ids in a grid of card-sized cells; each run its own inks, ruling, angle, shift.
  const K = Math.max(1, runs);
  const ids = new Uint8Array(pw * ph);
  const cellPx = Math.max(64, Math.round(pw / 8));
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) ids[y * pw + x] = (Math.floor(x / cellPx) + 3 * Math.floor(y / cellPx)) % K;
  const idTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, idTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, pw, ph, 0, gl.RED, gl.UNSIGNED_BYTE, ids);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const runPlates = K > 1 ? engine.pack(channels(idTex).map((c) => c), pw, ph).slice() : plates;
  const SETS = [
    ["black", "fluorescentPink", "blue", "yellow"],
    ["midnight", "orange", "aqua", "sunflower"],
    ["burgundy", "cornflower", "apricot", "black"],
    ["green", "brightRed", "blue", "yellow"],
  ];
  const runSet = Array.from({ length: K }, (_, k) => ({
    drums: press.state.drums.map((/** @type {any} */ d, i) => ({
      ...d,
      angle: d.angle + k * 0.13,
      cell: d.cell * (1 + 0.1 * (k % 3)),
      offset: [d.offset[0] + (k % 2) * 1.5, d.offset[1] - (k % 3) * 0.7],
    })),
    primaries: neugebauerPrimaries({ inks: SETS[k % SETS.length].slice(0, press.drums.length) }),
    tint: k % 4 === 3 ? 0.6 : 1,
  }));
  const runConfig = { ...config };
  const runLayoutOk = plateLayout({ ...runConfig, runs: K }).plates === runPlates.length;
  if (!runLayoutOk) throw new Error("plate layout mismatch for runs");

  const fx = press.effectStrengths();
  const pull = (/** @type {number} */ k) => {
    press.time = 10 + k / 8;
    const { jitter } = press.updatePull(fx);
    for (const d of press.drums) d.updateUniforms(press.pxPerUnit(), press.density(), jitter[d.index]);
  };
  /** @type {Record<string, number[]>} */
  const ms = { today: [], drumroll: [], [`drumroll, ${K} runs`]: [], "drumroll, baked effects": [] };
  // `still=1`: the same pull every round, as a press that doesn't boil (nothing to re-bake).
  const holdPull = new URLSearchParams(location.search).get("still") === "1";
  for (let k = 0; k < iterations; k++) {
    pull(holdPull ? 0 : k);
    const order = [0, 1, 2, 3].sort(() => Math.random() - 0.5);
    for (const which of order) {
      issueOf.push(which);
      if (which === 0)
        ms.today.push(
          time((b) => {
            const t = oldTargets[b % 3];
            press.printer.draw(t);
            return t.framebuffer;
          }),
        );
      else if (which === 1)
        ms.drumroll.push(
          time((b) => {
            const t = newTargets[b % 3];
            printNew(t);
            return t.fb;
          }),
        );
      else if (which === 3)
        ms["drumroll, baked effects"].push(
          time((b) => {
            const t = newTargets[b % 3];
            printStill(t);
            return t.fb;
          }),
        );
      else
        ms[`drumroll, ${K} runs`].push(
          time((b) => {
            const t = newTargets[b % 3];
            printNew(t, runSet, runPlates);
            return t.fb;
          }),
        );
    }
    if (k % 5 === 0) {
      say(`timing ${k}/${iterations}`);
      await tick();
    }
  }
  // Drop the first rounds (compiles, first uploads).
  const timing = Object.fromEntries(
    Object.entries(ms).map(([k, v]) => {
      const t = v.slice(3);
      return [k, { median: +quantile(t, 0.5).toFixed(2), p90: +quantile(t, 0.9).toFixed(2), all: t.map((x) => +x.toFixed(2)) }];
    }),
  );
  const statsAfterTiming = { ...engine.stats };
  // Where the time goes: the new pass with parts switched off (same plates, same targets).
  const parts = {
    "no effects": { effects: [] },
    "no effects, solid screens": { effects: [], screens: config.screens.map(() => "solid") },
    "effects, solid screens": { screens: config.screens.map(() => "solid") },
    ...Object.fromEntries(config.effects.map((/** @type {string} */ e) => [`without ${e}`, { effects: config.effects.filter((/** @type {string} */ x) => x !== e) }])),
  };
  /** @type {Record<string, number[]>} */
  const partMs = Object.fromEntries(Object.keys(parts).map((k) => [k, []]));
  partMs.all = [];
  const names = Object.keys(partMs);
  // Each variant in its own block after a warm-up print (its bakes), twice over in shuffled order.
  for (let rep = 0; rep < (doBreakdown ? 2 : 0); rep++) {
    for (const name of [...names].sort(() => Math.random() - 0.5)) {
      const base = holdPull ? stillConfig : config;
      const c = name === "all" ? base : { ...base, .../** @type {any} */ (parts)[name] };
      const one = (/** @type {number} */ b) => {
        const t = newTargets[b % 3];
        engine.print({ config: c, state: press.state, runs: [runOf()], plates, target: t });
        return t.fb;
      };
      pull(0);
      one(0);
      for (let k = 0; k < Math.max(4, iterations / 6); k++) {
        if (!holdPull) pull(k);
        partMs[name].push(time(one));
      }
    }
    await tick();
  }
  const breakdown = doBreakdown
    ? Object.fromEntries(Object.entries(partMs).map(([k, v]) => [k, +quantile(v, 0.5).toFixed(2)]))
    : null;
  // Where the runs' extra time goes: a cost per print stays the same on a quarter of the pixels,
  // a cost per pixel drops to a quarter. "Alike" is K copies of run 0: the same shader and
  // block, without the runs' different inks and screens.
  /** @type {Record<string, number> | null} */
  let runsSplit = null;
  if (doRunsSplit && K > 1) {
    const alike = runSet.map(() => runSet[0]);
    const quarter = (/** @type {any} */ t) => ({ ...t, width: Math.round(size[0] / 2), height: Math.round(size[1] / 2) });
    const cases = {
      "1 run": (/** @type {any} */ t) => printNew(t),
      [`${K} runs alike`]: (/** @type {any} */ t) => printNew(t, alike, runPlates),
      [`${K} runs`]: (/** @type {any} */ t) => printNew(t, runSet, runPlates),
    };
    /** @type {Record<string, number[]>} */
    const got = {};
    for (const [name, fn] of Object.entries(cases))
      for (const area of ["full", "quarter"]) got[`${name}, ${area}`] = [];
    for (let rep = 0; rep < Math.max(6, iterations / 4); rep++) {
      pull(holdPull ? 0 : rep);
      for (const key of Object.keys(got).sort(() => Math.random() - 0.5)) {
        const [name, area] = key.split(", ");
        const fn = /** @type {any} */ (cases)[name];
        got[key].push(
          time((b) => {
            const t = area === "full" ? newTargets[b % 3] : quarter(newTargets[b % 3]);
            fn(t);
            return t.fb;
          }),
        );
      }
      await tick();
    }
    runsSplit = Object.fromEntries(Object.entries(got).map(([k, v]) => [k, +quantile(v.slice(1), 0.5).toFixed(2)]));
  }
  // The print bakes the fields that don't boil over an area around the view, and again when the
  // view leaves it or crosses a power-of-two zoom. What a print costs: with the view still; when
  // every print bakes again, at the same size (a pan past the area) or at a new one (a zoom across
  // a power of two, so the bake's textures are made anew); with nothing baked (the fields read
  // live, as when they boil); and all of it by zoom. The plates stay the same throughout.
  /** @type {{zoom: number, cases: Record<string, {median: number, p90: number, bakes: number}>} | null} */
  let bakeCases = null;
  if (doBake) {
    pull(0);
    const v0 = press.state.view;
    const stateAt = (/** @type {number} */ zoom, dx = 0) => ({
      ...press.state,
      view: { ...v0, at: [v0.at[0] + dx, v0.at[1]], zoom, pxPerMm: (v0.pxPerMm / v0.zoom) * zoom },
    });
    const live = { ...config, boiling: ["edges", "sheet"] };
    /** @type {Record<string, (b: number) => {config: any, state: any}>} */
    const cases = {};
    for (const z of [0.25, 0.5, 1, 2, 4]) {
      cases[`zoom ${z}: view still`] = () => ({ config, state: stateAt(z) });
      cases[`zoom ${z}: nothing baked`] = () => ({ config: live, state: stateAt(z) });
      // Two screens over and back: outside the baked area each time, the bake the same size.
      cases[`zoom ${z}: baked again, same size`] = (b) => ({ config, state: stateAt(z, b % 2 ? (2 * size[0]) / z : 0) });
    }
    // Either side of a power of two: the bake's size differs each time.
    for (const [lo, hi] of [
      [0.45, 0.55],
      [1.8, 2.2],
    ]) {
      cases[`zoom ${lo}: view still`] = () => ({ config, state: stateAt(lo) });
      cases[`zoom ${hi}: view still`] = () => ({ config, state: stateAt(hi) });
      cases[`zoom ${lo} and ${hi}: baked again, new size`] = (b) => ({ config, state: stateAt(b % 2 ? hi : lo) });
    }
    /** @type {Record<string, number[]>} */
    const got = Object.fromEntries(Object.keys(cases).map((k) => [k, []]));
    /** @type {Record<string, number[]>} */
    const baked = Object.fromEntries(Object.keys(cases).map((k) => [k, []]));
    const rounds = Math.max(4, Math.round(iterations / 4));
    for (let rep = 0; rep < rounds; rep++) {
      for (const name of Object.keys(cases).sort(() => Math.random() - 0.5)) {
        const one = (/** @type {number} */ b) => {
          const t = newTargets[b % 3];
          engine.print({ ...cases[name](b), runs: [runOf()], plates, target: t });
          return t.fb;
        };
        // Its shader and first bake, outside the timing.
        one(BATCH - 1);
        const before = engine.stats.bakes;
        got[name].push(time(one));
        baked[name].push((engine.stats.bakes - before) / BATCH);
      }
      say(`baked fields ${rep + 1}/${rounds}`);
      await tick();
    }
    bakeCases = {
      zoom: v0.zoom,
      cases: Object.fromEntries(
        Object.keys(cases).map((k) => [
          k,
          { median: +quantile(got[k], 0.5).toFixed(2), p90: +quantile(got[k], 0.9).toFixed(2), bakes: +quantile(baked[k], 0.5).toFixed(2) },
        ]),
      ),
    };
  }
  // A picture of the runs, for the eye.
  printNew({ fb: null, width: size[0], height: size[1] }, runSet, runPlates);
  const runsShot = pictures ? image(read()) : "";
  return {
    size,
    glError,
    engineStats: engine.stats,
    statsAfterTiming,
    issue: Object.fromEntries(Object.keys(ms).map((k, w) => [k, +quantile(issue.filter((_, j) => issueOf[j] === w).slice(3), 0.5).toFixed(2)])),
    config,
    look,
    timing,
    breakdown,
    runsSplit,
    bakeCases,
    ua: navigator.userAgent,
    shots: pictures
      ? { today: image(A), drumroll: image(B), baked: image(C), diff: image(diff), "diff-baked": image(stillVsLive.diff), runs: runsShot }
      : {},
  };
}

/** A canvas-sized picture of read-back pixels (bottom row first), as a PNG data URL. */
function imageOf(/** @type {number[]} */ size) {
  return (/** @type {Uint8Array | Uint8ClampedArray} */ px) => {
    const c = document.createElement("canvas");
    c.width = size[0];
    c.height = size[1];
    const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d"));
    const img = ctx.createImageData(size[0], size[1]);
    for (let y = 0; y < size[1]; y++) img.data.set(px.subarray((size[1] - 1 - y) * size[0] * 4, (size[1] - y) * size[0] * 4), y * size[0] * 4);
    ctx.putImageData(img, 0, 0);
    return c.toDataURL("image/png");
  };
}

/** How far apart two pictures are: per pixel, the largest channel difference. */
function compareImages(/** @type {Uint8Array} */ X, /** @type {Uint8Array} */ Y) {
  let sum = 0;
  let max = 0;
  let over2 = 0;
  let over16 = 0;
  const diff = new Uint8ClampedArray(X.length);
  for (let k = 0; k < X.length; k += 4) {
    const d = Math.max(Math.abs(X[k] - Y[k]), Math.abs(X[k + 1] - Y[k + 1]), Math.abs(X[k + 2] - Y[k + 2]));
    sum += d;
    if (d > max) max = d;
    if (d > 2) over2++;
    if (d > 16) over16++;
    diff[k] = diff[k + 1] = diff[k + 2] = 255 - Math.min(255, d * 8);
    diff[k + 3] = 255;
  }
  const n = X.length / 4;
  return { look: { meanDiff: +(sum / n).toFixed(4), maxDiff: max, pixelsOver2: over2, pixelsOver16: over16 }, diff };
}

/**
 * The engine as of a commit (exported to .devdata/engines/drumroll-<base>/) against the working
 * tree's, on the same drums and state: each gets plates in its own layout; their prints alternate.
 * @param {any} o
 */
async function compareEngines(o) {
  const { gl, press, config, size, pw, ph, drumTex, markTex, runOf, A, B, read, image, iterations, say } = o;
  const here = await import("../../packages/drumroll/src/index.js");
  const then = await import(`../../.devdata/engines/drumroll-${o.base}/src/index.js`);
  /** Plates for an engine, in its own layout. */
  const platesFor = (/** @type {any} */ mod, /** @type {any} */ engine) => {
    const L = mod.plateLayout(config);
    /** @type {{tex: WebGLTexture, comp: string}[][]} */
    const slots = Array.from({ length: L.plates * 4 }, () => []);
    const at = (/** @type {{plate: number, comp: string}} */ c) => c.plate * 4 + "rgba".indexOf(c.comp);
    L.ink.forEach((/** @type {any} */ c, /** @type {number} */ i) => slots[at(c)].push({ tex: drumTex[i], comp: "r" }));
    L.cuts.forEach((/** @type {any} */ c, /** @type {number} */ i) => slots[at(c)].push({ tex: markTex[i], comp: "r" }));
    if (L.pin) for (const t of markTex) slots[at(L.pin)].push({ tex: t, comp: "g" });
    return engine.pack(slots, pw, ph);
  };
  // `swap=1`: make the working tree's engine and plates first (to check creation order doesn't matter).
  const swap = new URLSearchParams(location.search).get("swap") === "1";
  /** @type {Record<string, any>} */
  const engines = {};
  /** @type {Record<string, WebGLTexture[]>} */
  const plates = {};
  for (const k of swap ? ["after", "before"] : ["before", "after"]) {
    const mod = k === "before" ? then : here;
    engines[k] = { engine: mod.createEngine(gl), mod };
    plates[k] = platesFor(mod, engines[k].engine);
  }
  const printWith = (/** @type {"before" | "after"} */ k, /** @type {any} */ target) =>
    engines[k].engine.print({ config, state: press.state, runs: [runOf()], plates: plates[k], target });
  const canvas = { fb: null, width: size[0], height: size[1] };
  const shoot = (/** @type {"before" | "after"} */ k) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(1, 0, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    printWith(k, canvas);
    return read();
  };
  const P0 = shoot("before");
  const P1 = shoot("after");
  const vsBefore = compareImages(P0, P1);
  const beforeVsLast = compareImages(B, P0);

  // How much of the frame each ink covers, and how many inks a pixel has.
  const drum = new Uint8Array(pw * ph * 4);
  const fb = gl.createFramebuffer();
  const inkCount = new Uint32Array(pw * ph);
  /** @type {number[]} */
  const share = [];
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  for (const t of drumTex) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, drum);
    let n = 0;
    for (let k = 0; k < pw * ph; k++)
      if (drum[k * 4] > 1) {
        n++;
        inkCount[k]++;
      }
    share.push(+(n / (pw * ph)).toFixed(3));
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fb);
  const inksPerPixel = [0, 0, 0, 0, 0, 0, 0];
  for (const c of inkCount) inksPerPixel[c]++;
  const coverage = { share, inksPerPixel: inksPerPixel.slice(0, drumTex.length + 1).map((c) => +(c / (pw * ph)).toFixed(3)) };

  // Timing: alternating, shuffled, as throughput over three targets each.
  const BATCH = 30;
  const targets = [0, 1, 2].map(() => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size[0], size[1], 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { fb: f, width: size[0], height: size[1], flipY: false };
  });
  const px1 = new Uint8Array(4);
  const wait = (/** @type {WebGLFramebuffer | null} */ f) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px1);
  };
  const time = (/** @type {"before" | "after"} */ k) => {
    for (const t of targets) wait(t.fb);
    const t0 = performance.now();
    for (let b = 0; b < BATCH; b++) printWith(k, targets[b % 3]);
    wait(targets[(BATCH - 1) % 3].fb);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return (performance.now() - t0) / BATCH;
  };
  /** @type {Record<string, number[]>} */
  const ms = { before: [], after: [] };
  for (let k = 0; k < iterations; k++) {
    for (const w of /** @type {("before" | "after")[]} */ (Math.random() < 0.5 ? ["before", "after"] : ["after", "before"])) ms[w].push(time(w));
    if (k % 5 === 0) {
      say(`timing ${k}/${iterations}`);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const med = (/** @type {number[]} */ v) => [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)];
  // CPU per print: into a 1×1 target, so the GPU has next to nothing to do and can't hold the CPU up.
  const tiny = (() => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { fb: f, width: 1, height: 1, flipY: false };
  })();
  /** @type {Record<string, number[]>} */
  const cpuTiny = { before: [], after: [] };
  for (let r = 0; r < 12; r++)
    for (const w of /** @type {("before" | "after")[]} */ (r % 2 ? ["before", "after"] : ["after", "before"])) {
      wait(tiny.fb);
      const t0 = performance.now();
      for (let k = 0; k < 200; k++) printWith(w, tiny);
      cpuTiny[w].push((performance.now() - t0) / 200);
      wait(tiny.fb);
    }
  const b = ms.before.slice(3);
  const a = ms.after.slice(3);
  // Paired: each round's after over before, so drift in the machine's speed cancels.
  const ratios = a.map((x, k) => x / b[k]);
  return {
    size,
    config,
    coverage,
    look: { "after vs before": vsBefore.look, "before vs the A/B's own drumroll": beforeVsLast.look },
    cpu: { before: +med(cpuTiny.before.slice(2)).toFixed(4), after: +med(cpuTiny.after.slice(2)).toFixed(4) },
    timing: { before: +med(b).toFixed(3), after: +med(a).toFixed(3), ratio: +med(ratios).toFixed(3), ratioP10: +[...ratios].sort((x, y) => x - y)[Math.floor(ratios.length * 0.1)].toFixed(3), ratioP90: +[...ratios].sort((x, y) => x - y)[Math.floor(ratios.length * 0.9)].toFixed(3) },
    glError: gl.getError(),
    shots: { today: image(A), before: image(P0), after: image(P1), diff: image(vsBefore.diff) },
  };
}
