# ADR-0015: Where the screen's dots and the ink's texture sit

- **Status:** Proposed
- **Deciders:** Owner
- **Amends:** ADR-0014 (`display.screenAnchor`)

## Context
With the masters on the paper (ADR-0014), the cut (type, solid edges, the ragged edge) belongs to
the artwork, and everything else in a print is chosen every frame in the print pass. ADR-0014 gave
one choice there: `display.screenAnchor: "canvas"` keeps tint dots fixed on the canvas, at the
ruling's own size.

Trying it in an app showed the choices people want are finer than that:
- the dots fixed on the screen while the artwork pans and is dragged, but **growing and shrinking
  with the zoom** as printed dots would;
- the **ink's texture** (pinholes, mottle, streaks, drift) fixed on the screen too, at a fixed size,
  as pinned drawing has it;
- the paper's grain staying with the paper.

Today none of that is reachable except through pinned drawing, which gives up the cut on the paper.

## Decision
Three display settings, each read in the print pass, so none of them makes masters again or costs
anything per frame. All default to the paper, which is what a press does.

| Setting | Values | What it does |
|---|---|---|
| `display.screenAnchor` | `"paper"` (default), `"canvas"` | Where tint dots sit: on the paper, or fixed on the canvas while the artwork pans, moves and scales (ADR-0014). |
| `display.screenSize` | `"paper"` (default), `"canvas"` | With the dots on the canvas: their size follows the paper (the zoom), or stays the ruling's own size on the canvas (ADR-0014's "canvas"). Zoomed out, dots that follow the zoom fade to tone as on the paper. |
| `display.inkTextureAnchor` | `"paper"` (default), `"canvas"` | Where the ink's texture sits: pinholes, mottle, streaks, drift. On the canvas it stays put at its own size, as pinned drawing's does. |

Unchanged: the cut, including the ragged edge, stays on the artwork (it's in the master); the
paper's grain (tooth, paper texture) stays with the paper.

All `"canvas"` values are a screen-only look: an export prints the paper (#52), and on the canvas
the ruling counts canvas pixels, not inches of paper. Riso has no word for these, since on a press
the screen and the ink's texture are always on the paper; the names say where things sit.

An app's look is the app's choice. For example, dots fixed on the screen and sized by the zoom, and
the ink's texture fixed on the screen: `screenAnchor: "canvas"`, `screenSize: "paper"`,
`inkTextureAnchor: "canvas"`.

## Names (owner decides; rule 11)
- `screenSize`, considered against `screenZoom` (reads as a number) and folding a third value into
  `screenAnchor` (`"canvas-zoomed"`: two questions in one setting).
- `inkTextureAnchor`, considered against `textureAnchor` (could be read as covering
  `paperTexture`, which stays on the paper) and `inkAnchor` (could be read as moving the ink).

## Consequences
- ADR-0014's `"canvas"` (dots at a fixed size) becomes `screenAnchor: "canvas"` with
  `screenSize: "canvas"`; the default for `screenSize` is the paper, so a page that set only
  `screenAnchor: "canvas"` sees its dots follow the zoom. Only the preview used it.
- Pinned drawing keeps today's behavior: everything on the canvas.
