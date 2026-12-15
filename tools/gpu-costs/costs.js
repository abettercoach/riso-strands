// What this device's GPU charges for the operations the artwork and print passes are made of:
// clearing and keeping a set of images, filling them once or several times, a depth pass first,
// one pass per ink against one pass for all, and the last draw onto canvases set up three ways.
// Each case is a whole frame of that work, issued in batches and waited for; ms per frame.
// Raw WebGL2, no engine code: the numbers are constants for a cost model, not a comparison.
// Every case is timed two ways. "flush": each frame ends with a flush, as a shown frame does
// (without it a frame drawn over before anything reads it is dropped by the driver, and a batch
// costs one frame: on a Mac, 6 images filled in 0.01 ms). "wait": each frame is waited for, which
// adds the wait's own cost to every frame ("only the wait" has it alone). The differences between
// cases should agree between the two.

const VS = `#version 300 es
uniform vec4 u_place;
uniform float u_z;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  gl_Position = vec4(p * u_place.xy + u_place.zw, u_z, 1.0);
}`;
const fill = (/** @type {number} */ k) => `#version 300 es
precision highp float;
uniform float u_v;
uniform float u_detail;
${Array.from({ length: k }, (_, i) => `layout(location = ${i}) out vec4 o${i};`).join("\n")}
void main() {
  // With detail every pixel differs from its neighbours, as artwork edges and type do: an Apple GPU
  // stores a flat image almost for free (it compresses its targets), so flat fills flatter it.
  float h = fract(gl_FragCoord.x * 0.371 + gl_FragCoord.y * 0.733 + u_v);
  vec4 c = mix(vec4(u_v, 0.5 * u_v, 0.0, 0.5), vec4(h, fract(h * 7.3), 0.0, 0.5), u_detail);
${Array.from({ length: k }, (_, i) => `  o${i} = c;`).join("\n")}
}`;
// The last draw: ten samples of two layer-sized images and a little arithmetic, as a print reads its plates.
const PRINT = `#version 300 es
precision highp float;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform vec2 u_size;
out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec4 s = vec4(0.0);
  for (int i = 0; i < 5; i++) {
    vec2 d = vec2(float(i) * 0.0007, float(i) * 0.0003);
    s += texture(u_a, uv + d) * 0.3 + texture(u_b, uv - d) * 0.2;
  }
  o = vec4(1.0 - s.rgb * s.a, 1.0);
}`;

/** @param {WebGL2RenderingContext} gl @param {string} fs */
const program = (gl, fs) => {
  const p = /** @type {WebGLProgram} */ (gl.createProgram());
  for (const [type, src] of /** @type {[number, string][]} */ ([[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]])) {
    const s = /** @type {WebGLShader} */ (gl.createShader(type));
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
  return { p, place: gl.getUniformLocation(p, "u_place"), z: gl.getUniformLocation(p, "u_z"), v: gl.getUniformLocation(p, "u_v"), detail: gl.getUniformLocation(p, "u_detail") };
};

/**
 * @param {{width?: number, height?: number, rounds?: number, say?: (s: string) => void}} [o]
 */
export async function costs({ width = 786, height = 1390, rounds = 7, say = () => {} } = {}) {
  const tick = () => new Promise((ok) => requestAnimationFrame(() => ok(undefined)));
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const gl = /** @type {WebGL2RenderingContext} */ (canvas.getContext("webgl2", { antialias: false, depth: false, stencil: false }));
  if (!gl) throw new Error("no WebGL2 here");
  const px = new Uint8Array(4);
  const image = (/** @type {WebGL2RenderingContext} */ g, /** @type {number} */ fmt, /** @type {number} */ filter) => {
    const t = g.createTexture();
    g.bindTexture(g.TEXTURE_2D, t);
    g.texStorage2D(g.TEXTURE_2D, 1, fmt, width, height);
    for (const k of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, k, filter);
    for (const k of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, k, g.CLAMP_TO_EDGE);
    return t;
  };
  const rgba = Array.from({ length: 10 }, () => image(gl, gl.RGBA8, gl.NEAREST));
  const red = Array.from({ length: 6 }, () => image(gl, gl.R8, gl.NEAREST));
  const depth = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
  /** A target over some of the images. */
  const target = (/** @type {(WebGLTexture | null)[]} */ images, withDepth = false) => {
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    images.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    if (withDepth) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const all = images.map((_, i) => gl.COLOR_ATTACHMENT0 + i);
    gl.drawBuffers(all);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`target of ${images.length} incomplete (${status})`);
    return { fb, all, k: images.length };
  };
  const one = target(rgba.slice(0, 1));
  const two = target(rgba.slice(0, 2));
  const six = target(rgba.slice(0, 6));
  const sixDepth = target(rgba.slice(0, 6), true);
  const sixRed = target(red);
  const pairs = [0, 2, 4, 6, 8].map((i) => target(rgba.slice(i, i + 2)));
  const fills = { 1: program(gl, fill(1)), 2: program(gl, fill(2)), 6: program(gl, fill(6)) };

  const wait = (/** @type {WebGLFramebuffer | null} */ fb) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  };
  /** Starts a frame in a target: everything a case relies on is set here. */
  const begin = (/** @type {ReturnType<typeof target>} */ t, clearDepth = false) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.viewport(0, 0, width, height);
    gl.drawBuffers(t.all);
    gl.colorMask(true, true, true, true);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(clearDepth ? gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT : gl.COLOR_BUFFER_BIT);
    gl.useProgram(fills[/** @type {1 | 2 | 6} */ (t.k)].p);
    gl.uniform1f(fills[/** @type {1 | 2 | 6} */ (t.k)].detail, 1);
  };
  /** One triangle: the whole target at scale 1. */
  const tri = (/** @type {ReturnType<typeof target>} */ t, scale = 1, x = 0, y = 0, z = 0) => {
    const f = fills[/** @type {1 | 2 | 6} */ (t.k)];
    gl.uniform4f(f.place, scale, scale, x, y);
    gl.uniform1f(f.z, z);
    gl.uniform1f(f.v, 0.4);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const blend = () => {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  };
  const layers = (/** @type {ReturnType<typeof target>} */ t, /** @type {number} */ n, withDepth = false) => () => {
    begin(t, withDepth);
    blend();
    for (let i = 0; i < n; i++) tri(t);
  };
  // The sets of images the new passes switch between: one ink and the marks, all, another ink and the marks.
  const sets = [[0, 5], [0, 1, 2, 3, 4, 5], [1, 5]].map((on) => six.all.map((a, j) => (on.includes(j) ? a : gl.NONE)));
  const small = (/** @type {number} */ n, /** @type {boolean} */ switching) => () => {
    begin(six);
    blend();
    tri(six);
    for (let i = 0; i < n; i++) {
      if (switching) gl.drawBuffers(sets[i % 3]);
      tri(six, 0.04, -0.9 + (1.8 * i) / n, 0.5 - (0.9 * i) / n);
    }
  };

  const flush = () => gl.flush();
  /** @type {{name: string, frame: () => void, wait: () => void}[]} */
  const list0 = [
    { name: "only the wait", frame: () => {}, wait: () => wait(one.fb) },
    { name: "1 image, cleared", frame: () => begin(one), wait: () => wait(one.fb) },
    { name: "6 images, cleared", frame: () => begin(six), wait: () => wait(six.fb) },
    { name: "6 images and depth, cleared", frame: () => begin(sixDepth, true), wait: () => wait(sixDepth.fb) },
    { name: "1 image, filled once", frame: layers(one, 1), wait: () => wait(one.fb) },
    { name: "1 image, filled 4 times", frame: layers(one, 4), wait: () => wait(one.fb) },
    { name: "2 images, filled once", frame: layers(two, 1), wait: () => wait(two.fb) },
    { name: "2 images, filled 4 times", frame: layers(two, 4), wait: () => wait(two.fb) },
    { name: "6 images, filled once", frame: layers(six, 1), wait: () => wait(six.fb) },
    { name: "6 images, filled 4 times", frame: layers(six, 4), wait: () => wait(six.fb) },
    {
      name: "6 images, filled once with one flat colour",
      frame: () => {
        begin(six);
        gl.uniform1f(fills[6].detail, 0);
        blend();
        tri(six);
      },
      wait: () => wait(six.fb),
    },
    { name: "6 one-channel images, filled once", frame: layers(sixRed, 1), wait: () => wait(sixRed.fb) },
    { name: "6 one-channel images, filled 4 times", frame: layers(sixRed, 4), wait: () => wait(sixRed.fb) },
    {
      name: "6 images, one fill that writes 1 of them",
      frame: () => {
        begin(six);
        blend();
        gl.drawBuffers(six.all.map((a, j) => (j === 0 ? a : gl.NONE)));
        tri(six);
      },
      wait: () => wait(six.fb),
    },
    {
      name: "5 passes of 2 images, each filled once (today's layout)",
      frame: () => {
        for (const t of pairs) {
          begin(t);
          blend();
          tri(t);
        }
      },
      wait: () => wait(pairs[4].fb),
    },
    {
      name: "5 passes of 2 images, each filled 4 times",
      frame: () => {
        for (const t of pairs) {
          begin(t);
          blend();
          for (let i = 0; i < 4; i++) tri(t);
        }
      },
      wait: () => wait(pairs[4].fb),
    },
    {
      name: "6 images and depth: a depth fill, then one fill (the new layout)",
      frame: () => {
        begin(sixDepth, true);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.drawBuffers(sixDepth.all.map((a, j) => (j === 5 ? a : gl.NONE)));
        gl.colorMask(false, false, true, false);
        tri(sixDepth, 1, 0, 0, 0.5);
        gl.drawBuffers(sixDepth.all);
        gl.colorMask(true, true, true, true);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(false);
        blend();
        tri(sixDepth, 1, 0, 0, 0.5);
      },
      wait: () => wait(sixDepth.fb),
    },
    {
      name: "6 images and depth: a depth fill, then 4 fills, 3 of them hidden",
      frame: () => {
        begin(sixDepth, true);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LESS);
        gl.drawBuffers(sixDepth.all.map((a, j) => (j === 5 ? a : gl.NONE)));
        gl.colorMask(false, false, true, false);
        tri(sixDepth, 1, 0, 0, 0.5);
        gl.drawBuffers(sixDepth.all);
        gl.colorMask(true, true, true, true);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(false);
        blend();
        for (let i = 0; i < 3; i++) tri(sixDepth, 1, 0, 0, 0.8);
        tri(sixDepth, 1, 0, 0, 0.5);
      },
      wait: () => wait(sixDepth.fb),
    },
    { name: "6 images filled once, then 30 small draws", frame: small(30, false), wait: () => wait(six.fb) },
    { name: "6 images filled once, then 30 small draws, the images written switched each draw", frame: small(30, true), wait: () => wait(six.fb) },
    { name: "6 images filled once, then 90 small draws", frame: small(90, false), wait: () => wait(six.fb) },
    { name: "6 images filled once, then 90 small draws, the images written switched each draw", frame: small(90, true), wait: () => wait(six.fb) },
  ];

  const list = list0.map((c) => ({ flush, ...c }));

  // The last draw of a frame, onto a canvas set up as the app's (3×, antialiased, with depth),
  // the same without antialiasing and depth, and at 2×. Each frame is waited for by itself (the
  // read is what resolves an antialiased canvas); "only the wait" is that wait with nothing drawn.
  for (const [name, scale, attrs] of /** @type {[string, number, WebGLContextAttributes][]} */ ([
    ["canvas 3×, antialiased, depth", 1.5, { antialias: true, depth: true }],
    ["canvas 3×, plain", 1.5, { antialias: false, depth: false }],
    ["canvas 2×, plain", 1, { antialias: false, depth: false }],
  ])) {
    const c = document.createElement("canvas");
    c.width = Math.round(width * scale);
    c.height = Math.round(height * scale);
    const g = /** @type {WebGL2RenderingContext} */ (c.getContext("webgl2", attrs));
    if (!g) continue;
    const a = image(g, g.RGBA8, g.LINEAR);
    const b = image(g, g.RGBA8, g.LINEAR);
    const pr = program(g, PRINT);
    g.useProgram(pr.p);
    g.uniform4f(pr.place, 1, 1, 0, 0);
    g.uniform1f(pr.z, 0);
    g.uniform2f(g.getUniformLocation(pr.p, "u_size"), c.width, c.height);
    g.uniform1i(g.getUniformLocation(pr.p, "u_a"), 0);
    g.uniform1i(g.getUniformLocation(pr.p, "u_b"), 1);
    g.activeTexture(g.TEXTURE1);
    g.bindTexture(g.TEXTURE_2D, b);
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, a);
    g.viewport(0, 0, c.width, c.height);
    const samples = g.getParameter(g.SAMPLES);
    const read = () => g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
    list.push({ name: `${name}${attrs.antialias ? ` (${samples} samples)` : ""}: only the wait`, frame: read, wait: read, flush: () => {} });
    list.push({
      name: `${name}${attrs.antialias ? ` (${samples} samples)` : ""}: cleared, one print-like fill`,
      frame: () => {
        g.clear(attrs.depth ? g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT : g.COLOR_BUFFER_BIT);
        g.drawArrays(g.TRIANGLES, 0, 3);
        read();
      },
      wait: read,
      flush: () => {},
    });
  }

  // How many frames per timing: enough for the clock (1 ms steps on a phone) to resolve them.
  const now = () => performance.now();
  /** ms per frame of a case, over `b` frames. */
  const run = (/** @type {typeof list[number]} */ c, /** @type {number} */ b, /** @type {"flush" | "wait"} */ each) => {
    c.wait();
    const t = now();
    for (let i = 0; i < b; i++) {
      c.frame();
      if (each === "wait") c.wait();
      else c.flush();
    }
    c.wait();
    return (now() - t) / b;
  };
  /** @type {Record<string, number>} */
  const batch = {};
  for (const c of list) {
    let b = 4;
    while (run(c, b, "flush") * b < 24 && b < 64) b *= 4;
    batch[c.name] = b;
  }
  await tick();
  /** @type {Record<string, {flush: number[], wait: number[]}>} */
  const ms = Object.fromEntries(list.map((c) => [c.name, { flush: [], wait: [] }]));
  for (let r = 0; r < rounds; r++) {
    say(`round ${r + 1} of ${rounds}`);
    for (const each of /** @type {("flush" | "wait")[]} */ (["flush", "wait"])) {
      for (const c of [...list].sort(() => Math.random() - 0.5)) ms[c.name][each].push(run(c, batch[c.name], each));
      await tick();
    }
  }
  // The check: a frame costs the same in a batch of 4 as in a batch of 16 (if the driver dropped
  // frames, the larger batch would look cheaper per frame).
  const heavy = /** @type {typeof list[number]} */ (list.find((c) => c.name === "6 images, filled 4 times"));
  const check = { of4: [0, 0, 0].map(() => +run(heavy, 4, "flush").toFixed(3)), of16: [0, 0, 0].map(() => +run(heavy, 16, "flush").toFixed(3)) };
  const q = (/** @type {number[]} */ v, /** @type {number} */ p) => [...v].sort((x, y) => x - y)[Math.min(v.length - 1, Math.floor(p * v.length))];
  let renderer = "";
  try {
    const x = gl.getExtension("WEBGL_debug_renderer_info");
    renderer = x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : "";
  } catch {}
  return {
    size: [width, height],
    renderer,
    maxDrawBuffers: gl.getParameter(gl.MAX_DRAW_BUFFERS),
    glError: gl.getError(),
    check,
    cases: list.map((c) => ({
      name: c.name,
      batch: batch[c.name],
      ...Object.fromEntries(
        Object.entries(ms[c.name]).map(([each, v]) => [each, { median: +q(v, 0.5).toFixed(3), least: +Math.min(...v).toFixed(3), p90: +q(v, 0.9).toFixed(3) }]),
      ),
    })),
  };
}
