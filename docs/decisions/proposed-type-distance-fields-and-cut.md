# ADR: Type as distance fields, cut by the stencil

- **Status:** Proposed (number assigned at merge)
- **Deciders:** Owner
- **Evidence:** `spikes/11-type-atlas/README.md` (stress page, scripts, small type, the slow frames),
  `spikes/10-line-photo/`, `docs/notes/known-gaps.md`

## Context
The artwork's type atlas (ADR-0011) stamped each line as a picture at its size on screen. In an app
it failed in three ways, measured in spike 11:
- **Blobby type.** Zoomed in, giant words don't fit; the atlas then set all type softer at once,
  small text included.
- **Flicker and wasted work.** An app changes its artwork every frame of an interaction (pinned
  cards follow the view); any change started a full atlas over, so all type was set again nearly
  every frame. With 100 cards: 612 start-overs and 610 frames with gray bars on a 630-frame path.
- **Ragged small type.** A glyph's antialiased edge is gray, and the print screened it like any
  tint. With the screen off, small type reads like the browser's; the stamps weren't the problem.

Six patches in a day (#79–#106) treated symptoms of the first two.

## Decision
**1. Type is stamped as distance fields, keyed by text, not by zoom.** Each line is drawn whole by
the browser (shaping, joining, kerning in every script stay the browser's), then turned into a
signed distance field (the distance transform adapted from tiny-sdf, BSD-2-Clause, credited).
Stamps come in levels of 8, 16, 32 and 64 px per em; each is printed from the level matched to its
size on screen and enlarges cleanly above 64. The artwork shader works coverage out from the
distance, so shapes and type share one idea: an edge is a distance.

**2. The atlas keeps what's on screen.** Shelves used longest ago are emptied when room is needed;
the whole atlas starts over only when fonts change. No global softening, no crop to the screen, no
per-view start-overs.

**3. Gray bars only by rule.** Type under a fixed size on screen (8 device px per em, to be set by
eye) prints as bars; a size anyone can learn. When a stamp isn't ready, the nearest level already
made stands in, enlarged or shrunk; never bars.

**4. Made ahead, off the main thread.** The small levels are made for everything placed, when it's
placed ("on deck load": `place()` the deck, then the existing `await art.ready()`); the large levels
when first needed. The main thread draws a line's coverage (it has the page's fonts); a worker runs
the distance transform. Kept stamps live under a memory cap, least recently used dropped first.

**5. A stencil setting: `stencil: "cut" | "screened"`** on any artwork object. Cut: the tint is
screened, the edge is the object's own antialiased edge. Screened: the edge is screened too.
Default: cut for type and hairlines, screened for everything else (a riso's Duo: line work cut,
tints screened, decided by what the artwork knows instead of guessed from pixels as spike 10 did).

## Results (spike 11, headless Chrome, 1504 × 809 at 2×, 630-frame zoom path)
| | 95th-pct frame | frames with fallback bars |
|---|---|---|
| today, 100 cards | 5.2 ms | 610 |
| this, 100 cards (shared deck) | 3.6 ms | 1 |
| today, 1,000 cards, every card different | 10.1 ms | 458 |
| this, 1,000 cards, every card different | 9.9 ms | 53 |
| this, 1,000 cards (shared deck) | 9.1 ms | 0 |

The 53 frames left with unique text are the 2048 atlas filling while zooming to and from the whole
board; a 4096 atlas is the follow-up for unique-text boards.

## How it fits the architecture
- **Type splits in three** (`text.js`, 555 lines today): layout (unchanged), stamps (levels, keys,
  distance fields, the kept store, the worker) and the atlas (shelves, eviction). The squeeze,
  saturation, per-view start-over, crop and half-atlas-cap code goes: a net deletion.
- **The type key no longer needs the view.** `type.frame()` stops taking the artwork's version and
  view; stamps are keyed by what they show.
- **The drum format becomes an interface.** Cut needs, per drum pixel, the cut object's edge
  coverage next to its tint. Today a drum's red is the ink and green-over-blue the pinned mark (gray
  drawn straight reads unpinned), so blue isn't free (the spike borrowed it and read pinned from
  green alone). See *To decide*.
- **The print gains one rule, not a heuristic:** where a pixel is cut, screen the tint and take the
  edge from the coverage. Spike 10's neighbour sampling isn't needed.
- **The worker ships inside the artwork package** (inlined for the single-file build, ADR-0004).
- **Masters preview code** (`press._masters`, regions, `screenAnchor`, the printer's parts) touches
  the same print code; ADR-0015 left its removal for later. Removing it first makes this smaller.

Suggested order, each a PR that ships on its own: (1) remove the masters preview code; (2) atlas:
keys by text, eviction, bars by rule, no softening (a win with today's picture stamps); (3) distance
fields, levels, shader; (4) worker and deck load; (5) stencil, with the drum format.

## To decide (owner)
- The drum format for cut and pinned: a marks layer beside each drum (drums become pure
  separations, gray drawn straight needs no rule; one more framebuffer and draw pass), or packing
  both marks into green and blue (cheaper, edge blending makes it fiddly).
- `stencil` as the name (the owner chose `cut` and `screened` for the values).
- The bar size (8 device px per em proposed) and whether it's a setting.
- Removing the masters preview code now.

## Consequences
- Type reads cleanly at every size and in every script tested (12); big type keeps its corners.
- Frame time no longer depends on the atlas; it's bounded by the screen, not the card count.
- Memory: kept stamps under a cap (64 MB in the spike; about 7 MB for a 1,000-card shared deck).
- Separate issues found on the way: lines break only at spaces (Japanese and Chinese don't wrap);
  color emoji print as a faint silhouette (one channel).
- Known gap: tinted small type falls apart at screen resolution (`docs/notes/known-gaps.md`).

## Retrospective
We took too long to commit to the two changes that turned out to be the breakthrough: distance
fields and cutting type instead of screening it. Both were on the table early. The owner asked
"what about the SDF?" when the atlas first failed, and the line/photo idea (cut line work, screen
tints) came up before the masters work; neither got a clear case (what it costs, what it fixes, how
we'd know) from the agent, and neither of us probed it until a test made it obvious.

Instead we optimized an approach that was broken at its root: six atlas patches in one day
(softening, sharpening back, caps, crops, budgets), then masters on the paper (ADR-0014, set aside as
too heavy). Each patch fixed what it was aimed at and moved the failure somewhere else.

What changed the course:
- A stress test at the app's scale (100, then 1,000 cards, moved every frame) and a log of what the
  atlas did, instead of reasoning from screenshots.
- Comparing against the browser's own drawing, then turning the screen off: that separated "our
  stamps" from "our print" in one look.
- Measuring the slow frames before fixing them (the first theory, copies, was wrong; conversions
  were the cost).

For next time: when a subsystem needs a third patch, stop and question the approach, and make the
case for the fundamental alternative with a cheap test before the next patch. Check that a test is
fair (the scripts page first compared against fallback fonts).
