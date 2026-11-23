# Engines and options (notes, 2026-11-23)

Starting notes for riso.strands, from reading both engines in `reference/riso-handoff/` and
p5.riso's docs. Notes, not decisions: decisions go in ADRs.

## The two engines

**Prototype** (`prototype-shader/riso.js`, 188 lines): you draw with normal p5 calls into a
WEBGL canvas on black, with `blendMode(ADD)`; the R, G and B channels are drums A, B and C. The
drawing never leaves the GPU. One global `RISO` object holds the settings, and uniforms read it
every frame, so animating means changing a value.

**Riso Room** (`riso-room/src/engine.js`, 315 lines, plus glue in `app.js`):

| | Prototype | Riso Room engine |
|---|---|---|
| Inks | 9 measured | 77 (9 measured, 68 fitted) |
| Print order | fixed A→B→C | any order |
| Units | screen pixels | physical: 1/120 inch, a pixels-per-unit scale, a tile origin |
| Screens | round dot | Euclidean dot, line, Bayer 8×8, blue-noise grain |
| Misregistration | offset | offset + rotation about the page center |
| Texture | uneven ink, grain, paper tooth | dot gain, ragged edges, roller streaks, drift, starved solids, pinholes, paper tooth and formation |
| Export | none | tiled 600 dpi print, grayscale masters, streaming PNG writer (in `app.js`) |
| Input | GPU, direct | per drum: Canvas 2D on the CPU → `p5.Graphics` → packed into one framebuffer with `gl.colorMask`, only changed drums |
| Coupling | self-contained | reads app globals (`SETTINGS`, `RT`, `BN_IMG`, `MODE_*`, `currentSeed()`) |
| Cost per pixel | ~3 texture reads | ~27 texture reads, ~20 noise calls |

Riso Room is ahead on everything except the input path. Its Canvas 2D drums suit a design tool.
For generative work that redraws every frame, the prototype's direct GPU path is the one to keep.

## How the color works (and the drum-count options)

All three options use the same physics. An ink film is a translucent filter: light goes down
through every ink on a spot, reflects off the paper, and comes back up. So overlapping inks
**multiply** their transmittance per wavelength. That's why blue over yellow makes green, which
RGB multiply gets wrong (mean ΔE 16.9 vs 5.8). Print order matters through **trapping**: an ink
printed onto ink already on the sheet transfers less (`trap = 0.7`).

**Neugebauer** (what both engines do): a halftone spot either has a given ink or doesn't. With N
inks there are 2^N possible combinations (paper, each ink alone, each pair, …), the "Neugebauer
primaries". The CPU computes each combination's color once, with the full spectral physics,
order and trapping, whenever inks or settings change. Per pixel, the shader only takes a weighted
average of those colors. The weights are the fraction of the pixel covered by each combination,
assuming the drums' dots are independent (**Demichel**: e.g. A without B, with C = `a·(1−b)·c`).
The average is taken in `R^(1/n)` space (**Yule–Nielsen**) to model light scattering inside
paper. Cheap per pixel, but the combinations double with each drum: 8 at 3, 64 at 6.

**Spectral in the shader:** skip the precomputed combinations. Give the shader each ink's film
as a spectrum (36 bands, compressed to maybe 8–12), and per pixel multiply the films of the inks
present, in print order with trapping, then convert to RGB. Same physics, done per pixel, so
cost grows linearly with drums. Open question: how well dot gain and Yule–Nielsen carry over.

**One pass per drum:** one shader pass per ink, each applying its film on top of the sheet so far,
like a real pull, where the sheet goes through the machine once per color. It's closest to
printing in *structure* (no drum limit, order is just the pass order), not automatically in
accuracy. Ink interaction is only right if the sheet-so-far is kept as a **spectrum** between
passes (e.g. 12 bands = 3 RGBA buffers). Keeping RGB between passes falls back to RGB multiply,
the 16.9 ΔE error. Trapping also needs to know whether ink is already on the spot (a coverage
buffer). Costs N passes plus the memory for those buffers.

The drum-count spike compares all three: ΔE against the current model at 3 drums, FPS at 3–6.

## p5.riso features to match (from its docs, README and examples, 2026-11-23)

Already on the handoff's checklist (HANDOFF section 4): layers per ink, `fill`/`stroke` as tone,
`image()` as ink, `cutout()`, RGB and CMYK channel extraction, mapped channel separation, Bayer /
Floyd–Steinberg / Atkinson dithers, halftone shapes (line, square, circle, ellipse, cross),
`exportRiso` / per-layer export with a threshold, `clearRiso` / `risoNoFill` / `risoNoStroke`.

Missing from that checklist:
- **Any number of layers.** p5.riso has no drum limit: layers stack in creation order. Our
  engines stop at 3, so it's a parity item, not only a stretch goal.
- **Custom ink by RGB** (`new Riso([r, g, b])`). Ours needs a spectrum fitted from the RGB at
  runtime in JS (today the fit is the offline Python script `synth.py`).
- **Per-layer size** (`new Riso(color, width, height)`).
- **A layer *is* a p5 graphics object:** every p5 drawing call works on it, and `image()` takes
  images, video and other graphics (live video into an ink).
- **Threshold "dither"** (`ditherImage(img, "none", t)`).
- **CMYK channel sets** (`"cy"`, `"mk"`, `"cyk"`) and the CMYK-compression example.
- **Install by pasting one file** into the p5 web editor or OpenProcessing. Implies a
  single-file build.
- **Examples:** Animation, Animation2, CMYK-Compression, Capture, Color_test, Cutout,
  Dither-test, Dither, ExtractMapped, Halftone, Image_And_Text, Instance_mode, Smudge, plus
  patterns, Lindenmayer, and cutout text on OpenProcessing.
- **On its own to-do list** (fair game to do first): p5 2.x support, more dithers, dithering
  whole layers or graphics (not only images), a "magic wand" select of similar colors, image
  color-space conversion.

## Architecture directions (for the M0 ADRs)
1. **Modules:** color model (plain JS, no p5, testable in Node), ink data (JSON with provenance
   per ink), shader (p5.strands, built from a config), p5 interface (`press` + drums, instance
   mode), export (optional).
2. **Drum input:** each drum a `p5.Framebuffer` drawn with the p5 API on the GPU. Riso Room's
   Canvas 2D path becomes an optional adapter.
3. **Drum count:** settle it with a benchmark first: it decides the uniform layout and how ink
   recipes are stored.
4. **Live vs compiled-in:** offsets, rotation, angle, ruling, density and texture amounts are
   uniforms (free to animate). Screen type is compiled in (changing it recompiles). Keep that
   and document it, or measure a uniform with branching.
5. **Physical units by default,** the render scale handled by the library, and `pixelDensity`
   handled (HANDOFF lesson 7).
6. **Explicit seed,** frozen for export and frame-by-frame recording.
7. **Ink data:** fitted inks by default; measured spectra as an optional pack until the license
   check clears them.
