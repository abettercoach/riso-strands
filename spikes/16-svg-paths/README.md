# Spike 16: SVG paths through the glyph stamps

**Question.** Can artwork print vector marks (a signature, a logo, icons, drawn deck art) from SVG
path data through the glyph stamps (ADR-0017, ADR-0018), with the same look and edge as type? What
does SVG need that glyphs don't: arcs and relative commands, fill rules, strokes, many curves?

**How.** `svgpath.js` reads a path's `d` (every command: relative, H, V, S, T, and arcs turned into
cubics, SVG 1.1 F.6.5) into the absolute M, L, Q, C, Z commands the stamps take. `bench.js` (in the
page) makes the stamp with the library's own `mtsdfOf` (`packages/drumroll-layout/src/mtsdf.js`, unchanged)
at 128 px per em, the em being the viewBox's larger side, and draws it with spike 15's shader at 64
to 1200 px per em on screen, against the browser filling or stroking the same `d` at that size
(Canvas `Path2D`). Measures as spike 15: IoU, the farthest wrong pixel from the true edge, pixels more
than 1.5 px off; and the time to make the stamp (main thread, M5 Pro, Chromium on Metal).
`node spikes/16-svg-paths/measure.mjs [pictures-dir]`, with a static server at the repo root on 8040.
The owner's signature (exported from macOS Preview to PDF, its one filled path taken out with
PyMuPDF) is in `private/`, not committed; the run includes it when present.

## Results

**Parsing.** Our commands drawn by the browser match `d` drawn by the browser: IoU 0.9992–1.0000,
worst 1 px (arcs as cubics), for arcs (circle, rounded rect in relative commands, turned ellipses with
packed flags `a30 15 30 1110 0`), smooth curves (`s`, `t`) and lines.

**Fills** (worst px at 64 / 160 / 512 / 1200 px per em; none more than 1.5 px off unless said):

| Test | worst px | stamp (texels) | ms |
|---|---|---|---|
| arcs: circle, rounded rect, turned ellipses | 1.0 at every size | 19–27K | 11–40 |
| smooth: c s q t | 1.0 | 16K | 17 |
| holes: donut, nonzero (inner wound the other way) | 1.0 | 22.5K | 22 |
| overlap: two squares (union) | ≤ 1.4 | 19K | 6 |
| star in one line, nonzero | 1.0 | 24K | 9 |
| signature (13 outlines, 119 curves) at 128 | 2.0 / 1.0 / 2.0 / 4.1 (260 px off at 1200) | 24K | 177 |
| signature at 256 | 3.0 / 1.0 / 1.0 / 2.0 | 93K | 563 |

**Even-odd.** The stamps fill by winding (msdfgen merges contours as nonzero), so even-odd holes fill
in: a donut or a frame with an island in even-odd prints solid (IoU 0.66–0.69, errors to 300 px).
Turning each contour by its nesting depth (`evenOddAsNonzero`) makes them exact (worst 1.0–1.4 px).
That can't fix one contour that crosses itself: a pentagram drawn in one line, even-odd (hollow
center in the browser), still prints with its center filled (IoU 0.69).

**Strokes** (an open wave and a zigzag, stroked):
- Through `mtsdfOf`, an open line is closed (msdfgen's shape preparation assumes closed
  outlines): a hairline from its end back to its start (errors to 215 px).
- Its own field (`strokeField`: alpha the exact distance to the open line, no closing, no MSDF)
  matches a round-cap, round-join stroke: worst 1.0–1.4 px at every size (4 px, 50 pixels, at a sharp
  zigzag corner at 1200), 1.5–2 ms a stamp.
- A distance field draws a line as a round pen does: against SVG's default butt caps and miter
  joins, the ends and the sharp corners differ (worst 12–36 px at 512–1200). Butt caps or miters
  would need the stroke turned into an outline first.

## What it showed

- SVG fills print through the glyph stamps as type does, at type's accuracy, with a small path
  reader of our own (no dependency).
- Even-odd needs the contours turned by nesting; self-crossing even-odd contours need more (a path
  simplifier, or for those paths a field from the browser's own even-odd fill, as type's stamps were
  made before ADR-0018).
- Strokes need their own field (a few lines beside `mtsdfOf`), and come out as a round pen.
- Many curves cost time: the exact distance in alpha measures every texel against every nearby curve
  (the signature: 177 ms at 128, 563 at 256). Glyph stamps are made in the worker; SVG stamps would
  be too, and the reach (⅛ em here) could shrink where nothing moves the edge. Very fine lines (the
  signature's pen is 2% of its height) are the hardest case for a 128 stamp up close.
- Untrusted artwork: only path data is read (no SVG document, scripts or links); limits would be the
  number of commands and the stamp's cost.
