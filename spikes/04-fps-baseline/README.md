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
**Devices**, 2026-11-23/24:
- **Mac:** Apple M5 Pro, Chrome 159 (headless, Metal). A high-end chip.
- **iPhone 15:** Safari, iOS 27.0.1, run by the owner over the local network with `?maxmp=4`
  (no whole-A4 test). Safari has no GPU timer and rounds timings to 1 ms, so iPhone numbers
  are synced ms.

### Riso Room's engine, default settings
| Size | Mac GPU ms | Mac fps* | iPhone 15 ms | iPhone fps* |
|---|---|---|---|---|
| 800×800 (0.6 MP) | 3.4 | 270 | 40 | 25 |
| 1920×1080 (2.1 MP) | 10.8 | 89 | 112 | 9 |
| 2560×1440 (3.7 MP) | 19.4 | 51 | 192 | 5 |
| 600 dpi export tile, 1600×1600 (2.6 MP) | 13.5 | 72 | 139 | 7 |
| Whole A4 at 600 dpi, one pass (34.8 MP requested) | 179 | 6 | skipped | |

\* Sustainable fps: what the shader alone allows (1000 ÷ synced ms). The iPhone 15 screen is
1179×2556 (3 MP) at device pixel ratio 3, so a full-screen sketch at native resolution would
sit between the 2.1 and 3.7 MP rows.

- **The cost grows with the pixel count:** about 5 ms per megapixel on the Mac and 50 ms on the
  iPhone 15. The iPhone is about 10× slower.
- **Screen type doesn't matter.** Dot, line and grain cost the same within 1%.
- **GPU-bound.** Synced ms ≈ GPU ms, so the CPU isn't the bottleneck here.
- **A whole A4 sheet at 600 dpi doesn't fit in one canvas.** Chrome shrinks the drawing buffer
  to 4843×6849 without an error. Tiled export (what Riso Room does) is required, not optional.

### Where the time goes
| 1920×1080 | Mac GPU ms | iPhone 15 ms |
|---|---|---|
| Riso Room engine (noise at 4 octaves, the default) | 10.9 | 113 |
| Same engine, noise at 2 octaves | 5.9 | 70 |
| Same engine, noise at 1 octave | 3.5 | 55 |
| **Minimal print shader**: same 3 drums, dot screen, offsets, ink mixing; no texture effects | **0.8** | **25** |

- **The riso print itself is cheap on the Mac** (0.8 ms at 1080p) **but not free on the
  iPhone** (25 ms, too slow for 60 fps at 1080p on its own; see "`filter()` overhead" below).
- **Most of the time is `noise()`:** about 90% on the Mac, 78% on the iPhone. The engine calls it 18 times per pixel (3 for the paper,
  5 per drum), and each call runs once per octave: 72 noise evaluations per pixel. Strands noise takes its octave count from `noiseDetail()` when
  the shader is built (default 4; [strands_api.js:1155–1158][octaves]). Each octave costs about
  2.5 ms at 1080p on the Mac and about 19 ms on the iPhone.
- Fewer octaves also **change the look** (smoother texture), so they aren't a free fix.

### `filter()` overhead (measured in spike 05: about 21 ms per frame on the iPhone 15 at 1080p)
For a custom shader, p5's `filter()` clears an offscreen buffer, runs the shader into it reading
the canvas, clears the canvas, then draws the buffer back onto the canvas
([p5.Renderer3D.js:1058–1160][filter]). That's about three full-screen passes around the
shader's one. On a phone, where moving pixels is the cost, that likely explains part of the
minimal shader's 25 ms. Spike 05 (#16) measured it: drawing the same shader straight to the
canvas takes the minimal print from 24 to 3 ms on the iPhone at 1080p (0.79 → 0.08 ms on the Mac),
pixel-identical.

## So
- **Budget:** at 60 fps a frame has 16.7 ms. Riso Room's shader fits on the Mac at 1080p but not
  at 1440p. On the iPhone 15 it runs at 25 fps at 800×800 and 9 fps at 1080p. **Even with no
  texture effects, the iPhone is at 40 fps at 1080p**, so the phone budget needs the texture
  effects made cheap *and* the fixed cost per pass cut.
- **The library's main speed lever is the texture effects, not the drums or the ink model.**
  Options for #7:
  - precompute the noise into textures (one lookup instead of ~80 noise evaluations)
  - bake whatever doesn't change from frame to frame (paper formation and tooth don't depend on
    the seed)
  - let sketches choose a quality level, and control which effects animate ("boil")
  The target, per the owner (2026-11-23): **look as much like a real print as Riso Room does**,
  not pixel-identical to Riso Room. Each option is judged by eye on that.
- Export must tile. The tile size should come from the device's limits, not a fixed number.
- The two other speed spikes (#3 drum input, #4 drum count) should compare their options with
  and without texture effects, or the noise cost will hide the differences.

[filter]: https://github.com/processing/p5.js/blob/v2.4.0/src/core/p5.Renderer3D.js#L1058-L1160
[octaves]: https://github.com/processing/p5.js/blob/v2.4.0/src/strands/strands_api.js#L1155-L1158
