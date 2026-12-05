// A performance meter for the examples (not part of the library). Call perfMeter(p) at the end of
// setup; pass the press to also see how often the print shader ran. ?perf=0 in the URL hides it.
//
//   fps     frames per second over the last half second (the display caps it, usually at 60)
//   draw    CPU time inside draw(), ms
//   GPU     GPU time for draw()'s work, ms, from EXT_disjoint_timer_query_webgl2. Safari has no
//           GPU timer, so there the frame rate is the number to watch.
//   print   how many of the last 60 frames ran the print shader (the rest reused the last print)
//
// The bars are the last 120 frame intervals; the line is 60 fps.
//
// #bench at the end of the URL times 60 frames back to back, each waited on until the GPU has
// finished, and shows ms per frame: what the device can do, whatever the display or the browser
// caps (Safari holds iframes nobody has touched to 30 fps).

// biome-ignore lint/correctness/noUnusedVariables: a global for the example pages
function perfMeter(p, press) {
  if (new URLSearchParams(location.search).get("perf") === "0") return;

  const gl = p._renderer.GL;
  const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const pending = [];
  let gpu = null;

  const box = document.createElement("div");
  box.style.cssText =
    "position:fixed;left:8px;top:8px;z-index:9;padding:6px 8px;border-radius:6px;background:rgba(20,22,28,.82);color:#e8e6e1;font:12px/1.4 ui-monospace,Menlo,monospace;pointer-events:none;white-space:pre";
  const text = document.createElement("div");
  const graph = document.createElement("canvas");
  graph.width = 240;
  graph.height = 48;
  graph.style.cssText = "display:block;width:120px;height:24px;margin-top:4px";
  box.append(text, graph);
  document.body.append(box);
  const g = graph.getContext("2d");
  const remove = p.remove;
  p.remove = function (...args) {
    box.remove();
    return remove.apply(this, args);
  };

  const intervals = [];
  const printed = [];
  let last = performance.now();
  let drawMs = 0;
  let shown = 0;
  let renders = press ? press.renders : 0;

  if (location.hash === "#bench") setTimeout(bench, 1500);

  async function bench() {
    p.noLoop();
    const px = new Uint8Array(4);
    const frame = async () => {
      await p.redraw();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    };
    for (let i = 0; i < 10; i++) await frame();
    const t0 = performance.now();
    for (let i = 0; i < 60; i++) await frame();
    const ms = (performance.now() - t0) / 60;
    p.loop();
    const result = document.createElement("div");
    result.textContent = `bench ${ms.toFixed(1)} ms/frame (${Math.min(999, 1000 / ms).toFixed(0)} fps possible)`;
    result.style.cssText = "color:#ffd45a";
    box.prepend(result);
  }

  const draw = p.draw;
  p.draw = function () {
    let q = null;
    if (ext && pending.length < 4) {
      q = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    }
    const t0 = performance.now();
    try {
      draw.call(this);
    } finally {
      drawMs = performance.now() - t0;
      if (q) {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        pending.push(q);
      }
    }
    collect();
    tick(t0);
  };

  // Query results arrive a frame or more later; a disjoint event (e.g. the GPU clock changed)
  // makes them unreliable, so those are dropped.
  function collect() {
    while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = pending.shift();
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) gpu = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(q);
    }
  }

  function tick(now) {
    intervals.push(now - last);
    last = now;
    if (intervals.length > 120) intervals.shift();
    if (press) {
      printed.push(press.renders > renders ? 1 : 0);
      renders = press.renders;
      if (printed.length > 60) printed.shift();
    }
    if (now - shown < 500) return;
    shown = now;
    const recent = intervals.slice(-30);
    const fps = 1000 / (recent.reduce((a, b) => a + b, 0) / recent.length);
    const d = p.pixelDensity();
    const lines = [
      `${fps.toFixed(0).padStart(3)} fps   ${p.width}×${p.height} @${d}×`,
      `draw ${drawMs.toFixed(1).padStart(5)} ms   GPU ${ext ? (gpu === null ? "  …" : gpu.toFixed(1).padStart(5)) + " ms" : "n/a"}`,
    ];
    if (press)
      lines.push(
        `print ${printed.reduce((a, b) => a + b, 0)}/${printed.length} frames   ${press.display.quality}`,
      );
    text.textContent = lines.join("\n");
    plot();
  }

  function plot() {
    const w = graph.width;
    const h = graph.height;
    const scale = h / 50; // 50 ms at the top
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#6db6e8";
    intervals.forEach((ms, i) => {
      const bh = Math.min(h, ms * scale);
      g.fillRect(i * 2, h - bh, 2, bh);
    });
    g.fillStyle = "#e8e6e1";
    g.fillRect(0, h - (1000 / 60) * scale, w, 1);
  }
}
