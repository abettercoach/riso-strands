# Spike 03: drum count (three ink models)

**Question** (#4): Riso Room stops at 3 drums. The library wants more (M2: p5.riso has no limit;
M3: more drums). Which way of mixing inks scales to 4–6 drums, and how close is each to the
current model?

## How to run
```
cd spikes && python3 -m http.server 8766
```
Then open http://localhost:8766/03-drum-count/index.html. It takes about 2 minutes;
`?res=1280x720` sets the speed-test size. It needs spikes 04 (ink spectra) and 05
(`directPrint`).
- `models.js`: the CPU color model for N inks (as Riso Room's `engine.js`), and generators for the
  three shaders.
- `index.html`: speed at 3–6 drums, then a 125-patch color chart at 3 drums.

## The three models
All three use the same dot screen, so ink coverage is identical and only the color mixing
differs. No texture effects (they cost about the same per drum in every model; see spike 05).
Inks: fluorescent pink, blue, yellow, green, fluorescent orange, black (all measured).
1. **Neugebauer** (Riso Room's model, generalized to N). The CPU computes the color of every
   overlap of inks, 2^N of them (8 at 3 drums, 64 at 6), with full spectral physics, print order
   and trapping. Per pixel, the shader blends them by area, in Yule–Nielsen space (n = 1.6).
2. **Spectral per pixel.** The same physics, done per pixel: multiply each ink's film
   transmittance band by band, in print order with trapping, then convert to RGB. Uses 36 bands
   (as measured) or 12 (averaged triples). A partly covered pixel is mixed by area.
3. **One pass per drum**, like a press: one pass per ink, keeping the sheet's state (12 bands)
   in half-float buffers between passes. p5 framebuffers have a single color output (no
   multiple render targets in p5 2.4) and treat alpha as transparency, so the state is stored 3
   bands per buffer: **9 draws per drum**.

## What it showed
**Devices:** Apple M5 Pro, Chrome 159 (headless, Metal), 2026-11-24; iPhone 15, Safari, iOS 27.0.1,
run by the owner at 1280×720 (`?res=`), 2026-11-23.

### Speed, 1920×1080, GPU ms
| Drums | Neugebauer | Spectral 36 | Spectral 12 | One pass per drum (draws) |
|---|---|---|---|---|
| 3 | 0.21 | 0.49 | 0.20 | 2.5 (28) |
| 4 | 0.12 | 0.61 | 0.23 | 3.1 (37) |
| 5 | 0.17 | 0.72 | 0.28 | 5.0 (46) |
| 6 | 0.28 | 0.86 | 0.33 | 5.6 (55) |

### Speed, iPhone 15, 1280×720, synced ms
| Drums | Neugebauer | Spectral 36 | Spectral 12 | One pass per drum |
|---|---|---|---|---|
| 3 | 2 | 9* | 4 | 20 |
| 4 | 2 | 5 | 4 | 24 |
| 5 | 3 | 6 | 5 | 29 |
| 6 | 5 | 15 | 6 | 33 |

\* Probably includes first-use overhead; the 4-drum figure is lower. Safari rounds to 1 ms.

- **Neugebauer is the cheapest up to 6 drums on both devices,** despite blending 64 overlap colors
  per pixel at 6 drums (5 ms on the iPhone at 720p).
- **Spectral 12 is close behind and grows more slowly** (4 → 6 ms on the iPhone). Spectral 36
  costs 2–3× more.
- **One pass per drum is 6–10× slower** on both devices because of the draw count. Without
  multiple render targets, it's the wrong tool in p5.

### Color at 3 drums: ΔE2000 against Riso Room's model
Identical on the Mac and the iPhone. 125 patches, every combination of 0/25/50/75/100% per drum. Each patch's color is the mean over
its interior (the eye averages a halftone), compared with Riso Room's model in the same print
order. For scale: ΔE ≈ 1 is about the smallest visible difference; 2–3 is noticeable side by
side.

| Order pink→blue→yellow | All patches: mean / p90 / max | Solid inks only: mean / max |
|---|---|---|
| Riso Room's model with Yule–Nielsen off (n = 1) | 1.9 / 3.9 / 5.7 | 0 / 0 |
| Spectral, 36 bands | 2.2 / 4.3 / 5.5 | **0 / 0** |
| Spectral, 12 bands | 2.8 / 4.6 / 5.5 | 1.2 / 2.0 |
| One pass per drum, 12 bands | 2.8 / 4.5 / 5.5 | 1.2 / 2.0 |

The reverse order (yellow→blue→pink) gives the same picture (spectral 36: 2.5 mean; 12 bands:
2.7). **Print order itself** changes colors by ΔE 4.1 on average (max 12.7), and every model
reproduces that.

What the numbers mean:
- **Solid overlaps are exact** in spectral 36 (ΔE 0), and within ΔE 2 at 12 bands. That checks the
  shader math against Riso Room's CPU model.
- **The halftone difference is mostly Riso Room's Yule–Nielsen blending.** It only acts on dot
  edges, the pixels a dot partly covers. Switching it off in Riso Room's own model moves colors
  by about as much (1.9) as switching to spectral (2.2). At screen resolution the dots are
  resolved into whole pixels, so Yule–Nielsen ends up a dot-edge rendering effect more than the
  paper-scattering model it stands for. Either way the visible gap is small (mean about 2).
- **One pass per drum equals spectral 12** (0.01 apart), so half-float storage costs nothing in
  accuracy, only speed.

### Two bugs found and fixed while building this (kept as lessons)
- Treating a partly covered pixel as a thinner ink film (`film^coverage`) instead of partial area
  (`mix(1, film, coverage)`) gave ΔE 4.7 on halftones. Coverage is area.
- Storing data in a framebuffer's alpha channel corrupts it: p5 draws with alpha as
  transparency. Keep alpha at 1 for data buffers.

## Limits (from the numbers and WebGL)
- **Neugebauer's overlap colors grow as 2^N.** At 6 drums: 64 vec3 uniforms. WebGL2 guarantees
  at least 224 fragment uniform vectors, so beyond about 7 drums the colors would need to move
  into a texture. The CPU work also doubles per drum (64 spectra at 6 drums; cheap, and only
  when inks or order change).
- **Spectral scales linearly** and has no such ceiling. At 12 bands it needs 6 vec4s per ink
  (3 band groups, in fluorescent and clamped versions).
- Separate drum textures: this GPU and the iPhone allow 16 per shader, so up to ~12 drums leaves
  room for the noise textures.

## So
- **Up to 6 drums: Neugebauer is fine** and keeps Riso Room's look exactly.
- **Spectral 12 is the scalable option:** linear cost, no uniform ceiling, ΔE ~2–3 from today's
  model, and exact solids at 36 bands. A good fit if the library goes past 6 drums (M3).
- **One pass per drum: no**, unless p5 gains multiple render targets.
- Whether to keep Yule–Nielsen is a look question for the owner. It changes halftone colors by
  about ΔE 2.
