# ADR-0007: More screens: square, elliptical, bayer

- **Status:** Accepted, 2026-11-27
- **Deciders:** Owner
- **Amends:** ADR-0005 (screen types).

## Context
The example sketches looked alike: every halftone was the same round dot. The owner asked for
more of the range real riso work has, with names that make sense to people who print riso for
real (AGENTS.md rule 11, set the same day).

## Decision
Three new screen types, in the same flat `screens` list (one word per drum):

| Name | What it is | Where the name comes from |
|---|---|---|
| `"square"` | Square dot: corners meet at 50% (checkerboard), then square holes | Printers' dot shapes (round, square, elliptical); Kodak and press manuals |
| `"elliptical"` | Elliptical dot, also called chain dot: links at 40% and 60% | Same; "chain dot" is its older name. The 40/60 figures are the trade description, and the test holds us to them |
| `"bayer"` | Ordered dither with an 8×8 Bayer matrix | p5.riso (`ditherImage(…, "bayer")`) and Riso Room; riso users who dither know it by that name |

- Like the round dot, every screen inks exactly the area its gray asks for (the 125-patch chart
  test covers each).
- `drum.screen.lpi` sets the size: halftone cells per inch, and for bayer one dither dot per
  cell. Grain keeps a fixed size, like the machine's Grain Touch.
- Bayer is printed square to the sheet (a 1-bit master isn't rotated) and without ragged edges.
  On several drums it interlocks rather than overlapping at random, as dithered separations do.
- Not added: "cross" (no printer uses it), and error-diffusion dithers (Floyd–Steinberg,
  Atkinson), which are sequential and belong with export and still images, not the live print.

## Consequences
- New screens are cheap to add: an exact threshold, or a table of thresholds per tone
  (`src/print/screens.js`).
- Riso's own driver offers only Screen (in lpi) and Grain Touch; the other shapes come from
  offset printing and dither tools, which riso artists use when preparing files.
