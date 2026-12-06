# Spike 13: what type actually shows (the coverage map)

The type atlas stamps text that can't be seen. Today a text (or a 512-px tile of it) is skipped only
if all four of its corners lie inside one later placement's paper (a solid rect that clears every
drum); text hidden by two cards together, or showing a sliver, is stamped whole. This spike tries
the coverage map alone, before any change to how type is stamped (spike 12 and the glyph research
are separate).

## The coverage map
`coverage.js`: the canvas in cells (8 or 16 CSS px). Each cell keeps the index of the topmost
placement whose paper covers all of it, like a depth buffer of paper. Type in placement *i* is
hidden where every cell under its box holds an index above *i*: paper from several placements
together hides it, whatever the order papers are added in, and nothing walks the placements
top-down.

- Conservative both ways: a cell is marked only if it lies entirely inside a paper shape (a turned
  rect, convex: inside where both the cell row's top and bottom chords contain it), 1 px inside the
  paper's edge; a query takes every cell its box touches. It can keep hidden type, never hide type
  that shows. `coverage.test.js` checks both against exact point-in-polygon on random turned cards.
- The same eligibility as today decides what paper is (`scene.js`): rects without stroke, pattern
  or gradient, in cover mode, paper or knocked out; masked groups and clipping frames aren't looked
  into.

Prior art (research notes in the session): browsers' compositors track occlusion with rect regions
and treat a turned layer as hiding nothing (Chrome `cc/viz`), or split rects front to back for a few
items (Firefox WebRender `rectangle_occlusion.rs`); game engines use coarse coverage or depth maps
(Intel's Masked Software Occlusion Culling, Frostbite, hierarchical occlusion maps). Draw order
already says what's in front, so a map of paper suffices.

## The bench
- `build-variant.mjs <out>`: the artwork package with the map in place of today's test (the source
  is copied and patched; the library isn't touched).
- `measure.mjs <build.js> <scene> [cell]`: per frame, the stamps the type wants and their pixels,
  the time to draw, and of the stamped pieces how many cells show. Scenes: `landing` (four
  instruction cards stacked close up, a pop-up card over them, the camera zooming in, across and
  out), `piles300` and `piles1000` (cards in piles of five, a title, small type and every fourth a
  giant letter, the camera over the board, into piles, into a letter and out).

## Results (1000 × 534 canvas at 2×)
| scene | atlas at the peak: today | map, 16-px cells | map, 8-px cells | of stamped pieces, shows |
|---|---|---|---|---|
| landing | 96% | 90% | 83% | 65% |
| 300 cards in piles | 36% | 36% | 36% | 46% |
| 1,000 cards in piles | 60% | 60% | 57% | 64% |

Drawing time didn't change measurably (landing 0.7–1.5 ms median, 1,000 cards 4.4 ms either way).

## What it showed (so far)
- The map is right and costs nothing measurable, but with whole-text stamps it saves little: in
  piles almost every text peeks out somewhere and is stamped whole, and a stamp is shared by every
  card showing that text, so hiding most of them frees nothing.
- A third to a half of what's stamped doesn't show (last column, by cells under each piece's box).
  That's what finer stamps (clipped to what shows, or per word or glyph) could save with the map;
  the map alone can't.
