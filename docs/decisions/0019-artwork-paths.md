# ADR-0019: Artwork paths: vector marks from SVG path data, printed as type is

- **Status:** Accepted, 2026-12-07
- **Deciders:** Owner
- **Amends:** ADR-0011 (the artwork format: a new object type and an import helper)
- **Evidence:** `spikes/16-svg-paths/` (method, numbers); a signature exported from macOS Preview;
  a logo and an app's landing page (issue #91 discussion, 2026-12-07)

## Context
Artwork has rect, ellipse, triangle, line and text. A signature, a logo, icons or drawn deck art
can't be printed except as type (a one-glyph font made by hand) or, once #91 lands, as an image,
which goes soft up close and brings storage questions with it. Most such marks are vector already:
SVG, or a PDF from Preview or Illustrator.

Glyphs are outlines too, and since ADR-0017 and ADR-0018 the library stamps outlines exactly: an
MTSDF at 128 px per em for big ones, sharp at any zoom, with cut edges and exact paper gaps, overlap,
holdback and ink spread. Spike 16 put SVG path data through the same stamps, against the browser's
own drawing at 64 to 1200 px per em:

- **Fills** are as close as type's: worst 1.0–1.4 px at every size (arcs, relative and smooth
  commands, holes, overlaps), from stamps of 16–27K texels made in 6–40 ms.
- **Even-odd** holes fill in unless each contour is turned by its nesting depth first; then they're
  exact. One contour that crosses itself (a pentagram in one line) can't be fixed that way.
- **Strokes** need their own field (the distance to the open line; through the glyph maker an open
  line is closed back to its start). Then they match a round pen: worst 1.0–1.4 px, 2 ms a stamp.
  SVG's default flat ends and mitred corners come out round.
- **Cost** grows with curves: the signature (119 curves) takes 177 ms at 128 px per em, 563 ms at
  256. Its pen line, 2% of its height, is within 2 px up to 512 px on screen and 4 px at 1200.

**The name.** Riso file-preparation guides speak of "vector elements" or "vector art" placed on one
layer per ink, made in Illustrator or Inkscape, whose word for such a shape is a path; SVG's is
`<path>`, and its data attribute `d`. Printers have no word of their own for it (a riso images what
it's given: line work is cut, photos screened, ADR-0016). So `path`, the word everyone who prepares
riso files already uses.

## Decision
1. **A `path` object** in the artwork format:

   | Field | Default | Meaning |
   |---|---|---|
   | `d` | (required) | SVG path data, every command (M L H V C S Q T A Z, absolute or relative) |
   | `x y w h` | the path's own bounds | the box the path is drawn into |
   | `viewBox` | the path's own bounds | the part of the path's coordinates that fills the box (as SVG's) |
   | `fillRule` | `"nonzero"` | `"nonzero"` or `"evenodd"` (SVG's `fill-rule`) |
   | `stroke` | none | a pen width in artwork units: the path is drawn as a line that wide, with round ends and corners, instead of filled (as `stroke` on rect and ellipse) |

   Everything else an object takes applies: inks or swatch, mode, knockout, overlap, holdback,
   pattern, rotate, name, locked, and masks and clips in groups. `stencil` defaults to `"cut"`, as
   type's does: a path is line work, so its own edge prints; `"screened"` screens it.
2. **Printed as type is.** A path is stamped like a glyph, keyed by its data, fill rule and stroke,
   and kept and shared like glyph stamps: from 64 device px per em on screen (the em being the
   viewBox's larger side) an MTSDF at 128, below that today's stamps, at the same levels as glyphs;
   made in the worker. Even-odd contours are turned by nesting depth before the MTSDF is made; a
   path with a self-crossing even-odd contour is stamped from the browser's own even-odd fill
   instead (today's stamp kind, a little softer at corners up close). A stroked path's stamp is
   the distance to its line.
3. **`riso.artwork.fromSVG(text, { inks })`** turns an SVG file into an artwork of paths: `<path>`,
   and `rect`, `circle`, `ellipse`, `line`, `polyline` and `polygon` as path data, with their
   `transform`s applied and `fill-rule`, `stroke` and `stroke-width` kept. Each fill and stroke
   colour becomes ink amounts through `inks` (a map or a function the app gives, colour to amounts);
   without one, every colour prints on the darkest ink at its darkness. Text, images, gradients,
   filters, styles, scripts and links are not read; what's left out is listed in the result's
   warnings. The SVG document is never kept or put in the page.
4. **Limits for untrusted artwork** (ADR-0011's list): `d` at most 20,000 characters and 2,000
   commands per path; arcs and curves count once each. Paths over the limit are dropped with a
   warning, like other objects that break the limits.

## Consequences
- Signatures, logos, icons and drawn art print sharp at any zoom, with type's edge, from a few
  kilobytes of path data in the artwork: no image files to store for vector work. #91 (images)
  stays for photos and painted art.
- A path's look is type's: cut edges by default, paper gaps and ink spread exact.
- Strokes are a round pen only. Flat ends and mitred corners would need the stroke turned into an
  outline first; not done until something needs it.
- Paths with many curves cost time to stamp, in the worker (a signature: about 0.2 s once). The
  distance pass will measure only within the reach the path needs, as glyphs' does.
- Very fine lines (a pen line under about 3% of the path's size) are the hardest case up close; a
  path drawn very large can be stamped at 256 if spike numbers in the build call for it.
- New code: the path reader (spike 16's `svgpath.js`), the even-odd turning, the stroke field and
  `fromSVG`. No new dependency.
