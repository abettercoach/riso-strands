# Riso handoff: from a chat prototype to riso.strands

This is the handoff from a long prototyping session in Claude chat (Nov 16–17, 2026) to the next agent, working in Claude Code on Iris's machine. It records what was built, what was measured, what was decided and why, and what didn't work. The goal now is a rigorous, public GitHub release.

The session produced two things:

1. **A real-time risograph look on the GPU**, written with p5.js 2.x and p5.strands: an ink color model fitted to measured riso ink spectra, plus a print shader (screens, misregistration, texture). This is the part that becomes the library.
2. **Riso Room**, a browser design tool built on that engine: objects, ink recipes, swatches, pages, and 300/600 dpi export of masters and a print simulation. It worked as a sketchbook and a test harness. It stays a side project.

> This file is for the agent. It quotes Iris's working preferences (section 14). Remove or trim it before the repo goes public.

---

## 0. Where things stand

| Item | State |
|---|---|
| Riso Room | v3.1, file format 5, about 1,950 lines of app code plus a 300-line engine. Published as a claude.ai artifact; a standalone `riso-room/dist/riso-room.html` loads p5 from a CDN. |
| Engine | Lives inside Riso Room (`engine.js` plus parts of `app.js`). Not yet a library. |
| Prototype shader | `prototype-shader/riso.js`: the first standalone version (before Riso Room). The closest thing to a library API so far. Its `density` comment is out of date (see 2.4). |
| Color data pipeline | `color-data/*.py`: Python (colour-science, numpy, scipy). Produces `spectra.js` and `spectra-extra.js`. |
| Tests | Exploratory Playwright scripts that reach into app globals. Useful as a record of what was verified; not a test suite to keep (see section 11). |
| Screenshots | Sent separately as `riso-room-images.zip` (33 images). Not in this bundle. |

### Next phases (Iris's plan; for orientation, not all yours to decide)

1. **riso.strands**: a general p5 library that recreates everything p5.riso does and goes further. Animatable riso parameters (tilt, offset, screen ruling, …) to pair with generative visuals. Must be fast enough for real-time interactive pages.
2. **Revisit key decisions**, starting with the three-drum limit.
3. **A value-cards sort experience**: drag and drop, renaming cards, etc., built on riso.strands. It isn't Riso Room. The library has to support rich interactive web pages with a riso look.
4. **Riso Room** continues as a lower-priority public project, rebuilt on the library.

---

## 1. Lessons to carry forward

1. **Measured spectra beat RGB multiply by a factor of three.** Multiplying sRGB colors gives mean ΔE2000 16.9 against real two-ink overprints. The spectral film model gives 5.8. Iris's original complaint ("blue over yellow doesn't look green") was exactly this.
2. **Do the color math once on the CPU, and keep the shader cheap.** All spectral work collapses into 2^N overlap colors (Neugebauer primaries), recomputed only when inks, density, order or paper change. The shader blends them with Demichel weights. This is why it runs every frame.
3. **Every drum is a coverage channel.** Draw separations as grayscale (white = ink). The shader turns coverage into screened, misregistered, textured ink. Everything else follows from this.
4. **Work in physical units in the shader.** Riso Room's shader works in units of 1/120 inch with a pixels-per-unit uniform, plus an origin uniform for tiles. Screens and texture keep their physical size at any resolution, and tiles join without seams. Snap pixel positions to exact pixel centers (`floor(texCoord*size)+0.5`) or hash-based effects (pinholes, dither) differ between tiles.
5. **p5.strands has sharp edges** (section 5.4). Most early bugs came from the transpiler, not the math.
6. **p5 global mode is a minefield for a library.** Riso Room hit name collisions with p5 globals (`select`, `selectAll`, `textFont`, `createShape`, `constrain`, `textMetrics`). The library must work in instance mode and must not define globals beyond one namespace.
7. **`createCanvas` resets pixel density to the screen's.** Call `pixelDensity(1)` after it if you manage resolution yourself. Otherwise a 2× screen silently renders at 2× and fights your scale math.
8. **Texture constants were tuned at about 120 dpi.** Rendering at 600 dpi exposed two effects as fake: pinholes printed as hard squares, and starved solids stopped along a straight inset line. Both were fixed (section 5.3). Any new texture effect needs checking at 600 dpi, not only on screen.
9. **Real riso screens are fine.** A riso studio lists 43, 71 and 106 lpi as the machine's screen options. Riso Room's default dots are about 13 lpi, a stylized look. At fine rulings the preview shows moiré unless rendered above about 2× the screen frequency.
10. **The licenses matter for a public release.** See section 12. p5.riso's license is not an open-source one, and the measured-spectra compilation has no stated license.

---

## 2. The color model

### 2.1 Physics in one paragraph

A riso ink film is a translucent filter on paper. Light passes down through the inks, reflects off the paper, and passes back up. A small surface reflection `rs` never enters the ink. An ink printed onto ink already on the sheet transfers less fully than onto bare paper (trapping), so print order changes the color of overlaps.

```
T_i(λ) = (R_solid_i(λ) − rs) / (R_paper_sheet_i(λ) − rs)          film transmittance, measured
R(λ)   = rs + (R_paper(λ) − rs) · Π_k T_k(λ)^(density_k · (k is first ? 1 : trap))
```

- `rs = 0.035` and `trap = 0.7`, fitted jointly against 8 measured two-ink overprints.
- Result: mean ΔE2000 5.8, leave-one-out 6.8. sRGB multiply gives 16.9.
- Each ink is stored with the paper from the same sheet it was measured on, because only the ratio solid/paper carries across sheets.
- Fluorescent inks: when an ink prints alone, `T > 1` is allowed so it keeps its glow. In a stack, T is clamped to 1 and the ink only absorbs. This is a pragmatic hack, not a fluorescence model.

**Spectrum → screen:** 36 bands (380–730 nm in 10 nm steps), CIE 1931 2° observer × D65, normalized so white has Y = 1, then XYZ → linear sRGB. The paper color the user picks is applied as a per-channel gain relative to the measured paper (`paperGain`).

### 2.2 Halftones and overlaps: Neugebauer, Demichel, Yule–Nielsen

- With 3 drums there are 8 overlap states (paper, each ink alone, each pair, all three). The CPU computes each one's color (`updatePrimaries`), keyed on inks, densities, order, paper, `rs` and `trap`.
- The shader gets each drum's screened coverage `a, b, c` and mixes the 8 primaries with **Demichel weights**, e.g. `(1−a)(1−b)c`.
- The mix is done in **Yule–Nielsen** space: `R^(1/n)`, with `n = 1.6` by default, to model optical dot gain on uncoated paper.
- Cost grows as 2^N primaries (see 9.3 for N > 3).

### 2.3 Data and provenance

**Measured inks (9):** blue, yellow, fluorescent pink, red, black, green, teal, fluorescent orange, gray.
- Spectrophotometer readings from the **Exploriso ICC profile collection**, printed on a RISO MZ770 (gray on a Duplo DuploPress).
- Extracted by **hafacc/color-separation** (MIT), file `src/lib/utils/measured-spectra.ts`. That project's measured data also includes two-ink stack readings; those were used for validation.
- `color-data/measured.json` is that data as JSON.
- **Exploriso states no license** for the compilation. Contact them before a public or commercial release that ships the spectra (section 12).

**Published-color inks (68 more, 77 in total):**
- Names and hex colors come from **riso-colors 1.0.1** (MIT, compiled from stencil.wiki). The file and its license are in `color-data/source/`.
- Riso publishes no spectra for these. Each film spectrum is fitted to the ink's published color as a smooth **sigmoid-polynomial** curve, after Jakob & Hanika 2019.
- Published swatches correspond to a thinner film than the measured MZ770 inks: median **density 0.67** (`d0.json`). Fitted films are scaled to density 1 so all inks share one thickness scale. (An earlier note said 0.8; the data says 0.67. `prototype-shader/riso.js` still has the old 0.8 comment.)
- **Validation:** rebuild measured inks from their published hex alone, then predict 5 measured overprints. Published-color model 7.1, measured spectra 5.7, sRGB multiply 17.3 (mean ΔE2000).
- White ink is left out: it's opaque, and a translucent-film model can't represent it.
- Riso Room labels these inks "Approximate color" in the UI.

**Scripts** (`color-data/`), run from that folder:
- `validate.py`: model exploration. Spectral vs linear RGB vs encoded sRGB, fitting `rs` and trap, leave-one-out.
- `gen.py`: writes the measured-ink data file (output path currently `../prototype-shader/riso-spectra.js`; Riso Room's `src/spectra.js` is the same data).
- `synth.py`: the density `d0` fit and the published-color validation.
- `gen_extra.py`: writes `../riso-room/src/spectra-extra.js` (68 fitted inks plus `RISO_INK_INFO`).
- Generated with colour-science 0.4.7.

### 2.4 Limits of the model worth stating publicly

- Validation covers only about 8 two-ink pairs from one machine family and one paper. Three-ink stacks weren't validated.
- One trap value for all inks. Real trapping depends on the ink and on drying time.
- Fluorescence is a clamp, not a model.
- Paper color is an RGB gain, not a paper spectrum.
- Density is a single exponent, not film thickness physics.

---

## 3. The print shader (`riso-room/src/engine.js`)

### 3.1 Pipeline

1. Each drum is drawn on the CPU into its own 2D `p5.Graphics` as grayscale coverage on black (white = full ink).
2. The drums are **packed into one RGB framebuffer**: drum 0 → R, 1 → G, 2 → B, using `gl.colorMask` per channel. p5 never touches colorMask, and p5 re-uploads a `p5.Graphics` on each draw, so only dirty drums are re-packed.
3. One `buildFilterShader` (p5.strands, `filterColor` hook) runs per frame on the packed texture.
4. For each drum, in print order:
   - **Misregistration:** rotate the sample position about the page center and offset it (`uOff`, `uRot`).
   - **Read coverage** `v` from that drum's channel.
   - **Dot gain:** `v += spread·4·v(1−v)`.
   - **Screen:** Euclidean dot (cos-sum spot), line screen, Bayer 8×8, or blue-noise grain. Screen angle and cell size come from uniforms.
     - Antialiasing width is `2.5/(cell·R)`.
     - Bayer and grain are gated by `step(0.004, v)` so blank paper gets no specks.
     - 100% coverage stays solid (`step(0.996, v)`).
   - **Texture:**
     - Roller streaks multiply the ink film, not the screen. An earlier version broke solids into the screen.
     - Uneven ink: low-frequency noise.
     - Starved solids: mottling only inside large solids (section 5.3).
     - Pinholes: round specks about 0.2 mm across, at random positions.
     - Paper tooth: ink skips fine paper valleys.
5. Mix the 8 primaries with Demichel weights in Yule–Nielsen space.
6. Multiply by a paper-formation shading term.

**Blue noise** is a 64×64 void-and-cluster map (Ulichney 1993), generated in the page at startup (`makeBlueNoise`) and passed with `uniformTexture`.

**Boil:** an integer seed changes N times per second, so grain and pinholes re-roll like successive pulls. Export freezes the seed.

### 3.2 Uniforms

- **Per drum** (A/B/C): offset (in units), rotation, screen angle, cell size (in units), dither scale, visibility.
- **Global:** the 8 primaries `P0..P7`, `invN` and `nYN` (Yule–Nielsen), spread, streaks, uneven, starve, speckle, tooth, seed.
- **Render target:** `uR` (device px per unit), `uOrigin` (this canvas's origin in page pixels), `uPage` (page size in px). All live in the `RT` object.

**Screen mode per drum is not a uniform.** It's baked into the shader as `MODE_A/B/C`, and the shader is rebuilt when a mode changes (`printShaderKey`). Animating offset, rotation, angle, ruling or density is free (uniforms). Switching screen type costs a shader compile.

### 3.3 Units and resolution (v3.1)

- Document unit = 1/120 inch (`UPI = 120`). Riso Room's old Letter preset was already 1020×1320 px, which happens to be 120/inch.
- `px = floor(texCoord·size) + 0.5 + uOrigin` gives exact device-pixel centers in page space.
- `pu = px / uR` is page units. All texture and screen math uses page units, so effects keep their physical size.
- Sampling stays in device pixels: `uv = (spx − uOrigin) / size`.
- **Preview:** the render scale `R` follows zoom × devicePixelRatio, in steps of 1, 1.5, 2, 3, 4, within a 6-megapixel budget, rounded up a little. The canvas is resized after a 260 ms pause.
- **Export:** see section 6.

### 3.4 p5.strands gotchas (p5.js 2.4.0)

- **Uniforms** must be declared as top-level `const x = uniformFloat(() => …)` inside the strands callback. Uniforms created in a helper function got broken names.
- **Array indexing** at the callback's top level gets transpiled (`.get`). Use plain variables (that's why `MODE_A/B/C` exist).
- `uniformTexture(() => img)` works for the blue-noise map. `uniformVector2` works for vec2.
- Inside `filterColor`: `filterColor.texCoord`, `filterColor.canvasSize`, `filterColor.canvasContent` with `getTexture(...)`.
- `noise()` in strands is a GPU noise function and works with page-unit coordinates.
- A missing `<meta charset="utf-8">` broke p5.min.js loading in a test page.
- **Instance vs global mode** wasn't tested with strands. Check it early for the library.

### 3.5 Performance notes

- No rigorous benchmarks were taken. All automated testing ran on SwiftShader (software GL, about 2.5 s per frame), which says nothing about real GPUs.
- On Iris's machine the shader ran every frame interactively. Iris reported p5.riso as "deeply resource intensive" by comparison.
- Costs in the design:
  - One fullscreen pass. 8 extra texture reads per drum for starved-solid detection (raised from 4 in v3.1).
  - CPU re-composition of a drum's 2D canvas whenever its content changes. In Riso Room this, not the shader, is the likely bottleneck for heavy pages.
  - Re-packing only dirty drums keeps the frame cheap when nothing changes.
- An FPS / GPU-time meter exists (`createPerfMeter`; it uses `EXT_disjoint_timer_query_webgl2` when available). Keep something like it in the library's examples.
- **For the library:** measure on real hardware early (laptop iGPU, phone), across resolutions and drum counts. Write the numbers into the README.

---

## 4. p5.riso: what to match, and how to beat it

Source: github.com/antiboredom/p5.riso (Sam Lavigne). The repo was cloned and read in this session.

**License: "Anti-Capitalist License".** Not OSI-approved, and incompatible with MIT. **Do not copy its code.** Match its features with a clean-room API, and credit it as inspiration.

**How it works:**
- Each `Riso` layer is a `p5.Graphics` (2D canvas) tinted with the ink's published RGB.
- `drawRiso()` composites the layers with `blendMode(MULTIPLY)`. That's sRGB multiply, so the color is wrong for overprints (section 1, lesson 1).
- Images, halftones and dithers are per-pixel JavaScript loops (`loadPixels`), on the CPU. This is why it's slow when animated.
- No misregistration, no texture, no print order.
- Its README says it only works with p5 1.x (as of this session).

**Feature parity checklist (from `lib/p5.riso.js`):**

| p5.riso feature | Notes for riso.strands |
|---|---|
| `new Riso(colorName, w, h)`: a drawing layer per ink, any color by name (Riso color list) or RGB | Drum object wrapping a p5.Graphics. Inks by name from the 77-ink table, custom inks via a fitted spectrum. |
| `layer.fill(alpha)` / `stroke(alpha)`: draw with an ink tone | Tone = gray value on the drum. Provide `drum.fill(percent)` sugar. |
| `layer.image(img)`: places an image as ink (darkness → coverage) | Same, GPU-side. Offer channel extraction (below). |
| `drawRiso()`, `clearRiso()`, `risoNoFill()`, `risoNoStroke()` | `riso.render()` / `riso.clear()`. |
| `exportRiso(threshold)` / `layer.export()`: one PNG per ink, optional 1-bit threshold | Masters at chosen dpi (section 6). Add the threshold option. |
| `layer.cutout(mask)` / `p5.Image.prototype.cutout` | Knockout. Riso Room has per-object knockout and a Paper swatch; the library needs a mask/knockout primitive per drum. |
| `halftoneImage(img, shape, frequency, angle, intensity)`, shapes: line, square, circle, ellipse, cross | Shader screens. Riso Room has dot, line, Bayer, grain. **Missing:** square, ellipse, cross spot shapes. |
| `ditherImage(img, type, threshold)`: bayer, floydsteinberg, atkinson | Bayer and blue-noise are in the shader. **Missing:** error diffusion (Floyd–Steinberg, Atkinson). That's sequential, so CPU or a multipass approximation. Decide whether it's in scope. |
| `extractRGBChannel`, `extractCMYKChannel`, `rgb2cmyk` | Utility separations. Easy on the GPU. |
| `extractMappedChannels(img, steps, perceptual)`: KD-tree color mapping onto ink combinations | Proper color separation (inverse of the forward model). hafacc/color-separation solves this well (MIT; LP / Kubelka–Munk). A good candidate to port or depend on. |
| Examples: Animation, Capture (webcam), Cutout, Dither, Halftone, Image_And_Text, Instance_mode, CMYK compression, Smudge | Use as the minimum example set. Animation and Capture show the real-time advantage. |

**Where riso.strands goes further:**
- GPU, every frame.
- Measured or fitted ink color with print order and trapping.
- Misregistration with rotation.
- Paper and ink texture.
- Physical units.
- 600 dpi tiled export.
- Animatable parameters.
- p5 2.x support.

---

## 5. Hard-won specifics

### 5.1 Misregistration
Per drum: offset (x, y) and rotation, rotating about the page center. The first drum in print order is the reference (zero). "Pull another print" re-rolls the other drums within a "slop" amount: rotation = random × slop × 0.035 degrees.

### 5.2 Screens
- **Dot:** Euclidean cos-sum spot in a rotated cell. Default angles 15°, 75°, 0° per drum.
- **Line:** a rotated line screen.
- **Bayer:** 8×8 ordered dither.
- **Grain:** blue-noise threshold (closest to Riso's "Grain Touch" mode; Riso offers grain and screen modes).
- Ruling in lpi = `UPI / cell`.

### 5.3 Texture effects that must look right at 600 dpi
- **Pinholes:** round specks of radius 0.45 units at jittered positions inside each 1.25-unit hash cell. Edges are antialiased with `uR`, so they fade correctly at preview resolution.
- **Starved solids:** detect solid areas with 8 reads at a reach of 6–12 units that varies with low-frequency noise. A fixed reach left a visible straight inset line.
- **Paper tooth:** valleys about 0.3 mm. Fine at 600 dpi.
- **Fiber streaks:** elongated vertically. They read as plausible paper fiber.

### 5.4 Things that looked right but weren't
- **Streaks:** an early version multiplied the screened tone, which broke 100% solids into the screen pattern. Streaks belong on the ink film.
- **Paper valleys:** too coarse at first; fine-scale relief reads correctly.
- **The ink density claim:** see 2.3.
- **"Measured" vs "published" swatch colors:** published colors are thinner films. Don't compare raw.

---

## 6. Resolution and export (Riso Room v3.1)

- **Masters:** 8-bit grayscale PNG per drum, black = ink, at 300 or 600 dpi (SF9/MZ series image at 600×600 dpi).
  - Composed with Canvas 2D in horizontal bands of at most 4 megapixels.
  - Encoded by a small streaming PNG writer: browser `CompressionStream("deflate")`, CRC32, a pHYs chunk with the dpi.
  - Large pages never need one big canvas. iOS Safari caps canvases at about 16.7 megapixels; A3 at 600 dpi is about 70.
- **Print simulation:** RGB PNG rendered on the GPU in tiles.
  - 1536 px tile cores plus a margin: `R·(maxOffset + 12) + halfDiagonal·sin(maxRotation) + 8`, so misregistration and neighborhood reads match across tiles.
  - The canvas is resized to the tile size, uniforms are set (`uOrigin`, `uPage`), and the result is read back in the same frame with `drawImage(webglCanvas)` before the browser clears it.
  - **Verified:** the export at preview scale matches the live preview exactly (0 pixels differ). The tiled render matches the untiled one except for 132 of 1.3 million pixels, all single edge pixels of halftone dots where Canvas 2D antialiasing shifts with canvas offset.
  - Output is large: grain doesn't compress.
- **Vector brushwork:** strokes, eraser marks and fills are stored as ops (`{k:"p"|"e"|"f", …}`) in the drawing's base frame, then re-rendered at any scale with a coverage cache per object.
  - Fill floods at about 240 dpi on all drums combined. It grows the area by about one unit to tuck under antialiased edges, traces pixel cracks into rings, simplifies them (Douglas–Peucker, ε = 0.6 px), and fills even-odd.
  - Rings are dense (about 1,200 points for a circle).
- **Images** stay raster: up to 3200 px source; erase masks at source resolution.

---

## 7. Riso Room architecture (for maintaining it, and as a design reference)

**Files:** `src/shell.html` (markup and CSS, with placeholders), `src/engine.js`, `src/app.js`, `src/spectra.js`, `src/spectra-extra.js`.

**Build:**
- `python3 build.py` inlines everything into `dist/index.html`, loading p5 2.4.0 from jsDelivr.
- `python3 build.py p5.min.js dist/test.html` builds with a local p5 for tests. Download `p5.min.js` 2.4.0 into `dist/` yourself.

**`app.js` sections:**
- paper and units, document state, ink recipes, objects
- p5 (render target, preview scale, packing, draw loop)
- view, undo, geometry, pointer, create, transform
- vector drawings, strokes, fill, text editing, selection, overlay
- images, pages, file format, export, PNG writer, fonts
- UI: property bar, inspector, swatches, drums, print, initUI
- FPS meter

### 7.1 Document model
- `doc = { w, h, paper, swatches, pages: [{ id, drums, objects }] }`. Each page has its own drums (inks, order, screens, registration).
- **Objects:** rect, ellipse, line, text, image, drawing. Every object has `x, y, w, h, rot` and:
  - `ink: { swatch, amounts: [a0, a1, a2] }`: a recipe, % per drum.
  - `overprint`: default true; false knocks out the other drums.
  - `mode`: `normal`, `add`, or `invert`.
  - `fillStyle`, `fadeFrom/To`, `gradAngle`.
- **Swatches** are named recipes. Editing a swatch updates every object that uses it. Editing an object's sliders detaches it from its swatch.
- **Drum Invert:** the drum prints solid and placed content becomes paper.
- **Images:** one recipe, or duotone/tritone with tone ramps per drum.
- **Undo:** document snapshots. Bitmaps and ops arrays are copy-on-write. Swatches are replaced, never mutated (a bug showed up when they were mutated).

### 7.2 Working files
- JSON `{ format: "riso-room", version: 5, … }`, with a `migrate()` chain v1 → v5. Every old file opens and looks the same.
  - **v4 → v5:** pixel presets mapped to paper sizes and everything scaled uniformly.
  - **v3 → v4:** one-drum objects became recipes.
- **Autosave:** localStorage key `riso-room-v2` (v1 key migrated).
- Unknown inks fall back to a default with a toast.
- Custom fonts are embedded and loaded with `FontFace(ArrayBuffer)`, which works under a strict CSP.

### 7.3 Hosting constraints that shaped the code (claude.ai artifact)
- CSP: scripts from cdn.jsdelivr.net/npm and cdnjs, styles from fonts.googleapis.com, fonts from fonts.gstatic.com. `fetch` is blocked.
- Downloads go through the artifact's downloads capability, with an `<a download>` fallback outside it.
- Google Fonts load fetch-first with a `<link>` fallback.

These constraints don't apply on GitHub Pages. Simplify when rebuilding.

### 7.4 UI decisions Iris made
- **Layout B:** an inspector with tabs (Object | Swatches | Drums | Print) plus a thin property bar.
- Separations view: Print, plus one button per drum (keys 0–3).
- Option-drag copies; multi-select; per-page drums; custom fonts; 77 inks.
- **Paper sizes:** Letter, Tabloid, Postcard, A5, A4, A3, Custom. Slide sizes dropped.
- **Export:** 300 or 600 dpi.
- **Brushwork:** vector.
- **Swatch defaults:** new documents get one swatch per drum plus Paper; overprint by default, knockout per object.

---

## 8. What a riso.strands library needs (notes, not decisions)

### 8.1 Goals stated by Iris
- Recreate p5.riso's functionality and surpass it.
- Lightweight and GPU-based. Iris explicitly doesn't want a "vibey" toy: it should be robust and true to riso.
- **Easy animation of riso parameters** (tilt, offset, screen ruling, …) to pair with generative visuals.
- Foundation for rich interactive web experiences (the value-cards project) and for Riso Room.

### 8.2 A possible API shape (proposal for discussion)

```js
// instance-mode friendly; one namespace, no globals
const press = riso.createPress(p, {
  inks: ["fluorescentPink", "blue", "yellow"],  // or custom inks with spectra
  paper: "natural",                                // or an RGB / spectrum
  dpi: 120, units: "in",                          // physical units for screens and texture
});
const pink = press.drum(0);   // a p5.Graphics: draw coverage with fill(percent)
pink.screen({ type: "dot", lpi: 43, angle: 15 });

// in draw(): any property is a plain value or a function of time
press.drum(1).offset = [sin(t) * 0.5, 0];        // mm
press.drum(1).rotation = 0.1 * sin(t * 0.3);     // degrees
press.drum(2).lpi = map(mouseX, 0, width, 20, 106);
press.render();               // composes to the main canvas, or returns a framebuffer
press.exportMasters({ dpi: 600 });
```

**Design pressure points:**
- **Animation:** anything that's a uniform can animate for free each frame. Screen *type* is compiled in (section 3.2). Keep it that way and expose the cost, or switch to a uniform with branching and measure.
- **Re-composition:** generative work often redraws every frame. The library should let users draw straight into drum buffers on the GPU (WEBGL graphics / framebuffers), not only 2D canvases, so nothing round-trips to the CPU.
- **Composition target:** render to the main canvas, a p5.Framebuffer, or an offscreen target to sample from (riso as a texture inside larger scenes).
- **Units:** keep page units plus a render scale (section 3.3). Document how screens behave when the canvas resizes.
- **Determinism:** expose the seed. Freeze it for export and for frame-by-frame recording.

### 8.3 Beyond three drums (Iris flagged this for redesign)
Today the packed texture is RGB, there are 2^3 = 8 primaries, `MODE_A/B/C` are fixed, and recipes are 3-long arrays. Options:

1. **Pack 4 drums per RGBA texture, use more textures, keep Neugebauer.** 16 primaries for 4 drums, 32 for 5, 64 for 6. The Demichel sum costs O(2^N) per pixel: fine up to about 5–6 drums. Uniform count grows too (an array uniform or a small palette texture).
2. **Spectral in the shader.** Pass each ink's film as K bands (e.g. 8–12, compressed from 36). Per pixel, multiply the films the screen says are present, in order, then convert to RGB with a 3×K matrix. Cost O(N·K): linear in drums, handles any order and trap naturally. The question is how well dot gain and Yule–Nielsen carry over. Validate against the current model at N = 3 (it should match within a small ΔE).
3. **Sequential passes,** one filter pass per drum, compositing like real pulls. Simplest to extend and closest to the physical process. Costs N passes.

Real riso work isn't limited to the machine's drum count: artists print as many passes as they like. So the library shouldn't bake in a limit. Measure option 2 against option 1 before choosing.

### 8.4 Separation (image → drums)
Riso Room only offers single, duotone and tritone tone ramps. A library that "surpasses p5.riso" should offer real separation onto a chosen ink set:
- The forward model above, inverted by a solver.
- hafacc/color-separation (MIT) already does this: LP, multiply and Kubelka–Munk models, with ink minimization.
- GPU-side, a precomputed 3D LUT (sRGB → coverages for the ink set) makes it real-time for video and webcam.

### 8.5 Packaging
- ES module plus a UMD/IIFE build for p5 editor users. Publish to npm; host the ink data as JSON alongside.
- Ship the ink table as data with provenance per ink (measured / fitted, fit error).
- Peer dependency: p5 ≥ 2.x (strands). Pin the minimum version you test against.
- Examples covering p5.riso's example list, plus: animated registration, animated lpi, webcam, text, an interactive drag demo.

---

## 9. The value-cards project: what it implies for the library

An interactive card sort (drag, drop, rename) with a riso look means:

- **Text and UI are drawn into drums every frame.** Text on canvas needs good font loading (Riso Room's FontFace approach works) and crisp rendering at the preview's render scale.
- **Hit-testing and interaction live outside the shader.** The library should expose the page ↔ device transform. Riso Room's `toDoc` and render-target math is the model.
- **Accessibility:** a canvas-only card UI is invisible to screen readers and keyboards. One approach: keep real DOM elements (buttons, inputs) as an invisible, focusable layer positioned over the canvas, and draw their look with riso. Decide early. It's a design decision with UX consequences, so it's Iris's call.
- **Misregistration animating on hover or drag** is the kind of effect the uniform design makes cheap.
- **Performance budget:** full-window rendering at devicePixelRatio 2 on laptops. Keep the preview's render-scale budget idea (section 3.3) and measure.

---

## 10. Riso Room going forward

- **Rebuild it on riso.strands** once the library exists. It's the best integration test the library could have.
- **Keep the file format and the `migrate()` chain.** Iris explicitly wants new versions to open old working files.
- **Offered but never requested:** clipping masks; per-ink image masks; per-page paper and texture settings; a pull history.
- **Known rough edges:**
  - Fill rings are dense.
  - Images stay raster.
  - Brushwork from before 3.1 is raster (it prints soft at 600 dpi).
  - Long ink names truncate in slider labels.
  - Large localStorage autosaves can exceed quota with big images.
  - Fine screens show moiré in the preview until zoomed.

---

## 11. Testing: what was done and what to do properly

**What exists:** Python Playwright scripts (`tests/`) drive the built `test.html` in headless Chrome with SwiftShader. They load through `file://` with `--allow-file-access-from-files`, because a local HTTP server kept dying in that sandbox. They call app internals directly (`composeLayer`, `printPNG`, `serializeDoc`), sample master pixels, and compare renders.

**What they verified:**
- Recipes across drums, swatch linking, knockout, invert modes, undo of swatch edits.
- Vector brush, eraser and fill. Duotone images.
- Save / open round trips. Migrations v3 → v5 with exact tone values.
- 300 dpi master dimensions, grayscale type and pHYs. 600 dpi print dimensions.
- Tile-seam equivalence and preview equivalence.

**Run (if kept):** `pip install playwright pillow numpy`, then from `tests/`, `python3 v3_test.py`. They expect Chrome at `/usr/bin/google-chrome` and write scratch images to `/tmp`.

**What to do properly for the public repo:**
1. **Color unit tests:** primaries and overprints against the measured stacks, with ΔE thresholds. Python reference vs JS implementation agree within a tolerance.
2. **Golden-image tests** of the shader at fixed seeds, comparing with a tolerance (GPUs differ slightly), via Playwright.
3. **Export tests:** PNG validity, dimensions, dpi; tile equivalence.
4. **Real-GPU performance runs**, recorded in the README.
5. **File-format fixtures** for each version, with migration tests.

---

## 12. Licensing checklist before going public

| Item | Status | Action |
|---|---|---|
| Measured spectra (Exploriso ICC profiles, via hafacc/color-separation) | hafacc's code is MIT. **Exploriso states no license for the measurements.** | Ask Exploriso for permission to redistribute. Fallback: ship only the fitted model and a "bring your own measurements" path. |
| riso-colors 1.0.1 (ink names and hex colors) | MIT | Include the license and attribution. |
| p5.riso | **Anti-Capitalist License**, not compatible with MIT | Clean-room only. No copied code. Credit as inspiration. |
| hafacc/color-separation | MIT | Fine to port or depend on, with attribution. |
| Jakob & Hanika 2019 (spectral upsampling method), Ulichney 1993 (void-and-cluster) | Published methods | Cite in docs. |
| Riso ink names ("Fluorescent Pink" etc.) and the RISO brand | Trademarks | Use descriptively. Avoid implying endorsement. |
| p5.js | LGPL-2.1 | Peer dependency; don't bundle. |

---

## 13. Sources

- p5.riso: https://github.com/antiboredom/p5.riso, docs at https://antiboredom.github.io/p5.riso/
- hafacc/color-separation (MIT): https://github.com/hafacc/color-separation, app at https://hafa.cc/color-separation
- Exploriso colour profiles: https://en.exploriso.info/exploriso-colour-profiles/
- riso-colors on npm (MIT, from stencil.wiki)
- Jakob, W. & Hanika, J. (2019). *A Low-Dimensional Function Space for Efficient Spectral Upsampling.* Computer Graphics Forum (Eurographics).
- Ulichney, R. (1993). *The void-and-cluster method for dither array generation.* Proc. SPIE 1913.
- Riso screen rulings 43 / 71 / 106 lpi: a riso studio's "Print Textures" guide (found by web search this session; re-check against a Riso manual before stating it in docs).
- Screen-covered vs Grain Touch modes, and 600 dpi printing: College for Creative Studies Imaging Center, "Risograph Image Options".
- One-grayscale-file-per-ink as standard riso studio practice: studio guides from MICA, NYU and RISD, consulted during the session.

---

## 14. Working with Iris

These come from how the session went and from her stated preferences:

- **Verify before instructing.** Don't state facts about APIs, hardware or data from memory. Check the source and cite it. She will call out guesses.
- **High-level framing first,** then detail. She drives the deeper research.
- **Ask clarifying questions instead of assuming** when a choice is hers (UX, scope, licensing). Give a recommendation along with the question.
- She sometimes works from her phone. Keep summaries short and scannable.
- She values honesty about limits. Report what's approximate (e.g. "Approximate color" on fitted inks) and what failed.
