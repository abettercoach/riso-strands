// perf.js — small FPS / frame-time / GPU-time meter for p5.js 2.x (WEBGL)
//
//   const perf = createPerfMeter();          // in setup(), after createCanvas
//   perf.tick();                             // first line of draw()
//   perf.gpu(() => filter(risoShader));      // wrap the pass you want timed
//
// Shows: FPS (average over the last 60 frames), frame time in ms (average and
// worst), and GPU ms for the wrapped pass when the browser exposes
// EXT_disjoint_timer_query_webgl2. Press "f" to show or hide it.
// The text updates 4×/s so the meter itself doesn't cost layout every frame.

function createPerfMeter({ samples = 60, corner = "top-left" } = {}) {
  const el = document.createElement("div");
  const [v, h] = corner.split("-");
  Object.assign(el.style, {
    position: "fixed", [v]: "8px", [h]: "8px", zIndex: 9999,
    font: "11px/1.35 ui-monospace, Menlo, monospace", whiteSpace: "pre",
    color: "#f4efe4", background: "rgba(20,20,20,.72)",
    padding: "6px 8px", borderRadius: "4px", pointerEvents: "none",
  });
  document.body.appendChild(el);

  const frameMs = new Float32Array(samples);
  let i = 0, filled = 0, last = 0, lastPaint = 0;

  // ---- GPU timer (optional) ----
  const gl = drawingContext; // WebGL2RenderingContext in WEBGL mode
  const ext = gl && gl.getExtension && gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const pending = [];
  let gpuMs = null;

  function pollGPU() {
    while (pending.length) {
      const q = pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      if (!disjoint) gpuMs = gpuMs == null ? ns / 1e6 : gpuMs * 0.9 + (ns / 1e6) * 0.1;
      gl.deleteQuery(q);
      pending.shift();
    }
  }

  function tick() {
    const now = performance.now();
    if (last) {
      frameMs[i] = now - last;
      i = (i + 1) % samples;
      filled = Math.min(filled + 1, samples);
    }
    last = now;
    if (ext) pollGPU();
    if (el.style.display !== "none" && now - lastPaint > 250 && filled) {
      lastPaint = now;
      let sum = 0, worst = 0;
      for (let k = 0; k < filled; k++) { sum += frameMs[k]; worst = Math.max(worst, frameMs[k]); }
      const avg = sum / filled;
      const gpuLine = ext
        ? `gpu  ${gpuMs == null ? "…" : gpuMs.toFixed(2)} ms  (filter pass)`
        : "gpu  n/a (no timer query in this browser)";
      el.textContent =
        `fps  ${(1000 / avg).toFixed(1)}\n` +
        `ms   ${avg.toFixed(2)} avg · ${worst.toFixed(1)} worst\n` +
        gpuLine;
    }
  }

  function gpu(fn) {
    // only one TIME_ELAPSED query may be active at once; skip if backed up
    if (!ext || pending.length > 4) return fn();
    const q = gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    fn();
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    pending.push(q);
  }

  window.addEventListener("keydown", (e) => {
    if (e.key === "f") el.style.display = el.style.display === "none" ? "" : "none";
  });

  return { tick, gpu, el };
}
