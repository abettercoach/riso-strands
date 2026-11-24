# Spike 02: drum input (GPU framebuffers vs Canvas 2D)

**Question** (#3): how should drawing get into the drums?
- **A:** each drum is a `p5.Framebuffer`, drawn with p5 calls on the GPU
- **B:** Riso Room's way: each drum is a 2D `p5.Graphics`, packed into one texture with
  `gl.colorMask`

Also: whether to pack drums at all, what antialiasing costs, and how fast pixels come back to
the CPU (for export, the eyedropper and flood fill).

## How to run
```
cd spikes && python3 -m http.server 8766
```
Then open http://localhost:8766/02-drum-input/index.html. It takes about 2 minutes. **Copy
results** puts the JSON on the clipboard.

The test scene is the same p5 calls on both paths: 60 moving circles and a bar per drum, 3 drums,
redrawn every frame. Every test feeds the same **minimal** print shader (dot screen and ink
films, no texture effects), so the input path isn't hidden behind the ~10 ms of noise spike
#5 found. Timing uses `../shared/bench.js` (see spike 04's README).

## What it showed
**Device:** Apple M5 Pro, Chrome 159 (headless, Metal), 2026-11-24. **Phone: still to run
(owner).**

### Whole frame (draw 3 drums + print), synced ms
| | 1 MP | 2 MP | 6 MP |
|---|---|---|---|
| **A** framebuffers, MSAA off, 3 textures | 1.1 | 1.4 | 2.7 |
| A, MSAA 2× (p5's `antialias: true`) | 1.5 | 2.0 | 3.2 |
| A, MSAA 4× | 1.4 | 1.8 | 3.9 |
| A′ framebuffers packed into one texture on the GPU | 1.2 | 1.5 | 3.1 |
| **B** Canvas 2D (GPU-backed), all 3 drums redrawn | 2.0 | 2.0 | 3.7 |
| B, one drum redrawn | 1.0 | 1.3 | 2.7 |
| **B on CPU-backed 2D canvases**, all redrawn | **4.5** | **8.0** | **20.1** |
| Print only (nothing redrawn), 3 textures / packed | 0.6 / 1.0 | 0.8 / 1.0 | 2.1 / 2.0 |

| Parts | 1 MP | 2 MP | 6 MP |
|---|---|---|---|
| A: drawing the scene into 3 framebuffers | 0.5 | 0.5 | 0.5 |
| B: copying 3 unchanged 2D drums to the GPU (GPU-backed canvas) | 0.3 | 0.3 | 0.3 |
| B: same, CPU-backed canvas | 1.8 | 3.9 | 10.3 |
| B: drawing the scene on CPU-backed 2D canvases | 1.2 | 1.9 | 4.7 |

Each test runs the scene 40 times after a warm-up; differences under ~0.3 ms are noise.

- **On this Mac, with GPU-backed canvases, both paths are fast.** A costs 1–3 ms and B up to
  1 ms more. Both are small next to the ~10 ms of texture effects.
- **The real B risk is a 2D canvas that lives on the CPU.** Chrome on this Mac keeps 2D canvases
  on the GPU, so B's copy is nearly free (0.3 ms). Once a canvas is CPU-backed, the copy costs
  1.8–10 ms and the whole frame 4.5–20 ms, 4–7× path A. Chrome moves a canvas to the CPU after
  repeated `getImageData` calls (eyedropper, masters export; one call wasn't enough here), and
  some phones and browsers may never put it on the GPU. The phone run will show which.
- **Packing gives nothing here.** Reading 3 textures costs the same as reading 1 packed
  texture, and packing on the GPU adds 0.1–0.4 ms. So drums can simply be separate textures.
  #4 checks this again at more drums (this GPU allows 16 textures per shader).
- **The GPU timer can't be trusted for path B.** It reported 6–13 ms for the 2D copies while
  wall time was 0.3 ms, probably because it also counts waiting on the 2D canvas's own GPU work.
  The table uses synced ms.

### Antialiasing (one circle edge, compared with Canvas 2D)
| | Edge pixels | Mean diff vs 2D (0–255) | Max diff |
|---|---|---|---|
| Canvas 2D | 87 | n/a | n/a |
| Framebuffer, no AA | 0 (hard, jagged edge) | 2.0 | 128 |
| MSAA 2× (`antialias: true`) | 63 | 1.06 | 128 |
| **MSAA 4×** (`antialias: 4`) | 92 | **0.34** | 64 |
| MSAA 8× | 110 | 0.72 | 96 |

p5's `antialias: true` means only 2 samples ([p5.Framebuffer.js:77–85][fb-aa]). **4×** comes
closest to 2D, for about +0.3 ms at 1 MP and +1.2 ms at 6 MP over no AA. The halftone screen then
decides how much an edge shows, so the right level is worth a visual check in M1 (an owner
decision: it changes the look).

### Readback to the CPU (synced ms)
| | 1 MP | 2 MP | 6 MP |
|---|---|---|---|
| Framebuffer `loadPixels()` | 4.3 | 8.6 | 23.4 |
| Framebuffer raw `gl.readPixels` (no row flip) | 4.2 | 8.4 | 23.2 |
| 2D `getImageData` (CPU-backed canvas) | 0.8 | 1.6 | 4.3 |
| 600 dpi export tile, 1600×1600 (2.6 MP), `loadPixels()` | | 9.9 | |

- About **4 ms per megapixel**. p5's row flip costs nothing measurable; the GPU→CPU transfer is
  the cost.
- **Export:** a whole A4 at 600 dpi is about 14 tiles, about 140 ms of readback. That's fine.
- **Flood fill and image separation** on one 2 MP drum: about 9 ms. Fine for a tool, but don't
  do it every frame.
- **Eyedropper:** reading one pixel isn't measured here, but it's a single tiny read.
- Asynchronous readback (pixel buffer objects) would avoid stalling the frame. Worth checking if
  export ever feels janky.

## So
- **Default to path A, with separate framebuffer textures per drum.** It's the simplest and
  fastest, and the sketch draws with normal p5 calls (spike 01).
- **A Canvas 2D adapter is cheap on a GPU-backed canvas and 4–7× slower on a CPU-backed one.**
  It should copy only changed drums (p5 re-uploads every time otherwise) and never call
  `getImageData` on the drum canvases.
- **Don't pack drums** unless #4 finds a reason at higher drum counts.
- **Antialiasing:** probably MSAA 4×, decided by eye in M1.
- **Readback is fast enough for export and tools** on this Mac. Recheck on the phone.

[fb-aa]: https://github.com/processing/p5.js/blob/v2.4.0/src/webgl/p5.Framebuffer.js#L77-L85
