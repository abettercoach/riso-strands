# Spike 05: cheaper texture effects

**Question** (#16): Riso Room's print shader spends most of its time in 18 `noise()` calls ×
4 octaves per pixel (#5). How much do cheaper sources for the same fields save, and do they
still look like a real print? The owner's target is "as much like a real print as Riso Room",
not pixel-identical.

## How to run
```
cd spikes && python3 -m http.server 8766
```
Then open http://localhost:8766/05-texture-cost/index.html. It takes about a minute. The
images at the bottom are the same print in each variant, at the same seed.

It needs spike 04 (`../04-fps-baseline/riso-room/`) for Riso Room's engine.
- `variants.js`: Riso Room's print shader with each `noise()` call routed through a switch, plus
  the bake pass, the noise-texture generator and `directPrint()`.

## The variants
Riso Room's 18 noise fields split into two groups:
- **9 static**: paper formation, two fiber fields, and per drum the ragged-edge and
  solid-detection fields. They don't depend on the seed.
- **9 animated**: per drum roller streaks, density drift and starvation mottle. They move with
  the seed ("boil").

| # | What |
|---|---|
| 1 | Riso Room as is: drums copied onto the canvas, then `filter()` |
| 2 | Same shader, drawn straight to the canvas: one pass, no `filter()` copies |
| 3 | 2 + the 9 static fields **baked** once into 3 textures (same `noise()` calls, so the same look) |
| 4 | 3 + the 9 animated fields read from a **tileable noise texture**, shifted per seed. No `noise()` left |
| 5 | All 18 fields from the noise texture: no per-size bake |
| 6, 7 | The minimal print (no texture effects), via `filter()` and drawn directly |

The noise texture is 1024×1024 RGBA (4 independent fields), periodic 2D Perlin noise at 4
octaves, generated once on the CPU. It repeats every 16 noise units, and its values are rescaled
to the mean and spread of p5's GPU noise, measured at startup (mean 0.498, std 0.207).

## What it showed
**Devices:** Apple M5 Pro, Chrome 159 (headless, Metal), 2026-11-24 (GPU ms); iPhone 15, Safari,
iOS 27.0.1, run by the owner, 2026-11-23 (synced ms; Safari has no GPU timer and rounds to 1 ms).

| ms per frame | Mac 800×800 | Mac 1080p | iPhone 800×800 | iPhone 1080p |
|---|---|---|---|---|
| 1 Riso Room, via `filter()` | 3.26 | 10.59 | 35 | 115 |
| 2 drawn directly | 3.04 | 9.82 | 24 | 74 |
| 3 + static fields baked | 1.48 | 4.76 | 13 | 38 |
| **4 + animated fields from noise texture** | **0.14** | **0.44** | **4** | **5** |
| 5 all fields from noise texture | 0.72 | 2.30 | 4 | 17 |
| 6 minimal print, via `filter()` | 0.45 | 0.79 | 10 | 24 |
| 7 minimal print, drawn directly | 0.06 | 0.08 | 1 | 3 |

| One-off costs | Mac | iPhone 15 |
|---|---|---|
| Bake the 9 static fields, 1080p | 24.5 ms | 94 ms |
| Same, first time (includes compiling the bake shaders), 800×800 | 258 ms | 730 ms |
| Generate the 1024² noise texture on the CPU | 758 ms | **15.6 s** |

**Difference from the original** (identical on both devices; same seed, 1000×700 at 2 px per unit; 0–255, the largest of
R, G and B, averaged over pixels):

| | Mean diff | Pixels off by > 16 |
|---|---|---|
| 2 drawn directly | 0 | 0% (identical) |
| 3 static fields baked | 0.34 | 0.57% (8-bit rounding of the baked fields) |
| 4 + animated from noise texture | 9.6 | 22% |
| 5 all from noise texture | 11.4 | 26% |

Variants 4 and 5 differ from the original because they use *different random patterns*, not
because they're blurrier or weaker. The numbers can't say whether they still look like a print;
the images can.

**By eye** (the agent's read; the owner decides):
- **3** can't be told apart from the original.
- **4** has the same character as the original, up close too. The mottle and streaks fall in
  different places, but they change every pull anyway.
- **5** shows paper fibers as somewhat more visible vertical scratches. Different, still
  print-like.

### What it means
- **Variant 4 is 23–24× faster than Riso Room on both devices**, with all texture effects on:
  0.44 vs 10.6 ms on the Mac, **5 vs 115 ms on the iPhone 15** at 1080p. The iPhone goes from
  9 fps to 200 fps of headroom.
- **`filter()` is the biggest single cost on the iPhone: about 21 ms per frame at 1080p**
  (variant 6 vs 7), and 41 ms with Riso Room's shader (1 vs 2). It's 0.7 ms on the Mac. That
  explains spike 02's 11–23 ms "minimal print" on the iPhone. The library should draw its print
  shader directly (`directPrint()`: set `tex0`, `canvasSize` and `texelSize` and draw a plane),
  which is pixel-identical to `filter()`.
- **Baking wins over sampling the noise texture for the static fields** (4: 0.44 ms vs 5:
  2.3 ms). Baked fields are 3 lookups at the pixel's own position. The noise texture needs 18
  lookups scattered across the texture, which is hard on the texture cache. Mipmaps might help
  variant 5; not tried.
- **The noise texture can't be generated on the CPU at startup: 15.6 s on the iPhone.** It must
  ship as a file (1024² RGBA, a few MB as PNG; smaller at 512² or 2 channels) or be generated on
  the GPU.
- **The bake is fine:** 94 ms on the iPhone at 1080p, rerun on resize, zoom change or export
  tile. Resize could keep the old bake until the new one is ready.
- **The noise texture repeats** every 16 noise units. At Riso Room's scales that's 2.7 inches for
  the mottle and 3.3 inches across the sheet for streaks: no repetition in the sample, but worth
  watching on large solids. A bigger texture or rotated lookups would hide it.

## So
- For #7 and M1: **bake the static fields, take the animated ones from a shipped noise texture,
  and draw directly instead of `filter()`**. The full print goes from 10.6 to 0.44 ms (Mac) and
  from 115 to 5 ms (iPhone 15) at 1080p.
- This fits the boil controls (#15): whatever doesn't boil can be baked.
- With that, a 1080p riso print with every effect fits a 60 fps frame on an iPhone 15 with
  ~11 ms to spare for the sketch.
