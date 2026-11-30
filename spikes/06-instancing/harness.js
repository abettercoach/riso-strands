// Timing for spike 06 (WebGL and WebGPU). Not library code.
//
// Per test, frames run back to back with `await p.redraw()`, each waited on until the GPU has
// finished (WebGL: a 1-pixel readPixels; WebGPU: queue.onSubmittedWorkDone()):
//   cpuMs     JS time inside draw(): moving the board, uploading it, issuing the draws, print
//   syncedMs  wall time of the whole frame including the wait for the GPU (an upper bound)
//   gpuMs     GPU time from EXT_disjoint_timer_query_webgl2 (WebGL, desktop Chrome only)

(function () {
  "use strict";
  const median = (a) => {
    const s = [...a].sort((x, y) => x - y);
    return s.length ? s[(s.length - 1) >> 1] : null;
  };
  const p90 = (a) => {
    const s = [...a].sort((x, y) => x - y);
    return s.length ? s[Math.min(s.length - 1, Math.floor(0.9 * s.length))] : null;
  };
  const round = (v) => (v == null ? null : Math.round(v * 100) / 100);
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

  // A GPU-finish wait and an optional GPU timer for each backend.
  function glBackend(gl) {
    const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    const px = new Uint8Array(4);
    return {
      name: "webgl",
      timer: !!ext,
      async sync() {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      },
      begin() {
        if (!ext) return null;
        const q = gl.createQuery();
        gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        return q;
      },
      end(q) {
        if (q) gl.endQuery(ext.TIME_ELAPSED_EXT);
      },
      async collect(queries) {
        const out = [];
        for (let tries = 0; tries < 120 && queries.length; tries++) {
          await nextFrame();
          while (queries.length && gl.getQueryParameter(queries[0], gl.QUERY_RESULT_AVAILABLE)) {
            const q = queries.shift();
            if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) out.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
            gl.deleteQuery(q);
          }
        }
        return out;
      },
      info() {
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        return {
          renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
          maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
          colorBufferFloat: !!gl.getExtension("EXT_color_buffer_float"),
        };
      },
    };
  }

  function gpuBackend(device, adapter) {
    return {
      name: "webgpu",
      timer: false, // p5 creates the device without "timestamp-query"
      async sync() {
        await device.queue.onSubmittedWorkDone();
      },
      begin() {
        return null;
      },
      end() {},
      async collect() {
        return [];
      },
      info() {
        const i = adapter?.info || {};
        return { renderer: [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(" ") };
      },
    };
  }

  /**
   * Runs `frames` frames of the sketch's draw() and times them. `state.cpu` must be set by draw()
   * to its own JS time.
   */
  async function run(p, backend, state, name, { warmup = 20, frames = 90 } = {}) {
    for (let i = 0; i < warmup; i++) {
      await p.redraw();
      await backend.sync();
    }
    await nextFrame();
    const cpu = [];
    const synced = [];
    const queries = [];
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now();
      const q = backend.begin();
      await p.redraw();
      backend.end(q);
      if (q) queries.push(q);
      cpu.push(state.cpu);
      await backend.sync();
      synced.push(performance.now() - t0);
      if (i % 10 === 9) await nextFrame();
    }
    const gpu = await backend.collect(queries);
    return {
      name,
      cpuMs: round(median(cpu)),
      syncedMs: round(median(synced)),
      syncedP90: round(p90(synced)),
      gpuMs: gpu.length ? round(median(gpu)) : null,
    };
  }

  function env(p, backend) {
    return {
      ...backend.info(),
      userAgent: navigator.userAgent,
      canvas: `${p.width}×${p.height} @${p.pixelDensity()}×`,
      devicePixelRatio: window.devicePixelRatio,
      gpuTimer: backend.timer,
      date: new Date().toISOString(),
    };
  }

  function table(results) {
    const head = "| test | CPU ms | synced ms (p90) | GPU ms |\n|---|---|---|---|";
    const rows = results.map(
      (r) =>
        r.error
          ? `| ${r.name} | error: ${r.error} | | |`
          : `| ${r.name} | ${r.cpuMs} | ${r.syncedMs} (${r.syncedP90}) | ${r.gpuMs ?? "n/a"} |`,
    );
    return [head, ...rows].join("\n");
  }

  window.Harness = { run, env, table, glBackend, gpuBackend };
})();
