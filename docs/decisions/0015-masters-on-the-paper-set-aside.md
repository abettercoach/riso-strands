# ADR-0015: Masters on the paper set aside

- **Status:** Accepted, 2026-12-06
- **Deciders:** Owner
- **Supersedes:** ADR-0014
- **Evidence:** `spikes/09-stencil/README.md` (outcome), #111

## Context
ADR-0014 split the print into masters made on change, on the paper and twice as fine as the
screen, and a print pass every frame. It was built behind an internal switch (`press._masters`,
off by default) and tried in an app.

The look was what it promised: solid type with clean cut edges, no dancing within a zoom step.
The cost was not acceptable. Measured on the owner's laptop (1504 × 809 at 2×, 5 inks):

- Any full redraw costs 40–70 ms: the region is up to 14× the screen's pixels per ink (capped at
  8192 × 4407 by p5's framebuffer limit), and type set twice as fine fills the atlas.
- Redrawing only what changed brought dragging to about 15 ms, but most interactions still redraw
  everything: pinned UI changing (tooltips), every zoom step, panning past the region's edge.
  Zoomed in, frames that set type took 69 ms.
- The owner: "heavy as heck"; tooltips felt heavy, zooming in "unbearable".

## Decision
The print stays one pass, as in ADR-0003 and ADR-0013. The masters' preview code stays off and is
not made the default; whether to remove it is decided on its own. Sharper type is pursued in the
print pass instead (next: the riso's own line/photo idea, cutting solids and screening only tints).

## Consequences
- `press._masters`, `display.screenAnchor` and the region machinery remain experimental and
  undocumented beyond the 0.2.0-beta.4 changelog.
- What was learned is kept in the spike's README: the cost model, the look the owner wants for the
  app, and measuring techniques (GPU timing, the framebuffer limit).
