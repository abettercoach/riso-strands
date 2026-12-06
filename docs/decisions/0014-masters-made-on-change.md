# ADR-0014: Masters made on change, printed every frame

- **Status:** Superseded by ADR-0015 (set aside: too expensive), 2026-12-06
- **Deciders:** Owner
- **Amends:** ADR-0003 (the print pass), ADR-0013 (where masters exist; `masterDensity`).
- **Spike:** `spikes/09-stencil/` (#108, PR #109)

## Context
Today one print pass, every frame, decides per screen pixel whether each ink prints (it makes the
masters, the stencils, implicitly) and then inks them. Two things in the app show what that costs:

- **Solid type's edges are screened.** The drums hold separations at screen resolution, so a
  letter's outline arrives as a thin band of grays. The print treats that band as a tint and
  screens it: at 24 lpi, dot-shaped bites in every letter. On a riso, a solid is cut straight into
  the master and the screen never touches its edge.
- **Edges dance.** The ink-or-paper decision is made again every frame against a screen that isn't
  the card's, so edges shift as cards move or scale.

Spike 09 showed that every step of the print pass falls on one side of a split (the master, or
the inking), and that a master on the paper, finer than the screen, gives clean cut edges that
don't dance. The owner chose the look with tint dots fixed to the screen (the spike's D).

## Decision

### Masters, made on change
The print splits into two passes:

- **The master pass**, when the artwork, the screen or the master's region changes: per ink, it
  reads the separation and makes the master: wobble, ragged edge and dot gain, then the screen.
  It keeps, in one RGBA texture per ink, the master (R), the tone before screening (G, for the
  zoomed-out fade and for screening on the canvas), the solid mask mottle needs (B) and the pinned
  mark (A).
- **The print pass**, every frame: misregistration, the ink film (streaks, drift, mottle), the
  paper (tooth, texture, pinholes), the overprint colors and the paper's shading.

A sketch that changes its drawing every frame makes its masters every frame, at about today's cost.

### On the paper
For drawing on the sheet, the masters cover a region around the view, finer than the screen, and
are made again when the view leaves the region or the zoom passes a step. Dots and cut edges then
belong to the paper. Pinned drawing keeps masters fixed to the canvas, as today. Export (#52) is
the same pass, once, at 600 dpi.

### Tint dots on the canvas, as an option
`display.screenAnchor` chooses where the screen sits: on the paper (the default: what a press does) or
on the canvas (the screen stays put while the artwork moves and scales; solids and their edges
still come from the master on the paper). On the canvas the tone (G) is screened in the print pass.
It's a screen-only look: it can't be exported, lpi counts canvas pixels, and the dots never get too
small, so the zoomed-out fade doesn't apply to them.

### Built so it can be undone
Behind a switch, off by default, with today's single pass untouched, in steps that each stand on
their own: (1) the split at screen resolution, output identical to today's (tested pixel for
pixel); (2) the masters on the paper, after measuring memory on the owner's iPhone; (3) tint dots
on the canvas. The single pass goes only once the new path is the default and has held up in the
app.

## Names (rule 11)
- **The masters:** "master" is the riso word for the stencil a press makes from each separation,
  and it now names something that exists, so `masterDensity` keeps its name (ADR-0013 left it
  open). Its meaning grows: how fine the masters are, now also finer than the print.
- **Where the screen sits: `display.screenAnchor: "paper" | "canvas"`** (owner's choice). No riso
  tool has this, since on paper the screen is always in the master: "screen" is the riso word for
  the halftone, and "canvas" rather than "screen" so it can't be read as the display. Considered:
  `display.dots` (line and grain screens have no dots), `display.halftone`.
- The switch during the build is internal, not a public name.

## Consequences
- Solid type prints with clean cut edges at any size, and stops dancing for drawing on the paper.
- Memory: a texture per ink for the region. Spike estimate: about 48 MB for 4 inks on an iPhone 15
  at `normal`, about 110 MB at `full` or on a 2× laptop, times the square of the fineness. To be
  measured before step 2.
- Panning within the region and still pages print without making masters again; the print pass is
  cheaper than today's.
- An app that pins everything and scales its own cards (the first app) moves its board cards to
  `press.view` to get masters on the paper; pinned stays for UI.
- The edge-cut heuristic from `spikes/08-type-look/prints.html` stays a fallback if step 2 doesn't
  fit phones.
