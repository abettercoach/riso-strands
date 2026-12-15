# How drumroll works

drumroll does what a risograph does, every frame, on the GPU. A sketch or a piece of artwork is
split into separations, one grayscale image per ink. Each separation is screened into dots, the
way a riso burns a master, and printed in its ink: a little out of register, ink on ink in the
order the drums run, with the texture of paper and ink. Then the next frame does it again, so
anything can move.

## The packages
- **`drumroll`** is the engine, without p5: the ink color model, the artwork passes and the print,
  in WebGL2. It shares the host's GL context and puts back the state it changes.
- **`drumroll-p5`** is the p5 add-on: the press, its drums and swatches. p5 is a peer dependency,
  never imported; the add-on attaches through p5's add-on hooks. Its single-file build adds one
  global, `riso`.
- **`drumroll-layout`** prints artwork described as data ([the format](artwork-schema.md)): shapes,
  type, patterns, gradients, frames, masks and runs, plus hit testing.

## A frame, in riso terms
1. **The separations are drawn.** White is full ink, black is none, gray is a tint.
   - **From a sketch:** each drum is a `p5.Framebuffer` that the sketch draws into with ordinary
     p5 calls. A swatch's shape is drawn once and written into each drum it names, at its amount.
     The writes wait in order and each drum applies them all in one pass when the print needs it,
     because a phone pays about a millisecond every time drawing switches to another target.
   - **From artwork:** two passes draw every ink at once (below), every frame, whole.
2. **The ink colors are worked out** on the CPU, only when the inks, their order or their density
   change: the color of every overlap, 2ⁿ of them for n inks.
3. **The print runs once, straight onto the canvas.** For each pixel it shifts each drum by its
   misregistration, reads the drum's coverage, screens it, adds the texture of paper and ink, and
   mixes the overlap colors by how much of each ink lands there.

## Color
Each ink is a see-through filter. Light goes down through the inks, bounces off the paper and
comes back up, so an overlap is the paper's color filtered by every ink on it. drumroll keeps each
ink as a spectrum (36 bands, 380 to 730 nm) and works the overlaps out from those. Two constants
are fitted to measured two-ink prints: the light the surface reflects before it reaches the ink,
and how much less fully an ink transfers onto ink already on the sheet than onto bare paper (so
print order changes the color). Against the measured overlaps the error is a mean ΔE2000 of 5.8;
multiplying the colors as RGB gives 16.9. A fluorescent ink keeps its glow when it prints alone.

Nine inks are measured from real prints; the other 68 are fitted to Riso's published colors, so
they're close but approximate. A Python reference (`tools/color-data`, using colour-science) makes
the ink table and the fixtures the JavaScript model is tested against.

## Screens
A screen turns a drum's grays into ink: round dots, square dots, chains of elliptical dots, lines,
Riso's grain, an ordered dither, or flat tints. Every screen inks exactly the area its gray asks
for. Zoomed far out, dots smaller than a few pixels fade into the tone they make (as a print does
from across a room); they can also coarsen, or stay exact, moiré and all.

## The sheet, the view and the screen
The press holds what's printed: inks, paper, screens, misregistration. `press.view` is where
you're looking: a position on the sheet and a zoom; drawing stays in the sheet's units, and the
texture stays on the sheet as you pan. `press.display` is how this screen renders it: how many
pixels the separations and the print get. Drawing marked `pinned` stays put on the screen instead,
in the same print.

## Texture
The paper's tooth, its texture, pinholes, streaks, drift, mottle and the ragged edge of the
stencil all read one tileable noise texture, made on the GPU at the start. Effects that change
each pull ("boil") move across it; the others stay put. Where the canvas sits on the sheet is
worked out on the CPU in double precision, so the print looks the same far from the sheet's origin
as near it.

## Artwork
Each frame that changed, every placement is flattened into rows, one per shape, line segment or
glyph, in drawing order. A placement that hasn't changed keeps its rows. Two passes draw them:
- **Pass 1** draws each card's paper into a depth buffer, top card first, so that pass 2 skips
  whatever a card on top hides.
- **Pass 2** draws every shape and glyph once into every ink's plate at the same time (multiple
  render targets), plus a plate of marks for drawing pinned to the screen. Each pixel works out only what its own shape needs: distance to the edge for rectangles,
  ellipses, triangles and lines; gradients; the cut patterns; clipping by frames and masks.

**Type** is shaped with HarfBuzz from the font files you give (text direction with bidi-js). Each
glyph is made once per font and size as a distance field and shared by every text that uses it;
large glyphs are kept as multi-channel fields so their corners stay sharp. They're made in a
worker, and a smaller version stands in until they're ready. Text in a font that wasn't supplied
is drawn a line at a time with the browser's own text, then turned into a distance field. Because the edge is a distance, overlap, a paper gap, holdback
and ink spread move it exactly.

**The stencil** decides an object's edge: type and hairlines are cut, so their edge stays sharp
and only a tint inside is screened; everything else is screened right up to its edge.

**Runs:** a placement can print as its own run, as a card printed separately and laid on the
others. Pass 1 writes which run owns each pixel, the top paper's; the print then uses that run's
inks, screens, registration and paper there.

**Hit testing** runs on the CPU with the same geometry, so what you click is what printed.

## Checks
`just check` runs Biome, the TypeScript checker over the JSDoc types, unit tests (the color model
against the Python reference) and browser tests in Chromium that check what the shaders print.
Speed is measured on real devices, not in CI.

## Not built yet
Export at 600 dpi, for printing on a real machine, and images.
