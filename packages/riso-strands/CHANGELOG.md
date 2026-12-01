# Changelog

## Unreleased (beta)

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

### Moving off a build that wrote the press's internals

| Before                                                           | Now                                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| writing `press.state.k`, `state.origin`, `state.page` each frame | `press.view.x / y / zoom`, and the `sheet` option                   |
| changing `press.dpi` per frame to zoom                           | leave `dpi` as the base resolution; set `press.view.zoom`           |
| changing `drum.screen.lpi` per zoom to keep dots printable       | leave `lpi` as the ruling; the view coarsens it when zoomed out     |
| a separate pass or canvas for screen-fixed elements              | `pinned: true` on their swatches or drum draws                      |
| `press.density()`                                                | unchanged; `maxDensity` caps it                                     |
| drawing into drums with your own renderer                        | `drum.framebuffer` (a p5.Framebuffer, flushed), then `drum.touch()` |

### Small type and fine detail

With `quality: "fast"` (the default) the drums are drawn at 1× pixel density (ADR-0008), so on a
2× or 3× screen, strokes one or two pixels wide blur to gray before the screen halftones them:
type on a card 40–80 px wide breaks up. `quality: "full"` draws the drums at the canvas's density
(with `maxDensity: 2` on 3× phones to bound the cost); on the test page (`examples/pinned/`) that
makes inverted type on an 80 px card read cleanly. Texture effects made little difference.

### Not yet

- Ink data: the ink table still carries measured spectra that can't be redistributed. #51
  (riso-colors by default, measured profiles loaded by the app) has to land before the beta is
  published.
