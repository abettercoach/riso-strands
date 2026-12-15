# ADR-0020: drumroll: three packages, an engine of its own, artwork drawn every frame

- **Status:** Accepted in direction and names, 2026-12-11. The items under "Still open" are decided as
  they come up, each with its evidence
- **Deciders:** Owner
- **Supersedes, once built:**
  - ADR-0004's packaging (the package names, and p5.strands as the engine's shader language);
  - ADR-0011's renderer (instances packed in 8-bit textures, one pass per drum);
  - the runs draft (`NNNN-cards-printed-as-separate-runs.md`): its board, separation cache and print per
    ink set. Its API stays (`run`, `tint`, `ownSheet`, `display.texture`).
- **Evidence:** `docs/notes/fresh-architecture.md` (the audit, the cost model, the plan);
  `tools/bench-app/` (the app's recorded sessions replayed, GPU-timed; baseline 2026-12-10); spikes 03,
  05, 06 and 17

## Context
The owner asked (2026-12-10) for a cleaner architecture at least twice as fast in the app, with every
feature kept:
- the core still usable from p5, including in the p5 editor;
- the artwork side free of p5;
- p5.strands a nice-to-have.

The audit found two root causes of the weight:
- **The artwork is drawn the way a sketch draws:** every shape, into every drum, every frame, through
  p5. That shades about 17 times per pixel, about 410 Mpx per moving frame on the app's deck.
- **Every fix since stacked a cache or a skip on top of that:** stamps, levels, tiles, stand-ins,
  owner marks, stencils.

Much of the remaining complexity exists because the engine runs through p5 and p5.strands: no uniform
arrays, no multiple render targets, and 8-bit packed data.

Baseline, the recorded sessions on the M5 Pro, median / 90th percentile ms, cards appearing for the
first time → seen again:

| Session | beta.5 | runs.13 |
|---|---|---|
| Spike 17's session | 15.4 / 28.7 → 15.5 / 35.3 | 15.0 / 36.4 → 8.8 / 30.1 |
| #169's session | 18.0 / 30.6 → 17.4 / 29.1 | 23.4 / 54.9 → 13.3 / 52.5 |

## Decision
1. **Three packages** (owner, 2026-12-11):

   | Package | What it is | What it holds |
   |---|---|---|
   | **`drumroll`** | The core, no p5 | Inks, papers and the colour model; prepress (knockout and overprint, trap, holdback, tint, cut or screened); the print engine in WebGL2 (plates, print pass, texture fields, export). It is also the host for a plain web page: `drumroll.press(canvas)` |
   | **`drumroll-p5`** | The p5 add-on | p5 as host and as a way to draw: drums filled with p5 calls, swatches, the press API as it is today. Single-file build with the global `riso` for the p5 editor |
   | **`drumroll-layout`** | Placed objects as data (the schema) | Shapes, type, groups, frames, masks, gradients, patterns, runs, hit testing and text layout, each object carrying its prepress settings. Works on either host |

   Prepress is a module of the core, not a package, so p5 swatches and layout objects share one
   meaning and one piece of shader code. It never becomes a separate GPU step: trap and holdback need
   each shape's exact edge.
2. **The engine is raw WebGL2 with GLSL shaders**, specialised at compile time. p5.strands stays an
   optional hook for p5 users (e.g. a custom screen), not the engine's language. In p5 the engine
   shares p5's GL context and restores the state it changes.
3. **The artwork is drawn every frame, exactly, with hidden pixels skipped.** No separation cache.
   - **Pass 1:** card papers write depth and the run's id.
   - **Pass 2:** every shape and glyph is drawn once into all plates, through multiple render
     targets, with the depth test rejecting what's covered.
   - **Pass 3:** one print pass straight to the canvas, with Neugebauer as a lookup table and runs read
     per pixel.
4. **One type path:** glyph quads from an MTSDF atlas, plus exact-size coverage masks for small type and
   for fonts not supplied.
5. **Built beside the current release on the side line `next/fresh`, one step at a time:** each step's
   prediction is written first and checked on the recorded sessions and the iPhone.

## Names, and where they come from
- **drumroll:** a riso master is wrapped round a spinning drum, and a drumroll is a fast, continuous
  beat: a riso that keeps printing. Chosen by the owner, 2026-12-11. It also avoids RISO, a trademark
  of Riso Kagaku, in the product's name. The global stays `riso`, a variable name.
- **layout:** what printers and designers call composing a page. It names objects being placed, not the
  host they run on.
- **p5:** the host it attaches to.
- **`drumroll-canvas` is kept free** for a possible Canvas-2D-style drawing API onto drums.

## Decided along the way
- 2026-12-12, before the artwork passes: the 1-px edge between cards follows the pixel's centre (the
  run of the card whose paper covers it; depth from the paper's interior), and small type (under
  about 12 px per em) is drawn as exact-size coverage masks without ink spread, which is under a
  pixel there. Evidence: the recorded sessions' workload (`tools/bench-app/workload.mjs`).
- 2026-12-15: the public repo is a new one named `drumroll`, and this one stays the private working
  copy (`NNNN-public-repo.md`). The description no longer says "built with p5.strands" (only the
  press's own drums still print through it) and names p5.riso's authors.

## Still open (owner decides as each step reaches it)
- New dependencies: msdfgen as WebAssembly; optionally twgl.js and rbush.
- The look:
  - whether the lookup table's 8-bit filtering passes a ΔE check.

## Consequences
- The cost of a moving frame stops depending on what's hidden, and first appearances stop costing a
  separation.
- There is no pixel cache, so no memory budget, levels, stand-ins or exact-at-rest.
- About half of today's library code goes away. Existing p5 sketches keep their API.
- The engine owns its GL code: more of it to maintain, and no p5 internals to work around.
