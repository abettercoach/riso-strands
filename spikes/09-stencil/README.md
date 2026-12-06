# Spike 09: a stencil made on change, printed every frame (#108)

Today one print pass, every frame, decides per screen pixel whether a drum inks (the master,
made implicitly) and then inks it. This spike explores splitting it: a **stencil** (the master)
made when the artwork or the screen changes, on the paper and finer than the screen, and a
**print** pass every frame that only inks it.

Why: solid type's soft edge is screened like a tint today (dot-shaped bites at the app's 24 lpi),
and dots fixed to the canvas make edges dance when cards move or scale. On a real riso the screen
never touches the edge of solid type, and dots and edges belong to the paper.

## 1. What in the print shader assumes one pass

Read from `packages/riso-strands/src/print/source.js` (order at its line 8). Every step falls on
one side:

| Step | Pass | Note |
|---|---|---|
| Drum read through misregistration | stencil in the drum's own frame; misregistration when printing | Today the screen is computed at the shifted position, which is the same thing: the dots travel with the drum. |
| Wobble, ragged edge (`rag`), dot gain (`spread`) | stencil | The cut edge. |
| Screen | stencil | The master's holes. |
| Zoomed-out fade (`scr`) | print, from a kept tone channel | A display choice. |
| Solid detection (mottle's reach) | stencil, kept as a channel | Needs the drum's neighbourhood. |
| Streaks, drift, mottle, tooth, pinholes | print | Ink film and paper; pinholes re-roll per pull. |
| Neugebauer overprints, paper shading, sRGB | print | |
| Pinned mark | channel, or pinned keeps today's path | |

One RGBA texture per ink can hold it: R stencil, G tone, B solid mask, A pinned mark.

## 2. Memory (estimate; to measure on the owner's iPhone)

RGBA8, one texture per ink, for the view plus a margin.

| Device | Canvas (device px) | Stencil area (view ×2.25, 25% margin each side) | Per ink | 4 inks |
|---|---|---|---|---|
| iPhone 15, `normal` (2×) | 786 × 1704 | 3.0 MP | 12 MB | 48 MB |
| iPhone 15, `full` (3×) | 1179 × 2556 | 6.8 MP | 27 MB | 108 MB |
| Laptop 1200 × 657 CSS, 2× | 2400 × 1314 | 7.1 MP | 28 MB | 114 MB |

Finer than the screen multiplies these by the square of the factor.

**Measured on the owner's iPhone** (iOS 18.7, Safari, 393 × 695 CSS at 3×; `memory.html`, masters
drawn into and kept in use every frame, 2026-12-06):

| Inks | Margin | Fineness | Density | Per ink | Total | Frame rate | Context |
|---|---|---|---|---|---|---|---|
| 4 | 25% each side | 1× | 2 | 9.8 MB | 39 MB | 61 fps | ok |
| 4 | 25% each side | 2× | 2 | 39 MB | 158 MB | 60 fps | ok |
| 4 | 25% each side | 2× | 3 (device) | 89 MB | 354 MB | 59 fps | ok |

- **The limit:** 24 masters at 2× and density 2 (945 MB) held with the context intact; the page
  stops there, so the real limit is higher. Memory isn't what limits step 2 on this phone.
- **The master pass**, at screen resolution with every drum redrawn every frame: 34 fps both ways
  (14.5 ms CPU single pass, 15.3 ms split). The split costs about nothing; drawing the drums is
  what takes the time.
- Not measured: an older phone, or Safari under memory pressure from other tabs.

## 3. The look

`index.html` shows one card four ways, with a scale slider, an animate switch, the stencil's
fineness and the lpi, and a ×3 magnifier per panel:

- **A** · the app today: pinned, scaled by the app. Dots and edges are fixed to the screen; solid
  type's soft edge is screened, and edges dance as the card scales.
- **B** · the library's own zoom (`press.view.zoom`): dots on the paper, cut again every frame.
- **C** · printed once on the paper, 2× finer than the screen, kept and scaled with the card: what a
  stencil on the paper looks like. Clean cut edges; nothing dances.
- **D** · C's solids and edges with A's tints: tint dots fixed to the screen, screened live. Built
  here as two layers (pinned tints only, paper-printed solids only, darker per pixel), one black
  ink.

The owner chose **D** (2026-12-06). `../08-type-look/prints.html` compares today with an edge-cut
heuristic (cut a pixel between full ink and paper instead of screening it) across every screen
and two ink sets; the stencil does the same without guessing, so the heuristic stays a fallback.

## Findings

- Nothing in the print pass forces one pass; one RGBA texture per ink holds what the print needs.
- A stencil on the paper, finer than the screen, gives solid type clean cut edges and stops
  edges dancing, because the ink-or-paper decision belongs to the paper.
- Tint dots fixed to the screen (D) are a screen-only style: on a press the dots are part of the
  master. They already exist for pinned drawing. As an option for sheet drawing they cost lpi its
  meaning on paper, can't be exported, and make multi-ink moiré change with zoom. They never get
  too small, so the zoomed-out fade doesn't apply to them.
- A stencil on the paper needs drawing that lives on the paper. The app pins everything and scales
  cards itself, so it would move board cards to `press.view` (pinned stays for true UI); the
  alternative, a stencil per placement, works with pinned cards but adds a second kind of stencil
  and more memory.

## Recommendation

Split the print into a stencil pass (on change) and a print pass (every frame); keep the stencil
on the paper, finer than the screen, for sheet drawing; offer screen-anchored tints as a named
option, with paper-anchored dots the default. Build it behind an opt-in switch, today's pass
kept, in steps: the split at screen resolution with identical output, then the stencil on the
paper, then the option. Measure memory on the iPhone before the second step. Decision: the stencil ADR.

Not measured yet: memory and rebuild time on the iPhone; overprints of several inks in D.
