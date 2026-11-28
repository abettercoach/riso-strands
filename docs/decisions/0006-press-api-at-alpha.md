# ADR-0006: The press API at the first alpha

- **Status:** Accepted, 2026-11-27
- **Deciders:** Owner
- **Amends:** ADR-0005 (the press API), where building it showed a better choice.

## Context
Building the press (#25, #15) and measuring it on the owner's iPhone 15 changed a few things
ADR-0005 proposed. They are settled here, before 0.1.0-alpha.0, so other repos build on the
names that will stay.

## Decision
- **`tooth`, not `grain`, for the effect where ink skips the paper's valleys.** `grain` is
  already a screen type (`screens: "grain"`). Tooth is the printer's word for paper roughness.
- **`drift` is an effect** (slow density drift across the sheet), as well as boiling. ADR-0005
  listed it under boil only.
- **Mottle is off by default.** Riso Room's strength made solids blotchier than a real print
  (owner, comparing four looks, 2026-11-27). The other ink effects are turned down to match.
  `effects: { mottle: true }` turns it on.
- **`drum.screen.lpi`, not `drum.screen.size`.** The unit is in the name; "size" reads like a
  dot or cell size in pixels.
- **`quality` is `"fast"` (default) or `"full"`; no `"auto"`.** Fast prints at no more than 2×
  pixel density and scales up to the canvas, which only changes anything on 3× screens. That is
  what `"auto"` was for. Measured on the iPhone 15: 46–52 fps at 3×, 58–60 at 2×.
- **`antialias` applies to the sheets shapes are drawn into, not the drums.** The drums take
  their writes in one pass per frame (`src/print/compose.js`); a phone pays about 1 ms per switch
  of drawing target. `drum.framebuffer` applies waiting writes when read, so code that draws into
  it directly gets it right before drawing.

Not built yet, names kept from ADR-0005: `view.show = "masters"`, `press.resize()`, export.

## Consequences
- The architecture doc and the JSDoc follow these names; ADR-0005 is not edited.
- Changing any of them after the alpha breaks sketches, so it needs a new ADR.
