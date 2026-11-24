# Spike 04: FPS baseline (Riso Room's print shader)

**Question** (#5): how fast is Riso Room's print shader on real hardware, at a few
resolutions? It's the baseline every library design gets compared against.

## How to run
```
cd spikes && python3 -m http.server 8766
```
Then open http://localhost:8766/04-fps-baseline/index.html. It takes about a minute; keep the tab
in front. **Copy results** puts the JSON on the clipboard.

- `riso-room/engine.js` and `riso-room/spectra.js`: copied unchanged from
  `reference/riso-handoff/riso-room/src/`.
- `index.html`: stand-ins for the app globals the engine reads (`SETTINGS`, `RT`,
  `currentSeed()`), a fixed test page per drum (tone ramp, big solid, circles), and the timings.
- `../shared/bench.js`: the timing harness shared by the speed spikes.

**How it's timed.** Each test runs one print pass per frame with a new seed every frame (the
worst case, as when "boil" is on), 40 frames after a warm-up. Two numbers:
- **GPU ms**, from the GPU timer extension
- **synced ms**, wall time with the GPU forced to finish

The display caps the on-screen frame rate (60 Hz here), so "sustainable fps" (1000 ÷ synced ms)
is what the shader alone would allow.

## What it showed
**Device:** Apple M5 Pro, Chrome 159 (headless, Metal), 2026-11-24. This is a high-end chip, so
a phone will be several times slower. **Phone: still to run (owner).**

### Riso Room's engine, default settings
| Size | GPU ms | Sustainable fps |
|---|---|---|
| 800×800 (0.6 MP) | 3.4 | 270 |
| 1920×1080 (2.1 MP) | 10.8 | 89 |
| 2560×1440 (3.7 MP) | 19.4 | 51 |
| 600 dpi export tile, 1600×1600 (2.6 MP) | 13.5 | 72 |
| Whole A4 at 600 dpi, one pass (34.8 MP requested) | 179 | 6 |

- **The cost grows with the pixel count:** about 5 ms per megapixel on this GPU.
- **Screen type doesn't matter.** Dot, line and grain cost the same within 1%.
- **GPU-bound.** Synced ms ≈ GPU ms, so the CPU isn't the bottleneck here.
- **A whole A4 sheet at 600 dpi doesn't fit in one canvas.** Chrome shrinks the drawing buffer
  to 4843×6849 without an error. Tiled export (what Riso Room does) is required, not optional.

### Where the time goes
| 1920×1080 | GPU ms |
|---|---|
| Riso Room engine (noise at 4 octaves, the default) | 10.9 |
| Same engine, noise at 2 octaves | 5.9 |
| Same engine, noise at 1 octave | 3.5 |
| **Minimal print shader**: same 3 drums, dot screen, offsets, ink mixing; no texture effects | **0.8** |

- **The riso print itself is cheap.** Screening and ink mixing take 0.8 ms at 1080p.
- **About 90% of the time is `noise()`.** The engine calls it about 20 times per pixel, and
  each call runs once per octave. Strands noise takes its octave count from `noiseDetail()` when
  the shader is built (default 4; [strands_api.js:1155–1158][octaves]). Each octave costs about
  2.5 ms at 1080p.
- Fewer octaves also **change the look** (smoother texture), so they aren't a free fix.

## So
- **Budget:** at 60 fps a frame has 16.7 ms. Riso Room's shader fits on this Mac at 1080p, but
  not at 1440p (19 ms), and very likely not on a phone at any useful size.
- **The library's main speed lever is the texture effects, not the drums or the ink model.**
  Options for #7:
  - precompute the noise into textures (one lookup instead of ~80 noise evaluations)
  - bake whatever doesn't change from frame to frame (paper formation and tooth don't depend on
    the seed)
  - let sketches choose a quality level
  The look of each option is the owner's call.
- Export must tile. The tile size should come from the device's limits, not a fixed number.
- The two other speed spikes (#3 drum input, #4 drum count) should compare their options with
  and without texture effects, or the noise cost will hide the differences.

[octaves]: https://github.com/processing/p5.js/blob/v2.4.0/src/strands/strands_api.js#L1155-L1158
