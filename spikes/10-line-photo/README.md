# Spike 10: Line, Photo and Duo masters in the single print pass (#124)

A riso's master-making has an image mode: Line (text), Photo (photos), Duo (both), Pencil (Riso's
manuals: the [Image] setting on the master-making screen). Our print screens everything, as Photo
does, so the soft edge of solid type gets dot-shaped bites. Duo cuts line work and screens only the
photo parts. Masters on the paper got the same look and were set aside as too heavy (ADR-0015);
this stays in the single print pass.

## The rule, as tried here
Per ink, per pixel, in the print shader's screen step:
- **Photo:** screened, as today.
- **Duo:** where the neighbours 2 device pixels away are full ink on one side and paper on the
  other, the pixel is the soft edge of a solid: cut at half (ink or none, with the ragged edge);
  elsewhere screened. Full ink is solid either way. A tint touching a solid doesn't reach paper, so
  it stays screened.
- **Line:** everything cut at half, tints too.

Four extra texture reads per pixel per ink.

## Pages
- `prints.html`: every screen, two ink sets, Photo / Duo / Line side by side, with a ×3 detail.
- The app, with a Photo / Duo / Line switch and frame times, through a local proxy (not in the repo).

## Findings
(in progress)
