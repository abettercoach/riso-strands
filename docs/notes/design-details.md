# Design details

The current design in full, with the decision record behind each part. **Living doc:** any PR
that accepts an ADR updates this file. The public overview is `docs/architecture.md`.

Background: `reference/riso-handoff/HANDOFF.md` and `docs/notes/engines-and-options.md`.

## Packaging *(ADR-0004, ADR-0020, ADR-0024)*
- Three packages in a pnpm workspace. The first public release is `drumroll` and `drumroll-p5`;
  `drumroll-layout` comes later in its own release, with an API from code and one from data (#225):
  - **`drumroll`** (`packages/drumroll/`, no p5): the colour model (`color/`), the artwork passes
    (`draw/`) and the print engine in WebGL2 with GLSL (`print/`). It shares the host's GL context
    and puts back the state it changes. Bundled into the two builds below; not published alone yet.
  - **`drumroll-p5`** (`packages/drumroll-p5/`): the press API, as a p5 add-on.
  - **`drumroll-layout`** (`packages/drumroll-layout/`, ADR-0011): placed objects as data, type
    (#12), hit testing.

- JS (ESM) + JSDoc types. Builds: `dist/drumroll-p5.esm.js` for npm, and
  `dist/drumroll-p5.js` / `.min.js` as one file for the p5 web editor, exposing the global `riso`.
- p5 is a peer dependency (`>=2.4.0 <3`), never imported. The library attaches with
  `p5.registerAddon` lifecycle hooks only.
- Checks (`just check`, CI): Biome, `tsc`, `node:test` (color model vs Python fixtures), and
  Playwright in Chromium (shader correctness; software GL in CI). Speed is `just bench`, never CI.

## The press API *(ADR-0005)*
- `riso.createPress(p, options)` makes a press: one drum per ink (up to 6), printing onto a WEBGL
  canvas. Build options (ink count, screen types, effects) rebuild the shader; live
  properties (inks, density, offsets, screen angle and lpi, paper, order, invert, boil, time) are
  uniforms, free to change every frame.
- The sketch draws into drums (`drum.draw(fn)`, `begin()` / `end()`) or with swatches: a shape
  drawn once, written into several drums at set amounts, with a mode (`cover`, `add`, `invert`)
  and overprint or knockout (with `overlap`). An ink's amount can be a gradient
  (`riso.gradient(from, to, { angle | radial })`) across the swatch's `over` area: a box, the
  sheet, or `"drawn"` (measured by a GPU readback; for occasional drawing). *(ADR-0010)*
- `press.print()` skips work when nothing changed and nothing boils. `press.time` drives boil, so
  recordings repeat. `press.display.show` shows the print or one drum's master.
- **The view and the sheet** *(ADR-0009)*: `press.view.x`, `y` (sheet position at the canvas's
  top-left, in the press's units) and `zoom` pan and zoom the print; drawing stays in sheet units
  and the texture is anchored to the sheet. The `sheet`
  option (`[width, height]`) is what misregistration turns about and what export covers; outside
  the sheet each drum keeps the shift it has at the sheet's edge.
  Drawing with `pinned: true` stays put on the screen, its halftone and texture anchored to the
  canvas, in the same print and drawing order. A drum holds its ink alone (one separation, gray);
  `drum.marks` beside it holds what the drawing knows about each pixel (ADR-0016): green pinned,
  red the stencil's cut coverage. Each write sets its pixels' marks; gray drawn straight into
  `drum.framebuffer` leaves them as they were (on the sheet unless marked). The print takes the
  canvas's screen and texture where any drum's pinned mark is set, and reads still texture there
  from the noise texture (the bakes are in sheet space); where a drum's cut mark is set, it screens
  the tint and takes the edge from the coverage. No sheet edge.
- **Press, view, display** *(ADR-0013)*: the press holds what's printed (would it change a real
  print or an export?), `press.view` where you're looking (`x`, `y`, `zoom`), and `press.display`
  how this screen renders it. Each can be set at creation and changed live under the same names.
- **How a frame works, in riso terms:** the drums hold separations, one grayscale image per ink,
  traced from the artwork for the current view at `masterDensity`; each print screens them into
  dots (making the masters, the stencils) and pulls them with the inks, misregistration and
  texture, in one pass at `pixelDensity`. `display.quality` (`"full"`, `"normal"`, `"fast"`,
  `"fastest"`) sets both densities unless they're set.
- **Zoomed out** *(ADR-0013)*: screen cells under about 3.5 device pixels fade into the tone they
  average to (`display.zoomedOut: "fade"`, default), coarsen by powers of two (`"coarsen"`), or
  stay true (`"exact"`); fine texture finer than a pixel fades unless exact. The edges' wander
  (the separation read a little off by a noise field in sheet units) shows by how big the paper
  looks: none below 1.5 canvas pixels per millimeter, all above 7.6 (zoom 0.4 and 2 at
  `display.ppi` 96).
- **The color it prints** *(ADR-0009)*: `press.color(...inks)` is the p5 color of one ink or an
  overprint at the current densities, order and paper; `press.lightness(...inks)` its L\*.
- Texture effects: `edges`, `tooth` (ink skips the paper's valleys), `paperTexture`, `pinholes`,
  `streaks`, `drift`, `mottle`. `press.effects` holds their strengths (0–1; mottle is off by default);
  `false` leaves one out of the shader. `press.boil` sets `rate` (pulls per second, default 12),
  how much each effect changes per pull, and `registration` jitter (default 0.15 mm). By default
  the ink boils (pinholes, streaks, drift, mottle) and the paper and edges don't. `press.seed`
  makes the texture repeatable.
- Edges also wander on the paper (part of `edges`, about 0.065 mm at full strength), shown by zoom
  as above. Where the wander or the ragged edge doesn't show, the print reads its noise field at
  one point in place of all over the noise: the same print, without what reading the noise far
  apart from pixel to pixel costs zoomed out.
- Experimental until M4.

## Artwork *(ADR-0011, `docs/artwork-schema.md`)*
- `riso.artwork(press, { fonts, defaultFont })` places artwork (the schema's JSON, parsed once)
  on the sheet or pinned: `art.place(artwork, { x, y, scale, rotate, pinned, run })`,
  `placed.move()`, `art.order()`, then `art.draw()` before `press.print()`. It draws the press's
  plates whole (ADR-0020); skipped when nothing changed. A drum's own buffer (`drum.framebuffer`,
  `drum.marks`) gets its plate only when something reads it or draws into the drum.
- Each frame that changed: the placements are flattened into instance rows (one per shape, line
  segment or glyph, 36 floats in drawing coordinates; a placement that hasn't changed keeps its
  rows), batched keeping the stacking, and sent as instanced vertex attributes; a group's masks go
  in a float texture. drumroll's artwork passes (`drumroll/draw`) draw them:
  - **Pass 1** draws each card's paper (a knockout that clears every drum) into a depth buffer,
    nearest first, so pass 2 skips what a later card hides. A whole, plain paper is settled there
    inside its inset and not shaded again.
  - **Pass 2** draws every shape and glyph once, in order, into every plate at once (multiple
    render targets): one plate per ink (its coverage and the stencil's cut), then a marks plate
    (the pinned mark, and the run). The blend gives the mode (cover, add, invert); each pixel works
    out only what its own shape needs. Where the GPU has too few draw buffers for an ink each and
    the marks, the plates are drawn in groups.
  - The old way, one p5.strands pass per drum (`render.js`, ADR-0011), stays behind an internal
    switch (`art._plates`) for comparisons.
- The shape shader (`drumroll/draw/glsl.js`, ported from the artwork package's p5.strands one):
  distances for rect, ellipse, triangle, outlines and round-ended segments (hard
  edges, hairlines antialiased); overlap and holdback move the edge by distance; gradients set the
  amount; the 14 cut patterns set the coverage; frames clip (turned, round corners); a group's
  masks (rect, ellipse, triangle) clip to their union from a second packed texture.
- Type in a font the app supplies (ADR-0017): shaped glyphs (`shaper.js`). Glyphs at 128 px per em or more on
  screen are stamped once at 128 as an MTSDF (ADR-0018, `mtsdf.js`): an MSDF of the outline for the
  edge (its median keeps corners sharp) and the exact distance in alpha for moving it. The atlas is a
  texture written directly (RGBA, not premultiplied; the shader multiplies back what p5's
  `getTexture` divides by alpha). MTSDFs are made in the worker (src/worker.js, bundled into the builds as a string
  with the distance transform), the main thread without one; something stands in meanwhile.
  Known issue (#163): the library lays out and draws supplied fonts itself, and some differ slightly
  from the browser's own text (Fraunces' variable instance, Noto Sans KR's space); apps should
  measure with `art.layoutText`, not the browser. Lines are split into runs by bidi
  level (bidi-js) and script and shaped by HarfBuzz (harfbuzzjs); each glyph is stamped once per
  font, glyph and level as a distance field and shared by every text, its quad placed from the
  shaped advances; line breaks measure with the shaped advances. Each word is tested against the
  canvas and a coverage map of later placements' paper (`coverage.js`: 8-px cells, each holding
  the topmost placement whose paper covers all of it, 1 px inside the paper's edge; a rounded card
  counts as two plain rects crossed), and isn't set if hidden, by one card or several together. The library fetches the fonts the app supplies and gives the same bytes to the
  browser and to HarfBuzz; HarfBuzz's WebAssembly is embedded by the build, which swaps its
  top-level await for a promise. WOFF2 files are decompressed for HarfBuzz with wawoff2 (Google's
  decoder compiled to WebAssembly, bundled always: owner, 2026-12-06; the build makes it export
  itself in a browser). Type in a named font the app didn't supply warns once. Type in other
  fonts and text with a character its font lacks keep line stamps (an outline on glyphs is a band of their field), below. Small type keeps the exact outline; `inkSpread` (the press's units, owner 2026-12-06, live as
  `art.inkSpread`) moves the cut of every type stamp out by that distance. Overlap, a paper gap and
  holdback move type's edge the same way: a shift of the cut in the field's own units, exact
  because a stamp's field reaches past its text's largest move (⅛, ¼ or ½ em, part of its key; tiles
  get margins as wide as the move); beyond ½ em the edge moves ½ em. Type's quads aren't enlarged by
  the move, so tiles meet at their edges.
- Paths (ADR-0019; accepted, not built yet): a `path` object holds SVG path data and is stamped as
  a glyph is, keyed by its data, fill rule and stroke, through the same levels, MTSDF and worker:
  even-odd contours turned by nesting depth first (a self-crossing even-odd path stamped from the
  browser's own fill), a stroked path's stamp the distance to its line (a round pen). Edge `"cut"`
  by default, as type. `riso.artwork.fromSVG(text, { inks })` turns an SVG file into paths, its
  colours into ink amounts; only geometry is read.
- Type today (line stamps, ADR-0016): laid out once per text and font with the 2D canvas (`measureText`), in artwork units;
  each line drawn whole, white on black, then turned into a signed distance field (`distance.js`,
  from tiny-sdf) in the atlas (`atlas.js`: a p5.Image in shelves, uploaded when a stamp is added).
  Stamps are keyed by what they show, in ems, at the level of 8 to 512 device px per em (powers
  of two) at or below their size on screen (a field enlarges cleanly up to twice), so the stamps
  on a screen take no more pixels than the screen; a text bigger than 1024 px at its level is
  stamped in 512-px tiles, only the tiles on screen made; type (or a tile of it) under a later
  placement's solid paper or knocked-out rect isn't stamped; the shader works coverage
  out from the distance, cut hard above 24 device px per em. The atlas distributes the shelf used
  longest ago to make room and clears only when fonts change. Fields are kept (`fields.js`, one
  byte a pixel, `keptMB`, least recently used first out) so a stamp comes back without being made
  again; the 8 and 16 levels are made for everything placed, in slices between frames (`ready()`
  waits for them), the larger ones when first needed, in a worker (built from its own source, so
  it ships in the single-file build; the main thread if workers aren't allowed). Up to 16 new
  stamps (4 ms) a frame when something can stand in (the text's last stamp, or a level below); a
  stamp with no room is set a level below, alone. Gray bars only below `redactedBelow` (8 device px
  per em). Overlap on type takes the max or min over a ring.
- The stencil (ADR-0016): each object's `stencil` (type and hairlines cut by default) rides in the
  instance row; its cut coverage is written beside the ink's coverage in each plate, always
  covering, and the pinned mark in the marks plate.
- **Runs** (0.3.0-fresh.6; the names come from the runs draft,
  `NNNN-cards-printed-as-separate-runs.md`): a placement printed as its own run, as a card printed
  separately and laid on the others. `run: { tint, inks, screens, registration, paper, ownSheet }`
  in `art.place()` or `placed.move()`. Every instance carries its placement's run and tint; a
  second step of pass 1 writes each paper's run up to its edge into the marks plate (16 bits), so
  a pixel prints as the run of the top paper on it, and an overlay in some inks leaves the pixel to
  the card under it. The print reads the run at each pixel and takes that run's inks (its own
  block of the overprint table, measured on its paper), screens and registration from a uniform
  block. Each run is printed by its own draw; the clip that keeps a run's ink on its paper runs only
  in a band round its edges. Any number of runs.
- Hit testing and bounds run on the CPU with the same geometry (`hit.js`).

## How a frame works
1. **The separations are drawn**, one of two ways:
   - **Artwork onto plates**, by drumroll's two passes (above), every frame, whole: no separation
     cache, and pixels a later card hides aren't shaded. *(ADR-0020)*
   - **The sketch into drums.** Each drum (one ink) holds grayscale coverage in a
     `p5.Framebuffer` (white = full ink), drawn with ordinary p5 calls in instance mode. Up to 6
     drums in M1. *(ADR-0003)* Shapes are drawn once into shared antialiased sheets (4× MSAA by
     default); the writes wait on their drum, in call order, and each drum gets one pass that
     applies them all when the print (or `drum.framebuffer`) needs it. Each write's sheet, channel,
     mode, amount or gradient, and pinned mark are uniforms, so that pass's shader depends only on
     the number of writes and which ones erode or grow (`overlap`) (#47). A phone pays about 1 ms
     per switch of drawing target, so a frame switches a few times rather than once per swatch per
     drum (`src/print/compose.js`).
2. **The CPU updates the ink colors** only when inks, print order or density change: the color
   of every overlap (2^N for N drums), from measured spectra with print order and trapping; for
   the print from plates, an overprint table with a block per run's ink set and paper.
   *(ADR-0003)*
3. **The print shader runs once, drawn straight to the canvas** (no `filter()`). From plates it is
   drumroll's engine (GLSL ES 3.00, compiled per configuration); the press's own print (drums
   drawn with p5) is the p5.strands shader (`src/print/source.js`). Per pixel it:
   - applies misregistration
   - reads each drum's coverage and screens it into dots or another screen
   - applies the texture effects
   - blends the overlap colors by coverage, with Yule–Nielsen
   *(ADR-0003)*

   Tried and set aside (ADR-0014, ADR-0015): masters made on change, on the paper and finer than
   the screen. The look was right; full redraws cost 40–70 ms. The preview code was removed
   (#126, ADR-0016). Findings: `spikes/09-stencil/README.md`.
4. **Texture effects come from textures, not `noise()`.** Every field reads a tileable noise
   texture (generated on the GPU at startup); one that boils is moved each pull, one that doesn't
   stays where it is. Everything that depends on where the canvas sits on the sheet (screen
   phases, noise offsets, misregistration) is folded into uniforms on the CPU in double precision,
   so the print is the same far from the origin as near it.
   - **Printed from plates** (artwork, drumroll's print): nothing is baked. On an iPhone 15 a print
     costs 1.4 ms with every field read live against 1.6–2.0 baked, and each bake cost 25–45 ms,
     twice a second while zooming. *(ADR-0021)*
   - **The press's own print** (drums drawn with p5) still bakes the fields that don't boil, with
     p5's `noise()` in sheet space, at a power-of-two scale at or below the view's zoom, over the
     view plus a margin; they're baked again when the view leaves that area, crosses a zoom step,
     or the seed changes. There, a static effect set to boil moves from the bake to the noise
     texture, which costs a rebuild and about 3× the shader time. 3 drums at 1080p with every
     effect: 0.38 ms on the M5 Pro (no effects: 0.17 ms). *(ADR-0003, spike 05)*
5. **Export renders in tiles** sized from the device's limits, read back per tile. *(ADR-0003)*

## Pieces

| Piece | Language | Role | Decided in |
|---|---|---|---|
| Color model | JS (no p5), `drumroll/color` | Ink spectra → overlap colors (Neugebauer); later a spectral-12 path for >6 drums | ADR-0003 |
| Print engine | JS + GLSL, `drumroll/print` | Prints the plates: the print shader per configuration, the overprint table, runs, texture fields read live | ADR-0020, ADR-0021 |
| Artwork passes | JS + GLSL, `drumroll/draw` | Card papers into depth, then every shape and glyph into every plate | ADR-0020 |
| Shader generator | JS + p5.strands | The press's own print (drums drawn with p5): print and bake shaders per configuration (drum count, screens, effects, what boils) | ADR-0003 |
| Drums | p5 | One `p5.Framebuffer` per ink, drawn by the sketch | ADR-0003 |
| Texture fields | p5.strands | Bake pass for static fields; GPU-generated noise texture for animated ones; precomputed blue noise for the grain screen; tables for the elliptical dot and bayer dither (`src/print/screens.js`) | ADR-0003 |
| Export | JS | Tiled render + readback | ADR-0003 |
| Artwork | JS | Objects as data (shapes, type, patterns, gradients, frames, masks, knockout and trap, runs), flattened into rows for the artwork passes; type shaped with HarfBuzz | ADR-0011, ADR-0020 |
| Color-data scripts | Python (colour-science 0.4.7) | Produce the ink spectra (`reference/riso-handoff/color-data/`) | handoff |

## Data
- **Ink spectra:** 36 bands, 380–730 nm, per ink (measured or fitted), with provenance. Measured:
  the Exploriso colour profiles (Studio Tillack Knöll, Sven Tillack; MIT by permission; one RISO
  MZ770, one paper). Fitted: riso-colors (MIT). Credits ship in `NOTICE.md`. *(ADR-0012)*
- **Noise texture:** one tileable RGBA image shipped with the library (format and size: packaging
  ADR).
