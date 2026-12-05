// Variant B (WebGPU): the same board as webgl.js, with the per-object data in a storage buffer
// (createStorage) read at instanceIndex. Not library code.
//
// It first tries the press itself on the WebGPU canvas. If that fails (see the README), the
// objects go into three plain p5.Framebuffers ("bare drums"), shown side by side as gray
// masters, so variant B can still be timed.
//
// URL: ?n=1000 &drums=1|3 &w=1920&h=1080. #bench runs every test and prints a table.

/* global Board, Harness, riso */
(function () {
  "use strict";
  const q = new URLSearchParams(location.search);
  const opt = {
    n: Number(q.get("n") || 1000),
    drums: Number(q.get("drums") || 3),
    w: Number(q.get("w") || 1920),
    h: Number(q.get("h") || 1080),
  };
  const log = (s) => {
    document.getElementById("log").textContent += `${s}\n`;
  };

  // The same shapes as webgl.js; only where the data comes from differs. `data` is one flat
  // array of floats, 16 per object (objects.js).
  function objectShader() {
    const data = p.uniformStorage(() => st.buf);
    const drum = p.uniformFloat(() => st.drum);
    const local = p.sharedVec2();
    const box = p.sharedVec4();
    const pat = p.sharedVec4();
    const amt = p.sharedFloat();

    p.objectInputs.begin();
    const o = p.instanceIndex * 16;
    const cx = data[o];
    const cy = data[o + 1];
    const rot = data[o + 2];
    const hw = data[o + 3];
    const hh = data[o + 4];
    const lq = p.vec2(p.objectInputs.position.x * 2 * (hw + 1.5), p.objectInputs.position.y * 2 * (hh + 1.5));
    local = lq;
    box = p.vec4(hw, hh, data[o + 5], data[o + 6]);
    pat = p.vec4(p.cos(data[o + 7]), p.sin(data[o + 7]), data[o + 8], data[o + 9]);
    amt = p.mix(p.mix(data[o + 10], data[o + 11], p.step(0.5, drum)), data[o + 12], p.step(1.5, drum));
    const c = p.cos(rot);
    const s = p.sin(rot);
    p.objectInputs.position.x = cx + lq.x * c - lq.y * s;
    p.objectInputs.position.y = cy + lq.x * s + lq.y * c;
    p.objectInputs.end();

    p.finalColor.begin();
    const qa = p.abs(local) - box.xy + box.z;
    const dBox = p.length(p.max(qa, 0)) + p.min(p.max(qa.x, qa.y), 0) - box.z;
    const k0 = p.length(local / box.xy);
    const k1 = p.length(local / (box.xy * box.xy)) + 0.000001;
    const dEll = (k0 * (k0 - 1)) / k1;
    const d = p.mix(dBox, dEll, box.w);
    const shape = p.clamp(0.5 - d, 0, 1);
    const f = p.fract((local.x * pat.x + local.y * pat.y) / pat.z);
    const aa = 1 / pat.z;
    const stripe = p.smoothstep(0, aa, f) * (1 - p.smoothstep(pat.w - aa, pat.w, f));
    const cut = p.mix(stripe, 1, p.step(0.999, pat.w));
    const cov = shape * cut;
    p.finalColor.set(p.vec4(amt, amt, amt, cov));
    p.finalColor.end();
  }

  new p5((p) => {
    const st = { buf: null, drum: 0, cpu: 0, t: 0, mode: "objects" };
    let press = null;
    let drums = [];
    let sh;
    let quad;
    let board;

    function makeBoard(n) {
      board = Board.createBoard(n, opt.w, opt.h);
      st.buf = p.createStorage(board.data);
    }

    function drawObjects(drum) {
      st.drum = drum;
      p.push();
      p.resetMatrix();
      p.noStroke();
      p.fill(255);
      p.shader(sh);
      p.model(quad, board.n);
      p.pop();
    }

    function writeDrum(i) {
      const fb = press ? press.drum(i).framebuffer : drums[i];
      fb.begin();
      p.background(0);
      drawObjects(i);
      fb.end();
      if (press) press.drum(i).touch();
    }

    // Tries the press on this canvas, step by step, and logs what breaks.
    function tryPress() {
      const steps = [];
      let pr = null;
      const step = (name, fn) => {
        try {
          fn();
          steps.push({ step: name, ok: true });
          return true;
        } catch (e) {
          steps.push({ step: name, ok: false, error: String(e && e.message ? e.message : e) });
          console.error(e);
          return false;
        }
      };
      if (!step("riso.createPress(p, { inks: 3 })", () => (pr = riso.createPress(p, { inks: ["fluorescentPink", "blue", "yellow"], paper: "natural" }))))
        return { press: null, steps };
      step("drum.draw(fn) (the composer: sheets + one pass per drum)", () => {
        pr.drum(0).draw(() => {
          p.noStroke();
          p.fill(255);
          p.circle(0, 0, 200);
        });
        pr.drum(0).framebuffer;
      });
      // A failed drum.draw() leaves a sheet bound; unbind it so the next steps start clean.
      while (p._renderer.activeFramebuffer()) p._renderer.activeFramebuffer().end();
      pr.drum(0).clear();
      step("drum.framebuffer, drawn directly", () => {
        const fb = pr.drum(1).framebuffer;
        fb.begin();
        p.background(0);
        p.fill(255);
        p.rect(-100, -100, 200, 200);
        fb.end();
        pr.drum(1).touch();
      });
      const printed = step("press.print() (bakes, noise texture, print shader)", () => pr.print());
      return { press: printed ? pr : null, steps };
    }

    p.setup = async () => {
      // p5 falls back to WebGL without an error when WebGPU can't start (and the minified p5
      // hides the message), so check the browser first and say why.
      try {
        const a = navigator.gpu && (await navigator.gpu.requestAdapter({ powerPreference: "high-performance" }));
        log(`navigator.gpu: ${!!navigator.gpu}, adapter: ${a ? [a.info?.vendor, a.info?.architecture].join(" ") : "none"}, depth32float-stencil8: ${a ? a.features.has("depth32float-stencil8") : "n/a"}`);
      } catch (e) {
        log(`WebGPU check failed: ${e}`);
      }
      await p.createCanvas(opt.w, opt.h, p.WEBGPU);
      log(`renderer after createCanvas: ${p._renderer.rendererType ?? p._renderer.constructor.name}`);
      p.pixelDensity(1);
      log(`renderer after pixelDensity(1): ${p._renderer.rendererType ?? p._renderer.constructor.name}`);
      const tried = tryPress();
      window.pressSteps = tried.steps;
      for (const s of tried.steps) log(`${s.ok ? "ok  " : "FAIL"} ${s.step}${s.error ? `: ${s.error}` : ""}`);
      press = tried.press;
      if (!press) {
        log("→ the press didn't run here; timing the objects into bare p5.Framebuffer drums instead.");
        for (let i = 0; i < 3; i++) drums.push(p.createFramebuffer({ antialias: false, depth: false }));
      }
      makeBoard(opt.n);
      sh = p.buildColorShader(objectShader, { p, st });
      quad = p.buildGeometry(() => p.plane(1, 1));
      window.probe = () => {
        const pr = window.spike.press;
        if (!pr) return null;
        const d = pr.drum(0);
        return { pd: p.pixelDensity(), cache: [pr.cache.width, pr.cache.height, pr.cache.density], drum: [d.current.width, d.current.height, d.current.density], cell: d.uniforms.cell, dpi: pr.dpi, lpi: d.screen.lpi };
      };
      window.spike = { p, press, st, opt, drums };
      if (location.hash === "#bench") {
        p.noLoop();
        setTimeout(bench, 500);
      }
    };

    p.draw = () => {
      const t0 = performance.now();
      st.t += 1 / 60;
      if (st.mode === "objects") {
        Board.move(board, st.t);
        st.buf.update(board.data);
        for (let i = 0; i < opt.drums; i++) writeDrum(i);
      }
      if (press) {
        if (st.mode === "print") press.drum(0).touch();
        press.print();
      } else {
        // Bare drums: show them as three gray masters, stacked at a third of the height.
        p.push();
        p.background(255);
        p.resetMatrix();
        p.imageMode(p.CORNER);
        for (let i = 0; i < 3; i++) p.image(drums[i], -p.width / 2 + (i * p.width) / 3, -p.height / 6, p.width / 3, p.height / 3);
        p.pop();
      }
      st.cpu = performance.now() - t0;
    };

    async function bench() {
      const out = document.getElementById("results");
      const r = p._renderer;
      const backend = Harness.gpuBackend(r.device, r.adapter);
      const results = [];
      const set = (o) => Object.assign(opt, o);
      const what = press ? "print" : "blit of 3 bare drums";
      const tests = [
        [`${what} only, no objects drawn`, () => (st.mode = "print")],
        ["1,000 objects → 1 drum", () => ((st.mode = "objects"), set({ drums: 1 }))],
        ["1,000 objects → 3 drums", () => set({ drums: 3 })],
        ["4,000 objects → 3 drums", () => (makeBoard(4000), set({ drums: 3 }))],
        ["10,000 objects → 3 drums", () => (makeBoard(10000), set({ drums: 3 }))],
        [`${what} only again (the first test can include warm-up)`, () => (st.mode = "print")],
      ];
      for (const [name, prep] of tests) {
        prep();
        out.textContent = `running: ${name}…`;
        try {
          results.push(await Harness.run(p, backend, st, `${name} (+ ${what})`));
        } catch (e) {
          results.push({ name, error: String(e) });
        }
      }
      makeBoard(opt.n);
      set({ drums: 3 });
      const env = Harness.env(p, backend);
      window.benchResult = { env, press: window.pressSteps, results };
      out.textContent = `${Harness.table(results)}\n\n${JSON.stringify(env, null, 2)}`;
      p.loop();
    }
  }, document.getElementById("stage"));
})();
