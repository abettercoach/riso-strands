// bench.js — shared timing harness for the M0 speed spikes (#3, #4, #5). Not library code.
//
// Two numbers per test, because rAF frame rate is capped by the display (60/120 Hz) and so
// can't tell 2 ms from 15 ms:
//   - syncedMs: wall time for one frame of work, forced to finish on the GPU (a 1-pixel
//     readPixels after the work). An upper bound: it includes a CPU↔GPU round trip.
//   - gpuMs: GPU time from EXT_disjoint_timer_query_webgl2, when the browser offers it
//     (desktop Chrome on this Mac does; iOS Safari usually doesn't).
// "Sustainable fps" below is 1000 / syncedMs median: what the work alone would allow.
//
// Usage:
//   const r = await Bench.run(gl, "name", () => { ...one frame of work... }, { frames: 60 });

(function () {
  "use strict";

  const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[(s.length - 1) >> 1] : null; };
  const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const round = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);

  function env(gl) {
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      userAgent: navigator.userAgent,
      devicePixelRatio: window.devicePixelRatio,
      maxTextureUnits: gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
      gpuTimer: !!gl.getExtension("EXT_disjoint_timer_query_webgl2"),
      date: new Date().toISOString(),
    };
  }

  const px = new Uint8Array(4);
  function sync(gl) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }

  async function run(gl, name, work, { warmup = 15, frames = 60, extra } = {}) {
    const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    for (let i = 0; i < warmup; i++) { work(i); sync(gl); }
    await nextFrame();

    const synced = [], queries = [];
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now();
      let q = null;
      if (ext && queries.length < frames) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
      work(warmup + i);
      if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); queries.push(q); }
      sync(gl);
      synced.push(performance.now() - t0);
      if (i % 10 === 9) await nextFrame(); // let the browser breathe
    }

    const gpu = [];
    if (ext) {
      for (let tries = 0; tries < 120 && queries.length; tries++) {
        await nextFrame();
        while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
          const q = queries.shift();
          if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) gpu.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
          gl.deleteQuery(q);
        }
      }
    }

    const m = median(synced);
    return {
      name,
      syncedMs: { median: round(m), p90: round(pct(synced, 0.9)) },
      gpuMs: gpu.length ? { median: round(median(gpu)), p90: round(pct(gpu, 0.9)) } : null,
      sustainableFps: m ? Math.round(1000 / m) : null,
      ...(extra || {}),
    };
  }

  // Frame rate as the viewer sees it (capped by the display), over `ms`.
  async function rafFps(work, ms = 2000) {
    let n = 0; const t0 = performance.now();
    while (performance.now() - t0 < ms) { work(n++); await nextFrame(); }
    return Math.round((n * 1000) / (performance.now() - t0));
  }

  // URL options for running on a phone:
  //   ?report=<name>  when done, POST the results to /results/<name> on the serving machine
  //   ?maxmp=<n>      skip tests above n megapixels (phones run out of memory on big buffers)
  const params = new URLSearchParams(location.search);
  const maxMP = Number(params.get("maxmp")) || Infinity;
  const fits = (w, h) => (w * h) / 1e6 <= maxMP + 0.05;

  let reported = false;
  function show(results) {
    window.__results = results;
    const el = document.getElementById("results");
    if (el) el.textContent = JSON.stringify(results, null, 2);
    const btn = document.getElementById("copy");
    if (btn) btn.onclick = () => navigator.clipboard.writeText(JSON.stringify(results, null, 2)).then(() => (btn.textContent = "Copied"));
    const name = params.get("report");
    if (results.done && name && !reported) {
      reported = true;
      fetch(`/results/${encodeURIComponent(name)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(results) })
        .then((r) => { if (el) el.textContent = (r.ok ? "✅ Results sent to the Mac.\n\n" : "⚠️ Couldn't send results.\n\n") + el.textContent; })
        .catch(() => { if (el) el.textContent = "⚠️ Couldn't send results.\n\n" + el.textContent; });
    }
  }

  window.Bench = { env, run, rafFps, show, sync, median, round, nextFrame, fits, maxMP };
})();
