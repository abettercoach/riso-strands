# Changelog

## 0.3.0-runs.13 (2026-12-08), side line (#173): not a beta

- The print does less at every pixel, the same print (every pixel within 1/255 on fixed scenes):
  the overlap colours raised to 1/n once a frame on the CPU, not at each pixel (16 pows a pixel
  with four drums, 32 with five); each screen angle's cosine and sine once a frame (16 trig a
  pixel); and with pinned drawing, a pixel reads its still fields baked or live, not both (7 noise
  reads a pixel fewer off the pinned parts).

## 0.3.0-runs.12 (2026-12-08), side line (#173): not a beta

- Runs in their own inks print each pixel once: a mark pass writes each card's ink set into a
  stencil, the press's pass is skipped under them, each set's pass prints only its own pixels.
  Before, the press's pass printed the whole screen and every set's pass printed its cards again
  (on an iPhone with 24 cards in their own inks: 27 ms against 9).
- A run's new screens compile when the page is next idle (at most half a second on), not in the
  middle of a frame (0.4–1.1 s on an iPhone); meanwhile the press's screens stand in. The board
  stays pending until they're in.

## 0.3.0-runs.11 (2026-12-08), side line (#173): not a beta

- Fix: on iPhones every run feature failed (the board stopped printing): the runs table was a
  float framebuffer, which their WebGL can't render to, so p5 made it 8-bit and rejected the
  data. The table is now 8-bit RGB, each value in 24-bit fixed point (positions to 1/256 px).

## 0.3.0-runs.10 (2026-12-08), side line (#173): not a beta

- Fix: a card without a run laid over a card in its own inks printed in that card's inks (an app's
  cover over a board card: its design came out in bubble gum and mint). Only shapes the board
  took for paper claimed pixels, and a cover with an ink edge around inset paper wasn't one. Now
  a placement owns a pixel wherever it covers every drum there (its paper, a knockout); an overlay
  in some inks (a veil, a label, an ink edge) leaves it to the card under it.

## 0.3.0-runs.9 (2026-12-08), side line (#173): not a beta

- Fix: with runs, ink was clipped by which card owns a pixel, so an overlay drawn over cards (an
  app's landing veil) lost its ink along every card's edge, leaving light outlines. Now a card's
  inks stay on its paper only on the drums it prints with: there a drum is read only where the
  spot it comes from is the same card, so the card under it doesn't bleed in at its edges, and an
  overlay on another drum is never clipped.

## 0.3.0-runs.8 (2026-12-08), side line (#173): not a beta

- A run on its own paper (board only): `run: { paper: "kraft" }` (a name from `riso.papers`, or
  [r, g, b] 0–255). Its paper shows where it's bare and its inks' overprints are measured on it;
  around it, the press's paper. Changing it makes nothing new.
- Exact at rest (#177): a placement still for two draws is drawn again exactly as it is (its turn,
  size and position to the fraction of a pixel) into tiles square to the pixels, and composited
  without resampling; in motion the resampled tiles show, as before. `board: { exact: false }`
  turns it off. On a scene of turned, scaled and zoomed cards, the difference from drawing every
  shape halves (mean 1.77 → 0.98); shapes match exactly. Small type set as line stamps still
  differs a little on the board, even unturned on whole pixels (#177).

## 0.3.0-runs.7 (2026-12-08), side line (#173): not a beta

- A run's own screens (#176, board only): `run: { screens: [{ kind: "line", lpi: 30, angle: 45 }] }`,
  per drum (the press's where it names none). Each combination of screen kinds in use is a print
  variant, compiled when it first appears and sharing the press's baked texture; ruling and angle
  are per pass. Changing them makes nothing new.
- The print of runs fits 16 texture units with six drums, every effect and all three lookup screens:
  the first drum is read as the filter's input, the owner mark is written with alpha 1 (p5's
  getTexture divides colour by alpha, which also skewed it at anti-aliased edges), and the bayer
  matrix is computed in the shader (prints the same as from its texture).

## 0.3.0-runs.6 (2026-12-08), side line (#173): not a beta

- A run's own registration (#175, board only): `run: { registration: [{ offset: [x, y], rotation }] }`,
  per drum, as a drum's misregistration (offset in the press's units, rotation in degrees, about the
  placement's corner; the press's drum's where it names none). Its ink stays on its own paper: a
  shifted drum is read only where the spot it comes from belongs to the same placement, so ink
  doesn't spill onto the board or a neighbour (and the board's doesn't onto the card). Changing it
  makes nothing new.

## 0.3.0-runs.5 (2026-12-08), side line (#173): not a beta

- A run in its own inks (#175, board only): `run: { inks: ["blue", "yellow"] }`, `inks[i]` on drum
  i (the press's where it names none). The same separations print in that set's measured overprint
  colours: the print draws one pass per ink set on screen, over its cards, each pixel printed in the
  inks of the top card covering it. Changing a run's inks makes nothing new.
- Fix: with runs (own sheets, own inks) the print bound one marks layer per drum plus the runs
  table, over the 16 texture units Apple GPUs allow in Chrome on a five-drum press: the shader
  failed to link and nothing printed. The board now also writes each drum's cut and pinned marks
  into the drum's own green and blue, and the print reads them there, binding only the first drum's
  marks (16 samplers at most: five drums, three lookup screens, every effect).

## 0.3.0-runs.4 (2026-12-08), side line (#173): not a beta

- Fix: on the board, a placement covered every drum wherever it covered anything, so an overlay in
  one ink (an app's landing veil, a label) erased the other inks under it, and a frame filled with
  one ink hid what was under it as paper would. Each tile now keeps, per drum, whether the placement
  left it alone, covered it, or covered and cut it (in the byte that held the cut bits: no more
  memory), and only paper or a knockout hides what's under it.

## 0.3.0-runs.3 (2026-12-08), side line (#173): not a beta

- `press.display.texture = "canvas"`: the paper's and the ink's texture (tooth, paper texture,
  mottle, streaks, edges, pinholes) held still on the canvas and sized by the zoom: it doesn't move
  when the view pans or a card is dragged, and grows and shrinks with the zoom (about the canvas's
  center). The screens stay on the sheet. Default `"sheet"`, as before.
- A run printed on its own sheet (board only, for now): `run: { ownSheet: true }`. Its screens sit
  on the placement, so its dots move, turn and scale with it when it's dragged, turned or zoomed,
  as a card printed on its own would; zoomed out they coarsen or fade by their own size. The board
  marks each pixel's owner (the top placement covering it) and the print reads that placement's
  frame from a table.

## 0.3.0-runs.2 (2026-12-08), side line (#173): not a beta

- A placement can be printed as its own run (#175, first part): `art.place(artwork, { run: { tint } })`
  and `placed.move({ run: { tint } })`. `tint`, 0–1, multiplies every ink amount, as printing with
  less ink (a fade; the paper stays). With the board, changing it makes no new separations; without,
  it prints the same.

## 0.3.0-runs.1 (2026-12-08), side line (#173): not a beta

- The board (#174, draft ADR "Artwork printed as separate runs on one board"):
  `riso.artwork(press, { board: true })` keeps each placement as separations (tiles of 512 × 512 at
  a level near its size on screen, made where on screen, skipped under a later card's paper, kept by
  content within a budget) and composites them into the drums every frame, ink and marks in one pass,
  instead of drawing every shape every frame; the press prints as before. On an app's recorded
  session (GPU-timed): median frame 19.9 → 10 ms, frames over 33 ms 14% → 2–3%. Turned, scaled or
  zoomed placements are resampled (edges about half a pixel softer) until #177.

## 0.2.0-beta.5 (2026-12-07)

- Artwork draws each drum's ink and its marks layer in one pass (two outputs, each blended its own
  way), where the browser allows it (WebGL 2 with `OES_draw_buffers_indexed`: Chrome and other
  Chromium browsers); elsewhere in two passes, as before. Same pixels; on a recorded session with a
  heavy deck, frames over 33 ms went from 7.7% to 2.8% and the 99th percentile from 76 to 48 ms.
- Artwork type the browser would slant or embolden (italic with no italic face, a bold style with
  only lighter faces) is set as glyphs, slanted and emboldened as the browser does (Blink: a skew
  of a quarter; Skia's bold stroke, size × 1/24 to 1/32), instead of line stamps: sharp at any zoom,
  and a big stretched word no longer fills the atlas.
- Artwork type in a weight or style the app didn't supply uses the face the browser would (CSS font
  matching: nearest weight in the spec's order, an italic face before an upright one), as glyphs,
  with a warning once naming the face used; a variable font is set at that face's weight. Where the
  browser would embolden (a bold style, only lighter faces) or slant (italic, no italic face), the
  text keeps line stamps, which the browser draws, with a warning. It fell to line stamps silently.
- Small artwork type on 1× screens keeps its dots and hairlines: glyphs are stamped at least twice
  their size on screen (up to 128 px per em; from 64 on screen, MTSDF), line stamps below 32 device
  px per em at least their size. Since #144 both were stamped at or below their size and enlarged,
  and at 8 px per em a dot or a hairline is a texel ("(n.)" printed as "(r1.)").
- The artwork build loads where type isn't set: HarfBuzz, bidi-js and the WOFF2 decoder start on
  first use (a typesetter made), still inside the one file, so `riso.artwork.parse` works in a bare
  Node `vm` context (no `TextDecoder`).
- Big artwork type as multi-channel distance fields (ADR-0018): glyphs at 128 device px per em and up
  are stamped once at 128, as an MTSDF (an MSDF of the outline, msdfgen-ts, for sharp corners, and
  the exact distance in alpha for gaps, outlines and ink spread). Up close they're sharper than the
  512-px stamps were, from stamps about 20× smaller. The type atlas is now a texture written
  directly (RGBA, not premultiplied). `art.type.stats.mtsdf` counts the glyphs set from them.
  msdfgen-ts is bundled (credited in the artwork package's NOTICE.md; about 30 KB gzipped, twice:
  the worker carries its own copy). They're made in the worker, with a stand-in meanwhile, so zooming
  in to big type doesn't stall a frame.
- Outlined artwork type in a font the app supplies is set as glyphs: the outline is the band of the
  glyph's distance field within half its width of the letters, from the same stamps (it was a second
  line stamp, in tiles up close).
- Artwork type up close: each glyph of a word bigger than the screen is checked on its own, so
  only the letters that show (with their paper gap) are set; a word's letters off the canvas or under
  a card no longer take the atlas.
- Artwork type with a paper gap, overlap or holdback: the edge moves exactly by its distance, at any
  zoom. A stamp's field reaches past its text's largest move (⅛, ¼ or ½ em), and moving the edge is
  a shift of the cut, as ink spread is; it was found by sampling a disc of the field, which left
  steps and specks on big gaps up close (an outlined word with a 1-mm gap at 7×) and bars on glyph
  stamps. Type in tiles no longer shows seams where a gap meets a tile's edge. A move or ink spread
  beyond ½ em moves the edge ½ em.
- Artwork type in a variable font (as Google Fonts serves most families: one file for every
  weight) is set as glyphs at the text's weight and, where the font has the axis, its optical size
  from the text's size, as browsers do; it was set at the font's default instance (Inter 700 came
  out 400, Fraunces 400 came out 900 at its smallest optical size).
- Artwork type where the browser adds noise to canvas read-back (fingerprinting protection, as
  privacy browsers do): stamps read back a level or two off no longer print as faint boxes around
  type, nor fill with ink under ink spread. Coverage within 2 levels of empty or full is taken as
  exactly that.
- Ink spread (ADR-0017): `riso.artwork(press, { inkSpread })`, or `art.inkSpread` at any time,
  moves type's edge out by that distance in the press's units, as ink spreads into paper (riso
  printers' name for it). Default 0: type is set from the font's exact outline, a little thinner
  at small sizes than the browser's own text drawing.
- Artwork type under cards (ADR-0017): what hides type is a coverage map of the paper of later
  placements, so a word hidden by several cards together isn't set either (#146 needed one card
  covering it whole). It's cautious within 8 px of a card's edge and in rounded corners.
- Artwork type as shaped glyphs (ADR-0017): type in a font the app supplies (`fonts: [{ url }]`)
  is shaped by HarfBuzz (ligatures, joined forms, conjuncts, kerning, right-to-left and mixed
  lines) and set glyph by glyph, each glyph stamped once per font and level and shared by every
  text: far less of the atlas for the same screen, and big type with straighter edges. Lines break
  by the shaped widths. A word off the canvas or under a card on top isn't set. Type in a font the
  app didn't supply, or with a character its font lacks (an emoji), keeps line stamps. The font
  files are fetched once and given to the browser and to HarfBuzz; WOFF2 files are decompressed
  for HarfBuzz (wawoff2). Type in a named font the app didn't supply warns once, naming it.
  HarfBuzz, bidi-js and wawoff2 are bundled (credited in the artwork package's NOTICE.md): the
  artwork builds grow by about 900 KB (about 380 KB gzipped).
- Artwork type (ADR-0016): the atlas keeps what's on screen. Stamps are keyed by what they show,
  not the view, and the shelf used longest ago is distributed (as a compositor returns used type
  to the case) to make room: no more starting over while zooming or when the artwork changes, and
  no more setting all type softer at once (a stamp with no room is set a level below, alone). Gray
  bars only below a size on screen: `riso.artwork(press, { redactedBelow })`, default 8 device px
  per em (was 6). `art.type.squeeze` is gone. (#127)
- Artwork type as distance fields (ADR-0016): each line stamped at the level of 8 to 512 device
  px per em (powers of two) at or below its size on screen, so a screen's stamps fit the atlas, and type bigger than the screen is stamped in tiles, only those on screen, and type under a card on top isn't stamped; big type keeps clean edges and corners, and zooming crosses levels instead of setting type again at every step. Small type
  keeps an antialiased edge, type above 24 device px per em is cut hard. The distance transform is
  adapted from tiny-sdf (credited in the artwork package's NOTICE.md). (#128)
- Artwork type made ahead and off the main thread (ADR-0016): placing artwork makes its type's
  small stamps between frames, so a deck is ready to show at any zoom: place it, then
  `await art.ready()`. Larger stamps are made when first needed, in a worker (the main thread
  where workers aren't allowed), with a smaller one standing in meanwhile. Made stamps are kept
  in memory and come back without being made again: `riso.artwork(press, { keptMB })`, default
  32. (#129)
- Drums hold their ink alone; `drum.marks`, a marks layer beside each drum, holds what the drawing
  knows about each pixel: green pinned, red cut by the stencil (ADR-0016). Pinning drawing made
  straight into `drum.framebuffer` is now done by drawing green into `drum.marks` (it was green
  above blue in the drum). Pinned artwork now also turns on the print's pinned anchoring by itself.
  (#130)
- Artwork: `stencil: "cut" | "screened"` on any object (ADR-0016). Type and hairlines are cut by
  default: the edge is the object's own instead of the screen's dither, so small type reads clean;
  a tint inside is still screened. `"screened"` screens the edge too. (#130)
- Removed the masters preview (`press._masters`, `display.screenAnchor`, `press.drumSpace()`),
  set aside by ADR-0015: the print is one pass again, as in 0.2.0-beta.3. (#126)

## 0.2.0-beta.4 (2026-12-06)

### Masters on the paper (preview, ADR-0014)

Off by default; turn on with `press._masters = true` (a preview switch: it becomes the default,
and the underscore goes, once it has held up in an app).

- The print splits into a master pass per ink, made when the drawing or the screen changes, and a
  print pass every frame that inks the masters (misregistration, ink film, paper, overprints).
- The drums and masters hold a region of the paper around the view, twice as fine as the screen.
  Solid type gets clean cut edges instead of being screened at its edge, and edges stop dancing as
  the view zooms within a step or pans inside the region. Panning inside the region draws nothing
  again (the artwork package skips its draw) and makes no new masters.
- `display.screenAnchor: "paper" | "canvas"`: with the masters on, `"canvas"` screens tints with
  dots fixed to the canvas while the artwork moves and scales; type and solid edges stay on the
  paper. A screen-only look (amplitude screens; grain and solid stay on the paper).
- With the masters on, drawing straight into `drum.framebuffer` uses the region's pixels:
  `press.drumSpace(pinned)` gives the mapping. Swatches, `drum.draw()` and the artwork package
  already use it.

### Artwork

- Type no longer flickers to gray bars when the atlas starts over while zooming: everything on screen
  is set again in that frame, since nothing is left to stand in for it.
- One large piece of type (a letter taller than half the atlas) is drawn at most half the atlas tall,
  as the canvas prototype did, instead of crowding out the rest and leaving all type set softer.
- Zooming no longer leaves type set softer (heavier and blurred, most visible on small type). Type
  is set softer only when one view's type doesn't fit the atlas, and goes back to full sharpness
  once a view fits, without waiting for more draws; `stats.pending` stays true until it does.
- A knockout on an object with a gradient fades with the gradient: it takes away as much as the
  object puts down, so a fading shape no longer leaves a hard paper hole in the inks under it.

## 0.2.0-beta.3 (2026-12-05)

### Artwork

- A line or arrow ending left of or above the canvas's center prints as a stroke again; it used to
  fill its whole bounding box, in every mode.
- A paper gap or holdback around type is round: it's grown over rings of samples about 2 pixels
  apart (was 8 directions, which left star-shaped lobes and stray marks), and the type's piece
  leaves room for it (it was cut square past 0.3× the type size).
- When the type on screen is more than the atlas holds, it's all set a step softer (down to a
  quarter of its sharpness) until it fits, instead of leaving what didn't fit as gray bars; it
  sharpens again once there's room.
- `placed.move()` to where it already is, and `art.order()` with the same order, change nothing,
  so the next `art.draw()` is skipped. An app calling them every frame used to rebuild everything
  every frame, and its type never settled.
- Fonts the page loads itself (a stylesheet, `FontFace` from a file) are noticed as they finish
  loading: type is measured and set again instead of keeping the fallback font. `art.fontsChanged()`
  does it by hand; `art.remove()` stops listening (#84).
- A word wider than its text box stays whole and overflows it (centred text overflows both sides
  evenly), as CSS does by default; it used to be split, its end falling onto a line outside the
  box. Type that overflows its box prints; a frame around it clips.
- `placed.set()` parses like `art.place()`: artwork from `parse()` as it is, anything else parsed
  (it used to take anything unchecked). Both take `{ limits }` in their options, for boards bigger
  than untrusted artwork may be (#85).

## 0.2.0-beta.2 (2026-12-05)

### Drawing straight into a drum

- The pinned mark is now green above blue (was green alone). Gray drawn straight into
  `drum.framebuffer` (red = green = blue), as a shader writing coverage into every channel does,
  prints on the sheet instead of being read as pinned, which froze its screen and texture to the
  canvas. To draw pinned directly, write green 1 and blue 0. The press's and the artwork package's
  own drawing is unchanged.

### Artwork

- Type off the canvas isn't set into the atlas, so a large board's type no longer overflows it.
- Type takes its pattern and its gradient (they were dropped: patterned or faded type printed
  solid).
- Zooming no longer flickers type to gray bars: type not set yet at the new size shows its last
  piece, stretched, until it is. Pieces cover the lines (not the whole text box), sharpness steps by
  half octaves (not whole ones), and zoomed-in crops snap to a grid that stays put within an
  octave, so far less type is set again while zooming.
- When the type on screen is more than the atlas holds, it starts over once, then leaves what didn't
  fit as gray bars until the view changes, instead of starting over every frame and never settling.

## 0.2.0-beta.1 (2026-12-05)

### The display, quality, and zoomed out (ADR-0013)

- `press.display` holds how this screen renders the print; `press.view` is now only where you're
  looking (`x`, `y`, `zoom`). Both can start in `createPress(p, { view, display })`.
- `display.quality`: `"full"`, `"normal"` (the new default), `"fast"` (unchanged: separations at
  1×) or `"fastest"`. It sets `display.pixelDensity` (the print: `"device"` or a number) and
  `display.masterDensity` (the separations: `"dense"`, `"light"`, `"lightest"`) unless they're set.
- **The default now draws the separations at 2×** (was 1×): small type stays readable. Set
  `display.quality = "fast"` for the old look and cost.
- `display.zoomedOut`: `"fade"` (the new default) keeps the ruling true and fades the screen into
  its tone when its cells get too small for the screen; `"coarsen"` is the old behavior; `"exact"`
  is the old `view.exact`.
- `edges` now also makes edges wander on the paper (about 0.065 mm at full strength): none at zoom
  0.4, all of it from zoom 2 (by how big the paper looks, so it follows `display.ppi` too).
- Renamed, working through the beta with a warning once: `quality` → `display.quality`, `dpi` →
  `display.ppi`, `antialias` → `display.antialias`, `maxDensity` → `display.pixelDensity`,
  `view.exact` → `display.zoomedOut = "exact"`, `view.show` → `display.show`.

## 0.2.0-beta.0 (2026-12-01)

### The view and the sheet (ADR-0009, #46)

- `press.view.x`, `press.view.y` (the sheet position at the canvas's top-left, in the press's units)
  and `press.view.zoom` pan and zoom the print. Defaults `0, 0, 1` print as before.
- Draw in sheet coordinates: the press applies the view to `drum.draw()`, `begin()`/`end()` and
  swatches. Screens and every texture effect stay anchored to the sheet, so panning moves the print
  and its texture together, as far from the origin as you like.
- Zoomed out, rulings finer than about 3.5 device pixels per line coarsen, and fine texture (edges,
  tooth, pinholes) fades. `press.view.exact = true` keeps the set ruling and texture at any zoom.
- `sheet: [width, height]` (press option, the press's units): misregistration turns about its
  center. Default: the canvas at zoom 1. Outside it, each drum keeps the shift it has at the edge.
- `maxDensity` (press option) caps the pixel density of the print and the drums, for devices short
  on GPU memory.

### Pinned drawing (ADR-0009, #58)

- `pinned: true` on a swatch (`press.swatch(amounts, { pinned: true })`, or `swatch.pinned` live)
  or on a drum draw (`drum.draw(fn, { pinned: true })`, `drum.begin({ pinned: true })`) draws in
  canvas pixels, with its screen and texture anchored to the canvas: the view doesn't move or
  resize it. Pinned and sheet drawing share one print and one drawing order.
- A drum's green channel now marks pinned drawing (its red channel is still the coverage).
- The first pinned drawing rebuilds the print shader once; sketches that never pin pay nothing.

### The color it prints (ADR-0009, #49)

- `press.color(...inks)` returns the p5 color the press prints for one ink or an overprint of
  several, solid on the paper, at the current densities and print order; `press.color()` is the
  paper. Inks by name or drum index (by index when drums share an ink).
- `press.lightness(...inks)` returns that color's CIE L\* (0 black, 100 white), to rank inks by
  how dark they print.

### Gradients (ADR-0010, #48) and swatches without recompiles (#47)

- An ink amount in a swatch can be a gradient: `riso.gradient(from, to, { angle })` (degrees,
  0 left to right, 90 top to bottom) or `{ radial: true }` (center out to the edge), across the
  swatch's `over` area: `[x, y, w, h]` in the coordinates you draw in, the sheet if omitted, or
  `"drawn"` (the box of what was drawn, read back from the GPU: for drawing made once). Works in
  every mode, with knockout and overlap, pinned or not.
- `overlap` below zero opens a paper gap around a knockout instead of closing it.
- Swatches no longer compile a new shader for each new combination of sheets, modes, amounts or
  pins: a drum's pass depends only on how many writes it takes and which of them use `overlap`.

### Artwork (ADR-0011, #50): a companion package

- `riso-strands-artwork` (`packages/artwork`): artwork as JSON (`docs/artwork-schema.md`),
  placed on the sheet or pinned, drawn into the drums with p5 instancing. See its README.
- `drum.touch()` now also marks the drum as holding drawing, so swatches drawn after direct
  drawing apply over it.

### Moving off a build that wrote the press's internals

| Before                                                           | Now                                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| writing `press.state.k`, `state.origin`, `state.page` each frame | `press.view.x / y / zoom`, and the `sheet` option                   |
| changing `press.dpi` per frame to zoom                           | leave `dpi` as the base resolution; set `press.view.zoom`           |
| changing `drum.screen.lpi` per zoom to keep dots printable       | leave `lpi` as the ruling; the view coarsens it when zoomed out     |
| a separate pass or canvas for screen-fixed elements              | `pinned: true` on their swatches or drum draws                      |
| `press.density()`                                                | unchanged; `maxDensity` caps it                                     |
| reading `press.state.P` for ink colors                           | `press.color(...inks)`, `press.lightness(...inks)`                  |
| drawing into drums with your own renderer                        | `drum.framebuffer` (a p5.Framebuffer, flushed), then `drum.touch()` |

### Small type and fine detail

With `quality: "fast"` (the default) the drums are drawn at 1× pixel density (ADR-0008), so on a
2× or 3× screen, strokes one or two pixels wide blur to gray before the screen halftones them:
type on a card 40–80 px wide breaks up. `quality: "full"` draws the drums at the canvas's density
(with `maxDensity: 2` on 3× phones to bound the cost); on the test page (`examples/pinned/`) that
makes inverted type on an 80 px card read cleanly. Texture effects made little difference.

### Ink data (ADR-0012)

- The measured inks ship, by permission of Studio Tillack Knöll (the Exploriso colour profiles).
  Credits for them and for riso-colors are in `NOTICE.md`, included in the package.
