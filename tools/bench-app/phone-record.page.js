// Added by phone-record.mjs to the end of the app's own artwork script: a Record button, and while
// recording, where each frame's time goes. Nothing else about the app or its engine changes.
//
// Per frame (the sketch's draw function): its script time, the artwork draw's and the print's
// share of it, and on a random quarter of the frames the GPU's time for each, by waiting for the
// GPU after the artwork draw, after the print and at the frame's end. The other frames run
// untouched, so the animation-frame intervals around them are what the phone really does.
// Also the scene trace (as the recordings in .devdata/captures), so the session can be replayed.
(() => {
  const riso = globalThis.riso;
  if (!riso?.artwork || globalThis.__phoneRecord) return;
  // The recorder's clock. With ?hold (below) the app's clock (performance.now, Date.now) stands
  // still while the session is held, so the scene does; this one doesn't.
  const realNow = performance.now.bind(performance);
  const now = () => realNow();
  const held = { total: 0, since: -1 };
  const appShift = () => held.total + (held.since >= 0 ? realNow() - held.since : 0);
  if (new URLSearchParams(location.search).get("hold")) {
    const realDate = Date.now.bind(Date);
    performance.now = () => realNow() - appShift();
    Date.now = () => realDate() - appShift();
  }
  const r1 = (/** @type {number} */ v) => Math.round(v * 10) / 10;
  /** A seeded random number generator (mulberry32). */
  const mulberry = (/** @type {number} */ a) => () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // The recorder's own dice, so it never draws from the page's Math.random (which a staged
  // session seeds for the app), and waits for the GPU on the same frames every time.
  const dice = mulberry(99);
  /** @type {any} */
  const R = { art: null, rec: null, frame: null, sync: null, saved: null, errors: [] };
  globalThis.__phoneRecord = R;
  // The real clock, for a bench run while the app's stands still.
  R.now = now;
  // ?appruns=1: the app's per-card run features on whatever engine it was given. The app turns them
  // on with `window.RISO_RUNS`, set from its own address before its engine loads (off under
  // engine=beta); this script runs after that and before the app's own scripts read it.
  const APPRUNS = new URLSearchParams(location.search).get("appruns") === "1";
  // ?runsoff=1: the engine's run features off (art._runs false) from the start, whatever the app
  // gives it.
  const RUNSOFF = new URLSearchParams(location.search).get("runsoff") === "1";
  if (APPRUNS) /** @type {any} */ (globalThis).RISO_RUNS = true;
  // ?deck=made: the app's own deck, its values given their own inks and screens as its deck maker
  // allows (per drum an ink name or null, a screen { kind, lpi, angle } or null): every third value
  // the deck's, the others in one of two ink sets and two screen kind combinations. The deck file
  // the app fetches is rewritten here, in the page; the app isn't changed.
  const DECK = new URLSearchParams(location.search).get("deck");
  /** @type {Record<string, any[]>} */
  const MADE = {
    made: [
      null,
      { inks: ["blue", "fluorescentPink", null, null], screens: [{ kind: "elliptical", lpi: 24 }, { kind: "square" }, null, null] },
      { inks: ["teal", null, "yellow", null], screens: [null, { kind: "dot", angle: 75 }, { kind: "bayer", lpi: 20 }, null] },
    ],
    // ?deck=mix: every card its own four inks and four screens (for a look, not a measure).
    mix: [
      ["blue", "fluorescentPink", "yellow", "black", "dot", 28, 45, "elliptical", 24, 75, "line", 30, 0, "grain", 0, 0],
      ["teal", "orange", "sunflower", "burgundy", "square", 26, 15, "dot", 32, 75, "bayer", 20, 0, "line", 24, 45],
      ["purple", "fluorescentOrange", "mint", "midnight", "elliptical", 22, 30, "grain", 0, 0, "dot", 28, 15, "square", 30, 75],
      ["hunterGreen", "brightRed", "flatGold", "indigo", "line", 26, 60, "square", 24, 15, "grain", 0, 0, "dot", 30, 45],
      ["burgundy", "skyBlue", "fluorescentYellow", "black", "dot", 34, 15, "line", 22, 45, "elliptical", 26, 75, "bayer", 18, 0],
      ["midnight", "scarlet", "aqua", "brown", "bayer", 22, 0, "elliptical", 28, 45, "dot", 24, 75, "grain", 0, 0],
      ["crimson", "cornflower", "apricot", "spruce", "grain", 0, 0, "dot", 26, 15, "square", 28, 45, "line", 32, 75],
      ["brown", "fluorescentGreen", "violet", "marineRed", "square", 30, 45, "bayer", 24, 0, "line", 26, 15, "dot", 22, 75],
      ["indigo", "melon", "lightLime", "plum", "line", 32, 30, "dot", 22, 60, "grain", 0, 0, "elliptical", 28, 15],
      ["black", "fluorescentRed", "turquoise", "copper", "dot", 26, 75, "square", 30, 30, "elliptical", 22, 60, "bayer", 20, 0],
      ["marineRed", "lagoon", "bubbleGum", "forest", "elliptical", 30, 15, "line", 28, 75, "dot", 34, 45, "grain", 0, 0],
      ["spruce", "pumpkin", "orchid", "slate", "square", 24, 60, "grain", 0, 0, "bayer", 22, 0, "dot", 28, 30],
    ].map((c) => ({
      inks: c.slice(0, 4),
      screens: [0, 1, 2, 3].map((i) => {
        const [kind, lpi, angle] = c.slice(4 + 3 * i, 7 + 3 * i);
        return { kind, ...(lpi && { lpi }), ...(kind !== "grain" && { angle }) };
      }),
    })),
  };
  if (DECK && MADE[DECK]) {
    const own = MADE[DECK];
    const fetch0 = globalThis.fetch.bind(globalThis);
    globalThis.fetch = async (/** @type {any} */ input, /** @type {any} */ init) => {
      const res = await fetch0(input, init);
      const u = String(input instanceof Request ? input.url : input);
      if (!/(^|\/)decks\/default\.json(\?|$)/.test(u) || !res.ok) return res;
      const deck = await res.json();
      deck.values = deck.values.map((/** @type {any} */ v, /** @type {number} */ i) => ({ ...v, ...own[i % own.length] }));
      return new Response(JSON.stringify(deck), { status: 200, headers: { "content-type": "application/json" } });
    };
  }
  /** The run options the app gave each placement, for an engine whose placements don't keep them. */
  const runOf = new WeakMap();

  // The button.
  const btn = document.createElement("button");
  btn.style.cssText =
    "position:fixed;z-index:2147483647;left:50%;top:calc(env(safe-area-inset-top, 0px) + 6px);transform:translateX(-50%);font:600 14px/1 system-ui,sans-serif;padding:10px 16px;border-radius:999px;border:0;background:#e3120b;color:#fff;opacity:.92;touch-action:manipulation;white-space:nowrap";
  const say = (/** @type {string} */ s) => {
    btn.textContent = s;
  };
  say("● Record");
  for (const k of ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup"])
    btn.addEventListener(k, (e) => e.stopPropagation());
  const add = () => (document.body ? document.body.appendChild(btn) : setTimeout(add, 100));
  add();

  // Anything that fails on the page, recording or not: sent back as it happens (each once), and
  // kept with the recording. A frame that throws never reaches the print, so the picture freezes.
  const failed = (/** @type {string} */ where, /** @type {any} */ e) => {
    let gl = "";
    try {
      const g = R.art?.p?.drawingContext;
      if (g) gl = ` [GL error ${g.getError()}, context ${g.isContextLost() ? "lost" : "alive"}]`;
    } catch {}
    const text = `${where}: ${e?.message ?? e}${gl}\n${e?.stack ?? ""}`.slice(0, 3000);
    if (R.errors.includes(text) || R.errors.length >= 20) return;
    R.errors.push(text);
    if (R.rec) R.rec.errors.push(text);
    const body = JSON.stringify({ at: new Date().toISOString(), href: location.href, ua: navigator.userAgent, recording: !!R.rec, text });
    fetch("/__phone-error", { method: "POST", headers: { "content-type": "application/json" }, body }).catch(() => {});
    if (!R.rec) say("⚠ Error sent to the Mac · Record");
  };
  addEventListener("error", (e) => failed("error", e.error ?? `${e.message} @ ${e.filename}:${e.lineno}:${e.colno}`));
  addEventListener("unhandledrejection", (e) => failed("unhandled rejection", e.reason));

  // Waits until the GPU has finished everything issued so far: a little GPU work on a texture of
  // our own, then a read of it. Leaves the bindings as they were. checkSync() tests on this device
  // that the wait does cover earlier work on other targets.
  const makeSync = (/** @type {WebGL2RenderingContext} */ gl) => {
    const keepT = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const keepD = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const keepR = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 2, gl.RGBA8, 2, 2);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, keepD);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, keepR);
    gl.bindTexture(gl.TEXTURE_2D, keepT);
    const px = new Uint8Array(4);
    return () => {
      const t = gl.getParameter(gl.TEXTURE_BINDING_2D);
      const r = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, r);
      gl.bindTexture(gl.TEXTURE_2D, t);
    };
  };

  // On a context of its own: n heavy draws (times a factor) into one target, then the wait, timed. If the wait grows
  // with n, it covers earlier work on other targets, and the GPU times below mean what they say.
  // The draws blend, so a phone's GPU can't skip the ones underneath.
  const checkSync = () => {
    const c = document.createElement("canvas");
    c.width = c.height = 16;
    const gl = c.getContext("webgl2", { antialias: false });
    if (!gl) return { error: "no WebGL2" };
    const sync = makeSync(gl);
    const sh = (/** @type {number} */ type, /** @type {string} */ src) => {
      const s = /** @type {WebGLShader} */ (gl.createShader(type));
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(
      prog,
      sh(
        gl.VERTEX_SHADER,
        "#version 300 es\nvoid main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }",
      ),
    );
    gl.attachShader(
      prog,
      sh(
        gl.FRAGMENT_SHADER,
        "#version 300 es\nprecision highp float; uniform float uSeed; out vec4 o;\nvoid main() { float a = uSeed; vec2 p = gl_FragCoord.xy; for (int i = 0; i < 24; i++) a += sin(p.x * 0.01 + a) * cos(p.y * 0.01 - a); o = vec4(fract(a) * 0.01, 0.0, 0.0, 0.01); }",
      ),
    );
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return { error: `shader: ${gl.getProgramInfoLog(prog)}` };
    gl.useProgram(prog);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, 1024, 1024);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, 1024, 1024);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const seed = gl.getUniformLocation(prog, "uSeed");
    const run = (/** @type {number} */ n) => {
      const t0 = now();
      for (let i = 0; i < n; i++) {
        gl.uniform1f(seed, i + dice());
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      const t1 = now();
      sync();
      return [r1(t1 - t0), r1(now() - t1)];
    };
    // Sized to this GPU: enough draws that the longest case takes about 30 ms.
    for (let k = 0; k < 3; k++) run(4);
    const per = Math.max(0.03, Math.min(run(8)[1], run(8)[1]) / 8);
    const times = Math.max(1, Math.min(48, Math.round(2 / per)));
    /** @type {Record<number, {issue: number[], wait: number[]}>} */
    const out = {};
    for (let k = 0; k < 3; k++)
      for (const n of [0, 4, 8, 16]) {
        const [issue, wait] = run(n * times);
        out[n] ??= { issue: [], wait: [] };
        out[n].issue.push(issue);
        out[n].wait.push(wait);
      }
    const error = gl.getError();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return { draws: out, times, glError: error };
  };

  // The scene trace: each placement's artwork once (by id), and per drawn frame the view and every
  // placement's position, in draw order ("same" when nothing but the view changed).
  const tracer = (/** @type {any} */ rec) => {
    const ids = new WeakMap();
    let nextId = 0;
    let last = "";
    return (/** @type {any} */ art) => {
      const placed = art.placed.map((/** @type {any} */ pl) => {
        let id = ids.get(pl.artwork);
        if (id === undefined) {
          id = nextId++;
          ids.set(pl.artwork, id);
          rec.artworks[id] = pl.artwork;
        }
        // A copy: an engine that keeps the run changes it in place when it's moved.
        const given = pl.run ?? runOf.get(pl);
        const run = given && Object.keys(given).length ? { ...given } : 0;
        return [id, pl.x, pl.y, pl.scale, pl.rotate, pl.pinned ? 1 : 0, pl.frame ? 1 : 0, run];
      });
      const key = JSON.stringify(placed);
      const same = key === last;
      last = key;
      return same ? "same" : placed;
    };
  };

  // How fast plain JavaScript runs here: a number loop and a loop over small objects, ns per step.
  // (Without the browser's fast compiler it is 10 to 50 times slower: iOS 27 on a plain http page.)
  const jsSpeed = () => {
    const t0 = now();
    let s = 0;
    for (let i = 0; i < 2e7; i++) s += i % 7;
    const t1 = now();
    const objs = Array.from({ length: 1000 }, (_, i) => ({ a: i, b: i * 2, c: [i, i, i, i] }));
    for (let k = 0; k < 2000; k++)
      for (let i = 0; i < 1000; i++) {
        const o = objs[i];
        s += o.a + o.b + o.c[k & 3];
      }
    return { loop: r1(((t1 - t0) * 1e6) / 2e7), objects: r1(((now() - t1) * 1e6) / 2e6), sum: s % 7 };
  };

  // Said on the button before anyone records: without the fast compiler the timings aren't the app's.
  let slow = "";
  {
    const t = now();
    let s = 0;
    for (let i = 0; i < 2e6; i++) s += i % 7;
    if ((now() - t) * 1e6 > 15 * 2e6 && s) slow = "⚠ Slow JavaScript: timings not valid · ";
    if (slow) say(`${slow}● Record`);
  }

  // With ?profile in the address: every method of p5's classes, the engine's objects and the two
  // canvas contexts is counted and timed during the artwork draw and the print (its own time,
  // without the methods it calls; the print's keys start "print "). It slows both, so a profiled
  // recording says where the time goes, not how much.
  const PROFILE = new URLSearchParams(location.search).has("profile");
  /** @type {any} */
  const prof = { on: false, phase: "", n: {}, self: {}, stack: [], draws: 0, ms: 0, prints: 0, printMs: 0 };
  const profiled = new Set();
  const profile = (/** @type {string} */ tag, /** @type {any} */ P) => {
    if (!P || profiled.has(P)) return;
    profiled.add(P);
    for (const k of Object.getOwnPropertyNames(P)) {
      if (k === "constructor") continue;
      const d = Object.getOwnPropertyDescriptor(P, k);
      if (!d || typeof d.value !== "function" || !d.writable) continue;
      const f = d.value;
      const name = `${tag}.${k}`;
      P[k] = function (/** @type {any[]} */ ...a) {
        if (!prof.on) return f.apply(this, a);
        const key = prof.phase + name;
        const fr = { t: now(), kids: 0 };
        prof.stack.push(fr);
        try {
          return f.apply(this, a);
        } finally {
          prof.stack.pop();
          const dt = now() - fr.t;
          prof.n[key] = (prof.n[key] || 0) + 1;
          prof.self[key] = (prof.self[key] || 0) + dt - fr.kids;
          if (prof.stack.length) prof.stack[prof.stack.length - 1].kids += dt;
        }
      };
    }
  };
  const profileAll = (/** @type {any} */ art) => {
    const p5 = /** @type {any} */ (globalThis).p5;
    const proto = Object.getPrototypeOf;
    profile("gl", WebGL2RenderingContext.prototype);
    profile("2d", CanvasRenderingContext2D.prototype);
    profile("2d", /** @type {any} */ (globalThis).OffscreenCanvasRenderingContext2D?.prototype);
    for (const name of ["Framebuffer", "Shader", "Texture", "RendererGL", "Renderer3D", "Renderer", "Geometry", "Matrix", "Graphics", "Image", "Color"])
      profile(`p5.${name}`, p5?.[name]?.prototype);
    let r = art.p?._renderer && proto(art.p._renderer);
    for (let i = 0; r && r !== Object.prototype && i < 4; i++, r = proto(r)) profile("p5.renderer", r);
    profile("p5", p5?.prototype);
    profile("artwork", proto(art));
    profile("press", proto(art.press));
    for (const [k, v] of Object.entries(art))
      if (v && typeof v === "object" && !Array.isArray(v) && v !== art.p && v !== art.press) {
        // The engine's parts: a class's methods, or a plain object of functions (the type setter).
        if (proto(v) !== Object.prototype) profile(`artwork.${k}`, proto(v));
        else if (Object.values(v).some((x) => typeof x === "function")) profile(`artwork.${k}`, v);
      }
  };

  // Times the artwork's draw and its press's print (and, on first use, the sketch's draw function).
  const pressed = new WeakSet();
  const sketches = new WeakSet();
  // A build with the new passes inside (the artwork draws onto plates, the press prints from them)
  // tells per frame what the passes swapped into an older build tell (new-passes.js): what ran, and
  // the print's own counters.
  const builtIn = { on: false, name: "built-in", ran: 0, bakes: 0, compiles: 0 };
  const passes = () => /** @type {any} */ (globalThis).__newPasses ?? (builtIn.on ? builtIn : null);
  const hook = (/** @type {any} */ art) => {
    if (art._plates !== undefined) builtIn.on = true;
    const draw = art.draw.bind(art);
    art.draw = () => {
      const rec = R.rec;
      if (!rec) {
        if (load.done) return draw();
        const t = now();
        try {
          return draw();
        } finally {
          loadDraw(art, t);
        }
      }
      const f = R.frame;
      const root = { t: 0, kids: 0 };
      if (PROFILE) {
        prof.on = true;
        prof.stack.length = 0;
        prof.stack.push(root);
      }
      const t = now();
      try {
        draw();
      } catch (e) {
        prof.on = false;
        if (f) {
          f.art += now() - t;
          f.artCalls++;
        }
        failed("the artwork draw", e);
        throw e;
      }
      const t1 = now();
      if (PROFILE) {
        prof.on = false;
        prof.draws++;
        prof.ms += t1 - t;
        prof.self["(the engine's own code)"] = (prof.self["(the engine's own code)"] || 0) + (t1 - t) - root.kids;
      }
      let gpu = 0;
      if (f?.sync) {
        R.sync();
        gpu = now() - t1;
      }
      const t2 = now();
      let drawn = false;
      let what = 0;
      try {
        drawn = !!art.stats?.drawn;
        if (drawn && art._plates) builtIn.ran |= 1;
        const v = art.press.view;
        const scene = drawn ? rec.trace(art) : null;
        const view = `${v.x} ${v.y} ${v.zoom}`;
        if (drawn) what = scene !== "same" ? 3 : view !== rec.view ? 2 : 1;
        rec.view = view;
        // &marks: the build's parts, summed by what was redrawn: [builds, then the sums of the
        // seven figures above].
        const m = R.marks?.last;
        if (m) {
          R.marks.last = null;
          const sum = ((rec.marks ??= {})[what] ??= [0, 0, 0, 0, 0, 0, 0, 0]);
          sum[0]++;
          for (let i = 0; i < 7; i++) sum[i + 1] += m[i];
        }
        const ts = art.type?.stats ?? {};
        rec.draws.push({
          t: Math.round(t - rec.t0),
          ms: r1(t1 - t),
          drawn,
          pending: art.stats?.pending,
          instances: art.stats?.instances,
          batches: art.stats?.batches,
          kept: art.stats?.kept,
          glyphs: ts.glyphs,
          mtsdf: ts.mtsdf,
          made: ts.fields?.made,
          madeOff: ts.fields?.madeOff,
          view: { x: v.x, y: v.y, zoom: v.zoom },
          scene,
        });
      } catch (e) {
        rec.errors.push(String(e));
      }
      if (f) {
        f.art += t1 - t;
        f.artGpu += gpu;
        f.artCalls++;
        f.what = Math.max(f.what, what);
        f.own += now() - t2;
      } else rec.outside.art += t1 - t;
    };
    const press = art.press;
    if (press && !pressed.has(press)) {
      pressed.add(press);
      const print = press.print.bind(press);
      press.print = (/** @type {any[]} */ ...args) => {
        const f = R.frame;
        if (!R.rec) return print(...args);
        // Held, a frame the app prints without drawing the artwork (nothing moving) draws it too.
        if (f && hold.k >= 0 && !f.artCalls) R.art?.draw();
        const renders = press.renders;
        const root = { t: 0, kids: 0 };
        if (PROFILE) {
          // The print engine's own methods (made by the first print).
          if (press.engine) profile("press.engine", press.engine);
          prof.on = true;
          prof.phase = "print ";
          prof.stack.length = 0;
          prof.stack.push(root);
        }
        const t = now();
        let out;
        try {
          out = print(...args);
          if (press.renders > renders && press.platesCurrent?.()) builtIn.ran |= 2;
          if (press.engine) {
            builtIn.bakes = press.engine.stats.bakes;
            builtIn.compiles = press.engine.stats.compiles;
          }
        } catch (e) {
          prof.on = false;
          prof.phase = "";
          if (f) {
            f.print += now() - t;
            f.printCalls++;
          }
          failed("the print", e);
          throw e;
        }
        const t1 = now();
        if (PROFILE) {
          prof.on = false;
          prof.phase = "";
          prof.prints++;
          prof.printMs += t1 - t;
          prof.self["print (the engine's own code)"] = (prof.self["print (the engine's own code)"] || 0) + (t1 - t) - root.kids;
        }
        if (f) {
          f.print += t1 - t;
          f.printCalls++;
          if (f.sync) {
            R.sync();
            f.printGpu += now() - t1;
          }
        } else R.rec.outside.print += t1 - t;
        return out;
      };
    }
    const p = art.p;
    if (p && typeof p.draw === "function" && !sketches.has(p)) {
      sketches.add(p);
      p.canvas?.addEventListener("webglcontextlost", () => failed("the canvas", "its WebGL context was lost"));
      const frame = p.draw;
      p.draw = function (/** @type {any[]} */ ...args) {
        const rec = R.rec;
        if (!rec || R.frame) {
          try {
            return frame.apply(this, args);
          } catch (e) {
            failed("the sketch's draw", e);
            throw e;
          }
        }
        const f = { art: 0, print: 0, artGpu: 0, printGpu: 0, own: 0, artCalls: 0, printCalls: 0, what: 0 };
        const ab = abSet(rec);
        const inHold = hold.k >= 0;
        if (inHold) R.art?.moved();
        const sync = !!R.sync && (inHold || dice() < rec.rate);
        // What the GPU still had to do from the frame before, waited for first, so it isn't
        // counted as this frame's.
        let before = 0;
        if (sync) {
          const t0 = now();
          R.sync();
          before = now() - t0;
        }
        const told = passes();
        if (told) told.ran = 0;
        const bakes = told?.bakes ?? 0;
        const compiles = told?.compiles ?? 0;
        R.frame = { ...f, sync };
        const t = now();
        try {
          return frame.apply(this, args);
        } catch (e) {
          failed("the sketch's draw", e);
          throw e;
        } finally {
          const t1 = now();
          const g = R.frame;
          R.frame = null;
          let endGpu = 0;
          if (sync) {
            R.sync();
            endGpu = now() - t1;
          }
          // [start, whole, artwork draw, print, GPU after the artwork draw, after the print, after
          // the rest, the recorder's own time, waited for the GPU, what was redrawn (0 nothing,
          // 1 the same scene, 2 the view moved, 3 placements changed), draw calls, print calls,
          // GPU left from the frame before, what the new passes ran (1 the artwork passes, 2 the
          // print; -1 without them), times the new print baked its textures, shaders it compiled,
          // how ?ab's switch stood (1 on, 0 off; -1 without it), the hold it was in (-1 none), its
          // frame in that hold]
          rec.frames.push([
            r1(t - rec.t0),
            r1(t1 - t),
            r1(g.art),
            r1(g.print),
            r1(g.artGpu),
            r1(g.printGpu),
            r1(endGpu),
            r1(g.own),
            sync ? 1 : 0,
            g.what,
            g.artCalls,
            g.printCalls,
            r1(before),
            told ? told.ran : -1,
            (told?.bakes ?? 0) - bakes,
            (told?.compiles ?? 0) - compiles,
            ab,
            inHold ? hold.k : -1,
            inHold ? hold.frame++ : -1,
          ]);
        }
      };
    }
  };

  // The page's load, logged by itself: every artwork draw from the first until type has been sharp
  // (nothing still being made, nothing set softer) for a second and a half, then sent. Times are ms
  // since the page began to load.
  /** @type {any} */
  const load = { done: false, script: Math.round(now()), created: 0, sharp: 0, timer: 0, fonts: [], rows: [] };
  document.fonts?.addEventListener?.("loadingdone", () => load.done || load.fonts.push(Math.round(now())));
  const loadEnd = () => {
    if (load.done) return;
    load.done = true;
    const art = R.art;
    const rows = load.rows;
    const first = rows[0]?.[0] ?? 0;
    const last = rows[rows.length - 1] ?? [];
    const js = jsSpeed();
    const files = performance
      .getEntriesByType("resource")
      .filter((e) => /\.(woff2?|ttf|otf)(\?|$)/.test(e.name))
      .map((e) => [e.name.split("/").pop(), Math.round(e.startTime), Math.round(e.responseEnd)]);
    const text = [
      `load ${new Date().toISOString()}  ${location.href}  engine ${riso.VERSION}  JavaScript ${js.loop} ns a step`,
      `  ms since the page began to load: the engine's script ran ${load.script}, the artwork was made ${load.created}, first draw ${first}, type sharp from ${load.sharp || "never (gave up)"}${load.sharp ? ` (${load.sharp - first} after the first draw)` : ""}`,
      `  fonts: ${files.length} files, the last arrived at ${Math.max(0, ...files.map((f) => f[2]))}; the page's fonts finished loading at ${load.fonts.join(", ") || "–"}`,
      `  artwork draws ${rows.length}, of them ${rows.filter((r) => r[2] || r[3]).length} with type still being made or set softer; stamps made on the main thread ${last[7] ?? 0}, off it ${last[8] ?? 0}; ${art?.placed?.length ?? 0} placements, ${last[5] ?? 0} glyphs on screen at the end`,
    ].join("\n");
    note({ kind: "load", text, js, ...load, timer: undefined, files, ua: navigator.userAgent, window: [innerWidth, innerHeight], dpr: devicePixelRatio });
  };
  const loadDraw = (/** @type {any} */ art, /** @type {number} */ t) => {
    if (!art.stats?.drawn) return;
    const ts = art.type?.stats ?? {};
    const pending = art.stats.pending ? 1 : 0;
    load.rows.push([Math.round(t), r1(now() - t), pending, ts.softer ?? 0, ts.bars ?? 0, ts.glyphs ?? 0, ts.mtsdf ?? 0, ts.fields?.made ?? 0, ts.fields?.madeOff ?? 0]);
    clearTimeout(load.timer);
    if (pending || ts.softer) load.sharp = 0;
    else load.sharp ||= Math.round(t);
    if (now() - load.rows[0][0] > 40000) loadEnd();
    else if (load.sharp) load.timer = setTimeout(loadEnd, 1500);
  };
  /** A note for the Mac (saved beside the recordings, its text printed). */
  const note = (/** @type {any} */ o) =>
    fetch("/__phone-note", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ at: new Date().toISOString(), href: location.href, ...o }) }).then(
      (x) => x.ok,
      () => false,
    );

  // With ?quality=fast (or fastest, normal, full) in the address, the press prints at that display
  // quality whatever the app asked for: "fast" draws the plates with a quarter of normal's pixels and
  // prints as normal does, "fastest" quarters the print's pixels too. What a frame costs in pixels,
  // told by the app's own frame rate.
  const QUALITY = new URLSearchParams(location.search).get("quality");
  // With ?canvas=plain, the sketch's canvas is asked for without multisampling and without keeping
  // its picture after it's shown. p5 asks for both, and a GPU pays for both every frame at the
  // canvas's full size (the multisampled picture is resolved, the kept one copied); the print is
  // drawn into the canvas as one quad that fills it, so neither should show. ?canvas=noaa and
  // ?canvas=nokeep switch off one of the two. ?canvas=set does it p5's own way, as a sketch would:
  // setAttributes right after createCanvas (p5 then makes the canvas again).
  const CANVAS = new URLSearchParams(location.search).get("canvas");
  const NODEPTH = !!new URLSearchParams(location.search).get("nodepth");
  // &density=2: the sketch's canvas at that many pixels a CSS pixel (p5's pixelDensity(), called
  // right after createCanvas as a sketch would), where a phone's own is 3. A print made at 2× then
  // lands on the canvas pixel for pixel, and the browser stretches the canvas to the screen in
  // place of the press's copy. The print itself is made as before.
  const DENSITY = Number(new URLSearchParams(location.search).get("density")) || 0;
  if (CANVAS === "set" || DENSITY) {
    const P = /** @type {any} */ (globalThis).p5?.prototype;
    const create = P?.createCanvas;
    if (create)
      P.createCanvas = function (/** @type {any[]} */ ...args) {
        const made = create.apply(this, args);
        if (args[2] === this.WEBGL) {
          if (CANVAS === "set") this.setAttributes({ antialias: false, preserveDrawingBuffer: false });
          if (DENSITY) this.pixelDensity(DENSITY);
        }
        return made;
      };
  }
  if (CANVAS && CANVAS !== "set") {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = /** @type {any} */ (
      function (/** @type {string} */ type, /** @type {any} */ attrs) {
        let a = attrs;
        if (type === "webgl2" && a) {
          a = { ...a };
          if (CANVAS !== "nokeep") a.antialias = false;
          if (CANVAS !== "noaa") a.preserveDrawingBuffer = false;
          // &nodepth=1: nor a depth and a stencil buffer (p5 asks for both; the print uses neither).
          if (NODEPTH) a.depth = a.stencil = false;
        }
        return get.call(this, type, a);
      }
    );
  }
  // &plates=rg: an ink plate holds two numbers a pixel (the ink's coverage in red, its cut in green)
  // in a texture of four; this stores it as two (RG8). The marks plate, the last, stays as it is.
  // A framebuffer of several textures that were sized with no data is taken for the plates.
  if (new URLSearchParams(location.search).get("plates") === "rg") {
    const P = /** @type {any} */ (WebGL2RenderingContext.prototype);
    /** @type {WeakMap<object, any>} */
    const states = new WeakMap();
    const of = (/** @type {object} */ gl) => {
      let st = states.get(gl);
      if (!st) states.set(gl, (st = { tex: null, sized: new WeakMap(), atts: [] }));
      return st;
    };
    const bindT = P.bindTexture;
    const texI = P.texImage2D;
    const fbT = P.framebufferTexture2D;
    const bindF = P.bindFramebuffer;
    const check = P.checkFramebufferStatus;
    P.bindTexture = function (/** @type {number} */ target, /** @type {any} */ t) {
      if (target === this.TEXTURE_2D) of(this).tex = t;
      return bindT.call(this, target, t);
    };
    P.texImage2D = function (/** @type {any[]} */ ...a) {
      const st = of(this);
      if (a[0] === this.TEXTURE_2D && st.tex) {
        if (a.length === 9 && a[2] === this.RGBA8 && a[8] === null && a[3] > 1) st.sized.set(st.tex, [a[3], a[4]]);
        else st.sized.delete(st.tex);
      }
      return texI.apply(this, a);
    };
    P.bindFramebuffer = function (/** @type {number} */ target, /** @type {any} */ fb) {
      of(this).atts = [];
      return bindF.call(this, target, fb);
    };
    P.framebufferTexture2D = function (/** @type {number} */ target, /** @type {number} */ att, /** @type {number} */ tt, /** @type {any} */ t, /** @type {number} */ level) {
      const st = of(this);
      if (t && st.sized.has(t) && att >= this.COLOR_ATTACHMENT0 && att < this.COLOR_ATTACHMENT0 + 16) st.atts.push([att, t]);
      return fbT.call(this, target, att, tt, t, level);
    };
    P.checkFramebufferStatus = function (/** @type {number} */ target) {
      const st = of(this);
      if (st.atts.length >= 2) {
        const last = Math.max(...st.atts.map((/** @type {any[]} */ x) => x[0]));
        const was = st.tex;
        for (const [att, t] of st.atts) {
          if (att === last) continue;
          const [w, h] = st.sized.get(t);
          bindT.call(this, this.TEXTURE_2D, t);
          texI.call(this, this.TEXTURE_2D, 0, this.RG8, w, h, 0, this.RG, this.UNSIGNED_BYTE, null);
          R.platesRG = (R.platesRG ?? 0) + 1;
        }
        bindT.call(this, this.TEXTURE_2D, was);
        st.atts = [];
      }
      return check.call(this, target);
    };
  }
  // ?ab=copy: which way up the recorder's own copy reads the print (&copyflip=0 turns it over).
  const COPY_FLIP = new URLSearchParams(location.search).get("copyflip") !== "0";
  // Switches for ?ab= that the recorder provides itself, to measure what a part of the frame costs
  // in place (the engine's code is left as it is; none of them is a way to draw):
  //   twice   every draw of the artwork is followed by a twin that makes the same calls (its
  //           attributes pointed again, a uniform sent again, the draw) for one instance far off
  //           the canvas: what the frame's draws cost apart from their pixels
  //   asks    every question to the graphics process (getParameter, isEnabled) is asked twice
  //   blank   the artwork's draws are left out: what the plates cost with nothing drawn on them
  //   papers  only pass 1's draws (the papers) are made
  //   copy    the press's copy of the print onto the canvas is one bare draw of the recorder's own
  //           (three vertices, one texture read a pixel) in place of p5's image(): what p5's way of
  //           drawing an image costs on a canvas this size
  //   build   the artwork builds its frame (every placement's shapes and type, as rows for the
  //           GPU) twice and uses the second: what building the frame costs in the script
  //   onepx   the artwork's draws are all made, but after the plates are cleared only one pixel
  //           may be filled (a scissor): what the artwork costs apart from filling pixels
  //   onedraw pass 2's instances all go in one draw, with the first draw's settings (the wrong
  //           picture): what the number of draws costs, the pixels filled staying about the same
  //   flat    pass 2's shader does none of its shape arithmetic: every pixel a shape's box reaches
  //           is written in full (the wrong picture): what a shape's arithmetic costs a pixel,
  //           apart from reaching the pixel and writing it. (The shader carries a switch for it.)
  //   noboxes the draws that are outlines only are left out: what the pixels inside an outline's
  //           box cost (nearly all of them empty)
  //   bykind  pass 2's shader works out only the shape at hand: the one distance of its kind, type's
  //           lookup for type only, a gradient's ramp for gradients only (the shader carries both
  //           ways and a switch). Meant to be the same picture: after the recording the plates are
  //           drawn both ways on the device and compared byte for byte.
  //   noclip  by kind, and no pixel works out the clip (frames don't clip: the wrong picture where
  //           they did): what the clip's arithmetic costs, done as it is for every pixel
  //   nomask  by kind, and no pixel works out a group's mask shapes (the wrong picture in a masked
  //           group): what the masks cost
  //   clipif  by kind, and the clip is worked out only for a shape that has one (a shape without
  //           has half-sizes of 1e9, and its clip never cuts). Meant to be the same picture.
  //   clipvs  clipif, and the clip's cos and sin come from the vertex shader (once a corner, not
  //           once a pixel). Meant to be the same picture.
  //   pix     the ones meant to be the same picture, together.
  //   pflat   the print's shader writes every pixel grey without its arithmetic or its texture
  //           reads (the wrong picture): what the print's arithmetic costs, apart from reaching
  //           the pixels and what comes after.
  //   pnoise  the print reads none of its noise fields (the wander, the edges, streaks, drift, the
  //           paper's tooth and formation take 0.5 everywhere: the wrong picture): what the noise
  //           texture's reads cost, with five inks 13 a pixel and 3 more for each ink it has
  //   ptable  the print reads no overprint table (the colour is a grey from the inks' coverage:
  //           the wrong picture): what the table's reads cost, 4 a pixel with five inks
  //   pscreen an ink's coverage goes to the table as the plate holds it: no screen, no ink-film
  //           effects, no pinholes (the wrong picture where there is ink): what a pixel with ink
  //           costs beyond a pixel of bare paper
  //   skiptable   the table is read only for the overprints that have a weight at the pixel (a
  //           read weighted by 0 adds 0: with five inks 3 of the 4 reads wherever the last two
  //           inks are absent, bare paper included). Meant to be the same print.
  //   skipink an ink that no draw of the artwork's last frame added to its plate is left out of
  //           the print: its registration, its wander's two noise reads and its plate's read, for
  //           every pixel (its coverage is 0 everywhere). Meant to be the same print.
  //   ppaper  pnoise for the paper only: the two reads of its fine grain (which the tooth uses
  //           too) and the one of its formation take 0.5 (the wrong picture). Of bare paper's 13
  //           noise reads these 3; the two of the grain are the ones that walk the noise tile
  //           far apart from pixel to pixel below a zoom of about 1.
  //   pwander pnoise for the wander only: its two reads an ink take 0.5 (the wrong picture where
  //           the wander shows). 10 of bare paper's 13.
  //   pfilm   pnoise for the ink film only: an ink's edges, streaks and drift take 0.5 (the wrong
  //           picture where there is ink). 3 reads for each ink a pixel has.
  //   fine8   the paper's fine grain is read from one-channel copies of the two channels of the
  //           noise tile it uses (made on the page from the tile itself): the same texels, a
  //           quarter of the memory walked. Meant to be the same print.
  //   noise8  every noise read is from a one-channel copy of its channel (three copies): fine8,
  //           and the same for the wander, the edges, streaks, drift and the paper's formation.
  //           Meant to be the same print.
  //           (Tried on a Mac's GPU and left out: the edges' read of a pixel the screen prints
  //           solid, coverage 0.996 or more, taken at one place of the tile: 0 bytes differ and
  //           a print takes as long. With that read and the screen's arithmetic under a test,
  //           3 to 6 bytes differ by 1 where the wander shows.)
  // The print's last ten are a second body of the print shader's main() under a switch (uPVar),
  // the first body being the shader's own lines. After a recording of one meant to be the same
  // print, the print is made both ways on the device at six zooms and the canvas compared byte
  // for byte.
  // (Tried and left out: the wander's noise read only where the wander shows. The same reads under
  // a test came out a few bytes different on a Mac's GPU.)
  // After a recording of bykind, clipif, clipvs or pix the plates are drawn both ways on the device
  // at four zooms and compared byte for byte.
  const DIAGS = ["twice", "asks", "blank", "papers", "copy", "build", "onepx", "onedraw", "flat", "noboxes", "bykind", "noclip", "nomask", "clipif", "clipvs", "pix", "pflat", "pnoise", "ptable", "pscreen", "skiptable", "skipink", "ppaper", "pwander", "pfilm", "fine8", "noise8"];
  /** The switches pass 2's patched shader carries, and each one's number in its uVar (0: as it is). @type {Record<string, number>} */
  const PIX = { bykind: 1, noclip: 2, nomask: 3, clipif: 4, clipvs: 5, pix: 6 };
  /** Those meant to draw the same picture. */
  const PIX_SAME = ["bykind", "clipif", "clipvs", "pix"];
  /** Whether pix takes the clip's cos and sin from the vertex shader, as clipvs does. */
  const PIX_VS = true;
  /** The print's switches: each a second body of the print shader's main(), used while uPVar is 1. */
  const PRINT = ["pnoise", "ptable", "pscreen", "skiptable", "skipink", "ppaper", "pwander", "pfilm", "fine8", "noise8"];
  /** Those meant to make the same print. */
  const PRINT_SAME = ["skiptable", "skipink", "fine8", "noise8"];
  /** The noise tile's side in texels (drumroll's NOISE_SIZE), for the one-channel copies. */
  const NOISE_SIDE = 512;
  // The print shader with main()'s body twice: its own lines while uPVar is 0, and the lines as
  // the switch changes them while it is 1 (two bodies, not a test at each line: a compiler may
  // work out both sides of a small test, and then nothing would be left out).
  const printSource = (/** @type {string} */ src, /** @type {string} */ which) => {
    const top = "out vec4 color;\nvoid main() {\n";
    const c = src.indexOf(top);
    const body = src.slice(c + top.length, src.lastIndexOf("}"));
    const inks = (body.match(/^ {2}float a\d+ = 0\.0;$/gm) ?? []).length;
    let alt = body;
    let n = 0;
    if (which === "pnoise") {
      alt = body.replace(/texture\(uNoise, \([^;]*?\) \/ [0-9.]+\)\.[rgb]/g, () => {
        n++;
        return "0.5";
      });
      if (alt.includes("uNoise")) n = 0;
    } else if (which === "ptable") {
      const grey = `  acc = vec3(1.0 - (${Array.from({ length: inks }, (_, i) => `a${i}`).join(" + ")}) / ${inks}.0);\n`;
      alt = body.replace(/^ {2}acc \+= texture\(uTable, [^\n]*;\n/gm, () => (n++ ? "" : grey));
    } else if (which === "pscreen") {
      alt = body.replace(/^ {2}float a(\d+) = 0\.0;\n {2}if \(v\1 > 0\.0\) \{\n[\s\S]*?\n {2}\}\n/gm, (_, i) => {
        n++;
        return `  float a${i} = v${i};\n`;
      });
      if (n !== inks) n = 0;
    } else if (which === "skiptable") {
      // Each read's weight is a product of an ink's coverage or of what it leaves: a factor of 0
      // makes the read's share 0 exactly, whatever was read.
      alt = body.replace(/^ {2}(acc \+= texture\(uTable, [^\n]*;)\n/gm, (_, line) => {
        const on = [...line.matchAll(/ \* (?:\(1\.0 - (a\d+)\)|(a\d+))/g)].map((m) => (m[1] ? `${m[1]} < 1.0` : `${m[2]} > 0.0`));
        if (!on.length) return `  ${line}\n`;
        n++;
        return `  if (${on.join(" && ")}) ${line}\n`;
      });
    } else if (which === "ppaper" || which === "pwander" || which === "pfilm") {
      // pnoise for the lines of one group of effects.
      const lines = { ppaper: /^ {2}float (fine|ph) = /, pwander: /^ {2}wx\d+ = /, pfilm: /^ {2}(st\d+ = |float rag\d+ = )/ }[which];
      alt = body.replace(/^[^\n]*$/gm, (line) =>
        lines.test(line)
          ? line.replace(/texture\(uNoise, \([^;]*?\) \/ [0-9.]+\)\.[rgb]/g, () => {
              n++;
              return "0.5";
            })
          : line,
      );
      if (n !== { ppaper: 3, pwander: 2 * inks, pfilm: 3 * inks }[which]) n = 0;
    } else if (which === "fine8" || which === "noise8") {
      // A read of the tile's channel c is the same read of the copy that holds only c.
      const lines = which === "fine8" ? /^ {2}float fine = / : /./;
      alt = body.replace(/^[^\n]*$/gm, (line) =>
        lines.test(line)
          ? line.replace(/texture\(uNoise, (\([^;]*?\) \/ [0-9.]+)\)\.([rgb])/g, (_, at, ch) => {
              n++;
              return `texture(uPNoise${ch.toUpperCase()}, ${at}).r`;
            })
          : line,
      );
      if (n !== (which === "fine8" ? 2 : 3 + 5 * inks) || (which === "noise8" && alt.includes("uNoise,"))) n = 0;
    } else if (which === "skipink") {
      // An ink's lines, from its registration to its coverage, under a test of uPInk (1: a draw
      // added ink to its plate). Left out, its coverage is the 0 it would have come to.
      alt = body.replace(/^ {2}\/\/ Ink (\d+)\n([\s\S]*?)^ {2}float a\1 = 0\.0;\n( {2}if \(v\1 > 0\.0\) \{\n[\s\S]*?\n {2}\}\n)/gm, (_, i, before, block) => {
        n++;
        return `  // Ink ${i}\n  float a${i} = 0.0;\n  if (uPInk[${i}] > 0.5) {\n${before}${block}  }\n`;
      });
      if (n !== inks) n = 0;
    }
    if (c < 0 || !n) throw new Error(`${which}: the print shader isn't as expected`);
    const more = which === "fine8" || which === "noise8" ? "uniform sampler2D uPNoiseR;\nuniform sampler2D uPNoiseG;\nuniform sampler2D uPNoiseB;\n" : "";
    return `${src.slice(0, c)}uniform float uPVar;\nuniform float uPInk[${Math.max(inks, 1)}];\n${more}${top}  if (uPVar < 0.5) {\n${body}  } else {\n${alt}  }\n}\n`;
  };
  // bykind: the rest of pass 2's main(), from the shape's kind on, with each kind's arithmetic
  // under its own branch. What every other kind contributes today is multiplied by 0, so the
  // numbers are the same; the lines are the shader's own, moved.
  const byKind = (/** @type {string} */ rest) => {
    const L = rest.split("\n");
    const at = (/** @type {string} */ a, from = 0) => {
      const n = L.findIndex((l, i) => i >= from && l.startsWith(a));
      if (n < 0) throw new Error(`bykind: no line "${a}"`);
      return n;
    };
    const between = (/** @type {string} */ a, /** @type {string} */ b) => L.slice(at(a), at(b, at(a)) + 1);
    const line = (/** @type {string} */ a) => [L[at(a)]];
    const ind = (/** @type {string[]} */ ls) => ls.map((l) => (l.trim() ? `  ${l}` : l));
    const ihb = line("  vec2 ihb = ");
    line("  m = mix(m, glyphCut, sel(k, 4.0)) * g1.w;");
    const ramp = L[at("  float ramp = ")].trim().replace("float ramp = ", "ramp = ");
    return [
      ...between("  float k = g0.x;", "  vec2 dl = wp - ctr;"),
      "  float d = 0.0;",
      "  if (k < 0.5) {",
      ...ind(between("  float rr = ", "  float dRect = ")),
      "    d = dRect;",
      "  } else if (k < 1.5) {",
      ...ind(between("  vec2 sab = ", "  float dEll = ")),
      "    d = dEll;",
      "  } else if (k < 2.5) {",
      ...ind(between("  vec2 pa = ", "  float dSeg = ")),
      "    d = dSeg;",
      "  } else if (k < 3.5) {",
      ...ind(between("  vec2 C = g1.yz;", "  float dTri = ")),
      "    d = dTri;",
      "  } else if (k < 4.5) {",
      "  } else if (k < 5.5) {",
      ...ind([...ihb, ...between("  float irr = ", "  float dRectLine = ")]),
      "    d = dRectLine;",
      "  } else {",
      ...ind([...ihb, ...between("  vec2 isab = ", "  float dEllLine = ")]),
      "    d = dEllLine;",
      "  }",
      ...between("  float lineLike = ", "  float soft = "),
      ...line("  float m = mix(hard, soft, thin);"),
      "  if (k > 3.5 && k < 4.5) {",
      ...ind(between("  vec2 uvA = g2.xy;", "  float glyphCut = ")),
      "    m = mix(m, glyphCut, sel(k, 4.0));",
      "  }",
      "  m = m * g1.w;",
      ...line("  float fs = s0.x;"),
      ...line("  vec2 sc = s2.xy;"),
      ...line("  vec2 sh = max(s2.zw"),
      ...line("  float isRad = "),
      ...line("  float isGrad = "),
      "  float ramp = 1.0;",
      "  if (isGrad > 0.5) {",
      ...ind([...line("  vec2 lq = "), ...line("  vec2 gdir = "), ...line("  float tLin = "), ...line("  float tRad = ")]),
      `    ${ramp}`,
      "  }",
      ...between("  if (fs > 2.5) {", "  }"),
      ...line("  float cutMark = "),
      ...line("  float mk = "),
      ...L.filter((l) => /^ {2}o\w+ = vec4\(.*\) \* uOn\[\d+\];$/.test(l)),
    ].join("\n");
  };
  // Pass 2's fragment shader with every switch of PIX behind one uniform (uVar): 0 runs the
  // shader's own lines; the others the clip (for every shape, for none, or for those that have
  // one; its cos and sin worked out here or taken from the vertex shader), the masks or not, and
  // the rest by kind.
  const pixSource = (/** @type {string} */ src) => {
    const c = src.indexOf("  // The clip:");
    const m = src.indexOf("  // A group's mask shapes");
    const i = src.indexOf("  float k = g0.x;\n");
    const cs = "  float ccs = cos(c1.x);\n  float csn = sin(c1.x);\n";
    if (c < 0 || m < c || i < m || !src.slice(c, m).includes(cs) || !src.includes("flat in vec4 c1;\n")) throw new Error("pix: the shader's clip and masks aren't where they were");
    const clip = src.slice(c, m);
    const mask = src.slice(m, i);
    const rest = src.slice(i, src.lastIndexOf("}"));
    const fromVs = PIX_VS ? "uVar > 4.5" : "uVar > 4.5 && uVar < 5.5";
    const clipVs = clip.replace(cs, `  float ccs = vClipCS.x;\n  float csn = vClipCS.y;\n  if (!(${fromVs})) {\n    ccs = cos(c1.x);\n    csn = sin(c1.x);\n  }\n`);
    const head = src.slice(0, c).replace("uniform float uGrow;\n", "uniform float uGrow;\nuniform float uVar;\n").replace("flat in vec4 c1;\n", "flat in vec4 c1;\nflat in vec2 vClipCS;\n");
    return `${head}  if (uVar < 0.5) {\n${clip}${mask}${rest}  } else {\n  if (uVar < 1.5 || (uVar > 2.5 && uVar < 3.5) || (uVar > 3.5 && c0.z < 1.0e8)) {\n${clipVs}  }\n  if (uVar < 2.5 || uVar > 3.5) {\n${mask}  }\n${byKind(rest)}\n  }\n}\n`;
  };
  // The shaders are patched as they're given to the GPU, whenever that is: pass 2's two (the
  // vertex shader passes the clip's cos and sin on), or the print's for pflat.
  /** @type {{which: string, pass2: any, programs: Map<any, any>, prints: Set<any>, printPrograms: Map<any, any>, force: number | null, forceP: number | null, inks: Float32Array | null, inkLocs: Map<any, any>}} */
  const patched = { which: new URLSearchParams(location.search).get("ab") ?? "", pass2: null, programs: new Map(), prints: new Set(), printPrograms: new Map(), force: null, forceP: null, inks: null, inkLocs: new Map() };
  R.patched = patched;
  if (patched.which in PIX || patched.which === "pflat" || PRINT.includes(patched.which)) {
    const P = WebGL2RenderingContext.prototype;
    const source = P.shaderSource;
    const attach = P.attachShader;
    P.shaderSource = function (shader, src) {
      try {
        if (patched.which === "pflat") {
          const top = "out vec4 color;\nvoid main() {\n";
          if (src.includes("uniform sampler2D uPlate0;") && src.includes(top)) {
            src = src.replace(top, `uniform float uPFlat;\n${top}  if (uPFlat > 0.5) {\n    color = vec4(0.5, 0.5, 0.5, 1.0);\n    return;\n  }\n`);
            patched.prints.add(shader);
          }
        } else if (PRINT.includes(patched.which)) {
          if (src.includes("uniform sampler2D uPlate0;") && src.includes("out vec4 color;\nvoid main() {\n")) {
            src = printSource(src, patched.which);
            patched.prints.add(shader);
          }
        } else if (src.includes("flat out vec4 c1;\n") && src.includes("  gl_Position = place(q, iPlace.x);\n")) {
          src = src.replace("flat out vec4 c1;\n", "flat out vec4 c1;\nflat out vec2 vClipCS;\n").replace("  gl_Position = place(q, iPlace.x);\n", "  vClipCS = vec2(cos(i7.w), sin(i7.w));\n  gl_Position = place(q, iPlace.x);\n");
        } else if (src.includes("oMarks = vec4(vPinned") && src.includes("  float k = g0.x;\n")) {
          src = pixSource(src);
          patched.pass2 = shader;
        }
      } catch (e) {
        R.errors.push(String(e));
      }
      return source.call(this, shader, src);
    };
    P.attachShader = function (program, shader) {
      if (shader === patched.pass2) patched.programs.set(program, null);
      if (patched.prints.has(shader)) patched.printPrograms.set(program, null);
      return attach.call(this, program, shader);
    };
  }
  const bareCopy = (/** @type {any} */ art) => {
    const p = art.p;
    const image = p.image;
    /** @type {any} */
    let made = null;
    const st = { copies: 0 };
    R.copy = st;
    const make = (/** @type {WebGL2RenderingContext} */ gl) => {
      const sh = (/** @type {number} */ type, /** @type {string} */ src) => {
        const x = /** @type {WebGLShader} */ (gl.createShader(type));
        gl.shaderSource(x, src);
        gl.compileShader(x);
        return x;
      };
      const pr = /** @type {WebGLProgram} */ (gl.createProgram());
      // The framebuffer's picture as p5 shows it: its first row at the top of the canvas.
      gl.attachShader(
        pr,
        sh(
          gl.VERTEX_SHADER,
          `#version 300 es
out vec2 v;
void main() {
  vec2 c = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v = vec2(c.x, ${COPY_FLIP ? "1.0 - c.y" : "c.y"});
  gl_Position = vec4(c * 2.0 - 1.0, 0.0, 1.0);
}`,
        ),
      );
      gl.attachShader(
        pr,
        sh(
          gl.FRAGMENT_SHADER,
          `#version 300 es
precision highp float;
uniform sampler2D t;
in vec2 v;
out vec4 o;
void main() { o = texture(t, v); }`,
        ),
      );
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(`copy: ${gl.getProgramInfoLog(pr)}`);
      return { gl, pr, t: gl.getUniformLocation(pr, "t"), vao: gl.createVertexArray() };
    };
    p.image = function (/** @type {any} */ img, /** @type {any[]} */ ...rest) {
      const tex = art._copy && img === art.press?.cache ? img.colorTexture : null;
      if (!tex) return image.call(this, img, ...rest);
      const gl = /** @type {WebGL2RenderingContext} */ (p.drawingContext);
      if (made?.gl !== gl) made = make(gl);
      // p5 remembers its own shader as the one in use, so everything goes back as it was.
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
      const unit = gl.getParameter(gl.ACTIVE_TEXTURE);
      gl.activeTexture(gl.TEXTURE0);
      const bound = gl.getParameter(gl.TEXTURE_BINDING_2D);
      gl.useProgram(made.pr);
      gl.bindVertexArray(made.vao);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(made.t, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, bound);
      gl.activeTexture(unit);
      gl.bindVertexArray(vao);
      gl.useProgram(program);
      st.copies++;
    };
  };
  // &marks: where the artwork's frame build spends its time, by the page's clock, with the engine's
  // code left as it is and nothing done twice. Marks: the build's start and end; the type setter's
  // start of a frame; every text object's emit (summed); the scene's end (buildScene returns
  // Float32Array.from(masks)); the batching's start (batch() begins with Array.from of 4096 cells).
  // The clock steps by a whole ms on an iPhone: a mean over many frames is still true (a part's
  // start and end land anywhere within their ms), one frame's figure is not.
  const MARKS = new URLSearchParams(location.search).has("marks");
  const marks = (/** @type {any} */ art) => {
    /** @type {any} */
    const st = { on: false, scene: 0, batch: 0, text: 0, calls: 0, typeFrame: 0, last: null };
    R.marks = st;
    const ffrom = Float32Array.from;
    Float32Array.from = function (/** @type {any[]} */ ...a) {
      if (st.on && !st.scene) st.scene = now();
      return ffrom.apply(this, /** @type {any} */ (a));
    };
    const afrom = Array.from;
    Array.from = function (/** @type {any[]} */ ...a) {
      if (st.on && !st.batch && a[0]?.length === 4096) st.batch = now();
      return afrom.apply(this, /** @type {any} */ (a));
    };
    const type = art.type;
    const emit = type.emitText;
    type.emitText = function (/** @type {any[]} */ ...a) {
      if (!st.on) return emit.apply(this, a);
      const t = now();
      try {
        return emit.apply(this, a);
      } finally {
        st.text += now() - t;
        st.calls++;
      }
    };
    const frame = type.frame;
    type.frame = function (/** @type {any[]} */ ...a) {
      if (!st.on) return frame.apply(this, a);
      const t = now();
      try {
        return frame.apply(this, a);
      } finally {
        st.typeFrame += now() - t;
      }
    };
    const build = art.buildFrame;
    art.buildFrame = function () {
      st.on = true;
      st.scene = st.batch = st.text = st.calls = st.typeFrame = 0;
      const t0 = now();
      try {
        return build.call(this);
      } finally {
        const t1 = now();
        st.on = false;
        // [whole, the type setter's start of a frame, text emits, how many, the scene (with the
        // two before), from the scene's end to the batching's start, from there to the end]
        st.last = [t1 - t0, st.typeFrame, st.text, st.calls, (st.scene || t1) - t0, st.scene && st.batch ? st.batch - st.scene : 0, st.batch ? t1 - st.batch : 0];
      }
    };
  };
  // Switches of the engine's own that ?ab= reaches through the artwork: `bare` is the press's
  // (its own copy of the print onto the canvas), `all` that and the kept rows together, `lean`
  // the press's (the print reads the edges' noise at one point where the edges don't show), `best`
  // is `all` and pass 2's own form together (in an engine that has that form).
  const together = (/** @type {any} */ art) => {
    /** @type {Record<string, (on: boolean) => void>} */
    const sets = {
      bare: (on) => {
        art.press._bare = on;
      },
      all: (on) => {
        art.press._bare = on;
        art._reuse = on;
      },
      lean: (on) => {
        art.press._lean = on;
      },
    };
    if ("_own" in art) {
      sets.best = (on) => {
        art.press._bare = on;
        art._reuse = on;
        art._own = on;
      };
    }
    for (const [name, set] of Object.entries(sets)) {
      let now = false;
      Object.defineProperty(art, `_${name}`, {
        configurable: true,
        get: () => now,
        set: (on) => {
          now = !!on;
          set(now);
        },
      });
    }
  };
  /** Switches that are off in the engine as released: a recording leaves them off. */
  const OFF_AFTER = ["reuse", "bare", "all", "own", "best"];
  const diagnose = (/** @type {any} */ art) => {
    const which = new URLSearchParams(location.search).get("ab") ?? "";
    if ("_reuse" in art && art.press && "_bare" in art.press) together(art);
    if (!DIAGS.includes(which)) return;
    art[`_${which}`] = false;
    if (which === "copy") return bareCopy(art);
    if (which === "build") {
      const build = art.buildFrame;
      const st = { builds: 0 };
      R.build = st;
      art.buildFrame = function () {
        if (art._build) {
          build.call(this);
          st.builds++;
        }
        return build.call(this);
      };
      return;
    }
    // skipink: which plates the artwork's last draw added ink to (a draw that knocks out, or writes
    // only the cut, adds none; an inverted drum prints where its plate is empty, so it always counts).
    if (which === "skipink") {
      const watch = (/** @type {any} */ drawing) => {
        const draw = drawing.draw;
        drawing.draw = (/** @type {any} */ target, /** @type {any} */ f, /** @type {any} */ o) => {
          if (target === art.plates) {
            const on = new Float32Array(target.inks);
            for (const d of f.draws) {
              if (!d.count || d.blend === "marks") continue;
              for (const j of d.inks) if (d.amounts[j] > 0) on[j] = 1;
            }
            art.press.drums.forEach((/** @type {any} */ drum, /** @type {number} */ j) => {
              if (drum.uniforms?.invert) on[j] = 1;
            });
            patched.inks = on;
          }
          return draw(target, f, o);
        };
      };
      let drawing = art.drawing;
      if (drawing) watch(drawing);
      Object.defineProperty(art, "drawing", {
        configurable: true,
        get: () => drawing,
        set: (v) => {
          drawing = v;
          if (v) watch(v);
        },
      });
    }
    /** @type {any} */
    const st = { gl: null, inArt: false, inPasses: false, scissored: false, programs: 0, ptr: new Map(), u1: null, uv: null, twins: 0, flatShader: null, flatProgram: null, flatLoc: null };
    R.diag = st;
    const install = (/** @type {any} */ gl) => {
      st.gl = gl;
      const P = WebGL2RenderingContext.prototype;
      const vap = P.vertexAttribPointer.bind(gl);
      const bind = P.bindBuffer.bind(gl);
      const drawI = P.drawArraysInstanced.bind(gl);
      const u1f = P.uniform1f.bind(gl);
      const u1fv = P.uniform1fv.bind(gl);
      const use = P.useProgram.bind(gl);
      const drawA = P.drawArrays.bind(gl);
      const active = P.activeTexture.bind(gl);
      // fine8, noise8: one-channel copies of the noise tile's red, green and blue, bound to units
      // of their own when the print draws (the tile is whatever the print has bound for uNoise by
      // then).
      /** @type {{program: any, unit: number, copies: any[] | null, set: Set<any>, error: string}} */
      const f8 = { program: null, unit: gl.TEXTURE0, copies: null, set: new Set(), error: "" };
      const UNITS = [12, 13, 14];
      const fine8 = (/** @type {any} */ program) => {
        if (!f8.copies) {
          const at = gl.getUniform(program, gl.getUniformLocation(program, "uNoise"));
          active(gl.TEXTURE0 + at);
          const tile = getP(gl.TEXTURE_BINDING_2D);
          const was = { fb: getP(gl.FRAMEBUFFER_BINDING), align: getP(gl.UNPACK_ALIGNMENT), flip: getP(gl.UNPACK_FLIP_Y_WEBGL), pre: getP(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) };
          const fb = gl.createFramebuffer();
          gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tile, 0);
          const px = new Uint8Array(NOISE_SIDE * NOISE_SIDE * 4);
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) gl.readPixels(0, 0, NOISE_SIDE, NOISE_SIDE, gl.RGBA, gl.UNSIGNED_BYTE, px);
          else f8.error = "fine8: the noise tile can't be read";
          gl.bindFramebuffer(gl.FRAMEBUFFER, was.fb);
          gl.deleteFramebuffer(fb);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          const copy = (/** @type {number} */ channel, /** @type {number} */ unit) => {
            const one = new Uint8Array(NOISE_SIDE * NOISE_SIDE);
            for (let i = 0; i < one.length; i++) one[i] = px[4 * i + channel];
            const t = gl.createTexture();
            active(gl.TEXTURE0 + unit);
            gl.bindTexture(gl.TEXTURE_2D, t);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, NOISE_SIDE, NOISE_SIDE, 0, gl.RED, gl.UNSIGNED_BYTE, one);
            for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
            return t;
          };
          f8.copies = UNITS.map((unit, channel) => copy(channel, unit));
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, was.align);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, was.flip);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, was.pre);
          if (f8.error) R.errors.push(f8.error);
        }
        if (!f8.set.has(program)) {
          f8.set.add(program);
          ["uPNoiseR", "uPNoiseG", "uPNoiseB"].forEach((name, i) => gl.uniform1i(gl.getUniformLocation(program, name), UNITS[i]));
        }
        UNITS.forEach((unit, i) => {
          active(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, /** @type {any[]} */ (f8.copies)[i]);
        });
        active(f8.unit);
      };
      if (which === "fine8" || which === "noise8") {
        gl.activeTexture = (/** @type {number} */ unit) => {
          f8.unit = unit;
          return active(unit);
        };
        gl.drawArrays = (/** @type {number} */ mode, /** @type {number} */ first, /** @type {number} */ count) => {
          if (f8.program) fine8(f8.program);
          return drawA(mode, first, count);
        };
      }
      const getP = P.getParameter.bind(gl);
      const isE = P.isEnabled.bind(gl);
      // flat: pass 2's fragment shader gets a switch (uFlat) that writes every plate in full
      // before any arithmetic; it's set each time the program comes into use.
      if (which === "flat") {
        const source = P.shaderSource.bind(gl);
        const attach = P.attachShader.bind(gl);
        gl.shaderSource = (/** @type {any} */ shader, /** @type {string} */ src) => {
          if (src.includes("oMarks = vec4(vPinned") && src.includes("void main() {\n")) {
            const writes = [...src.matchAll(/^ {2}o\w+ = vec4\([^\n]*\) \* uOn\[\d+\];$/gm)].map((m) =>
              m[0].replaceAll("ramp * mk", "1.0").replaceAll("cutMark * mk", "0.0").replace(/\bmk\b/g, "1.0"),
            );
            src = src
              .replace("uniform float uGrow;\n", "uniform float uGrow;\nuniform float uFlat;\n")
              .replace("void main() {\n", `void main() {\n  if (uFlat > 0.5) {\n${writes.join("\n")}\n    return;\n  }\n`);
            st.flatShader = shader;
          }
          return source(shader, src);
        };
        gl.attachShader = (/** @type {any} */ program, /** @type {any} */ shader) => {
          if (shader === st.flatShader) st.flatProgram = program;
          return attach(program, shader);
        };
      }
      const clear = P.clearBufferfv.bind(gl);
      // onepx: once the passes have cleared the plates and the depth, only one pixel may be filled.
      gl.clearBufferfv = (/** @type {number} */ buffer, /** @type {number} */ i, /** @type {any} */ v) => {
        clear(buffer, i, v);
        if (st.inPasses && art._onepx && buffer === gl.DEPTH) {
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(0, 0, 1, 1);
          st.scissored = true;
        }
      };
      // One instance's row, far off the canvas (floats 1 and 2 are where it lies).
      const row = new Float32Array(36);
      row[1] = row[2] = 1e8;
      const far = gl.createBuffer();
      const was = getP(gl.ARRAY_BUFFER_BINDING);
      bind(gl.ARRAY_BUFFER, far);
      P.bufferData.call(gl, gl.ARRAY_BUFFER, row, gl.STATIC_DRAW);
      bind(gl.ARRAY_BUFFER, was);
      gl.vertexAttribPointer = (/** @type {number} */ i, /** @type {number} */ size, /** @type {number} */ type, /** @type {boolean} */ norm, /** @type {number} */ stride, /** @type {number} */ offset) => {
        if (st.inArt) st.ptr.set(i, [size, type, norm, stride, stride ? offset % stride : 0]);
        return vap(i, size, type, norm, stride, offset);
      };
      gl.uniform1f = (/** @type {any} */ loc, /** @type {number} */ v) => {
        if (st.inArt) st.u1 = [loc, v];
        return u1f(loc, v);
      };
      gl.uniform1fv = (/** @type {any} */ loc, /** @type {any} */ v) => {
        if (st.inArt) st.uv = [loc, v];
        return u1fv(loc, v);
      };
      gl.useProgram = (/** @type {any} */ program) => {
        if (st.inArt) {
          st.programs++;
          st.u1 = st.uv = null;
        }
        use(program);
        f8.program = program && patched.printPrograms.has(program) ? program : null;
        if (program && program === st.flatProgram) {
          st.flatLoc ??= gl.getUniformLocation(program, "uFlat");
          u1f(st.flatLoc, art._flat ? 1 : 0);
        }
        if (program && patched.programs.has(program)) {
          if (!patched.programs.get(program)) patched.programs.set(program, gl.getUniformLocation(program, "uVar"));
          u1f(patched.programs.get(program), patched.force ?? (art[`_${which}`] ? (PIX[which] ?? 0) : 0));
        }
        if (program && patched.printPrograms.has(program)) {
          if (!patched.printPrograms.get(program)) patched.printPrograms.set(program, gl.getUniformLocation(program, which === "pflat" ? "uPFlat" : "uPVar"));
          u1f(patched.printPrograms.get(program), patched.forceP ?? (art[`_${which}`] ? 1 : 0));
          if (which === "skipink") {
            if (!patched.inkLocs.has(program)) patched.inkLocs.set(program, gl.getUniformLocation(program, "uPInk[0]"));
            // (Before the artwork's first draw is seen, every ink is worked out.)
            u1fv(patched.inkLocs.get(program), patched.inks ?? new Float32Array(art.press.drums.length).fill(1));
          }
        }
        return;
      };
      gl.drawArraysInstanced = (/** @type {number} */ mode, /** @type {number} */ first, /** @type {number} */ count, /** @type {number} */ n) => {
        if (!st.inArt) return drawI(mode, first, count, n);
        if (art._blank || (art._papers && st.programs > 1)) return;
        drawI(mode, first, count, n);
        if (!art._twice) return;
        // The twin: as the engine's own draw does it (two buffers bound in turn, every attribute
        // pointed, the buffer let go), a uniform of each kind sent again, then the draw.
        // Only what the engine points before each draw: the row (1 to 9) and the depth (10). The
        // corner (0) is pointed once, when the passes are made.
        bind(gl.ARRAY_BUFFER, far);
        for (let i = 1; i <= 9; i++) {
          const a = st.ptr.get(i);
          if (a) vap(i, a[0], a[1], a[2], a[3], a[4]);
        }
        bind(gl.ARRAY_BUFFER, far);
        const d = st.ptr.get(10);
        if (d) vap(10, d[0], d[1], d[2], d[3], 0);
        bind(gl.ARRAY_BUFFER, null);
        if (st.u1) u1f(st.u1[0], st.u1[1]);
        if (st.uv) u1fv(st.uv[0], st.uv[1]);
        drawI(mode, first, count, 1);
        st.twins++;
      };
      gl.getParameter = (/** @type {number} */ x) => {
        if (art._asks && R.frame) getP(x);
        return getP(x);
      };
      gl.isEnabled = (/** @type {number} */ x) => {
        if (art._asks && R.frame) isE(x);
        return isE(x);
      };
    };
    // The passes themselves (drumroll's drawing), wrapped once they exist.
    const passes = () => {
      const dr = art.drawing;
      if (!dr || dr.__diag) return;
      dr.__diag = true;
      const inner = dr.draw;
      dr.draw = (/** @type {any} */ target, /** @type {any} */ frame, /** @type {any} */ o) => {
        if (art._onedraw && frame.draws.length > 1)
          frame = { ...frame, draws: [{ ...frame.draws[0], start: 0, count: frame.instances.length / 36 }] };
        if (art._noboxes) {
          // Kinds 5 and 6 are a rect's and an ellipse's outline (the artwork's scene.js KIND).
          const outline = (/** @type {any} */ d) => {
            for (let i = d.start; i < d.start + d.count; i++) {
              const k = frame.instances[i * 36];
              if (k !== 5 && k !== 6) return false;
            }
            return d.count > 0;
          };
          frame = { ...frame, draws: frame.draws.filter((/** @type {any} */ d) => !outline(d)) };
        }
        st.inPasses = true;
        try {
          return inner(target, frame, o);
        } finally {
          st.inPasses = false;
          if (st.scissored) {
            st.gl.disable(st.gl.SCISSOR_TEST);
            st.scissored = false;
          }
        }
      };
    };
    const draw = art.draw;
    art.draw = function (/** @type {any[]} */ ...args) {
      const gl = art.p?.drawingContext;
      if (gl && gl !== st.gl) install(gl);
      passes();
      st.inArt = true;
      st.programs = 0;
      try {
        return draw.apply(this, args);
      } finally {
        st.inArt = false;
      }
    };
  };

  const make = riso.artwork;

  // ?pictures=<n> (or all), for an engine that places pictures (art.pictures): every card the app
  // places carries a picture on its face, one of n made here in turn (all: each card its own).
  // A picture is 512 × 384, a PNG data URL drawn on a canvas from a seed: a gradient, a light,
  // shapes and grain, in greys. A card is known by its artwork's outline: one frame holding its
  // paper and one frame, the face (the same face is the same card, whatever its ink amounts). The
  // picture goes on the face last, 45% of its width, in the corner where it covers the least of
  // the card's type, fit cover, in the card's first swatch. The app's own artwork isn't touched:
  // place() and set() are handed a copy with the picture, parsed again.
  // The pictures are made as the app parses its cards and held by the artwork from then on, so
  // each is loaded and separated before a card with it is placed, and before the clock starts.
  // With all, four more are made and held than there are cards: a card the app first makes while
  // the clock runs (an instruction card, when it comes up) takes one of those, and nothing is made
  // or loaded then (past the four it is, and the recording counts it: late).
  // The recording says what there was (pictures: at the clock's start and at its end).
  //   &ab=pictures   flips art._pictures each second (with art.changed()): the same session with
  //                  the pictures drawn and not.
  const PICTURES = new URLSearchParams(location.search).get("pictures");
  /** The engine's parse, as it is (the app's calls go through the one that watches for cards, below). */
  const picParse = make.parse;
  const PIC = { w: 512, h: 384, share: 0.45, spare: 4 };
  // ?picstyle=posterize|channels: the pictures separated into several inks in place of one (an
  // engine with those styles): posterize into five drums and bare paper, so a pixel reads two
  // separation textures; channels into four drums, one texture. The swatches are one a drum.
  const PICSTYLE = new URLSearchParams(location.search).get("picstyle") ?? "ink";
  const PICSPACE = new URLSearchParams(location.search).get("picspace") === "1";
  /** @type {Record<string, any>} */
  const PICSW = Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`pic${i}`, { inks: { [i]: 1 } }]));
  /** A picture's separation: the card's own swatch for one ink, the drums' swatches for several. */
  const picSep = (/** @type {string | undefined} */ swatch) =>
    PICSTYLE === "posterize"
      ? { style: "posterize", bands: [0, 0.17, 0.33, 0.5, 0.67, 0.83].map((from, i) => ({ from, ink: i < 5 ? `pic${i}` : null })) }
      : PICSTYLE === "channels"
        ? { style: "channels", channels: { c: "pic0", m: "pic1", y: "pic2", k: "pic3" } }
        : swatch
          ? { style: "ink", inks: [swatch] }
          : { style: "ink" };
  /**
   * (from, parse and set are for checks from outside the page: the app's own artwork behind one
   * with a picture, the engine's parse as it is, and a placement's set() as it is.)
   * @type {{srcs: string[], cards: Map<string, number>, sig: WeakMap<object, number>, of: WeakMap<object, any>, from: WeakMap<object, any>, held: WeakMap<object, Map<number, any>>, failed: string[], late: number, parse: any, set: any}}
   */
  const pics = { srcs: [], cards: new Map(), sig: new WeakMap(), of: new WeakMap(), from: new WeakMap(), held: new WeakMap(), failed: [], late: 0, parse: picParse, set: null };
  R.pictures = pics;
  const picNote = (/** @type {string} */ text) => {
    if (pics.failed.length < 8 && !pics.failed.includes(text)) pics.failed.push(text);
  };
  /** Picture i, as a PNG data URL. */
  const picMake = (/** @type {number} */ i) => {
    const c = document.createElement("canvas");
    c.width = PIC.w;
    c.height = PIC.h;
    const g = /** @type {CanvasRenderingContext2D} */ (c.getContext("2d", { willReadFrequently: true }));
    const rnd = mulberry(7001 + 131 * i);
    const grey = (/** @type {number} */ v) => `rgb(${Math.round(v)},${Math.round(v)},${Math.round(v)})`;
    const a = rnd() * Math.PI * 2;
    const [dx, dy] = [Math.cos(a) * 320, Math.sin(a) * 320];
    const lin = g.createLinearGradient(PIC.w / 2 - dx, PIC.h / 2 - dy, PIC.w / 2 + dx, PIC.h / 2 + dy);
    lin.addColorStop(0, grey(15 + rnd() * 50));
    lin.addColorStop(1, grey(175 + rnd() * 70));
    g.fillStyle = lin;
    g.fillRect(0, 0, PIC.w, PIC.h);
    const [lx, ly] = [rnd() * PIC.w, rnd() * PIC.h];
    const light = g.createRadialGradient(lx, ly, 8, lx, ly, 180 + rnd() * 120);
    light.addColorStop(0, "rgba(255,255,255,0.85)");
    light.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = light;
    g.fillRect(0, 0, PIC.w, PIC.h);
    for (let k = 0; k < 7; k++) {
      g.fillStyle = grey(rnd() * 255);
      g.globalAlpha = 0.55 + rnd() * 0.45;
      const [x, y, r] = [rnd() * PIC.w, rnd() * PIC.h, 18 + rnd() * 70];
      g.beginPath();
      if (k % 3 === 0) g.arc(x, y, r, 0, Math.PI * 2);
      else if (k % 3 === 1) g.rect(x - r, y - r * 0.35, r * 2.4, r * 0.7);
      else {
        g.moveTo(x, y - r);
        g.lineTo(x + r, y + r * 0.8);
        g.lineTo(x - r, y + r * 0.6);
      }
      g.fill();
    }
    g.globalAlpha = 1;
    const d = g.getImageData(0, 0, PIC.w, PIC.h);
    for (let p = 0; p < d.data.length; p += 4) {
      const n = (rnd() - 0.5) * 44;
      d.data[p] += n;
      d.data[p + 1] += n;
      d.data[p + 2] += n;
    }
    g.putImageData(d, 0, 0);
    return c.toDataURL("image/png");
  };
  /** A card's face in its artwork: the one frame beside its paper (under a group, if it's masked). */
  const picFace = (/** @type {any} */ a) => {
    const top = a?.items?.length === 1 ? a.items[0] : null;
    if (top?.type !== "frame" || !Array.isArray(top.items)) return null;
    const inner = top.items.length === 1 && top.items[0]?.type === "group" ? top.items[0].items : top.items;
    if (!Array.isArray(inner) || !inner.some((/** @type {any} */ o) => o?.type === "rect" && o.swatch === "paper")) return null;
    const faces = inner.filter((/** @type {any} */ o) => o?.type === "frame" && Array.isArray(o.items));
    return faces.length === 1 ? faces[0] : null;
  };
  /** Holds picture p on an artwork, so it's loaded and separated whether a card carries it yet or not. */
  const picHold = (/** @type {any} */ art, /** @type {number} */ p) => {
    if (!art?.pictures) return;
    let held = pics.held.get(art);
    if (!held) pics.held.set(art, (held = new Map()));
    if (held.has(p)) return;
    const of = { items: [{ type: "image", image: "picture", separation: picSep() }], images: { picture: { src: pics.srcs[p], width: PIC.w, height: PIC.h } }, swatches: PICSTYLE === "ink" ? undefined : PICSW };
    held.set(p, art.pictures.hold(of));
  };
  /** Which picture an artwork carries (made, and held, when its card is first seen); -1: not a card. */
  const picOf = (/** @type {any} */ a) => {
    if (!a || typeof a !== "object") return -1;
    let p = pics.sig.get(a);
    if (p !== undefined) return p;
    const face = picFace(a);
    p = -1;
    if (face) {
      const sig = JSON.stringify(face, (k, v) => (k === "inks" ? undefined : v));
      let card = pics.cards.get(sig);
      if (card === undefined) pics.cards.set(sig, (card = pics.cards.size));
      const n = Math.max(1, Math.floor(Number(PICTURES)) || 1);
      p = PICTURES === "all" ? card : card % n;
      // As many as asked for; with all, one a card and, until the clock starts, the spare ones.
      const want = PICTURES === "all" ? p + 1 + (R.rec ? 0 : PIC.spare) : n;
      while (pics.srcs.length < want) {
        if (R.rec) pics.late++;
        pics.srcs.push(picMake(pics.srcs.length));
        picHold(R.art, pics.srcs.length - 1);
      }
    }
    pics.sig.set(a, p);
    return p;
  };
  /** A card's artwork with its picture on its face; anything else as it is. */
  const picWith = (/** @type {any} */ a) => {
    if (!a || typeof a !== "object") return a;
    let out = pics.of.get(a);
    if (out !== undefined) return out;
    out = a;
    try {
      const p = picOf(a);
      if (p >= 0) {
        const doc = JSON.parse(JSON.stringify(a));
        const face = picFace(doc);
        // The card's first swatch with ink; a card without one gets a swatch of its first ink.
        let swatch = Object.keys(doc.swatches ?? {}).find((id) => id !== "paper" && Object.keys(doc.swatches[id]?.inks ?? {}).length);
        if (!swatch) {
          const first = (/** @type {any[]} */ items) => {
            for (const o of items ?? []) {
              const inks = o?.inks && Object.keys(o.inks).length ? o.inks : first(o?.items);
              if (inks) return inks;
            }
            return null;
          };
          const inks = first(face.items);
          if (inks) {
            swatch = "picture";
            doc.swatches = { ...doc.swatches, picture: { inks } };
          }
        }
        // Where the card's type is: each text's box turned about its middle, as a box upright.
        /** @type {number[][]} */
        const type = [];
        const walk = (/** @type {any[]} */ items, /** @type {number} */ ox, /** @type {number} */ oy) => {
          for (const o of items ?? []) {
            if (o?.type === "text") {
              const t = ((o.rotate ?? 0) * Math.PI) / 180;
              const [hw, hh] = [(Math.abs(Math.cos(t)) * o.w + Math.abs(Math.sin(t)) * o.h) / 2, (Math.abs(Math.sin(t)) * o.w + Math.abs(Math.cos(t)) * o.h) / 2];
              const [cx, cy] = [ox + o.x + o.w / 2, oy + o.y + o.h / 2];
              type.push([cx - hw, cy - hh, cx + hw, cy + hh]);
            } else if (o?.items) walk(o.items, ox + (o.x ?? 0), oy + (o.y ?? 0));
          }
        };
        walk(face.items, 0, 0);
        const w = face.w * PIC.share;
        const h = (w * PIC.h) / PIC.w;
        const m = face.w * 0.05;
        const [x1, y1] = [face.w - m - w, face.h - m - h];
        let best = [x1, y1];
        let least = Infinity;
        for (const [x, y] of [[x1, y1], [m, y1], [x1, m], [m, m], [(face.w - w) / 2, y1], [(face.w - w) / 2, m]]) {
          let over = 0;
          for (const b of type) over += Math.max(0, Math.min(x + w, b[2]) - Math.max(x, b[0])) * Math.max(0, Math.min(y + h, b[3]) - Math.max(y, b[1]));
          if (over < least) [least, best] = [over, [x, y]];
        }
        // ?picspace=1: a card where the picture would cover its type goes without one.
        const crowded = PICSPACE && least > 0.02 * w * h;
        if (crowded) picNote("a card left without a picture: it would cover its type");
        else if (swatch && face.w > 0) {
          const r2 = (/** @type {number} */ v) => Math.round(v * 100) / 100;
          face.items.push({ type: "image", image: "picture", x: r2(best[0]), y: r2(best[1]), w: r2(w), h: r2(h), fit: "cover", corner: r2(face.w * 0.015), separation: picSep(swatch) });
          if (PICSTYLE !== "ink") doc.swatches = { ...doc.swatches, ...PICSW };
          doc.images = { picture: { src: pics.srcs[p], width: PIC.w, height: PIC.h } };
          const r = picParse(doc);
          if (r.artwork) {
            out = r.artwork;
            pics.from.set(out, a);
          } else picNote(`a card with its picture doesn't parse: ${r.errors?.[0]?.path}: ${r.errors?.[0]?.message}`);
        } else picNote("a card without an ink for its picture");
      }
    } catch (e) {
      picNote(`a card's picture: ${e}`);
    }
    pics.of.set(a, out);
    return out;
  };
  /** An artwork made by the app: its cards placed with their pictures, the pictures known so far held. */
  const picturesOn = (/** @type {any} */ art) => {
    if (!art.pictures) return picNote("pictures=: this engine places no pictures");
    const place = art.place;
    art.place = function (/** @type {any} */ a, /** @type {any[]} */ ...rest) {
      const pl = place.call(this, picWith(a), ...rest);
      const proto = Object.getPrototypeOf(pl);
      if (!Object.hasOwn(proto, "__pictures")) {
        const set = proto.set;
        pics.set = set;
        Object.defineProperty(proto, "__pictures", { value: true });
        proto.set = function (/** @type {any} */ b, /** @type {any[]} */ ...more) {
          return set.call(this, picWith(b), ...more);
        };
      }
      return pl;
    };
    pics.srcs.forEach((_, p) => picHold(art, p));
  };
  /** What there is now, for the recording; with `draws`, the artwork drawn once with and once without. */
  const picturesNow = (/** @type {boolean} */ draws) => {
    const art = R.art;
    if (!PICTURES || !art) return null;
    const made = pics.srcs;
    /** @type {any} */
    const o = { asked: PICTURES, style: PICSTYLE, cards: pics.cards.size, pictures: made.length, late: pics.late, size: [PIC.w, PIC.h], chars: [Math.min(...made.map((u) => u.length)), Math.max(...made.map((u) => u.length))], notes: [...pics.failed] };
    if (!art.pictures) return o;
    o.held = art.pictures.count();
    o.loading = art.pictures.pending;
    o.errors = Object.values(art.pictures.errors()).slice(0, 4);
    o.placed = art.placed.filter((/** @type {any} */ pl) => pl.held?.length).length;
    if (draws) {
      const was = art._pictures;
      const drawn = (/** @type {boolean} */ on) => {
        art._pictures = on;
        art.changed();
        art.lastKey = "";
        art.draw();
        return [art.stats.batches, art.stats.instances];
      };
      try {
        o.drawsWith = drawn(true);
        o.drawsWithout = drawn(false);
      } finally {
        art._pictures = was;
        art.changed();
      }
    }
    return o;
  };
  if (PICTURES) {
    make.parse = (/** @type {any[]} */ ...args) => {
      const r = picParse(...args);
      try {
        if (r?.artwork) picOf(r.artwork);
      } catch (e) {
        picNote(`a card seen: ${e}`);
      }
      return r;
    };
  }

  /** Keeps the run options given to place() and move() where the engine's placements don't. */
  const keepRuns = (/** @type {any} */ art) => {
    const place = art.place.bind(art);
    art.place = (/** @type {any} */ artwork, /** @type {any} */ options = {}) => {
      const pl = place(artwork, options);
      if (!pl || "run" in pl) return pl;
      if (options.run) runOf.set(pl, { ...options.run });
      const move = pl.move.bind(pl);
      pl.move = (/** @type {any} */ o) => {
        if (o?.run) runOf.set(pl, { ...runOf.get(pl), ...o.run });
        return move(o);
      };
      return pl;
    };
  };

  riso.artwork = Object.assign((/** @type {any[]} */ ...args) => {
    R.board = args[1]?.board ?? null;
    /** @type {any} */
    let art;
    try {
      art = make(...args);
    } catch (e) {
      // An engine without the board rejects it; the app passes it while its run features are on
      // (it takes it out before taking such a release), so it's taken out here.
      if (R.board === null || !/`board`/.test(String(e))) throw e;
      const { board: _, ...rest } = args[1];
      art = make(args[0], rest);
      R.boardTakenOut = true;
    }
    R.art = art;
    if (RUNSOFF) art._runs = false;
    if (QUALITY && art.press?.display) art.press.display.quality = QUALITY;
    load.created ||= Math.round(now());
    try {
      if (PICTURES) picturesOn(art);
      keepRuns(art);
      hook(art);
      diagnose(art);
      if (MARKS) marks(art);
      if (PROFILE) profileAll(art);
    } catch (e) {
      R.hookError = String(e);
    }
    return art;
  }, make);

  // Sessions that can be played again, so that what happens on the phone is the same every time.
  // The page keeps a log of its session from the moment it begins to load: what the browser had
  // kept for the app (its saved board), every touch and key with its time, the random numbers the
  // app drew, and where every placement was each second. Every recording carries that log, and
  // the Mac keeps it as a script (under the recording's name, and as "last"); a script can also be
  // written without a hand (phone-script.mjs).
  //   ?capture=<name>  records by itself, from a fixed moment after the page began to load (touches
  //                    before it don't count) for ?seconds (30). Nothing the app saves meanwhile
  //                    reaches the browser's real storage. The script is kept under that name.
  //   ?script=<name>   starts from the script's saved board and plays its touches back at the same
  //                    moments, by itself, real touches shut out: what came before the recording
  //                    first, then the recorded part, which is recorded again. The app gets the
  //                    script's random numbers (past them, or for a written script, numbers from a
  //                    fixed seed, set again at each press). It says how far every second was from
  //                    the script's own session.
  //                    A captured or played page is alone: its live connections never open.
  //   ?appruns=1       the app's per-card run features on (it turns them off under engine=beta);
  //                    every recording says whether they were on (appRuns) and each frame's runs.
  //   &deck=made       the app's deck with values in their own inks and screens (see MADE above)
  //   &ab=runs         (with appruns=1) every run feature on and off in turn; ab=runsTint,
  //                    runsNumber, runsBand, runsPrint one part of them (the rest on).
  //   &ab=printRows    (with appruns=1) one part of the print's run work, all else on: each ink's
  //                    rows at the pixel's run (off: the press's); ab=printBlock the runs in the
  //                    uniform block while they fit (off: in the runs texture, the same print);
  //                    printSheet an own sheet's rows worked out per pixel (off: read, as
  //                    made on the CPU); printClip the clip reads; printTable the run's table.
  //   &ab=same         a switch that changes nothing (each flip as above): the A/A.
  //   &runs=4&alt=canvas:plain  plays it four times, the alternative on every second run
  //                    (alt=port:8098 takes turns with the recorder on that port); the Mac compares
  //                    the runs, the same second of the session in each.
  const Q = new URLSearchParams(location.search);
  const CAPTURE = Q.get("capture");
  const SCRIPT = Q.get("script");
  const STAGED = CAPTURE || SCRIPT;
  const RUNS = Number(Q.get("runs")) || 1;
  const RUN = Number(Q.get("run")) || 0;
  // With ?ab=<switch> as well (below) and no alt, every second run flips the switch in the other
  // order, so each second of the session is met with the switch on in one run and off in the next.
  const ALT_ASKED = Q.get("alt") || (SCRIPT && Q.get("ab") && RUNS > 1 ? "abflip:1" : "");
  const ALT = ALT_ASKED.split(",").filter(Boolean).map((v) => v.split(":"));
  const INPUTS = ["pointerdown", "pointermove", "pointerup", "pointercancel", "click", "dblclick", "keydown", "keyup", "input"];
  const DEVICE = /iPhone|iPad|Android/.exec(navigator.userAgent)?.[0] ?? "desktop";
  const SEED = 20261212;
  btn.dataset.recorder = "1";
  /** The page's session since it began to load: what a script is made from. @type {any} */
  const session = { storage: {}, events: [], draws: [[]], marks: [], presses: 0, down: new Map(), full: false };
  /** A captured or played session. @type {any} */
  // ?hold=8.8,13.5,17 (seconds into the recording) &holdfor=15: at each, a played session stops
  // feeding touches and the app's clock stands still: the same scene, drawn again every frame as
  // when a card moves (art.moved()), the GPU waited for in every frame, and ?ab's switch set per
  // block of HOLD_FLIP frames, on off off on (so a drift, and what a flip leaves in the block after
  // it, fall on both settings alike; on the whole outside the holds). Then the session goes on
  // where it stood. The report pairs blocks 2j and 2j + 1: the switch's cost on one scene.
  const HOLDS = (Q.get("hold") || "")
    .split(",")
    .filter(Boolean)
    .map(Number)
    .filter((v) => v >= 0)
    .sort((a, b) => a - b);
  const HOLD_MS = (Number(Q.get("holdfor")) || 15) * 1000;
  const HOLD_FLIP = 8;
  // ?getters=1: once the recording ends, each GL state read the engine makes timed on this device,
  // just after an artwork draw (when a read that goes to the GPU process waits for what it hasn't
  // taken in yet) and straight after that, a frame apart (rec.getters, and a note).
  const GETTERS = Q.has("getters");
  const hold = { k: -1, next: 0, frame: 0, start: 0, zooms: /** @type {number[]} */ ([]) };
  const stage = { start: 8000, seconds: Number(Q.get("seconds")) || 30, series: Q.get("series") || Date.now().toString(36), on: false, begun: false, over: !STAGED, late: false, hold: 0, next: 0, fired: 0, missed: 0, drawn: 0, seeded: 0, want: null, against: "", marks: [], script: null, failed: "", after: null, said: "" };

  // The app's random numbers: logged as they are drawn, by the press they followed. A played
  // session gets the script's back in the same order.
  const random = Math.random;
  let seeded = mulberry(SEED);
  let drawn = 0;
  Math.random = () => {
    stage.drawn++;
    if (!SCRIPT) {
      const v = random();
      if (!session.full) session.draws[session.presses].push(v);
      return v;
    }
    const list = stage.script?.draws?.[session.presses];
    if (list && drawn < list.length) return list[drawn++];
    stage.seeded++;
    return seeded();
  };
  const press = () => {
    session.draws[++session.presses] = [];
    drawn = 0;
    seeded = mulberry(SEED + session.presses);
  };

  if (SCRIPT) {
    // Read before anything of the app runs, so the app starts from the script's saved board.
    try {
      const x = new XMLHttpRequest();
      x.open("GET", `/__phone-script/${SCRIPT}`, false);
      x.send();
      if (x.status !== 200) throw new Error(String(x.status));
      const sc = JSON.parse(x.responseText);
      stage.script = sc;
      stage.want = sc.marks?.length ? sc.marks : (sc.ref?.[DEVICE] ?? Object.values(sc.ref ?? {})[0] ?? null);
      stage.against = sc.marks?.length ? "the captured session" : sc.ref?.[DEVICE] ? "its first run on this device" : stage.want ? "its first run on another device" : "";
      // Where the script's own action begins: its first touch, or the recording.
      stage.gate = Math.min(sc.events[0]?.t ?? sc.from - sc.pre, sc.from - sc.pre);
      if (sc.window.join() !== [innerWidth, innerHeight].join()) stage.failed = `The window is ${innerWidth} × ${innerHeight}; "${SCRIPT}" is for ${sc.window.join(" × ")}`;
    } catch {
      stage.failed = `No script "${SCRIPT}" on the Mac`;
    }
  }
  {
    // What the browser keeps for the page (the app's saved board), as it is when the page opens.
    /** @type {Record<string, string>} */
    const saved = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = /** @type {string} */ (localStorage.key(i));
        saved[k] = /** @type {string} */ (localStorage.getItem(k));
      }
    } catch {}
    session.storage = SCRIPT ? (stage.script?.storage ?? {}) : saved;
  }
  if (STAGED) {
    // Held in memory from here on, and never written back.
    const store = /** @type {any} */ (Storage.prototype);
    const maps = new Map([[localStorage, new Map(Object.entries(session.storage))]]);
    const kept = (/** @type {Storage} */ of) => maps.get(of) ?? maps.set(of, new Map()).get(of);
    store.getItem = function (/** @type {string} */ k) {
      return kept(this).get(String(k)) ?? null;
    };
    store.setItem = function (/** @type {string} */ k, /** @type {string} */ v) {
      kept(this).set(String(k), String(v));
    };
    store.removeItem = function (/** @type {string} */ k) {
      kept(this).delete(String(k));
    };
    store.clear = function () {
      kept(this).clear();
    };
    store.key = function (/** @type {number} */ i) {
      return [...kept(this).keys()][i] ?? null;
    };
    Object.defineProperty(store, "length", {
      get() {
        return kept(this).size;
      },
    });
  }
  if (STAGED) {
    // Alone: someone arriving on a shared page part way would change the session, so the page's
    // live connections never open (a played session shows nobody a recorded one had with it).
    class Quiet extends EventTarget {
      constructor(/** @type {string} */ url) {
        super();
        Object.assign(this, { url: String(url), readyState: 0, bufferedAmount: 0, extensions: "", protocol: "", binaryType: "blob", onopen: null, onmessage: null, onclose: null, onerror: null });
      }
      send() {}
      close() {
        Object.assign(this, { readyState: 3 });
      }
    }
    for (const [k, v] of Object.entries({ CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })) for (const o of [Quiet, Quiet.prototype]) Object.assign(o, { [k]: v });
    /** @type {any} */ (globalThis).WebSocket = Quiet;
  }
  if (SCRIPT) {
    // A played touch has no real pointer behind it, so capturing it would throw: let it pass.
    for (const k of ["setPointerCapture", "releasePointerCapture"]) {
      const el = /** @type {any} */ (Element.prototype);
      const f = el[k];
      el[k] = function (/** @type {number} */ id) {
        try {
          return f.call(this, id);
        } catch {}
      };
    }
  }

  /** A selector for an element: its id, or the way down to it from the nearest one that has an id. */
  let named = { el: /** @type {any} */ (null), sel: "" };
  const nameOf = (/** @type {any} */ el) => {
    if (el === named.el) return named.sel;
    const parts = [];
    for (let n = el; n?.tagName && n !== document.documentElement; n = n.parentElement) {
      if (n.id) {
        parts.unshift(`#${CSS.escape(n.id)}`);
        break;
      }
      if (n === document.body) {
        parts.unshift("body");
        break;
      }
      parts.unshift(`${n.tagName.toLowerCase()}:nth-child(${[...n.parentElement.children].indexOf(n) + 1})`);
    }
    named = { el, sel: parts.join(" > ") };
    return named.sel;
  };
  for (const type of INPUTS)
    addEventListener(
      type,
      (/** @type {any} */ e) => {
        if (e.target?.dataset?.recorder) return;
        // While a script plays, and before a capture starts, a real touch would change the session.
        if (SCRIPT ? !stage.over : CAPTURE && !stage.on && !stage.over) {
          if (e.isTrusted) {
            e.stopImmediatePropagation();
            e.preventDefault();
          }
          return;
        }
        if (SCRIPT || session.full) return;
        const sel = nameOf(e.target);
        /** @type {any} */
        const row = { t: r1(now()), type, sel };
        if (type === "input") Object.assign(row, { v: String(e.target.value ?? e.target.textContent ?? "").slice(0, 4000), it: e.inputType ?? "", data: e.data ?? null });
        else if (type.startsWith("key")) Object.assign(row, { key: e.key, code: e.code, rep: e.repeat, mod: (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0) | (e.metaKey ? 8 : 0) });
        else Object.assign(row, { x: r1(e.clientX), y: r1(e.clientY), id: e.pointerId ?? 0, pt: e.pointerType ?? "", b: e.button, bs: e.buttons, prim: e.isPrimary ?? true, d: e.detail });
        if (type === "pointerdown") press();
        session.events.push(row);
        if (type === "pointerdown" || (type === "pointermove" && session.down.has(row.id))) session.down.set(row.id, row);
        else if (type === "pointerup" || type === "pointercancel") session.down.delete(row.id);
      },
      true,
    );
  /** Plays one event of the script. */
  const fire = (/** @type {any} */ ev) => {
    const target = ev.sel ? document.querySelector(ev.sel) : window;
    if (!target) {
      stage.missed++;
      return;
    }
    if (ev.type === "pointerdown") press();
    const m = ev.mod ?? 0;
    const keys = { shiftKey: !!(m & 1), ctrlKey: !!(m & 2), altKey: !!(m & 4), metaKey: !!(m & 8) };
    const base = { bubbles: true, cancelable: true, composed: true, view: window, ...keys };
    let e;
    if (ev.type === "input") {
      if ("value" in target) target.value = ev.v;
      else target.textContent = ev.v;
      e = new InputEvent("input", { bubbles: true, composed: true, inputType: ev.it, data: ev.data });
    } else if (ev.type.startsWith("key")) e = new KeyboardEvent(ev.type, { ...base, key: ev.key, code: ev.code, repeat: ev.rep });
    else {
      const init = { ...base, clientX: ev.x, clientY: ev.y, screenX: ev.x, screenY: ev.y, button: ev.b, buttons: ev.bs, detail: ev.d ?? 0, pointerId: ev.id, pointerType: ev.pt, isPrimary: ev.prim, pressure: ev.bs ? 0.5 : 0, width: 1, height: 1 };
      e = ev.type.startsWith("pointer") ? new PointerEvent(ev.type, init) : new MouseEvent(ev.type, init);
    }
    target.dispatchEvent(e);
    stage.fired++;
  };
  /** Where things are now: the time, the view, then every placement's place and turn. */
  const mark = (/** @type {number} */ t) => {
    const art = R.art;
    if (!art) return [Math.round(t)];
    const v = art.press.view;
    const m = [Math.round(t), Math.round(v.x), Math.round(v.y), Math.round(v.zoom * 100)];
    for (const pl of art.placed) m.push(Math.round(pl.x), Math.round(pl.y), Math.round(pl.rotate));
    return m;
  };
  if (!SCRIPT)
    setInterval(() => {
      if (now() > 30 * 60000 || session.events.length > 200000) session.full = true;
      if (!session.full) session.marks.push(mark(now()));
    }, 1000);
  /** The session up to now, for a recording to carry: what a script of it needs. */
  const sessionOf = (/** @type {any} */ rec) => {
    const to = r1(now());
    // A finger still down is lifted where it was, so the script ends with nothing held.
    const lifts = [...session.down.values()].map((d) => ({ ...d, t: to, type: "pointerup", b: 0, bs: 0 }));
    return {
      name: CAPTURE || "",
      device: DEVICE,
      from: r1(rec.t0),
      pre: r1(rec.t0 - rec.called),
      to,
      full: session.full,
      late: stage.late,
      events: [...session.events, ...lifts],
      draws: session.draws.map((/** @type {number[]} */ a) => a.slice()),
      marks: session.marks.slice(),
      storage: session.storage,
    };
  };
  /**
   * How a played session's marks compare with the script's, from the script's first touch on (while
   * the page loads nothing is played, and what it shows meanwhile differs from load to load): how
   * many within 40 units, the largest gap.
   */
  const follows = () => {
    const want = stage.want;
    if (!want) return null;
    let same = 0;
    let worst = 0;
    let other = 0;
    let n = 0;
    for (let i = 0; i < Math.min(want.length, stage.marks.length); i++) {
      const a = want[i];
      const b = stage.marks[i];
      if (a[0] < stage.gate) continue;
      n++;
      if (a.length !== b.length) {
        other++;
        continue;
      }
      let gap = 0;
      for (let j = 1; j < a.length; j++) gap = Math.max(gap, Math.abs(a[j] - b[j]));
      worst = Math.max(worst, gap);
      if (gap <= 40) same++;
    }
    return { seconds: n, same, worst, other, against: stage.against };
  };
  const nextRun = () => {
    const k = RUN + 1;
    if (k >= RUNS) return "";
    const u = new URL(location.href);
    u.searchParams.set("run", String(k));
    u.searchParams.set("series", stage.series);
    for (const [key, val] of ALT) {
      if (key === "port") {
        const home = Q.get("home") || location.port;
        u.searchParams.set("home", home);
        u.port = k % 2 ? val : home;
      } else if (k % 2) u.searchParams.set(key, val ?? "1");
      else u.searchParams.delete(key);
    }
    return u.href;
  };
  const stageSay = (/** @type {string} */ text) => {
    if (text !== stage.said) say(text);
    stage.said = text;
  };
  const stageEnd = () => {
    stage.on = false;
    const rec = R.rec;
    const sc = stage.script;
    // The script's last touches (those of the last frame, and a lift).
    if (SCRIPT) while (stage.next < sc.events.length) fire(sc.events[stage.next++]);
    const seconds = SCRIPT ? Math.ceil((sc.to - sc.from) / 1000) : stage.seconds;
    rec.staged = { name: STAGED, mode: CAPTURE ? "capture" : "script", series: stage.series, seconds, late: stage.late, run: RUN, runs: RUNS, alt: ALT_ASKED, touches: SCRIPT ? stage.fired : session.events.length, of: SCRIPT ? sc.events.length : session.events.length, missed: stage.missed, draws: stage.drawn, seeded: stage.seeded, wantDraws: SCRIPT && sc.draws ? sc.draws.reduce((/** @type {number} */ n, /** @type {number[]} */ a) => n + (a?.length ?? 0), 0) : -1, marks: SCRIPT ? stage.marks : [], follows: SCRIPT ? follows() : null };
    stage.after = (/** @type {string} */ told) => {
      stage.over = true;
      if (CAPTURE) return say(`${slow}Kept: ${told} (${rec.staged.touches} touches)`);
      const f = rec.staged.follows;
      const how = !f ? "nothing to compare with yet" : f.same === f.seconds ? "as in the script" : `as in the script at ${f.same} of ${f.seconds} checks`;
      const u = nextRun();
      // Part of a plan (several series from one link): on to the plan's next series.
      const plan = Q.get("plan");
      if (!u && plan) {
        const step = Number(Q.get("step")) || 0;
        say(`${slow}Series ${step + 1} of ${Q.get("of") ?? "?"} saved (${how}) · the next starts by itself`);
        setTimeout(() => location.replace(`http://${location.hostname}:${Q.get("planhome") || location.port}/__phone-plan/${plan}/${step + 1}`), 3000);
        return;
      }
      if (!u) return say(`${slow}Done: ${RUNS > 1 ? `${RUNS} runs saved` : "saved"} (${how})`);
      say(`${slow}Run ${RUN + 1} of ${RUNS} saved (${how}) · the next starts by itself`);
      setTimeout(() => location.replace(u), 3000);
    };
    stop();
  };
  if (CAPTURE) {
    const wait = setInterval(() => {
      const t = now();
      if (t < stage.start) return stageSay(`Wait: your touches count in ${Math.ceil((stage.start - t) / 1000)} s`);
      if (!R.art || !load.sharp) {
        stage.late = true;
        return stageSay("Waiting for the page…");
      }
      clearInterval(wait);
      start();
      if (!R.rec) {
        stage.over = true;
        return;
      }
      stage.on = true;
      const end = R.rec.t0 + stage.seconds * 1000;
      const left = setInterval(() => stageSay(`● Touch as you would · ${Math.max(0, Math.ceil((end - now()) / 1000))} s`), 200);
      setTimeout(
        () => {
          clearInterval(left);
          stageEnd();
        },
        Math.max(0, end - now()),
      );
    }, 100);
  }
  const stageTick = () => {
    if (stage.over || R.saved) return;
    requestAnimationFrame(stageTick);
    if (stage.failed) {
      say(stage.failed);
      stage.over = true;
      return;
    }
    if (stage.ending) return; // saving
    const sc = stage.script;
    const run = RUNS > 1 ? `Run ${RUN + 1} of ${RUNS} · ` : "";
    if (hold.k >= 0) {
      const d = now() - hold.start;
      if (d < HOLD_MS) return stageSay(`${run}Held at ${HOLDS[hold.k]} s, hands off · ${Math.ceil((HOLD_MS - d) / 1000)} s`);
      // The session and the app's clock go on from where they stood.
      stage.hold += d;
      held.total += d;
      held.since = -1;
      hold.k = -1;
    }
    const begins = sc.from - sc.pre;
    if (!stage.begun) {
      // The script waits for the page (its type sharp) before its first touch and before recording.
      if (now() - stage.hold >= stage.gate) {
        if (R.art && load.sharp) stage.begun = true;
        else {
          stage.hold = now() - stage.gate;
          stage.late = true;
          return stageSay("Waiting for the page…");
        }
      }
    }
    const at = now() - stage.hold;
    if (stage.on && hold.next < HOLDS.length && at - begins >= HOLDS[hold.next] * 1000) {
      hold.k = hold.next++;
      hold.start = now();
      hold.frame = 0;
      held.since = hold.start;
      hold.zooms[hold.k] = R.art?.press?.view?.zoom ?? 0;
      return;
    }
    while (stage.next < sc.events.length && sc.events[stage.next].t <= at) fire(sc.events[stage.next++]);
    // Where everything is, at the moments the script's own session noted it (or each second).
    while (stage.want ? stage.marks.length < stage.want.length && stage.want[stage.marks.length][0] <= at : (stage.marks.length + 1) * 1000 <= Math.min(at, sc.to)) stage.marks.push(mark(stage.want ? stage.want[stage.marks.length][0] : (stage.marks.length + 1) * 1000));
    if (!stage.on && at >= begins) {
      start();
      if (!R.rec) {
        stage.over = true;
        return;
      }
      stage.on = true;
      return;
    }
    if (stage.on && at >= sc.to) {
      stage.ending = true;
      return stageEnd();
    }
    stageSay(stage.on ? `${run}▶ Playing, hands off · ${Math.ceil((sc.to - at) / 1000)} s` : `${run}Hands off: it plays by itself · recording in ${Math.ceil((begins - at) / 1000)} s`);
  };
  // Asked for before the app's own frames are, so each frame's touches are played before it draws.
  if (SCRIPT) requestAnimationFrame(stageTick);

  // With ?ab=settle (any internal switch of the artwork, art._<name>), a recording flips the switch
  // every second, so both settings meet the same dragging and the same phone, drift and all; the
  // report compares the animation-frame intervals of the two, each block against the next (on
  // then off, off then on, in turn, so a steady drift cancels).
  const AB = new URLSearchParams(location.search).get("ab");
  const AB_BLOCK = 1000;
  // ?abflip: off first.
  const AB_FLIP = new URLSearchParams(location.search).get("abflip") ? 1 : 0;
  // ab=runs flips every run feature; ab=runsTint, runsNumber, runsBand or runsPrint one part of
  // them, the rest on (the engine's art._runs<Part>).
  const RUNS_AB = /^runs(Tint|Number|Band|Print)?$/.test(AB ?? "");
  // ab=printRows, printBlock, printSheet, printClip or printTable: one part of the print's run
  // work (the engine's art._print<Part>; only the print changes, so nothing is emitted again).
  const PRINT_AB = /^print(Rows|Block|Sheet|Fold|Clip|Table|Draws|Edges|OwnRows|Twice|Flat|TableTex|TableMath|PinFetch|RunsProgram|Bands|Steps|Rings|Keys|Invalidate|DepthOnce|Held)$/.test(AB ?? "");
  // ab=same flips a flag nothing reads, with changed() as the run switches do: both halves do the
  // same work, so its on − off is the measure's own spread (an A/A).
  const SAME_AB = AB === "same";
  const abSet = (/** @type {any} */ rec) => {
    const art = R.art;
    if (SAME_AB && art && !("_same" in art)) art._same = true;
    if (!AB || !art || !(`_${AB}` in art)) return -1;
    const on = HOLDS.length
      ? hold.k >= 0
        ? (1 + AB_FLIP + Math.floor(hold.frame / HOLD_FLIP) + Math.floor(hold.frame / HOLD_FLIP / 2)) % 2
        : 1
      : (1 + AB_FLIP + Math.floor((now() - rec.t0) / AB_BLOCK)) % 2;
    const was = art[`_${AB}`];
    art[`_${AB}`] = !!on;
    // Pictures drawn or not, run options honoured or ignored (with appruns=1 the app gives them in
    // both halves): what the artwork emitted before the flip no longer holds.
    if ((AB === "pictures" || RUNS_AB || SAME_AB) && was !== !!on) art.changed();
    return on;
  };
  // After a recording that flipped the press's own copy: on this device, the canvas as p5's
  // image() leaves it, as the copy leaves it, and as p5's leaves it again (the check on the check),
  // and how many bytes differ. Once, outside the frames that were timed. The press's clock is held
  // meanwhile: the print's grain moves on several times a second, and a read after that differs
  // in millions of bytes by itself.
  const copyCheck = (/** @type {any} */ rec) => {
    const press = R.art?.press;
    if (!press || !("_bare" in press) || !["bare", "all", "best"].includes(AB ?? "")) return;
    const time = press.time;
    try {
      press.time = press.now();
      const gl = /** @type {WebGL2RenderingContext} */ (R.art.p.drawingContext);
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = (/** @type {boolean} */ bare) => {
        press._bare = bare;
        press.print();
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      };
      const differ = (/** @type {Uint8Array} */ a, /** @type {Uint8Array} */ b) => {
        let n = 0;
        let most = 0;
        for (let i = 0; i < a.length; i++) {
          const d = Math.abs(a[i] - b[i]);
          if (d) n++;
          if (d > most) most = d;
        }
        return [n, most];
      };
      const first = read(false);
      const bare = read(true);
      const again = read(false);
      const colours = new Set();
      for (let i = 0; i < first.length; i += 4 * 97) colours.add((first[i] << 16) | (first[i + 1] << 8) | first[i + 2]);
      rec.copySame = {
        bytes: first.length,
        size: [w, h],
        print: [press.cache.width * press.cache.density, press.cache.height * press.cache.density],
        bare: differ(bare, first),
        again: differ(again, first),
        colours: colours.size,
      };
    } catch (e) {
      rec.copySame = { error: String(e) };
    } finally {
      press._bare = false;
      press.time = time;
    }
  };
  // After a recording that flipped the lean print: on this device, the print as it is, lean, and
  // as it is again, at the view as the session left it and at other zooms (the edges show in full,
  // in part, the ragged edge only, not at all), and how many of the canvas's bytes differ. Once,
  // outside the frames that were timed, the press's clock held.
  const leanCheck = (/** @type {any} */ rec) => {
    const press = R.art?.press;
    if (!press || !("_lean" in press) || AB !== "lean") return;
    const time = press.time;
    const zoom = press.view.zoom;
    try {
      press.time = press.now();
      const gl = /** @type {WebGL2RenderingContext} */ (R.art.p.drawingContext);
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = (/** @type {boolean} */ lean) => {
        press._lean = lean;
        press.print();
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      };
      const differ = (/** @type {Uint8Array} */ a, /** @type {Uint8Array} */ b) => {
        let n = 0;
        let most = 0;
        for (let i = 0; i < a.length; i++) {
          const d = Math.abs(a[i] - b[i]);
          if (d) n++;
          if (d > most) most = d;
        }
        return [n, most];
      };
      /** @type {any[]} */
      const at = [];
      for (const z of [zoom, 1, 0.5, 0.36, 0.2, 0.05]) {
        press.view.zoom = z;
        const first = read(false);
        const lean = read(true);
        const again = read(false);
        const colours = new Set();
        for (let i = 0; i < first.length; i += 4 * 97) colours.add((first[i] << 16) | (first[i + 1] << 8) | first[i + 2]);
        at.push({ zoom: Math.round(z * 1000) / 1000, lean: differ(lean, first), again: differ(again, first), colours: colours.size });
      }
      rec.leanSame = { bytes: w * h * 4, size: [w, h], at };
    } catch (e) {
      rec.leanSame = { error: String(e) };
    } finally {
      press._lean = true;
      press.view.zoom = zoom;
      press.time = time;
      press.print();
    }
  };
  // After a recording that flipped a print switch meant to make the same print (PRINT_SAME): on
  // this device, at the view as the session left it and at five other zooms, the artwork drawn and
  // then printed by the shader's own lines, by the switch's, and by its own again, and how many of
  // the canvas's bytes differ. Once, outside the frames that were timed, the press's clock held.
  // A print switch's picture on this device, after the recording: the canvas printed with it on,
  // off and on again at the session's zoom and five others (rec.printSwitch.pictures: bytes that
  // differ, and the most, off against on and on against on).
  const switchCheck = (/** @type {any} */ rec) => {
    const art = R.art;
    const press = art?.press;
    if (!press) return;
    const was = art[`_${AB}`];
    const zoom = press.view.zoom;
    const time = press.time;
    try {
      press.time = press.now();
      const gl = /** @type {WebGL2RenderingContext} */ (art.p.drawingContext);
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = (/** @type {boolean} */ v) => {
        art[`_${AB}`] = v;
        art.lastKey = "";
        art.draw();
        press.lastKey = null;
        press.print();
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      };
      const differ = (/** @type {Uint8Array} */ a, /** @type {Uint8Array} */ b) => {
        let n = 0;
        let most = 0;
        for (let i = 0; i < a.length; i++) {
          const d = Math.abs(a[i] - b[i]);
          if (d) n++;
          if (d > most) most = d;
        }
        return [n, most];
      };
      /** @type {any[]} */
      const at = [];
      for (const z of [zoom, 1, 0.5, 0.36, 0.2, 0.05]) {
        press.view.zoom = z;
        read(true);
        const on = read(true);
        const off = read(false);
        const again = read(true);
        at.push({ zoom: Math.round(z * 1000) / 1000, differ: differ(off, on), again: differ(again, on) });
      }
      rec.printSwitch.pictures = at;
    } catch (e) {
      rec.errors.push(`switch check: ${e}`);
    } finally {
      art[`_${AB}`] = was;
      press.view.zoom = zoom;
      press.time = time;
    }
  };
  const printCheck = (/** @type {any} */ rec) => {
    const art = R.art;
    const press = art?.press;
    if (!press || !PRINT_SAME.includes(AB ?? "") || !patched.printPrograms.size) return;
    const time = press.time;
    const zoom = press.view.zoom;
    try {
      press.time = press.now();
      const gl = /** @type {WebGL2RenderingContext} */ (art.p.drawingContext);
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const read = (/** @type {number} */ v) => {
        patched.forceP = v;
        press.lastKey = null;
        press.print();
        const px = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      };
      const differ = (/** @type {Uint8Array} */ a, /** @type {Uint8Array} */ b) => {
        let n = 0;
        let most = 0;
        for (let i = 0; i < a.length; i++) {
          const d = Math.abs(a[i] - b[i]);
          if (d) n++;
          if (d > most) most = d;
        }
        return [n, most];
      };
      /** @type {any[]} */
      const at = [];
      for (const z of [zoom, 1, 0.5, 0.36, 0.2, 0.05]) {
        press.view.zoom = z;
        art.lastKey = "";
        art.draw();
        const first = read(0);
        const on = read(1);
        const again = read(0);
        const colours = new Set();
        for (let i = 0; i < first.length; i += 4 * 97) colours.add((first[i] << 16) | (first[i + 1] << 8) | first[i + 2]);
        at.push({ zoom: Math.round(z * 1000) / 1000, differ: differ(on, first), again: differ(again, first), colours: colours.size });
      }
      rec.printSame = { switch: AB, bytes: w * h * 4, size: [w, h], at };
    } catch (e) {
      rec.printSame = { switch: AB, error: String(e) };
    } finally {
      patched.forceP = null;
      press.view.zoom = zoom;
      press.time = time;
      try {
        art.lastKey = "";
        art.draw();
        press.lastKey = null;
        press.print();
      } catch {}
    }
  };
  // After a recording that flipped a switch meant to draw the same picture (PIX_SAME, or the
  // engine's own form of pass 2, ab=own or ab=best): on this device, the plates of the board as it
  // stands, at four zooms, drawn with the shader as it is, with the switch, and as it is again, and
  // how many of the plates' bytes differ. Once, outside the frames that were timed. (One frame's
  // rows drawn by both forms: after ab=best the kept rows aren't part of it, the copy is copyCheck's.)
  const platesCheck = (/** @type {any} */ rec) => {
    const art = R.art;
    const own = (AB === "own" || AB === "best") && !!art && "_own" in art;
    if (!AB || !art?.drawing || !(own || (PIX_SAME.includes(AB) && patched.programs.size))) return;
    const zoom = art.press.view.zoom;
    /** @type {any} */
    let target = null;
    try {
      const gl = /** @type {WebGL2RenderingContext} */ (art.p.drawingContext);
      const n = art.press.drums.length;
      const w = art.plates.width;
      const h = art.plates.height;
      target = art.drawing.plates(n, w, h);
      const fbWas = gl.getParameter(gl.FRAMEBUFFER_BINDING);
      const plate = (/** @type {number} */ j) => {
        const px = new Uint8Array(w * h * 4);
        gl.readBuffer(gl.COLOR_ATTACHMENT0 + j);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return px;
      };
      /** @type {any[]} */
      const at = [];
      for (const z of [zoom, 1.1, 0.36, 0.1]) {
        art.press.view.zoom = z;
        const frame = art.buildFrame().frame;
        const draw = (/** @type {number} */ v) => {
          patched.force = v;
          art.drawing.draw(target, frame, { flipY: true, own: own && v > 0 });
          gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
        };
        draw(0);
        /** @type {Uint8Array[]} */
        const first = [];
        let set = 0;
        for (let j = 0; j <= n; j++) {
          const px = plate(j);
          for (let i = 0; i < px.length; i++) if (px[i]) set++;
          first.push(px);
        }
        const against = (/** @type {number} */ v) => {
          draw(v);
          let differ = 0;
          let most = 0;
          for (let j = 0; j <= n; j++) {
            const px = plate(j);
            const a = first[j];
            for (let i = 0; i < px.length; i++) {
              const d = Math.abs(px[i] - a[i]);
              if (d) differ++;
              if (d > most) most = d;
            }
          }
          return [differ, most];
        };
        const differ = against(own ? 1 : PIX[AB]);
        at.push({ zoom: Math.round(z * 1000) / 1000, set, differ, again: against(0), draws: frame.draws.length });
      }
      gl.readBuffer(gl.COLOR_ATTACHMENT0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbWas);
      rec.platesSame = { switch: AB, bytes: (n + 1) * w * h * 4, at };
    } catch (e) {
      rec.platesSame = { switch: AB, error: String(e) };
    } finally {
      patched.force = null;
      art.press.view.zoom = zoom;
      target?.remove?.();
    }
  };
  const abReport = (/** @type {any} */ rec) => {
    const F = rec.frames;
    if (!AB || !F.some((/** @type {number[]} */ f) => f[16] >= 0)) return;
    if (R.art) R.art[`_${AB}`] = !DIAGS.includes(AB) && !OFF_AFTER.includes(AB);
    if (AB === "pictures" || RUNS_AB || SAME_AB) R.art?.changed();
    const mean = (/** @type {number[]} */ v) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : Number.NaN);
    const med = (/** @type {number[]} */ v) => [...v].sort((x, y) => x - y)[v.length >> 1];
    /** Per block: the intervals after frames that moved cards and weren't waited for. @type {{on: number, ms: number[]}[]} */
    const blocks = [];
    const all = { 0: { ms: /** @type {number[]} */ ([]), art: /** @type {number[]} */ ([]), print: /** @type {number[]} */ ([]) }, 1: { ms: /** @type {number[]} */ ([]), art: /** @type {number[]} */ ([]), print: /** @type {number[]} */ ([]) } };
    let since = 0;
    let k = -1;
    for (let i = 0; i < F.length - 1; i++) {
      const f = F[i];
      if (k < 0 || f[16] !== blocks[k].on) {
        blocks[++k] = { on: f[16], ms: [] };
        since = 0;
      }
      // The first frames after a flip still carry the other setting's work on the GPU.
      if (since++ < 4 || f[9] !== 3 || f[16] < 0) continue;
      const o = all[/** @type {0 | 1} */ (f[16])];
      if (f[8]) {
        o.art.push(f[4]);
        o.print.push(f[5]);
        continue;
      }
      const ms = F[i + 1][0] - f[0];
      if (ms > 200 || F[i + 1][8]) continue;
      blocks[k].ms.push(ms);
      o.ms.push(ms);
    }
    /** Each on block against a neighbour that is off: ms a frame saved with the switch on. */
    const saved = [];
    for (let j = 0; j + 1 < blocks.length; j++) {
      const a = blocks[j];
      const b = blocks[j + 1];
      if (a.on < 0 || b.on < 0 || a.ms.length < 12 || b.ms.length < 12) continue;
      saved.push(+(a.on ? mean(b.ms) - mean(a.ms) : mean(a.ms) - mean(b.ms)).toFixed(2));
    }
    const line = (/** @type {0 | 1} */ on) => {
      const o = all[on];
      return `${on ? "on " : "off"}: ${o.ms.length} frames, ${r1(1000 / mean(o.ms))} a second, ${Math.round((100 * o.ms.filter((v) => v <= 17.5).length) / Math.max(1, o.ms.length))}% within 17.5 ms; GPU after the artwork ${mean(o.art).toFixed(2)} ms, after the print ${mean(o.print).toFixed(2)} (means of ${o.art.length} waited-for frames)`;
    };
    const text = [
      `on and off in turn: art._${AB}, a second each, frames that moved cards  ${new Date().toISOString()}  ${location.href}  engine ${riso.VERSION}  JavaScript ${rec.js?.loop} ns a step`,
      `  ${line(1)}`,
      `  ${line(0)}`,
      saved.length
        ? `  ms a frame saved with it on, block against the next block (${saved.length} pairs): ${[...saved].sort((x, y) => x - y).join(" ")}; median ${med(saved)}; on faster in ${saved.filter((v) => v > 0).length} of ${saved.length}`
        : "  no two neighbouring blocks had 12 moving frames each: drag for the whole recording",
    ].join("\n");
    rec.ab = { name: AB, saved, on: { fps: r1(1000 / mean(all[1].ms)), frames: all[1].ms.length, art: mean(all[1].art), print: mean(all[1].print) }, off: { fps: r1(1000 / mean(all[0].ms)), frames: all[0].ms.length, art: mean(all[0].art), print: mean(all[0].print) } };
    note({ kind: "ab", text, js: rec.js, ...rec.ab, ua: navigator.userAgent });
  };

  // ?hold: per hold, blocks of HOLD_FLIP frames (the first 2 of each, which may still carry the
  // other setting's work, and the first two blocks, the hold settling, left out; frames that
  // compiled or baked too), and blocks 2j and 2j + 1 paired: on − off of a frame's whole work, every wait on
  // the GPU in it (the frame before's, after the artwork, after the print, after the rest) and its
  // script. A frame here is the GPU's and the script's work one after the other, not the overlap
  // a frame that isn't waited for gets.
  const holdReport = (/** @type {any} */ rec) => {
    if (!HOLDS.length) return;
    const F = rec.frames;
    const mean = (/** @type {number[]} */ v) => (v.length ? v.reduce((x, y) => x + y, 0) / v.length : Number.NaN);
    const stat = (/** @type {number[]} */ v) => {
      const n = v.length;
      const m = mean(v);
      const sd = n > 1 ? Math.sqrt(v.reduce((x, y) => x + (y - m) ** 2, 0) / (n - 1)) : Number.NaN;
      return { n, mean: +m.toFixed(3), ci: +(((1.96 + 2.5 / Math.max(n, 1)) * sd) / Math.sqrt(n)).toFixed(3) };
    };
    const parts = /** @type {const} */ (["total", "print", "art", "script"]);
    rec.holds = HOLDS.map((at, k) => {
      /** @type {Map<number, any>} */
      const blocks = new Map();
      let frames = 0;
      for (const f of F) {
        if (f[17] !== k) continue;
        frames++;
        const n = f[18];
        const b = Math.floor(n / HOLD_FLIP);
        if (n % HOLD_FLIP < 2 || b < 2 || f[14] > 0 || f[15] > 0 || !f[8] || f[16] < 0) continue;
        const o = blocks.get(b) ?? { on: f[16], total: [], print: [], art: [], script: [] };
        o.total.push(f[12] + f[1] + f[6]);
        o.print.push(f[5]);
        o.art.push(f[4]);
        o.script.push(f[1] - f[4] - f[5]);
        blocks.set(b, o);
      }
      /** @type {Record<string, number[]>} */
      const d = { total: [], print: [], art: [], script: [] };
      const ms = { on: /** @type {number[]} */ ([]), off: /** @type {number[]} */ ([]) };
      for (const [b, o] of blocks) {
        const q = blocks.get(b + 1);
        if (b % 2 || !q || o.on === q.on) continue;
        for (const x of parts) d[x].push((o.on ? 1 : -1) * (mean(o[x]) - mean(q[x])));
        (o.on ? ms.on : ms.off).push(mean(o.total));
        (q.on ? ms.on : ms.off).push(mean(q.total));
      }
      return { at, zoom: +(hold.zooms[k] ?? 0).toFixed(3), frames, on: +mean(ms.on).toFixed(2), off: +mean(ms.off).toFixed(2), ...Object.fromEntries(parts.map((x) => [x, stat(d[x])])) };
    });
    const text = rec.holds
      .map(
        (/** @type {any} */ h) =>
          `held at ${h.at} s (zoom ${h.zoom}), ${h.frames} frames, ${h.total.n} pairs of blocks: a frame's work ${h.on} ms on, ${h.off} off; on − off ${h.total.mean} ± ${h.total.ci} (95%), of it GPU after the print ${h.print.mean} ± ${h.print.ci}, after the artwork ${h.art.mean} ± ${h.art.ci}, script ${h.script.mean} ± ${h.script.ci}`,
      )
      .join("\n");
    note({ kind: "hold", text: `art._${AB}, ${location.href}, engine ${riso.VERSION}\n${text}`, holds: rec.holds, js: rec.js, ua: navigator.userAgent });
  };

  const save = (/** @type {any} */ rec) => {
    say("Saving…");
    fetch("/__phone-record", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(rec) })
      .then((x) => (x.ok ? x.text() : Promise.reject(new Error(`${x.status}`))))
      .then((name) => {
        R.saved = null;
        say(`${slow}Saved ${name} · Record again`);
        stage.after?.(name);
      })
      .catch((e) => {
        R.saved = rec;
        say(`Not saved (${e.message}) · tap to retry`);
      });
  };
  const start = () => {
    const art = R.art;
    if (!art) return say(R.hookError ? `Can't record: ${R.hookError}` : "No artwork on this page yet · tap again");
    /** @type {WebGL2RenderingContext | undefined} */
    const gl = art.p?.drawingContext;
    // How the browser made the sketch's canvas: multisampled or not, kept after showing or not.
    const context = () => {
      try {
        const g = art.p.drawingContext;
        const at = g.getContextAttributes();
        return {
          samples: at.antialias ? g.getParameter(g.SAMPLES) : 0,
          kept: !!at.preserveDrawingBuffer,
          depth: g.getParameter(g.DEPTH_BITS),
          stencil: g.getParameter(g.STENCIL_BITS),
          platesRG: R.platesRG ?? 0,
          // The limits that decide the artwork's one pass (an attachment an ink, and the marks).
          drawBuffers: g.getParameter(g.MAX_DRAW_BUFFERS),
          attachments: g.getParameter(g.MAX_COLOR_ATTACHMENTS),
          textureUnits: g.getParameter(g.MAX_TEXTURE_IMAGE_UNITS),
          // The canvas's own pixels, and the print's.
          size: [g.drawingBufferWidth, g.drawingBufferHeight],
          print: art.press?.cache ? [art.press.cache.width * art.press.cache.density, art.press.cache.height * art.press.cache.density] : null,
        };
      } catch {
        return null;
      }
    };
    let gpu = "";
    try {
      const x = gl?.getExtension("WEBGL_debug_renderer_info");
      gpu = x && gl ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : "";
    } catch {}
    const d = art.press.display ?? {};
    /** @type {any} */
    const rec = {
      called: now(),
      at: new Date().toISOString(),
      href: location.href,
      deck: DECK && MADE[DECK] ? DECK : null,
      ua: navigator.userAgent,
      window: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      canvas: [art.p.width, art.p.height, art.p.canvas.width, art.p.canvas.height],
      context: context(),
      engine: riso.VERSION,
      passes: passes()?.name ?? "",
      skip: /** @type {any} */ (globalThis).__newPasses?.half ? "half" : "",
      bake: /** @type {any} */ (globalThis).__newPasses?.bake === false ? "off" : "",
      gpu,
      display: { quality: d.quality, ppi: d.ppi, show: d.show, zoomedOut: d.zoomedOut, texture: d.texture },
      // The app's run features: on, and whether this page forced them on (appruns=1); the artwork's
      // board option; each drawn frame's scene carries every placement's run.
      appRuns: { on: !!(/** @type {any} */ (globalThis).RISO_RUNS), forced: APPRUNS, board: R.board, boardTakenOut: !!R.boardTakenOut },
      inks: art.press.drums?.length,
      rate: 0.25,
      js: jsSpeed(),
      syncCheck: checkSync(),
      ticks: [],
      frames: [],
      draws: [],
      artworks: {},
      outside: { art: 0, print: 0 },
      errors: [...R.errors],
    };
    rec.trace = tracer(rec);
    try {
      R.sync = gl && typeof gl.texStorage2D === "function" ? makeSync(gl) : null;
    } catch (e) {
      R.sync = null;
      rec.errors.push(`sync: ${e}`);
    }
    // The print's other shader (not lean) is made before the clock starts, not in the first
    // second it's used.
    if (AB === "lean" && R.art?.press && "_lean" in R.art.press) {
      try {
        R.art.press._lean = false;
        R.art.press.print();
      } catch (e) {
        rec.errors.push(`lean: ${e}`);
      } finally {
        R.art.press._lean = true;
      }
    }
    // So is pass 2's own form: the artwork drawn once by it; and for ab=best the press's own
    // copy, by one print with it.
    const best = AB === "best" && !!R.art?.press && "_bare" in R.art.press;
    if ((AB === "own" || AB === "best") && R.art && !(`_${AB}` in R.art)) rec.errors.push(`ab=${AB}: not a switch of this engine`);
    if ((AB === "own" || AB === "best") && R.art && "_own" in R.art) {
      try {
        R.art._own = true;
        R.art.lastKey = "";
        R.art.draw();
        if (best) {
          R.art.press._bare = true;
          R.art.press.print();
        }
      } catch (e) {
        rec.errors.push(`${AB}: ${e}`);
      } finally {
        R.art._own = false;
        if (best) R.art.press._bare = false;
      }
    }
    // Pictures: what there is when the clock starts, the artwork drawn once with them and once
    // without (so nothing is compiled in the first second of either).
    if (AB === "pictures" && R.art && !("_pictures" in R.art)) rec.errors.push("ab=pictures: not a switch of this engine");
    if (RUNS_AB && R.art && !(`_${AB}` in R.art)) rec.errors.push(`ab=${AB}: not a switch of this engine`);
    if (RUNS_AB && !(/** @type {any} */ (globalThis).RISO_RUNS)) rec.errors.push(`ab=${AB} with the app's run features off: add appruns=1`);
    // A print switch: both prints compiled before the clock starts.
    if (PRINT_AB && R.art) {
      if (!(`_${AB}` in R.art)) rec.errors.push(`ab=${AB}: not a switch of this engine`);
      else if (!(/** @type {any} */ (globalThis).RISO_RUNS)) rec.errors.push(`ab=${AB} with the app's run features off: add appruns=1`);
      else
        try {
          for (const on of [false, true]) {
            R.art[`_${AB}`] = on;
            R.art.draw();
            R.art.press.print();
          }
          const st = R.art.press.plateEngine?.().stats;
          rec.printSwitch = { texture: st?.texture ?? null, byRun: st?.byRun ?? null };
        } catch (e) {
          rec.errors.push(`${AB}: ${e}`);
        }
    }
    if (PICTURES) {
      try {
        rec.pictures = picturesNow(true);
        if (rec.pictures?.loading) rec.errors.push("pictures: some were still loading when the clock started");
      } catch (e) {
        rec.errors.push(`pictures: ${e}`);
      }
    }
    rec.t0 = now();
    prof.n = {};
    prof.self = {};
    prof.draws = 0;
    prof.ms = 0;
    prof.prints = 0;
    prof.printMs = 0;
    // With ?profile, the print engine's own timing of its parts (an engine that has it).
    const timing = PROFILE ? R.art?.press.plateEngine?.().timing : null;
    if (timing) {
      timing.on = true;
      timing.prints = 0;
      timing.ms = {};
    }
    // And the artwork's timing of its runs' parts (frame.js reads art._timing).
    if (PROFILE && R.art) R.art._timing = { on: true, frames: 0, ms: {} };
    R.rec = rec;
    // Every animation frame's start (the time the browser gives all of a frame's callbacks).
    let shown = -1;
    const tick = (/** @type {number} */ ts) => {
      if (R.rec !== rec) return;
      rec.ticks.push(r1(ts - rec.t0));
      const s = Math.floor((ts - rec.t0) / 1000);
      if (s !== shown && !STAGED) say(`■ Stop · ${s} s`);
      shown = s;
      requestAnimationFrame(tick);
    };
    say("■ Stop · 0 s");
    requestAnimationFrame(tick);
  };
  const stop = () => {
    const rec = R.rec;
    R.rec = null;
    rec.seconds = r1((now() - rec.t0) / 1000);
    delete rec.trace;
    delete rec.view;
    // What a script of this session needs (a played session isn't made a script again).
    if (!SCRIPT) rec.session = sessionOf(rec);
    abReport(rec);
    holdReport(rec);
    if (rec.pictures) {
      try {
        rec.pictures.end = picturesNow(true);
      } catch (e) {
        rec.errors.push(`pictures: ${e}`);
      }
    }
    copyCheck(rec);
    // Prints whose runs were in the runs texture (past the uniform block, or printBlock's off half).
    if (PRINT_AB && rec.printSwitch) switchCheck(rec);
    if (PRINT_AB && rec.printSwitch) {
      const st = R.art?.press.plateEngine?.().stats;
      rec.printSwitch.texture = (st?.texture ?? 0) - (rec.printSwitch.texture ?? 0);
      rec.printSwitch.byRun = (st?.byRun ?? 0) - (rec.printSwitch.byRun ?? 0);
    }
    leanCheck(rec);
    printCheck(rec);
    platesCheck(rec);
    if (PROFILE) {
      const keys = Object.keys(prof.self).sort((x, y) => prof.self[y] - prof.self[x]).slice(0, 120);
      rec.profile = { draws: prof.draws, ms: r1(prof.ms), prints: prof.prints, printMs: r1(prof.printMs), rows: keys.map((k) => [k, prof.n[k] ?? (k.startsWith("print ") ? prof.prints : prof.draws), r1(prof.self[k])]) };
      const timing = R.art?.press.plateEngine?.().timing;
      if (timing?.on) {
        timing.on = false;
        rec.profile.parts = { prints: timing.prints, ms: Object.fromEntries(Object.entries(timing.ms).map(([k, v]) => [k, r1(v)])) };
      }
      const at = R.art?._timing;
      if (at?.on) {
        at.on = false;
        rec.profile.artParts = { frames: at.frames, ms: Object.fromEntries(Object.entries(at.ms).map(([k, v]) => [k, r1(v)])) };
      }
    }
    if (GETTERS && R.art) getters(rec).then(() => save(rec));
    else save(rec);
  };
  const getters = async (/** @type {any} */ rec) => {
    say("Timing state reads…");
    const art = R.art;
    const gl = /** @type {WebGL2RenderingContext} */ (art.p.drawingContext);
    const px = new Uint8Array(4);
    const names = ["COLOR_WRITEMASK", "DEPTH_WRITEMASK", "DEPTH_FUNC", "BLEND_EQUATION_RGB", "BLEND_SRC_RGB", "VIEWPORT", "CURRENT_PROGRAM", "ACTIVE_TEXTURE", "TEXTURE_BINDING_2D", "UNPACK_ALIGNMENT", "UNIFORM_BUFFER_BINDING"];
    /** @type {[string, () => any][]} */
    const reads = [...names.map((n) => /** @type {[string, () => any]} */ ([n, () => gl.getParameter(/** @type {any} */ (gl)[n])])), ["isEnabled(DEPTH_TEST)", () => gl.isEnabled(gl.DEPTH_TEST)], ["getIndexedParameter(UNIFORM_BUFFER_BINDING, 0)", () => gl.getIndexedParameter(gl.UNIFORM_BUFFER_BINDING, 0)], ["none", () => 0]];
    /** @type {Record<string, [number, number]>} */
    const out = {};
    const N = 40;
    try {
      for (const [name, read] of reads) {
        let after = 0;
        let again = 0;
        for (let i = 0; i < N; i++) {
          art.moved();
          art.draw();
          const t0 = now();
          read();
          const t1 = now();
          read();
          const t2 = now();
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          after += t1 - t0;
          again += t2 - t1;
          await new Promise((ok) => setTimeout(ok, 0));
        }
        out[name] = [Math.round((after / N) * 1000), Math.round((again / N) * 1000)];
      }
    } catch (e) {
      rec.errors.push(`getters: ${e}`);
    }
    rec.getters = out;
    const text = `µs a read (mean of ${N}; the clock's step makes one read's figure coarse), just after the artwork's draw / straight after  ${location.href}  engine ${riso.VERSION}\n${Object.entries(out)
      .map(([k, [a, b]]) => `  ${String(a).padStart(6)} ${String(b).padStart(6)}  ${k}`)
      .join("\n")}`;
    await note({ kind: "getters", text, getters: out, js: rec.js, ua: navigator.userAgent });
  };
  // With ?parts in the address: a second button measures the frame on screen, drawn by the artwork's
  // own passes whole and with parts left out (type, then everything but the cards' papers, then
  // everything), whole onto fewer plates (one ink and the marks) and onto plates with a quarter of
  // the pixels, and its frame built with and without type. For a build that draws onto plates.
  const parts = () => {
    const art = R.art;
    if (!art?._plates || !art.plates || !art.drawing) throw new Error("this build doesn't draw onto plates");
    const gl = /** @type {WebGL2RenderingContext} */ (art.p.drawingContext);
    const ROW = 36;
    const type = art.type;
    const emitText = type.emitText;
    const build = (/** @type {boolean} */ withType) => {
      type.emitText = withType ? emitText : () => {};
      try {
        return art.buildFrame().frame;
      } finally {
        type.emitText = emitText;
      }
    };
    const whole = build(true);
    const count = (/** @type {any} */ f) => f.place.length / 2;
    if (whole.instances.length !== count(whole) * ROW) throw new Error("the frame's rows aren't the size this page expects");
    /** A frame with only the instances `keep` says, in order (each draw's range is still one range). */
    const only = (/** @type {any} */ f, /** @type {(i: number) => boolean} */ keep) => {
      const n = count(f);
      const at = new Int32Array(n + 1);
      for (let i = 0; i < n; i++) at[i + 1] = at[i] + (keep(i) ? 1 : 0);
      const instances = new Float32Array(at[n] * ROW);
      const place = new Float32Array(at[n] * 2);
      for (let i = 0; i < n; i++) {
        if (at[i + 1] === at[i]) continue;
        instances.set(f.instances.subarray(i * ROW, (i + 1) * ROW), at[i] * ROW);
        place.set(f.place.subarray(2 * i, 2 * i + 2), 2 * at[i]);
      }
      return {
        ...f,
        instances,
        place,
        draws: f.draws.map((/** @type {any} */ d) => ({ ...d, start: at[d.start], count: at[d.start + d.count] - at[d.start] })).filter((/** @type {any} */ d) => d.count > 0),
        papers: f.papers.filter((/** @type {any} */ q) => at[q.instance + 1] > at[q.instance]).map((/** @type {any} */ q) => ({ ...q, instance: at[q.instance] })),
      };
    };
    const paper = new Set(whole.papers.map((/** @type {any} */ q) => q.instance));
    /** @type {Record<string, any>} */
    const frames = {
      whole,
      "without type": build(false),
      "papers only": only(whole, (i) => paper.has(i)),
      "nothing drawn": { ...whole, draws: [], papers: [] },
    };
    const inks = art.press.drums.length;
    const [pw, ph] = [art.plates.width, art.plates.height];
    const made = [art.drawing.plates(inks, pw, ph)];
    const full = [art.plates, made[0]];
    /** @type {Record<string, any[]>} What each is drawn onto (two of each, drawn in turn). */
    const onto = Object.fromEntries(Object.keys(frames).map((k) => [k, full]));
    if (inks > 1) {
      frames["whole, 2 plates"] = whole;
      onto["whole, 2 plates"] = [art.drawing.plates(1, pw, ph), art.drawing.plates(1, pw, ph)];
    }
    frames["whole, ¼ of the pixels"] = whole;
    onto["whole, ¼ of the pixels"] = [art.drawing.plates(inks, pw >> 1, ph >> 1), art.drawing.plates(inks, pw >> 1, ph >> 1)];
    for (const k of Object.keys(onto)) if (onto[k] !== full) made.push(...onto[k]);
    const names = Object.keys(frames);
    const px = new Uint8Array(4);
    const wait = (/** @type {any} */ t) => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };
    const BATCH = 10;
    const ROUNDS = 5;
    /** @type {Record<string, number[]>} */
    const gpu = Object.fromEntries(names.map((k) => [k, []]));
    /** @type {Record<string, number[]>} */
    const issue = Object.fromEntries(names.map((k) => [k, []]));
    /** @type {Record<string, number[]>} */
    const script = { whole: [], "without type": [] };
    try {
      for (let round = 0; round < ROUNDS; round++) {
        for (const k of [...names].sort(() => dice() - 0.5)) {
          const targets = onto[k];
          for (const t of targets) art.drawing.draw(t, frames[k], { flipY: true });
          for (const t of targets) wait(t);
          const t0 = now();
          for (let b = 0; b < BATCH; b++) art.drawing.draw(targets[b % 2], frames[k], { flipY: true });
          const t1 = now();
          wait(targets[(BATCH - 1) % 2]);
          gpu[k].push((now() - t0) / BATCH);
          issue[k].push((t1 - t0) / BATCH);
        }
        for (const k of Object.keys(script).sort(() => dice() - 0.5)) {
          const t0 = now();
          for (let b = 0; b < 2 * BATCH; b++) build(k === "whole");
          script[k].push((now() - t0) / (2 * BATCH));
        }
      }
    } finally {
      // The plates as the app drew them, and the type's frame as the app left it.
      art.drawing.draw(art.plates, build(true), { flipY: true });
      for (const t of made) t.remove();
    }
    const med = (/** @type {number[]} */ a) => Math.round([...a].sort((x, y) => x - y)[a.length >> 1] * 100) / 100;
    // Every round, fastest first: a phone's rounds swing 2.5× for one and the same frame, so a
    // median alone says little.
    const row = (/** @type {Record<string, number[]>} */ o) =>
      Object.keys(o)
        .map((k) => `${k} ${[...o[k]].sort((x, y) => x - y).map((v) => v.toFixed(1)).join(" ")}`)
        .join(" · ");
    const js = jsSpeed();
    const v = art.press.view;
    const text = [
      `parts ${new Date().toISOString()}  ${location.href}  engine ${riso.VERSION}  JavaScript ${js.loop} ns a step`,
      `  plates ${pw} × ${ph}, ${inks} inks; zoom ${r1(v.zoom * 100) / 100}; ${art.placed.length} placements, ${count(whole)} instances (type ${count(whole) - count(frames["without type"])}, papers ${whole.papers.length}), draws ${names.map((k) => `${k} ${frames[k].draws.length}`).join(" · ")}`,
      `  GPU, ms a frame (issued and waited for; ${BATCH} frames a wait; each of ${ROUNDS} rounds, fastest first): ${row(gpu)}`,
      `  of that, until the draws were issued (on a phone the calls wait for the GPU, so this isn't script alone): ${row(issue)}`,
      `  building the frame (script), ms: ${row(script)}`,
    ].join("\n");
    note({ kind: "parts", text, js, gpu, issue, script, plates: [pw, ph, inks], view: { ...v }, placements: art.placed.length, instances: names.map((k) => count(frames[k])), ua: navigator.userAgent });
    return `GPU ${names.map((k) => med(gpu[k]).toFixed(1)).join(" / ")} · build ${Object.keys(script).map((k) => med(script[k]).toFixed(1)).join(" / ")}`;
  };
  if (new URLSearchParams(location.search).has("parts")) {
    const pb = /** @type {HTMLButtonElement} */ (btn.cloneNode());
    pb.style.top = "calc(env(safe-area-inset-top, 0px) + 52px)";
    pb.textContent = "Measure parts";
    for (const k of ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup"])
      pb.addEventListener(k, (e) => e.stopPropagation());
    pb.addEventListener("click", (e) => {
      e.stopPropagation();
      pb.textContent = "Measuring…";
      // Two frames on, so the label shows; then all at once, so the app draws nothing in between.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          try {
            pb.textContent = `${slow}${parts()} · again`;
          } catch (err) {
            pb.textContent = `Failed: ${/** @type {any} */ (err)?.message ?? err}`;
            failed("measuring parts", err);
          }
        }),
      );
    });
    const addParts = () => (document.body ? document.body.appendChild(pb) : setTimeout(addParts, 100));
    addParts();
    R.parts = parts;
  }

  // The print on its own, for print-bench.mjs (the session held): each variant (switches of the
  // artwork, one difference each) printed once with its GL calls written down, then those calls
  // played again K times a sample, timed by a one-pixel read of the print's target, the variants
  // in turn, round after round. Playing calls again costs little script, so a sample is the GPU's
  // time for the print (its uploads too). A variant's filter leaves calls out: "noDraws" (what's
  // left: state, uploads, the script of playing), "noUploads" (the data stays as last sent).
  const SKIP = /^(get|is|check|create|delete|finish)/;
  const UPLOAD = /^(bufferData|bufferSubData|texImage|texSubImage|compressedTex)/;
  const copyArg = (/** @type {any} */ a) => (ArrayBuffer.isView(a) ? /** @type {any} */ (a).slice() : Array.isArray(a) ? a.slice() : a);
  /** The GL calls fn() makes inside the plate engine's print. */
  const glCalls = (/** @type {WebGL2RenderingContext} */ gl, /** @type {any} */ engine, /** @type {() => void} */ fn) => {
    /** @type {[string, any[]][]} */
    const calls = [];
    const proto = Object.getPrototypeOf(gl);
    const names = Object.getOwnPropertyNames(proto).filter((n) => typeof Object.getOwnPropertyDescriptor(proto, n)?.value === "function" && n !== "constructor");
    const own = engine.print;
    engine.print = (/** @type {any[]} */ ...a) => {
      for (const n of names) {
        const f = proto[n];
        /** @type {any} */ (gl)[n] = (/** @type {any[]} */ ...args) => {
          calls.push([n, args.map(copyArg)]);
          return f.apply(gl, args);
        };
      }
      try {
        return own.apply(engine, a);
      } finally {
        for (const n of names) delete (/** @type {any} */ (gl)[n]);
      }
    };
    try {
      fn();
    } finally {
      engine.print = own;
    }
    return calls;
  };
  R.glCalls = glCalls;
  globalThis.__printBench = async (/** @type {any} */ opts) => {
    const art = R.art;
    const press = art.press;
    const gl = /** @type {WebGL2RenderingContext} */ (art.p.drawingContext);
    const engine = press.plateEngine();
    const { variants, K = 40, N = 5, rounds = 8, sources = false } = opts;
    const SWITCHES = ["_runs", "_printDraws", "_printClip", "_printEdges", "_printProbe", "_printRows", "_printBlock", "_printSheet", "_printFold", "_printTable"];
    const base = Object.fromEntries(SWITCHES.map((k) => [k, art[k]]));
    const tick = () => new Promise((ok) => setTimeout(ok, 15));
    const px = new Uint8Array(4);
    /** The variant's switches, its print ready (its programs made, in idle time). */
    const apply = async (/** @type {any} */ v) => {
      Object.assign(art, base, v.set);
      art.changed();
      let byRun = false;
      for (let i = 0; i < 80; i++) {
        art.moved();
        art.draw();
        press.lastKey = "";
        const b0 = engine.stats.byRun;
        press.print();
        byRun = engine.stats.byRun > b0;
        await tick();
        if (i >= 6 && !press._screensPending && !engine.status.pending && (byRun || !art._printDraws || !art._runs)) break;
      }
      return byRun;
    };
    const capture = () => {
      art.moved();
      art.draw();
      press.lastKey = "";
      const calls = glCalls(gl, engine, () => press.print());
      const fb = calls.find(([n, a]) => n === "bindFramebuffer" && a[1])?.[1][1] ?? null;
      return { calls, fb };
    };
    const play = (/** @type {[string, any[]][]} */ calls, /** @type {string} */ filter) => {
      for (const [n, a] of calls) {
        if (SKIP.test(n)) continue;
        if (filter === "noDraws" && (n === "drawArrays" || n.startsWith("clear"))) continue;
        if (filter === "noUploads" && UPLOAD.test(n)) continue;
        /** @type {any} */ (gl)[n](...a);
      }
    };
    const sync = (/** @type {WebGLFramebuffer | null} */ fb) => {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fb);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    };
    const dbg = gl.getExtension("WEBGL_debug_shaders");
    /** Each program's fragment source in the calls (and ANGLE's own, translated). */
    const sourcesOf = (/** @type {[string, any[]][]} */ calls) =>
      [...new Set(calls.filter(([n]) => n === "useProgram").map(([, a]) => a[0]))].map((prog) => {
        const sh = (gl.getAttachedShaders(prog) ?? []).find((x) => gl.getShaderParameter(x, gl.SHADER_TYPE) === gl.FRAGMENT_SHADER);
        return sh ? { glsl: gl.getShaderSource(sh), angle: dbg ? dbg.getTranslatedShaderSource(sh) : null } : null;
      });
    /** @type {Record<string, any>} */
    const out = {};
    for (const v of variants) out[v.name] = { samples: [], issue: [], blocks: [], byRun: null, calls: null };
    const readBack = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    try {
      // Round -1 warms every variant up (first draws, first uploads) and isn't kept.
      for (let r = -1; r < rounds; r++) {
        const order = r % 2 ? [...variants].reverse() : variants;
        for (const v of order) {
          const o = out[v.name];
          const byRun = await apply(v);
          const { calls, fb } = capture();
          if (r === 0) {
            /** @type {Record<string, number>} */
            const count = {};
            for (const [n] of calls) count[n] = (count[n] ?? 0) + 1;
            o.byRun = byRun;
            o.calls = count;
            o.played = calls.filter(([n]) => !SKIP.test(n)).length;
            if (sources) o.sources = sourcesOf(calls);
          }
          const block = [];
          for (let s = 0; s < N; s++) {
            sync(fb);
            const t0 = now();
            for (let i = 0; i < K; i++) {
              play(calls, v.filter);
              gl.flush();
            }
            const t1 = now();
            sync(fb);
            const ms = (now() - t0) / K;
            if (r < 0) continue;
            o.samples.push(ms);
            o.issue.push((t1 - t0) / K);
            block.push(ms);
          }
          if (r >= 0) o.blocks.push(block.reduce((a, b) => a + b, 0) / block.length);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readBack);
          await tick();
        }
      }
    } finally {
      Object.assign(art, base);
      art.changed();
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readBack);
    }
    const size = [press.cache.width * press.cache.density, press.cache.height * press.cache.density];
    return { K, N, rounds, size, version: riso.VERSION, runs: art.stats.runs ?? 0, out };
  };
  // Frames as the held measure takes them (print-bench.mjs --serial): the artwork drawn, the GPU
  // waited for, then the print, the GPU waited for; and then the print's own GL calls (the plate
  // engine's) played once more and waited for, and the press's print with the plate engine's left
  // out (the runs it works out, the copy to the canvas). Each frame's script and waits, the
  // variants in turn, round after round.
  globalThis.__printSerial = async (/** @type {any} */ opts) => {
    const art = R.art;
    const press = art.press;
    const gl = /** @type {WebGL2RenderingContext} */ (art.p.drawingContext);
    const engine = press.plateEngine();
    const { variants, N = 20, rounds = 8 } = opts;
    const SWITCHES = ["_runs", "_printDraws", "_printClip", "_printEdges", "_printProbe"];
    const base = Object.fromEntries(SWITCHES.map((k) => [k, art[k]]));
    const tick = () => new Promise((ok) => setTimeout(ok, 15));
    // The recorder's own wait (it covers earlier work on other targets: checkSync).
    const sync = makeSync(gl);
    const play = (/** @type {[string, any[]][]} */ calls) => {
      for (const [n, a] of calls) if (!SKIP.test(n)) /** @type {any} */ (gl)[n](...a);
    };
    const parts = ["artScript", "artWait", "printScript", "printWait", "engineScript", "playFresh", "playWait", "restScript", "restWait"];
    /** @type {Record<string, any>} */
    const out = {};
    for (const v of variants) out[v.name] = Object.fromEntries(parts.map((k) => [k, []]));
    try {
      for (let r = -1; r < rounds; r++) {
        const order = r % 2 ? [...variants].reverse() : variants;
        for (const v of order) {
          Object.assign(art, base, v.set);
          art.changed();
          for (let i = 0; i < 40; i++) {
            art.moved();
            art.draw();
            press.lastKey = "";
            press.print();
            await tick();
            if (i >= 6 && !press._screensPending && !engine.status.pending) break;
          }
          const o = out[v.name];
          // The plate engine's calls, written down once (outside the timed frames).
          const calls = glCalls(gl, engine, () => {
            art.moved();
            art.draw();
            press.lastKey = "";
            press.print();
          });
          for (let s = 0; s < N; s++) {
            sync();
            let t0 = now();
            art.moved();
            art.draw();
            let t1 = now();
            sync();
            let t2 = now();
            const p0 = now();
            press.lastKey = "";
            // The plate engine's own script inside the print.
            const own = engine.print;
            let es = 0;
            engine.print = (/** @type {any[]} */ ...a) => {
              const e0 = now();
              try {
                return own.apply(engine, a);
              } finally {
                es = now() - e0;
              }
            };
            try {
              press.print();
            } finally {
              engine.print = own;
            }
            const p1 = now();
            sync();
            const p2 = now();
            if (r >= 0) {
              o.artScript.push(t1 - t0);
              o.artWait.push(t2 - t1);
              o.printScript.push(p1 - p0);
              o.printWait.push(p2 - p1);
              o.engineScript.push(es);
            }
            // The engine's calls on their own just after the artwork is drawn (its plates new).
            sync();
            art.moved();
            art.draw();
            sync();
            t0 = now();
            play(calls);
            t1 = now();
            sync();
            t2 = now();
            if (r >= 0) o.playFresh.push(t2 - t0);
            // The engine's calls once more, alone.
            sync();
            t0 = now();
            play(calls);
            t1 = now();
            sync();
            t2 = now();
            if (r >= 0) o.playWait.push(t2 - t1 + (t1 - t0));
            // The press's print without the plate engine's.
            sync();
            engine.print = () => {};
            t0 = now();
            try {
              press.lastKey = "";
              press.print();
            } finally {
              engine.print = own;
            }
            t1 = now();
            sync();
            t2 = now();
            if (r >= 0) {
              o.restScript.push(t1 - t0);
              o.restWait.push(t2 - t1);
            }
            await tick();
          }
        }
      }
    } finally {
      Object.assign(art, base);
      art.changed();
    }
    return { N, rounds, version: riso.VERSION, out };
  };
  // Frames as when a card moved, for a profile (print-bench.mjs --profile): the variant's
  // switches, its print ready, then n frames of the artwork drawn and printed.
  globalThis.__printFrames = async (/** @type {any} */ v, /** @type {number} */ n) => {
    const art = R.art;
    const press = art.press;
    const SWITCHES = ["_runs", "_printDraws", "_printClip", "_printEdges", "_printProbe"];
    const base = Object.fromEntries(SWITCHES.map((k) => [k, art[k]]));
    Object.assign(art, v.set);
    art.changed();
    for (let i = 0; i < 30; i++) {
      art.moved();
      art.draw();
      press.lastKey = "";
      press.print();
      await new Promise((ok) => setTimeout(ok, 15));
    }
    const gl = /** @type {WebGL2RenderingContext} */ (art.p.drawingContext);
    const px = new Uint8Array(4);
    const t0 = now();
    for (let i = 0; i < n; i++) {
      art.moved();
      art.draw();
      press.lastKey = "";
      press.print();
      // The GPU waited for, as a held frame does, so the script never runs ahead of it.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    }
    const ms = (now() - t0) / n;
    Object.assign(art, base);
    art.changed();
    return ms;
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (STAGED) return;
    if (R.rec) stop();
    else if (R.saved) save(R.saved);
    else start();
  });
})();
