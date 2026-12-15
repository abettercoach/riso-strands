# ADR-NNNN: Artwork printed as separate runs on one board

- **Status:** Proposed; never accepted, and set aside in part (2026-12-15). Its board (separations
  kept as tiles, exact at rest) was replaced by drawing every frame whole (the drumroll decision,
  `NNNN-drumroll-packages-and-frame.md`); `board` is gone. What it named stands, and is built on that
  line as 0.3.0-fresh.6: `run` with `tint`, `inks`, `screens`, `registration`, `paper` and
  `ownSheet`, and `press.display.texture = "canvas"` (`docs/notes/runs-on-fresh.md`). Kept for where
  those names come from and for the measurements below.
- **Deciders:** Owner
- **Replaces:** the draft "Artwork reuses what's printed while the view moves" (never accepted)
- **Builds on:** ADR-0003 (how a frame works), ADR-0011 (artwork), ADR-0013 (display), ADR-0016–0019
  (type and stamps); ADR-0015's lessons (masters set aside)
- **Evidence:** `spikes/17-card-prints/` (both parts); #169 (an app's recorded sessions, area and
  ablations); the app's own measurements of its placements (2026-12-07)

## Context
Today one press prints everything: every frame that moves, the artwork draws every shape of every
placement into every drum, then prints. On an app's deck that is ~410 Mpx shaded per moving frame;
#170 (ink and marks in one pass) took frames over 33 ms from 7.7% to 2.8%, but the cost still grows
with everything on screen, every frame. And one press means one set of inks and screens for the whole
canvas, while an app with cards wants each card to be its own print: its own inks, screens and
registration, as a card printed on its own run would be.

The app places everything pinned, in screen pixels, moving cards itself (so reuse built on
`press.view` would do nothing for it), fades by rebuilding artwork per step, and will spread a whole
deck at once.

Spike 17 split the engine into three layers and replayed the app's session (44 s) on them:
- **Separations per artwork, cached** (the library's own artwork drawing, one artwork at a time,
  at its size on screen, unturned), **a board** compositing them as quads, **one print pass**
  reading each placement's inks and screens from a table.
- Each card printed in its own inks, screens and misregistration; the frame matched today's card
  for card.
- Frames over 33 ms, timed on the GPU: **3.9% when cards first appear, 3.4% after**, against
  **15.6%** for today's press on the same page; median 5 ms against 20 (board with fades as data and
  a stand-in print; 7–8% with fades rebuilt as artwork).
- Memory, the hard part: naive caching took 9.6 GB (670 MB in one frame). Bounded by tiles made
  only where on screen, skipping what later cards cover, the nearest zoom level, a content-keyed
  cache and a byte budget: 159 MB a frame at most, within a 192–384 MB budget.
- Fades are ~90% of the cards' churn (325 different card artworks, 37 once ink amounts are set
  aside); as data instead of rebuilt artwork they halve the 90th percentile.
- First appearances are what's left of the slow frames: a card's separation costs ~2.6 ms.

## Cost model
P screen pixels, D drums (slots), S shapes on screen, k overdraw (shapes over an average pixel),
L a separation's level, churn the new (content, level) pairs a second.

| | Today, every moving frame | Board, every frame | Board, when content or level is new |
|---|---|---|---|
| CPU | scene O(S), batching O(S) | O(C) quads and lookups | scene of one artwork |
| GPU | ink + marks O(D·k·P); print O(P·2^D·D) | composite O(k_vis·P), k_vis ≈ 1–2 after skipping covered cards; print O(P·2^D·D) | O(D·k_card·area·L²) per card |
| Memory | D drums × P | tiles on screen ≈ 1.4 (level rounding) × P × 8 bytes × layers | budgeted cache |

The choice rests on the first two columns: shape work per frame goes from O(D·k·P) to none, with k
≈ 17 on the app's deck (~410 Mpx a frame, #169). What's left depends on the workload (churn, from the
app's traces: fades are ~90% of card churn) and on constants (the print's per-pixel work), which are
what the measurements below are for.

## Decision (proposed)
1. **Three layers.**
   - *Separations:* each placed artwork is drawn (by today's artwork renderer, into the drums as
     scratch) into tiles of 512 × 512 device px at a level near its size on screen (nearest
     half-octave), and kept. Two textures a tile: up to four slots in one, a fifth slot, the cut
     mark and coverage in the other (six-ink sets need a third). Type, glyph stamps, patterns,
     gradients, knockouts and traps are unchanged: they happen inside a separation.
   - *The board:* every frame, each placement's visible tiles as quads, turned and scaled, each slot
     shifted by that placement's registration, covering what's under them by their coverage; plus
     a row number naming the placement's print settings.
   - *The print:* one full-screen pass, as today's (screens, paper, texture, effects, pinned look),
     reading per pixel the row's inks, screens and amounts.
2. **A placement can be printed as its own run** (owner, 2026-12-08: the name; riso printers speak of
   a print run, and a card printed separately is one): `art.place(artwork, { run })`, `placed.move({
   run })`, with `run.inks` (an ink set, up to the press's slot count), `run.screens` (kind, ruling,
   angle per slot), `run.registration` (each slot's shift and turn, as a drum's offset and rotation)
   and `run.tint`, 0–1, every ink amount multiplied (a fade: on a riso, less ink, never opacity;
   owner, 2026-12-08: fades as data, so apps stop rebuilding artwork per step). Unnamed fields take
   the press's. All are data: changing them makes no new separation. Inks (owner, 2026-12-08, revised: p5.strands
   has no uniform arrays, and colours from a texture cost +80% on a phone): **a print pass per ink
   set on screen**, the same shader with that set's overprint colours (the measured model, per set,
   made on the CPU when a set first appears), clipped to its placements' boxes and keeping only the
   pixels whose owner (the top card covering at least half the pixel, marked by the board) prints in
   that set. The shader doesn't grow; the cost grows with the sets on screen, not the cards (a pass's
   overhead, and pixels shaded twice where boxes overlap or under the press's own pass: to measure on
   a phone, and to cut with a depth test if it matters). Screens: the same rule, one pass per
   (inks, screens) set in use (screen kinds compiled in, as today; variants compile once per
   device, the driver keeps them, ahead of need, with a stand-in until ready). Registration: per pass
   as uniforms when grouped by it, or per pixel from the owner's row.
3. **Separations are kept within a budget.** Only tiles on screen are made; tiles under a later
   placement's paper are skipped (cards are opaque); a cache keyed by content (not by object) keeps
   them, least recently used out, to a byte budget (`display` option; default to be set by measuring
   phones). Changing a placement's position, scale within a level, turn, inks, screens,
   registration or amount makes nothing new.
4. **Separations are made ahead and within a frame budget.** Placing artwork queues its separations
   at the size it's placed, made in idle frames a few milliseconds at a time; past a frame's
   budget, the nearest level already made stands in, scaled, and is refined in later frames. An app
   can hint at a size to come (a deck about to spread); `art.ready()` also waits for separations.
5. **Exact at rest, resampled in motion.** A placement at rest is shown from a separation made at
   its exact scale and angle, its position snapped to whole device pixels (at most half a pixel), so
   type and edges are as sharp as today's, which draws everything at its final place. While a
   placement moves, turns or zooms, the nearest separation already made is resampled (about half a
   pixel softer, hidden by the motion) and the exact one is made when it settles, within the frame
   budget. (In the app's session, a card's tilt changes on 6.3% of its placements, ~8 angles per
   card: separations per angle would cost memory and remaking for no visible gain.)
6. **The look, as settings:** the paper's texture anchored to the board (one sheet under everything,
   as now) or to each run's own sheet; screens anchored to the screen (the pinned look) or to each
   run's sheet. The app: paper on the board (owner, 2026-12-08).
7. **Sketches drawing straight into drums keep today's single press.** The board is the artwork
   package's path; `drum.draw`, swatches and `drum.framebuffer` work as now.

## Open, to settle before acceptance
- **The real print pass** per card, measured on stand-ins (today's print's work, every effect)
  at full screen on an iPhone (1179 × 2556) and the M5 Pro, ms a frame:

  | | iPhone | Mac |
  |---|---|---|
  | today's shape | 6.08 | 1.55 |
  | per-card inks (uniform sets) | 6.83 (+12%) | 1.58 |
  | per-card screens chosen per pixel | 6.67 (+10%) | 1.70 |
  | both in one shader | 10.5 (+73%) | 1.70 |
  | inks from a texture table | 11.0 | 2.40 |
  | board composite, 25 cards | 1.53 | 0.68 |

  Each alone is cheap; together, on the phone, the shader likely needs more registers than run
  well (not verified). Hence decision 2: inks in the one shader, screens as variants. To confirm in
  the real shader with variants, and with six slots (texture units). First compile on the phone
  took 494 ms, then 11 ms (the driver's cache).
- **Screen overlays**, settled by the trace: 4–5 a frame, their shapes' boxes 1.4 screens (median;
  2.4 at the 90th), new content in 36% of frames (654 in 44 s: labels rebuilt, screen parts rebuilt
  per zoom, fades). Tiled, a change costs O(D·1.4·P), about 1/12 of today's frame; drawn every frame
  it costs that always. They're tiled like cards; their churn is the app's to remove (labels moved,
  screen parts built once, fades as amounts), which the app has offered.
- **Edges where cards meet**, settled on paper: ink blends by coverage (slot = c·card + (1−c)·under,
  exact for coverage), with premultiplied blending, coverage in both tile textures (slots 0–2 +
  coverage; slots 3–4, cut, coverage: still 8 bytes a pixel); the row (ink set) can't blend, so it
  is the top card's where c ≥ 0.5, in a separate cut pass. A pixel straddling two cards reads both
  inks through one ink set: a sub-pixel colour error. Misregistered ink is clipped at the card's
  edge by its coverage, as ink can't leave the paper. To check by eye at 1× and 2× in the build.
- **Turned cards:** answered by decision 5 (exact at rest). To check by eye: small type on a
  turned card at 1× at rest (should match today) and while dragging (softer by about half a pixel).
- **Phones:** memory budget and tile size; the print pass and the board's compositing on a real
  phone (a bench page, results saved for reading back).
- **Overprint across cards:** the top card covers (cards are paper); real overprints between
  placements with different ink sets are left out.
- **Names** (owner, 2026-12-08): `run` with `inks`, `screens` (`kind`, `lpi`, `angle`),
  `registration` (`offset`, `rotation`) and `paper`, as the press's own; `tint`; `ownSheet` (a card
  printed separately is printed on its own sheet, its screen burned into that sheet's master);
  `display.texture: "sheet" | "canvas"` ("canvas" as pinned drawing says, ADR-0009; not "screen",
  which means the halftone); `board` for the option that turns the board on; `art.addFonts([...])`
  for faces added to a running artwork (#180).

## Consequences
- Moving, zooming within a level, dragging, fading and restyling cards cost the print pass and a
  few quads, whatever the cards hold. The cost moves to making separations (first appearance,
  edits, zoom levels), which is budgeted and prepared ahead.
- Per-card inks and screens become possible: colour and screens are data, not shader builds.
- Memory becomes a managed resource with a budget, a new failure mode on small devices.
- A large change to the artwork package's renderer and the print shader; the artwork format and the
  sketch API stay.
- From the app: fades as an amount on the placement, not rebuilt artwork; equal artworks may stay
  new objects (the cache keys by content).
