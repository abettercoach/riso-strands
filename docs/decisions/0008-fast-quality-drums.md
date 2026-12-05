# ADR-0008: "fast" quality draws the drums at 1×

- **Status:** Superseded by ADR-0013 ("fast" keeps this meaning; the default is now "normal")
- **Deciders:** Owner
- **Amends:** ADR-0006 (`quality`).

## Context
On the owner's iPhone 15 (3× screen, 600×600 sketches), the examples that redraw shapes every
frame ran at 16–19 ms a frame: the print took about 8 ms, and drawing the shapes into the
antialiased sheets and drums at 2× (1200×1200 each) the rest.

## Decision
`quality: "fast"` (the default) draws the drums and the sheets at no more than 1× pixel density;
the print stays at no more than 2×, so dots, lines and texture keep their resolution, and samples
the drums smoothly. `"full"` keeps both at the canvas's density.

Measured on the iPhone 15 (ms per frame, frames run back to back): Lieberman × Ménard 18.7 →
12.4, Mohr × Schimautz 16.8 → 13.6, Reas × Hato 14.1 → 10.4. 2× antialiasing instead (drums at
2×) gave 16.4, 16.3 and 13.7. The owner judged the look of 1× drums on the phone: fine. Shape
edges are a little softer, the thinnest lines most.

## Consequences
- Every sketch on a 2× or 3× screen draws its shapes at 1× by default, desktop included. Sketches
  that need hairline sharpness use `quality: "full"`.
