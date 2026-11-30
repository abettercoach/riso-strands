# ADR-0009: The press's view, its sheet, and the color it prints

- **Status:** Accepted, 2026-11-30
- **Deciders:** Owner
- **Issues:** #46 (pan and zoom), #49 (public color)

## Context
The press assumes the canvas is the whole sheet. An app that pans and zooms a board (the canvas
prototype) overwrites the press's scale, origin and page size every frame. That breaks on any
refactor and shows in the print:
- Misregistration turns each drum about the board's corner, not the sheet's center.
- Still texture fields (edges, tooth, paper texture) are baked in screen space, so they slide when
  panning. The prototype makes them "boil" at a near-zero rate to read them in board space, about
  3× the shader time; mottle has no such path.
- Zoomed out, the screen's dots fall below a pixel and turn to mush. The prototype clamps each
  drum's ruling to about 3.5 device pixels per line.
- Zoomed out, texture finer than a pixel only adds noise. The prototype fades it out.

To pick the ink that prints darkest, the prototype reads `press.state.P` (the color of each overlap
of drums), which isn't public. Any app with ink chips, legends or swatches needs the same.

## Decision

**The view.** `press.view` (which already holds `show`) gets the part of the sheet the canvas shows:
```js
press.view.x = 120;    // the sheet position at the canvas's left edge, in the press's units
press.view.y = 80;     // ... and at its top edge
press.view.zoom = 2.5; // 1 = actual size (units at the press's dpi)
```
Defaults are `0, 0, 1`: what the press does today. Live, like the other view and drum properties.
- Drawing into the drums (`drum.draw`, `begin`/`end`, swatches) stays in sheet units; the press
  applies the view, so panning doesn't change the sketch's drawing code.
- Every texture field, still or boiling, is anchored to the sheet: panning moves the print and its
  texture together.

**Printable when zoomed out, by default.** When a drum's ruling would be finer than about 3.5
device pixels per line on screen, the view coarsens it for display; texture finer than a pixel
fades out. `press.view.exact = true` turns both off (the exact ruling and texture at any zoom).
Export (#52) always prints at the set ruling, whatever the view.

**Pinned to the screen.** `pinned: true` on a swatch, on `drum.draw()` and `drum.begin()`, and
(ADR on the object layer) on artwork objects and groups. A pinned drawing is made in canvas pixels,
and its halftone and texture are anchored to the canvas: the view's x, y and zoom don't move or
resize them, and the zoomed-out coarsening doesn't apply (the drum's ruling at the press's dpi).
Pinned and sheet drawing share one print and one drawing order, so a pinned element sits above or
below sheet objects by the order they're drawn in. Where a pinned drawing has ink, the print uses
the screen-anchored halftone and texture for every drum at that pixel; elsewhere the sheet's.

**No sheet edge.** The view can go anywhere: texture coordinates are wrapped on the CPU so they keep
their precision far from the origin. (The canvas prototype's fixed ±10,000-unit board goes away.)

**A density cap.** A press option `maxDensity` (a number, e.g. 1.5) caps the pixel density of the
print and the drums below what `quality` picks, for devices short on GPU memory (several
full-canvas framebuffers at 3× on a phone).

**The sheet.** A press option `sheet: [width, height]` in the press's units: misregistration turns
about its center, and export (#52) uses it as its area. Default: the canvas size at zoom 1, which is
today's behavior.

**The color it prints.** `press.color(...inks)` returns the p5 color the press prints for one ink or
an overprint of several, with the current densities, print order and paper: `press.color("blue")`,
`press.color("blue", "yellow")`, `press.color()` for the paper. Inks by name or drum index.
`press.lightness(...inks)` returns the same color's CIE L\* (0 black, 100 white), so an app can rank
inks by how dark they print without converting colors itself.

**Where the names come from (rule 11).**
- *Sheet:* what a riso prints on (sheet size, sheets per minute in Riso's own specs). Not "page"
  (ambiguous on the web and in books); `paper` stays the stock and its color.
- *View* already names what the canvas shows (`view.show`); a riso has no viewport, so plain words:
  x, y, zoom, exact, and *pinned* for drawing that stays put on the screen.
- *maxDensity* follows the press's existing `density()`.
- *Color* of one ink or of an *overprint* (printers' word for ink over ink); the method takes the
  inks. *Lightness* is L\*, the "L" of CIELAB, as color tools label it.

## Consequences
- Existing sketches don't change: the defaults are today's behavior.
- The bake of still texture fields moves from screen space to sheet space. How it's resampled as the
  zoom changes (re-bake at zoom steps, or read in sheet space) is an internal choice for the PR, with
  its cost measured against spike 05.
- Apps stop writing `press.state`, `press.dpi` per frame and `drum.screen.lpi` per zoom: `press.view`,
  `sheet` and the built-in coarsening replace `state.k`, `state.origin` and `state.page`; `dpi` and
  `screen.lpi` keep their meaning (the base resolution and ruling). Release notes list this.
- The print shader reads which pixels are pinned (a spare channel of a drum) and picks the screen and
  texture anchor per pixel; the cost is one branch per pixel. Until the object layer (#50) lands, an app that draws with its own
  renderer still needs the drum-write path from #47.
- `press.color` returns a p5 color, so in an HTML interface the app converts it (`.toString()`).
