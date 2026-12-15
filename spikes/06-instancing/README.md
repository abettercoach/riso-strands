# Spike 06: many objects through p5 instancing, WebGL and WebGPU

**Question** ([#53](https://github.com/abettercoach/riso-strands/issues/53)): can p5 2.4.0 itself
draw about 1,000 objects per frame into the press's drums fast enough, using its instancing and a
p5.strands shader, so the object layer (#47, #50) can be built on p5 rather than on a private
raw-WebGL renderer? And should the beta be WebGL or WebGPU?

The bar: the canvas prototype's own raw-WebGL renderer draws a board of hundreds of objects into
drums in about 10 ms a frame on the owner's Mac; going through the library's `Swatch.draw` took
about 57 ms.

## Words used here
- **Instancing:** one draw call that draws the same small shape (here a square of two triangles)
  many times. The GPU gives every copy its number, `instanceIndex` (0, 1, 2, …), and the shader uses
  it to look up that copy's own position, size, ink and so on. p5 2.4 has it as
  `model(geometry, count)` and `instances(count).rect(…)`.
- **Draw call:** one request from JavaScript to the GPU. Each one costs CPU time, so 1,000 objects
  as 1,000 calls is slow, and as one instanced call is cheap.
- **Vertex stage / fragment (pixel) stage:** a shader runs in two steps: once per corner of each
  shape (to place it), then once per pixel it covers (to color it). Values the corner step hands
  to the pixel step are **varyings** (p5.strands: `sharedVec2()` etc.).
- **Signed distance (SDF):** for a pixel, how far it is from the shape's edge, negative inside.
  Coverage is `clamp(0.5 − distance, 0, 1)`, which gives a smooth, 1-pixel antialiased edge with no
  extra samples. That's how every object here is drawn: a square big enough to hold the shape,
  and the pixel stage decides how much of each pixel the shape covers.
- **Data texture:** WebGL shaders can't read arrays from JavaScript directly, so each object's
  numbers go into the pixels of a small image (one row per object) that the shader reads at
  row `instanceIndex`. With a **float** texture each value is a full 32-bit number.
- **Storage buffer:** WebGPU's way: a plain array of numbers the shader reads directly
  (`createStorage()` / `uniformStorage()` in p5). WebGL has no such thing.
- **CPU ms / GPU ms / synced ms:** JS time spent in `draw()`; time the GPU spent on the frame
  (from Chrome's GPU timer, desktop only); and wall time of the frame with the wait for the GPU
  to finish (an upper bound, and the only number Safari can give).

## What I did
- `objects.js`: the test board. N objects, half rounded rectangles and half ellipses, each with
  its own position, size, turn, corner radius, one cut pattern (hard-edged stripes with their own
  angle, period and weight; 30% are solid) and an ink amount per drum (0 = knocked out of that
  drum: about 40% of objects in drum 2 and 60% in drum 3). **Every object moves and turns every
  frame** (the worst case: a whole board being dragged). 16 floats per object.
- `webgl.html` / `webgl.js` (variant A): `createCanvas(1920, 1080, WEBGL)`, `pixelDensity(1)`,
  the press from the library build (`drumroll-p5.js`, a copy of `just build` at `b42ac32`), three
  inks. Per object data in a `FLOAT` `p5.Framebuffer` (5 × N texels), written from JS each frame
  with `updatePixels()`. One `buildColorShader` p5.strands shader: the vertex stage reads the row,
  places and turns the square; the pixel stage computes the rounded-box or ellipse distance and
  the stripes. One instanced draw per drum, three drums. Two ways into a drum:
  - **direct**: `drum.framebuffer`, `begin()`, `background(0)`, draw, `end()`, `drum.touch()`
  - **`drum.draw(fn)`**: the library's composer (an antialiased sheet, then its pass per drum)
- `webgpu.html` / `webgpu.js` (variant B): the same shader with the data in a storage buffer
  (`createStorage(Float32Array)`, `update()` each frame, `data[instanceIndex * 16 + k]`), on
  `await createCanvas(1920, 1080, WEBGPU)` with `p5.webgpu.js`. It first runs the press on the
  WebGPU canvas step by step and logs what works.
- `harness.js`: timing. Frames run back to back with `await p.redraw()`, each waited on until the
  GPU is done; 20 warm-up frames, then the median of 90.
- `run.mjs`: runs a page's bench in Playwright's Chromium on this Mac's GPU (ANGLE on Metal,
  headless) and prints the JSON (`results-mac-*.json`). `--swiftshader` for software GL,
  `--probe` to load a page and print its log, `--crop` for 1:1 crops of the print and a master.

### How to run
```
just bench            # serves spikes/ at http://localhost:8766/
```
- http://localhost:8766/06-instancing/webgl.html — moving board; keys 1–3 show a drum's master,
  0 the print. **Run the bench** link (about a minute). Options:
  `?n=1000&drums=3&path=direct|draw&prim=model|rect`.
- http://localhost:8766/06-instancing/webgpu.html — the same on WebGPU; the log at the top says
  whether WebGPU started and what the press did.
- From the terminal: `node spikes/06-instancing/run.mjs webgl.html` (or `webgpu.html`).

p5 2.4.0 loads from jsDelivr, as in the other spikes.

**WebGPU needs a secure page** (`https://` or `localhost`). Over the local network
(`http://192.168…`) the iPhone has no `navigator.gpu`, and **p5 then quietly falls back to WebGL**
(`p5.min.js` hides the message). The page logs the renderer it really got. For the phone, serve
over HTTPS (for example a tunnel, or a certificate made with mkcert and trusted on the phone).

## What it showed
**Measured:** Apple M5 Pro, Chrome 159 (Playwright's Chromium, headless, ANGLE on Metal: the real
GPU), 1920×1080 at 1× (2.1 MP), 3-drum press with its default effects, 2026-11-30.
Not measured: the iPhone, Safari, headed Chrome (owner's table below).

### Variant A, WebGL (`results-mac-webgl.json`)
| Test (every frame: move all objects, upload, draw, print) | CPU ms | synced ms | GPU ms |
|---|---|---|---|
| print only, no objects drawn (run again at the end) | ≤0.1 | 0.9 | 0.42 |
| 1,000 objects → 1 drum, direct | 0.1 | 1.2 | 0.64 |
| **1,000 objects → 3 drums, direct** | **0.1** | **1.4** | **0.92** |
| 1,000 objects → 1 drum, `drum.draw()` | 0.1 | 1.3 | 0.82 |
| 1,000 objects → 3 drums, `drum.draw()` | 0.1 | 1.9 | 1.36 |
| 1,000 objects → 3 drums, direct, `instances(n).rect()` | 0.1 | 1.3 | 0.83 |
| 4,000 objects → 3 drums, direct | 0.2 | 2.6 | 2.03 |
| 10,000 objects → 3 drums, direct | 0.3 | 5.2 | 4.42 |
| for comparison: 1,000 ordinary `rect()` / `ellipse()` calls → 3 drums, solid | **45.5** | 51.3 | 4.51 |

(Chrome rounds `performance.now()` to 0.1 ms here, so "0.1" means "0.1 ms or less".)

- **1,000 moving objects into 3 drums cost about 0.5 ms of GPU and ~0.1 ms of CPU over the print
  alone**: roughly 20× under the prototype renderer's 10 ms and 40× under `Swatch.draw`'s 57 ms
  (those two were measured on the owner's Mac earlier, not in this run).
- It scales with pixels drawn more than with object count: 10,000 objects (which cover the
  canvas many times over) is 4.4 ms GPU.
- The same board as ordinary p5 calls costs **45 ms of CPU** (p5 builds every shape in JS each
  call), which is where the old 57 ms came from. Instancing removes that cost.
- `drum.draw()` (the composer) works with the instanced shader and adds about 0.15 ms of GPU per
  drum (its sheet and pass). Drawing into `drum.framebuffer` directly skips that.
- `instances(n).rect()` is as fast as `model(quad, n)` at this count, though p5 rebuilds the
  rect's shape on every call; `model()` with a geometry built once is the cleaner path.
- **Precision (measured):** 64 test values (positions up to 1.2 million, 1e-7, ⅓, π) written into the
  float texture came back bit-exact in the vertex stage (`exact: true`). The page runs this check
  on any device and prints it.

### Variant B, WebGPU (`results-mac-webgpu.json`)
| Test | CPU ms | synced ms |
|---|---|---|
| print only (run again at the end) | 0.1 | 0.7 |
| 1,000 objects → 1 drum, direct | 0.3 | 1.3 |
| **1,000 objects → 3 drums, direct** | **0.3** | **1.4** |
| 4,000 objects → 3 drums | 0.7 | 2.6 |
| 10,000 objects → 3 drums | 0.5 | 4.9 |

No GPU ms: p5 creates the WebGPU device without the `timestamp-query` feature.
**Same speed as WebGL on this Mac**; nothing to gain at 1,000 objects. The same strands code ran
on both backends; only the data line changed (`getTexture(data, …)` → `data[i * 16 + k]`).

### Does the press run on WebGPU unchanged?
**Almost.** Measured on the same Mac and Chrome:

| Step | WebGPU |
|---|---|
| `riso.createPress(p, …)` | works |
| `press.print()`: bakes, noise texture, the generated print shader (p5.strands compiles it to WGSL) | works, and the print looks the same by eye (not compared pixel by pixel) |
| drawing into `drum.framebuffer` directly | works |
| `drum.draw(fn)` and swatches (the composer) | **breaks**: `Cannot read properties of undefined (reading 'clearColor')` |

What breaks is the one place the library uses raw WebGL: `packages/drumroll-p5/src/print/compose.js` calls
`gl.clearColor`, `gl.clear` and `gl.colorMask` through `p._renderer.GL` to clear one color channel
of a sheet for each swatch. WebGPU has no `GL`, and p5 has no channel-mask call. **Estimate**
(not built): replace the channel masks with p5-level drawing (clear a sheet with `clear()`, and
write a swatch's channel through the composer's own shader instead of a mask), about a day, plus
running the browser tests on WebGPU (Playwright's Chromium does WebGPU on the Mac; CI's software
renderer may not).

Other WebGPU things met:
- `await createCanvas(…, WEBGPU)` is async, and if WebGPU can't start p5 **falls back to WebGL
  silently** (see "How to run"). The library would have to check `p._renderer.rendererType`.
- p5 asks the GPU for the `depth32float-stencil8` feature and fails without it (the page logs
  whether the device has it; the M5 Pro does, the iPhone is unchecked).
- Chrome printed "Destroyed texture … used in a submit" warnings once, after the failed composer
  step left a framebuffer bound. Nothing visible.

### What was hard or impossible in p5.strands
- **Per-pixel shape distance: easy.** Rounded box and ellipse distances are a few lines of
  strands math (`abs`, `max`, `length`, `mix`). A triangle distance would be the same kind of code
  (not built). The ellipse uses a common approximation that is exact at the edge, where it
  matters; the rounded box is exact.
- **Patterns: easy.** Stripes are `fract(dot(position, direction) / period)` with `smoothstep`
  edges. Branches were written as `mix(a, b, step(…))` instead of `if`.
- **Knockout of other drums: free.** An object with amount 0 in a drum covers what's under it
  with no ink there, which is the knockout. Overprint (leave a drum untouched) would be one more
  line (coverage 0 when the amount is "none"), not built.
- **Data texture: two traps.** p5's `getTexture()` divides RGB by alpha (it assumes
  premultiplied color), so data must go in RGB with alpha 1: 3 numbers per texel, not 4. And a
  `FLOAT` framebuffer needs `EXT_color_buffer_float` and `EXT_float_blend`; without them p5 **falls
  back to 8-bit with only a console warning**, which would scramble every position. The page
  reports the format it got (`dataFormat`). If a phone lacks them, the options are `HALF_FLOAT`
  (11-bit precision: whole pixels only at 1080p, too coarse for positions) or packing each number
  into two 8-bit channels (16-bit fixed point: 1/32 px over 2,048 px), which costs a few lines in
  the shader.
- **Precision of the texture read in the vertex stage:** exact on the Mac. GLSL lets the vertex
  stage read textures at low precision when no precision is set, and p5 sets none for samplers;
  whether the iPhone honours that is what the page's precision check answers.
- **No integer texel fetch:** strands exposes `getTexture()` with 0–1 coordinates, so a row is
  read at `(k + 0.5) / 5`, with `NEAREST` filtering. Fine up to the texture height limit (4,096
  rows guaranteed, 16,384 here); more objects would need wrapping rows.
- **Antialiasing width:** coverage is 1 px wide because 1 unit = 1 device pixel here. At other
  pixel densities or zoom it needs the pixel scale as a uniform (or `fwidth`, which strands has).
- **Draw order** is the instance order (GPUs keep primitive order), so stacking = order in the data.
- **Instance mode rules from spike 01 held:** `p` and the state go in through `scope`, every
  strands call is `p.…`.
- Out of scope, what they would need: **type** = a glyph atlas texture and one instance per glyph
  with its atlas rectangle in the data, the same pattern; **masks and clips** = per-object clip
  rectangles or shapes tested in the pixel stage (another distance), or p5's `beginClip()` per
  group (stencil, one draw per group).

### WebGPU in browsers today
| Browser | WebGPU | Source |
|---|---|---|
| Chrome / Edge, Windows, macOS, ChromeOS | yes, since 113 (2023) | web.dev, 2025-11-25 [1] |
| Chrome, Android | yes, since 121, Android 12+ with Qualcomm or ARM GPUs | [1] |
| Chrome, Linux | rolling out since 144 (Jan 2026): Intel Gen12+, then NVIDIA on Wayland (147–148) | Chrome blog, 2026-01-07 and 2026-04-22 [2][3] |
| Safari, macOS 26, iOS 26, iPadOS 26 | yes (caniuse marks macOS Safari "partial", with no reason given) | [1], caniuse Nov 2026 [4] |
| Firefox, Windows | yes, since 141 (July 2025) | [1] |
| Firefox, macOS on Apple Silicon | yes, since 145 (macOS 26), all macOS versions since 147 | [1], gpuweb wiki, 2026-05-28 [5] |
| Firefox, Linux, Intel Macs, Android | no (Nightly or flag only; Linux planned for 2026) | [5] |

caniuse counts WebGPU at about 89% of global usage (Oct 2026 stats) [4]. caniuse lists Firefox as
"disabled by default" because it tracks the whole browser, not per OS.

[1]: https://web.dev/blog/webgpu-supported-major-browsers
[2]: https://developer.chrome.com/blog/new-in-webgpu-144
[3]: https://developer.chrome.com/blog/new-in-webgpu-147-148
[4]: https://caniuse.com/webgpu
[5]: https://github.com/gpuweb/gpuweb/wiki/Implementation-Status

WebGL 2 works in all of these, including Firefox on Linux and Android and older iPhones (iOS < 26).

### For the owner to fill
Open the pages, press **Run the bench**, and copy the table. iPhone: WebGPU only over HTTPS.

| ms per frame, 1080p, 1,000 objects → 3 drums, direct | Mac Chrome (headed) | Mac Safari | iPhone 15 Safari |
|---|---|---|---|
| A WebGL: print only | | | |
| A WebGL: 1,000 → 3 drums | | | |
| A WebGL: 1,000 → 3 drums via `drum.draw()` | | | |
| A WebGL: 10,000 → 3 drums | | | |
| A WebGL: `dataFormat` / precision `exact` | | | |
| B WebGPU: print only | | | |
| B WebGPU: 1,000 → 3 drums | | | |

## So
- **#47 / #50: build the object layer on p5 instancing**, not on a private renderer. One
  `buildColorShader` p5.strands shader with `model(quad, count)` and the per-object data in a float
  texture does 1,000 moving objects into 3 drums in ~0.5 ms GPU and ~0.1 ms CPU on the Mac: far
  under the 10 ms bar, with nothing p5 can't do. It works with both of the library's ways into a
  drum, and **`drum.framebuffer` + `touch()` is already the public drum-write hook** an object
  layer (or any p5 user's own instanced shader) needs. What the library would add: the data
  texture and its packing, the shape and pattern code as a generated shader, and the float-format
  check with a packed 8-bit fallback.
- **Beta: stay on WebGL 2, keep WebGPU as a later option.** On the Mac WebGPU was no faster here,
  p5's WebGPU mode is an experimental add-on that falls back to WebGL silently, it needs HTTPS,
  and it leaves out Firefox on Linux, Intel Macs and Android and iPhones before iOS 26. The cost
  of keeping the door open is small: the press already prints on WebGPU, and the only raw-WebGL
  code is the composer's channel masks (about a day to replace). Doing that early, and keeping
  new code off `p._renderer.GL`, would let a later ADR switch with little work.
- **Open until the owner runs it:** the iPhone 15 numbers, whether Safari on the phone gives a
  `FLOAT` data texture and exact precision (if not, the packed fallback becomes required work), and
  a look at the drawn objects (edges, stripes, overlap).

## Outcome
Settled by ADR-0011: the artwork package (`packages/drumroll-layout/`) is built on this approach. It packs
the object data into 8-bit textures (#69), so the float-texture check on the phone no longer
matters. On the owner's iPhone 15 the artwork example ran at 60 fps (2.0 ms of drawing), so the
iPhone and Safari rows above were left unmeasured.
