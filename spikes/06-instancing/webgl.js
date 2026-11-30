// Variant A (WebGL): N objects drawn into the press's drums with p5 instancing and a p5.strands
// shader. Per-object data lives in a float texture, one row per object, read at instanceIndex.
// Not library code.
//
// URL: ?n=1000 &drums=1|3 &path=direct|draw &prim=model|rect &w=1920&h=1080
//   path=direct  draws into drum.framebuffer, then drum.touch() (no extra pass)
//   path=draw    goes through drum.draw(fn): an antialiased sheet, then the composer's pass
//   prim=model   model(quad, n), a geometry built once
//   prim=rect    instances(n).rect(...), which rebuilds the rect's shape every call
// #bench runs every test and prints a table.

/* global Board, Harness, riso */
(function () {
  "use strict";
  const q = new URLSearchParams(location.search);
  const opt = {
    n: Number(q.get("n") || 1000),
    drums: Number(q.get("drums") || 3),
    path: q.get("path") || "direct",
    prim: q.get("prim") || "model",
    w: Number(q.get("w") || 1920),
    h: Number(q.get("h") || 1080),
  };
  const TEXELS = 5; // texels per object row: 15 of the 16 floats, RGB only (see upload())

  // The p5.strands callback. It sees only the scope's names (spike 01), so `p` and `st` come in
  // through the scope and every strands call is prefixed with `p.`.
  function objectShader() {
    const data = p.uniformTexture(() => st.tex);
    const rows = p.uniformFloat(() => st.rows);
    const drum = p.uniformFloat(() => st.drum);
    // Values the vertex stage works out once per object and hands to every pixel ("varyings").
    const local = p.sharedVec2(); // the pixel's position in the object's own frame, px
    const box = p.sharedVec4(); // half width, half height, corner radius, kind (0 rect, 1 ellipse)
    const pat = p.sharedVec4(); // stripe direction (cos, sin), stripe period px, weight
    const amt = p.sharedFloat(); // ink amount in this drum

    p.objectInputs.begin();
    // Row `instanceIndex` of the data texture; texel centers at (k + 0.5) / 5.
    const v = (p.instanceIndex + 0.5) / rows;
    const t0 = p.getTexture(data, p.vec2(0.1, v)); // cx, cy, rot
    const t1 = p.getTexture(data, p.vec2(0.3, v)); // hw, hh, r
    const t2 = p.getTexture(data, p.vec2(0.5, v)); // kind, patAngle, patSpacing
    const t3 = p.getTexture(data, p.vec2(0.7, v)); // patWeight, a0, a1
    const t4 = p.getTexture(data, p.vec2(0.9, v)); // a2
    // The unit quad (−0.5…0.5) grows to the object's size plus 1.5 px for the antialiased edge.
    const lq = p.vec2(p.objectInputs.position.x * 2 * (t1.x + 1.5), p.objectInputs.position.y * 2 * (t1.y + 1.5));
    local = lq;
    box = p.vec4(t1.x, t1.y, t1.z, t2.x);
    pat = p.vec4(p.cos(t2.y), p.sin(t2.y), t2.z, t3.x);
    amt = p.mix(p.mix(t3.y, t3.z, p.step(0.5, drum)), t4.x, p.step(1.5, drum));
    const c = p.cos(t0.z);
    const s = p.sin(t0.z);
    p.objectInputs.position.x = t0.x + lq.x * c - lq.y * s;
    p.objectInputs.position.y = t0.y + lq.x * s + lq.y * c;
    p.objectInputs.end();

    p.finalColor.begin();
    // Signed distance to the shape's edge, px (negative inside).
    const qa = p.abs(local) - box.xy + box.z;
    const dBox = p.length(p.max(qa, 0)) + p.min(p.max(qa.x, qa.y), 0) - box.z;
    const k0 = p.length(local / box.xy);
    const k1 = p.length(local / (box.xy * box.xy)) + 0.000001;
    const dEll = (k0 * (k0 - 1)) / k1; // a close approximation near the edge
    const d = p.mix(dBox, dEll, box.w);
    const shape = p.clamp(0.5 - d, 0, 1);
    // Cut pattern: hard-edged stripes, `weight` of each period keeps ink, 1 px antialiasing.
    const f = p.fract((local.x * pat.x + local.y * pat.y) / pat.z);
    const aa = 1 / pat.z;
    const stripe = p.smoothstep(0, aa, f) * (1 - p.smoothstep(pat.w - aa, pat.w, f));
    const cut = p.mix(stripe, 1, p.step(0.999, pat.w));
    const cov = shape * cut;
    // p5's color shader premultiplies after this hook; with BLEND that gives d = mix(d, amt, cov).
    p.finalColor.set(p.vec4(amt, amt, amt, cov));
    p.finalColor.end();
  }

  new p5((p) => {
    const st = { tex: null, rows: 1, drum: 0, cpu: 0, t: 0, mode: "objects" };
    let press;
    let sh;
    let quad;
    let board;
    let dataFb;

    function makeBoard(n) {
      board = Board.createBoard(n, opt.w, opt.h);
      dataFb?.remove();
      dataFb = p.createFramebuffer({
        width: TEXELS,
        height: n,
        density: 1,
        format: p.FLOAT,
        textureFiltering: p.NEAREST,
        antialias: false,
        depth: false,
      });
      // Set the array ourselves instead of loadPixels(): no read back from the GPU.
      dataFb.pixels = new Float32Array(TEXELS * n * 4);
      st.tex = dataFb;
      st.rows = n;
    }

    // Row i = object i. RGB carry data and alpha stays 1, because p5's getTexture() divides RGB by
    // alpha (it assumes premultiplied color).
    function upload() {
      const px = dataFb.pixels;
      const d = board.data;
      for (let i = 0; i < board.n; i++) {
        const o = i * 16;
        const r = i * TEXELS * 4;
        for (let k = 0; k < TEXELS; k++) {
          px[r + k * 4] = d[o + k * 3];
          px[r + k * 4 + 1] = d[o + k * 3 + 1];
          px[r + k * 4 + 2] = d[o + k * 3 + 2];
          px[r + k * 4 + 3] = 1;
        }
      }
      dataFb.updatePixels();
    }

    function drawObjects(drum) {
      st.drum = drum;
      p.push();
      p.resetMatrix();
      p.noStroke();
      p.fill(255);
      p.shader(sh);
      if (opt.prim === "rect") p.instances(board.n).rect(-0.5, -0.5, 1, 1);
      else p.model(quad, board.n);
      p.pop();
    }

    // For comparison: the same board as ordinary p5 calls, one rect() or ellipse() per object,
    // solid (no cut pattern). No custom shader, no instancing.
    function drawPlain(drum) {
      const d = board.data;
      p.noStroke();
      for (let i = 0; i < board.n; i++) {
        const o = i * 16;
        const a = d[o + 10 + drum];
        if (a === 0) continue;
        p.push();
        p.translate(d[o], d[o + 1]);
        p.rotate(d[o + 2]);
        p.fill(a * 255);
        if (d[o + 6] === 0) p.rect(-d[o + 3], -d[o + 4], d[o + 3] * 2, d[o + 4] * 2, d[o + 5]);
        else p.ellipse(0, 0, d[o + 3] * 2, d[o + 4] * 2);
        p.pop();
      }
    }

    // Does a float written into the data texture come back exactly in the vertex stage? Each of
    // 64 instances reads its row and writes the value into its own pixel of a float target,
    // which is read back and compared.
    function precisionCheck() {
      const vals = [1919.123, -1079.877, 0.0001234, Math.PI, 12345.678, 0.5, 1 / 3, 1e-7, 1234567.8, -0.99];
      const n = 64;
      const src = p.createFramebuffer({ width: TEXELS, height: n, density: 1, format: p.FLOAT, textureFiltering: p.NEAREST, antialias: false, depth: false });
      src.pixels = new Float32Array(TEXELS * n * 4);
      const sent = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        sent[i] = vals[i % vals.length] * (1 + Math.floor(i / vals.length) * 0.37);
        src.pixels[i * TEXELS * 4] = sent[i];
        src.pixels[i * TEXELS * 4 + 3] = 1;
      }
      src.updatePixels();
      const dst = p.createFramebuffer({ width: n, height: 1, density: 1, format: p.FLOAT, textureFiltering: p.NEAREST, antialias: false, depth: false });
      const pst = { tex: src, n };
      const check = p.buildColorShader(
        () => {
          const data = p.uniformTexture(() => pst.tex);
          const rows = p.uniformFloat(() => pst.n);
          const got = p.sharedFloat();
          p.objectInputs.begin();
          got = p.getTexture(data, p.vec2(0.1, (p.instanceIndex + 0.5) / rows)).x;
          p.objectInputs.position.x = p.objectInputs.position.x + p.instanceIndex + 0.5 - rows / 2;
          p.objectInputs.end();
          p.finalColor.begin();
          p.finalColor.set(p.vec4(got, 0, 0, 1));
          p.finalColor.end();
        },
        { p, pst },
      );
      dst.begin();
      p.push();
      p.clear();
      p.resetMatrix();
      p.noStroke();
      p.fill(255);
      p.blendMode(p.REPLACE);
      p.shader(check);
      p.model(quad, n);
      p.pop();
      dst.end();
      dst.loadPixels();
      let maxRel = 0;
      let worst = null;
      for (let i = 0; i < n; i++) {
        const got = dst.pixels[i * 4];
        const rel = Math.abs(got - sent[i]) / Math.max(Math.abs(sent[i]), 1e-30);
        if (rel > maxRel) {
          maxRel = rel;
          worst = { sent: sent[i], got };
        }
      }
      src.remove();
      dst.remove();
      return { values: n, exact: maxRel === 0, maxRelativeError: maxRel, worst, format: dst.format };
    }

    function writeDrum(i) {
      const drum = press.drum(i);
      if (opt.path === "draw") {
        drum.draw(() => drawObjects(i));
      } else {
        const fb = drum.framebuffer;
        fb.begin();
        p.background(0); // opaque: no ink, alpha 1
        drawObjects(i);
        fb.end();
        drum.touch();
      }
    }

    p.setup = () => {
      p.createCanvas(opt.w, opt.h, p.WEBGL);
      p.pixelDensity(1);
      press = riso.createPress(p, { inks: ["fluorescentPink", "blue", "yellow"], paper: "natural" });
      sh = p.buildColorShader(objectShader, { p, st });
      quad = p.buildGeometry(() => p.plane(1, 1));
      makeBoard(opt.n);
      window.probe = () => {
        const pr = window.spike.press;
        if (!pr) return null;
        const d = pr.drum(0);
        return { pd: p.pixelDensity(), cache: [pr.cache.width, pr.cache.height, pr.cache.density], drum: [d.current.width, d.current.height, d.current.density], cell: d.uniforms.cell, dpi: pr.dpi, lpi: d.screen.lpi };
      };
      window.spike = { p, press, st, opt, shader: sh, get dataFb() { return dataFb; }, makeBoard };
      if (location.hash === "#bench") {
        p.noLoop();
        setTimeout(bench, 500);
      }
    };

    p.draw = () => {
      const t0 = performance.now();
      st.t += 1 / 60;
      if (st.mode === "print") {
        press.drum(0).touch(); // nothing drawn; make the print run anyway
      } else if (st.mode === "plain") {
        Board.move(board, st.t);
        for (let i = 0; i < opt.drums; i++) press.drum(i).draw(() => drawPlain(i));
      } else {
        Board.move(board, st.t);
        upload();
        for (let i = 0; i < opt.drums; i++) writeDrum(i);
      }
      press.print();
      st.cpu = performance.now() - t0;
    };

    p.keyPressed = () => {
      if (p.key >= "1" && p.key <= "3") press.view.show = Number(p.key) - 1;
      if (p.key === "0") press.view.show = "print";
    };

    async function bench() {
      const out = document.getElementById("results");
      const gl = p._renderer.GL;
      const backend = Harness.glBackend(gl);
      const results = [];
      let precision;
      try {
        precision = precisionCheck();
      } catch (e) {
        precision = { error: String(e) };
      }
      const set = (o) => Object.assign(opt, o);
      const tests = [
        ["print only (3 drums, no objects drawn)", () => (st.mode = "print")],
        ["1,000 objects → 1 drum, direct", () => ((st.mode = "objects"), set({ drums: 1, path: "direct", prim: "model" }))],
        ["1,000 objects → 3 drums, direct", () => set({ drums: 3, path: "direct", prim: "model" })],
        ["1,000 objects → 1 drum, drum.draw()", () => set({ drums: 1, path: "draw", prim: "model" })],
        ["1,000 objects → 3 drums, drum.draw()", () => set({ drums: 3, path: "draw", prim: "model" })],
        ["1,000 objects → 3 drums, direct, instances().rect()", () => set({ drums: 3, path: "direct", prim: "rect" })],
        ["4,000 objects → 3 drums, direct", () => (makeBoard(4000), set({ drums: 3, path: "direct", prim: "model" }))],
        ["10,000 objects → 3 drums, direct", () => (makeBoard(10000), set({ drums: 3, path: "direct", prim: "model" }))],
        ["print only again (the first test can include warm-up)", () => (st.mode = "print")],
        ["for comparison: 1,000 ordinary rect()/ellipse() calls → 3 drums, drum.draw(), solid", () => (makeBoard(1000), (st.mode = "plain"), set({ drums: 3 }))],
      ];
      for (const [name, prep] of tests) {
        prep();
        out.textContent = `running: ${name}…`;
        try {
          results.push(await Harness.run(p, backend, st, name));
        } catch (e) {
          results.push({ name, error: String(e) });
        }
      }
      makeBoard(opt.n);
      st.mode = "objects";
      set({ drums: 3, path: "direct", prim: "model" });
      const env = { ...Harness.env(p, backend), dataFormat: dataFb.format };
      const report = { env, precision, results };
      window.benchResult = report;
      out.textContent = `${Harness.table(results)}\n\nprecision ${JSON.stringify(precision)}\n\n${JSON.stringify(env, null, 2)}`;
      p.loop();
    }
  }, document.getElementById("stage"));
})();
