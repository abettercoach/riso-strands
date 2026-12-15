# Changelog before the public repo

The library's releases while it was private (riso.strands, 0.1 to 0.3, and the rename to
drumroll). The public changelog, `packages/drumroll-p5/CHANGELOG.md`, starts after them.

## Unreleased

Renamed (ADR-0020): the package is `drumroll-p5` (was `riso-strands`), its single file
`drumroll-p5.js`, and the artwork package `drumroll-layout` (was `riso-strands-artwork`). The globals
`riso` and `riso.artwork` stay. The release zip is `drumroll-<version>.zip`.

## 0.3.0-fresh.6 (2026-12-15), side line (next/fresh): not a beta

Runs on the fresh line: a placement printed as its own run, as a card printed separately and laid
on the others. Everything the runs line (0.3.0-runs.13) printed, now drawn the fresh way, every
frame whole. A run is given with `art.place(artwork, { run })` or `placement.move({ run })`:

- `tint`, 0 to 1: every ink amount multiplied, as printing with less ink (it printed before too).
- `inks`: its own ink on each drum, by name; the press's where it names none.
- `screens`: its own screen on each drum: `kind`, ruling (`lpi`) and `angle`.
- `registration`: its own misregistration on each drum: `offset` [x, y] and `rotation`.
- `paper`: its own paper, a name from `riso.papers` or [r, g, b]; its overprints are measured on it.
- `ownSheet: true`: its screens and texture sit on it, so its dots move, turn and scale with it.
- Where placements meet, a pixel prints as the run of the top paper on it (a rect that clears
  every drum). An overlay in some inks (a veil, a label) leaves the pixel to the card under it. A
  run's ink stays on its own paper, also where its registration is the press's. Any number of
  runs.

Also:

- `press.display.texture = "canvas"`: the paper's and the ink's texture held still on the canvas
  and sized by the zoom, in place of sitting on the sheet with the screens.
- `riso.artwork(press, { board })` throws, saying to remove it: every frame is drawn whole, which
  is what the board did.
- Artwork without runs prints as before, with the same shader sources as 0.3.0-fresh.5 (a test
  holds them).

Measured in an app on an iPhone 15, with the app's run features on (every card `tint` and
`ownSheet`, every note `ownSheet`), the same scripted session of dragged cards, the run features
switched on and off each second:

- The time between the frames you see: 0.15 ms more a frame with them (95%: −0.04 to +0.35), over
  77 seconds of moving cards. With a deck whose cards have their own inks and screens: 0.16 more
  (−0.33 to +0.66). The budget was 1.5.
- The work itself, with the GPU waited for each frame: about 1.2 ms more a frame at the usual zoom,
  1.6 with cards in their own inks and screens. The frames hide most of it, so there is less room
  left for what comes next.
- How the print got there: each run is printed by its own draw with its values as uniforms, each
  pixel by the run the marks plate gives it; the edge clip only in a band round each run's edges
  (drawn as strips and corners), as it costs the iPhone at every pixel it runs on; programs found
  by identity; a uniform sent only when it changes. Together, what runs add to the print's GPU
  wait at the usual zoom went from about 3.5 ms to about 0.7 (separate measurements, added up).
- To compare, internal switches: `art._runs` (false prints as if no placement had a run) and its
  parts, and the `art._print…` probes.

## 0.3.0-fresh.5 (2026-12-13), side line (next/fresh): not a beta

Three changes that draw the same picture for less, now on. Nothing for an app to set.

- Artwork rows are kept: a placement that hasn't changed keeps the rows it emitted, and only the
  others are emitted again. Nothing is kept while the view moves.
- The press puts the print onto the canvas with its own copy, in place of p5's `image()`.
- The artwork's second pass has each pixel work out only what its own shape needs: the distance of
  its kind, type's lookup for type only, a gradient's ramp where there is one, the clip only for a
  shape that has one.
- In an app on an iPhone 15, the same scripted session with these switched on and off each second:
  - All three: a frame while cards move goes from 18.6 ms to 17.2 (54 a second to 58). Frames that
    come late go from 49% to 31% at the usual zoom, from 57% to 35% zoomed in and from 37% to 15%
    zoomed far out.
  - Kept rows and the copy alone: 0.96 ms less a frame (the artwork's script from 3.2 ms to 2.3).
  - The second pass alone: about 2 ms less a frame zoomed in; at the usual zoom between nothing
    and 0.6 ms.
  - The same picture: on the phone 0 of 26.2 million bytes of the plates differ at four zooms, and
    0 of 9.8 million bytes of the canvas, in every run.
- Two things a sketch could notice. The copy leaves the canvas's depth buffer cleared, where p5's
  `image()` left a plane in it: this shows only if a sketch draws in 3D onto the canvas after the
  print. And where the print is stretched to the canvas, a value halfway between two bytes can
  round the other way from p5's by one step on some GPUs (none on that phone).
- To compare, each has an internal switch: `art._reuse`, `press._bare`, `art._own` (false is the
  old way).

## 0.3.0-fresh.4 (2026-12-13), side line (next/fresh): not a beta

- The print costs less zoomed far out. Where an edge effect doesn't show (the wander under zoom
  0.4, the ragged edge once it has faded out, at about zoom 0.125), its noise field is read at one
  point of the noise in place of all over it. What is read is multiplied by a strength of 0 either
  way, so the print comes out byte for byte the same; reading the noise far apart from pixel to
  pixel is what the print cost zoomed out.
  - In an app on an iPhone 15, the same scripted session with this switched on and off each
    second, zoomed far out (zoom 0.13 and under): the wait for the GPU after the print went from
    13.0 ms to 6.2, a frame while cards move from 20.4 ms to 16.9, and frames that come late from
    74% to 30%. At the usual zoom and zoomed in nothing changes. On the phone 0 bytes of the print
    differ at six zooms, in four runs.
- The README's Speed section says how a sketch asks p5 for a plain canvas (not multisampled, not
  kept after it is shown): 1.4 to 1.9 ms of a 20 ms frame on that phone.
- Built and off, nothing for an app to set: the press's own copy of the print onto the canvas, and
  artwork rows kept for placements that haven't changed.

## 0.3.0-fresh.3 (2026-12-12), side line (next/fresh): not a beta

- A card's paper that the first artwork pass can finish isn't shaded again. A paper (a knockout
  that clears every drum) that is whole, plain and not clipped is settled by pass 1 inside its
  inset, so pass 2 skips it there, and skips what its placement drew under it (a card's shadow).
  Every plate comes out byte for byte the same.
  - In an app on an iPhone 15, the same scripted session with this switched on and off each
    second: dragging cards ran at 49 frames a second with it and 44 without; the same second of
    the session took 2.2 ms a frame less (the median; less in 19 of 22 seconds); the wait for the
    GPU after the artwork was drawn went from 8.5–9.2 ms to 6.5–6.9. Pass 2 shades 37 to 42% fewer
    pixels on that app's frames.
- Fixed (since 0.3.0-fresh.1): a paper that clears less than its rect (clipped by its frame,
  masked, cut with a pattern, or held back past its corners) hid what was behind it where it
  cleared nothing. Pass 1 now takes only papers that clear all of their rect.

## 0.3.0-fresh.2 (2026-12-12), side line (next/fresh): not a beta

- Printed from plates, nothing is baked: the texture fields that don't boil (paper texture, tooth,
  ragged edges, pinholes) are read from the noise texture on every print, as the ones that boil
  are, instead of from textures baked around the view and baked again when the view left them or
  crossed a zoom step (the still-fields ADR, proposed). A field that doesn't boil holds still as
  before: its place doesn't change from pull to pull.
  - In an app on an iPhone 15, against 0.3.0-fresh.1: zooming went from 27 to 41 frames a second,
    frames over 42 ms while zooming from 23% to 0.6%, the slowest print step from 98 to 21 ms. The
    print baked again twice a second while zooming before, 57 ms each time.
  - The fine grain of the ink's texture lands differently pixel by pixel (a baked field is a
    resampled copy of the live one); the look is the same. On a 400 × 240 test page at 1× with every
    effect on, 2 to 12% of pixels differ from the baked print by more than 2 levels, up to 3% by
    more than 16; in an app at 2× (on a Mac) no more pixels differ from the press's own print than
    with the bake: about 250 of 2.46 million either way.
  - The press's own print (drums drawn into with p5) bakes as before.

## 0.3.0-fresh.1 (2026-12-12), side line (next/fresh): not a beta

- Artwork is drawn onto plates, every ink in one pass (drumroll's artwork passes: one plate per
  ink and one for the marks, drawn at once), instead of each drum in a pass of its own; pixels a
  later placement's paper hides are skipped. The press prints straight from the plates with
  drumroll's print. The API is unchanged, and so is what a sketch can do: a drum's own buffer
  (`drum.framebuffer`, `drum.marks`) gets its plate when something reads it or draws into the drum,
  and the press then prints the drums as before.
  - Same picture in an app (5 inks, on a Mac): about 250 of 2.46 million pixels differ by more than
    2 levels, drawn drum by drum against drawn onto plates. Each drum's ink and cut mark come out
    the same but for a pixel or two on the edge of type.
  - In an app on an iPhone 15, against 0.2.0-beta.5: moving cards went from 20 to 42 frames a
    second, frames over 42 ms from 29% to 0.4%, a redrawn frame from 32 to 20 ms (the artwork's GPU
    time from 17 to 8 ms, script from 7 to 5).
  - With dot screens the print differs from the press's own at the edges of dots: on a 400 × 240
    test page at 1×, 23% of pixels by more than 2 levels, 0.2% by more than 32. It looks the same;
    the cause isn't isolated.
  - Where the GPU can't draw that many plates at once (fewer draw buffers than inks plus one), each
    drum is drawn in a pass of its own, as before.
- An arrowhead pointing right or down and right prints as a triangle. Drawn drum by drum, its
  whole box was filled; it still is where drums are drawn that way.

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
