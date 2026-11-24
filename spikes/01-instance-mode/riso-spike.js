// riso-spike.js — spike #2: a library-shaped riso filter in p5 instance mode.
//
// Not library code. It answers: can each p5 instance have its own p5.strands
// filter with its own settings, with nothing global except one namespace?
//
// Shape tried here:
//   const press = RisoSpike.press(p, { inks: [...], ... });
//   press.drum(0).draw(() => { ...p5 calls, white = ink... });
//   press.print();
//
// Key fact (p5 2.4.0, src/strands/strands_transpiler.js:2238-2275): the strands
// callback is rebuilt from its source text with `new Function`, so it cannot see
// variables around it. Per-instance state goes in through buildFilterShader's
// `scope` argument; its keys become the callback's local names. That includes the
// p5 instance itself: strands names aren't globals in instance mode.
//
// Colors are a stand-in: two inks multiplied in linear RGB (the 16.9 ΔE model),
// not the measured spectral model. That's fine for this spike's question.

(function () {
  "use strict";

  // The strands callback. It sees only what `scope` passes in: `p` (this instance) and `state`.
  // In instance mode every strands name needs the `p.` prefix, math included (p5's own
  // tests do this: test/unit/webgl/p5.Shader.js:466, 5873). Bare names only work in
  // global mode.
  const printFilter = function () {
    const drumA = p.uniformTexture(() => state.drums[0]);
    const drumB = p.uniformTexture(() => state.drums[1]);
    const inkA = p.uniformVector3(() => state.inkLinear[0]);
    const inkB = p.uniformVector3(() => state.inkLinear[1]);
    const paper = p.uniformVector3(() => state.paperLinear);
    const cell = p.uniformFloat(() => state.cell);
    const angA = p.uniformFloat(() => (state.angles[0] * Math.PI) / 180);
    const angB = p.uniformFloat(() => (state.angles[1] * Math.PI) / 180);
    const offA = p.uniformVector2(() => state.offsets[0]);
    const offB = p.uniformVector2(() => state.offsets[1]);

    p.filterColor.begin();
    const size = p.filterColor.canvasSize;
    const px = p.filterColor.texCoord * size;

    function screen(cov, angle) {
      const c = p.cos(angle);
      const s = p.sin(angle);
      const rp = [c * px.x - s * px.y, s * px.x + c * px.y] / cell;
      const local = p.fract(rp) - 0.5;
      const radius = p.sqrt(cov / 3.14159);
      const aa = 1 / cell;
      let dot = 1 - p.smoothstep(radius - aa, radius + aa, p.length(local));
      dot = p.max(dot, p.smoothstep(0.75, 0.82, cov));
      return dot * p.step(0.004, cov);
    }

    const a = screen(p.getTexture(drumA, (px - offA) / size).r, angA);
    const b = screen(p.getTexture(drumB, (px - offB) / size).r, angB);

    // stand-in ink model: each ink film multiplies the paper (linear RGB)
    const filmA = p.mix([1, 1, 1], inkA / paper, a);
    const filmB = p.mix([1, 1, 1], inkB / paper, b);
    const lin = paper * filmA * filmB;

    // linear → sRGB
    const lo = lin * 12.92;
    const hi = p.pow(lin, [1 / 2.4, 1 / 2.4, 1 / 2.4]) * 1.055 - 0.055;
    const enc = p.mix(lo, hi, p.step([0.0031308, 0.0031308, 0.0031308], lin));
    p.filterColor.set([enc, 1]);
    p.filterColor.end();
  };

  const toLinear = (v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };

  const DEFAULTS = {
    inks: [[255, 72, 176], [0, 120, 191]], // fluorescent pink, blue (riso-colors sRGB, approximate)
    paper: [245, 240, 228],
    cell: 6,
    angles: [15, 75],
    offsets: [[0, 0], [2.5, -1.5]],
  };

  function press(p, options = {}) {
    if (!p || typeof p.createFramebuffer !== "function") {
      throw new Error("RisoSpike.press(p): pass the p5 instance (instance mode)");
    }
    const state = { ...DEFAULTS, ...options };
    state.drums = [0, 1].map(() =>
      p.createFramebuffer({ density: 1, depth: false, antialias: false })
    );
    const sync = () => {
      state.inkLinear = state.inks.map((c) => c.map(toLinear));
      state.paperLinear = state.paper.map(toLinear);
    };
    sync();
    const shader = p.buildFilterShader(printFilter, { p, state });

    return {
      state,
      drum: (i) => state.drums[i],
      set(key, value) { state[key] = value; if (key === "inks" || key === "paper") sync(); },
      print() { p.filter(shader); },
    };
  }

  window.RisoSpike = { press };
})();
