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
  const now = () => performance.now();
  const r1 = (/** @type {number} */ v) => Math.round(v * 10) / 10;
  /** @type {any} */
  const R = { art: null, rec: null, frame: null, sync: null, saved: null, errors: [] };
  globalThis.__phoneRecord = R;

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
        gl.uniform1f(seed, i + Math.random());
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
        const run = pl.run && Object.keys(pl.run).length ? pl.run : 0;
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
  // canvas contexts is counted and timed during the artwork draw (its own time, without the methods
  // it calls). It slows the draw, so a profiled recording says where the time goes, not how much.
  const PROFILE = new URLSearchParams(location.search).has("profile");
  /** @type {any} */
  const prof = { on: false, n: {}, self: {}, stack: [], draws: 0, ms: 0 };
  const profiled = new Set();
  const profile = (/** @type {string} */ tag, /** @type {any} */ P) => {
    if (!P || profiled.has(P)) return;
    profiled.add(P);
    for (const k of Object.getOwnPropertyNames(P)) {
      if (k === "constructor") continue;
      const d = Object.getOwnPropertyDescriptor(P, k);
      if (!d || typeof d.value !== "function" || !d.writable) continue;
      const f = d.value;
      const key = `${tag}.${k}`;
      P[k] = function (/** @type {any[]} */ ...a) {
        if (!prof.on) return f.apply(this, a);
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
      if (!rec) return draw();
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
        const ts = art.type?.stats ?? {};
        rec.draws.push({
          t: Math.round(t - rec.t0),
          ms: r1(t1 - t),
          drawn,
          pending: art.stats?.pending,
          instances: art.stats?.instances,
          batches: art.stats?.batches,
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
        const renders = press.renders;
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
          if (f) {
            f.print += now() - t;
            f.printCalls++;
          }
          failed("the print", e);
          throw e;
        }
        const t1 = now();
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
        const sync = !!R.sync && Math.random() < rec.rate;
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
          // print; -1 without them), times the new print baked its textures, shaders it compiled]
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
          ]);
        }
      };
    }
  };

  const make = riso.artwork;
  riso.artwork = Object.assign((/** @type {any[]} */ ...args) => {
    const art = make(...args);
    R.art = art;
    try {
      hook(art);
      if (PROFILE) profileAll(art);
    } catch (e) {
      R.hookError = String(e);
    }
    return art;
  }, make);

  const save = (/** @type {any} */ rec) => {
    say("Saving…");
    fetch("/__phone-record", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(rec) })
      .then((x) => (x.ok ? x.text() : Promise.reject(new Error(`${x.status}`))))
      .then((name) => {
        R.saved = null;
        say(`${slow}Saved ${name} · Record again`);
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
    let gpu = "";
    try {
      const x = gl?.getExtension("WEBGL_debug_renderer_info");
      gpu = x && gl ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : "";
    } catch {}
    const d = art.press.display ?? {};
    /** @type {any} */
    const rec = {
      at: new Date().toISOString(),
      href: location.href,
      ua: navigator.userAgent,
      window: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
      canvas: [art.p.width, art.p.height, art.p.canvas.width, art.p.canvas.height],
      engine: riso.VERSION,
      passes: passes()?.name ?? "",
      skip: /** @type {any} */ (globalThis).__newPasses?.half ? "half" : "",
      bake: /** @type {any} */ (globalThis).__newPasses?.bake === false ? "off" : "",
      gpu,
      display: { quality: d.quality, ppi: d.ppi, show: d.show, zoomedOut: d.zoomedOut, texture: d.texture },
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
    rec.t0 = now();
    prof.n = {};
    prof.self = {};
    prof.draws = 0;
    prof.ms = 0;
    R.rec = rec;
    // Every animation frame's start (the time the browser gives all of a frame's callbacks).
    let shown = -1;
    const tick = (/** @type {number} */ ts) => {
      if (R.rec !== rec) return;
      rec.ticks.push(r1(ts - rec.t0));
      const s = Math.floor((ts - rec.t0) / 1000);
      if (s !== shown) say(`■ Stop · ${s} s`);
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
    if (PROFILE) {
      const keys = Object.keys(prof.self).sort((x, y) => prof.self[y] - prof.self[x]).slice(0, 60);
      rec.profile = { draws: prof.draws, ms: r1(prof.ms), rows: keys.map((k) => [k, prof.n[k] ?? prof.draws, r1(prof.self[k])]) };
    }
    save(rec);
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (R.rec) stop();
    else if (R.saved) save(R.saved);
    else start();
  });
})();
