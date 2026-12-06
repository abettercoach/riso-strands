# Spike 11: the type atlas under an app's load

Type is stamped into one 2048² atlas (ADR-0011). In an app, zoomed in, the atlas overflowed, started
over almost every frame and set all type softer (blobby small text). Measured in the app with a
logging proxy (not in the repo):

- Giant words (a 630-unit letter on a card, a pile card's title) needed 1.5–7× the atlas at full
  sharpness, stamped whole at the half-atlas cap.
- The app changes the artwork every frame of any interaction: pinned cards move with the view, room
  objects are rebuilt with their text sized by the zoom. That's legitimate for a pinned layout.
- Any artwork change starts a full atlas over, so it never settled (#79's promise doesn't hold).
- On quiet frames one sharpness for all type dropped (#99), small text included.

## The stress page
`index.html`: 100 cards (every fourth with a giant letter), room objects, other players' cursors,
all moved every frame as an app does, on a scripted camera path. `text-next.js` is a copy of the
library's `text.js` with three changes behind switches, swapped in with an import map:

1. **Big type capped in px per em** (128): set softer on its own, small text never.
2. **Sizes in px-per-em steps**: type at the same px per em shares stamps whatever its font size.
3. **Eviction**: shelves used longest ago are emptied instead of starting the whole atlas over.

Plus "no softening of all type".

## Results (headless Chrome, 1504 × 809 at 2×, 100 cards, 4 players, 630 frames)
| atlas | start-overs | new stamps | frames with gray bars |
|---|---|---|---|
| today | 612 | 12,241 | 610 |
| + cap 128 px/em | 119 | 6,007 | 92 |
| + px/em steps | 92 | 5,197 | 64 |
| + eviction | 20 | 2,052 | 47 |

- Today breaks with 100 cards even on the whole-board view: the giant letters fill the atlas and
  most print as gray bars.
- With all three, what's left is zooming to and from the whole board, where all 100 cards' type
  changes size at once (16 new stamps a frame).
- Room objects placed once and moved with a scale instead of rebuilt with text × zoom: a third of
  the raster time (37 vs 111 ms over the run) and fewer bars (32 vs 47).
- CPU time per frame stayed about 2.5 ms in every run; GPU time isn't measured here.

## Distance fields and scripts
`sdf.js` adapts tiny-sdf 2.3.0's distance transform (BSD-2-Clause, Mapbox; notice kept) to turn a
whole-line stamp into a distance field, edge at 0.5, so the print shader's cut at 50% needs no
change. Type over 64 px per em is stamped at 64 that way and enlarged. `languages.html` prints
twelve scripts four ways next to the browser's own setting.

- **Shaping holds in every variant**: Arabic joins, Devanagari conjuncts, Thai stacking, Hebrew,
  Vietnamese diacritics, CJK, Korean, Cyrillic, Greek. The browser still draws each line whole.
- **Enlarged 5×**: the cap alone (a picture at 64 px/em) rounds inner corners (the gaps in 帰 turn to
  pills); the distance field keeps them close to today's full-size stamp.
- **Not about the atlas, found on the way**: lines break only at spaces, so Japanese and Chinese
  prompts don't wrap (Thai fits by luck); color emoji print as a faint silhouette (the atlas keeps
  one channel).
- **Stress, 100 cards (English)**: steps + eviction + distance fields: 6 start-overs, 1,614 new
  stamps, 34 frames with bars, against 20 / 2,052 / 47 with the 128 px/em picture cap. The cost:
  turning stamps into distance fields on the main thread, 573 ms over the run, 95th-percentile
  frame 9.6 ms (vs 4.0). It could run in a worker.
- The mixed-scripts board has only three different giant letters, so it's lighter than English.

### Made once, on deck load
A distance-field stamp doesn't depend on the zoom (64 px per em for any type bigger than that), so
each line needs one, ever. `prepare(textObject)` makes them on deck load (the page does it in chunks
of 20) and keeps them in memory; an evicted stamp is copied back, not converted again. Distance-field
stamps are also never cropped to the screen (the scale cap keeps them within the atlas): cropping
had made a new key, and a new conversion, for long lines every frame.

| 100 cards, English | start-overs | frames with bars | 95th-pct frame | made on load | converted while running |
|---|---|---|---|---|---|
| today | 612 | 610 | 4.3 ms | | |
| picture cap + steps + eviction | 20 | 47 | 3.9 ms | | |
| distance fields, made when needed | 6 | 40 | 5.8 ms | | 57 |
| distance fields, made on deck load | 6 | 40 | 3.4 ms | 177 ms (126 stamps) | 0 |

### B: all type as distance fields
`shader-next.js` (the artwork shader, swapped in like `text.js`) works coverage out from the distance
(across one device px) for type under `hardEm` device px per em and cuts bigger type hard. The
distance changes by 4 / (device px per em) per device px at every level (spread = level / 8), so its
rate gives the type's size on screen. `small.html` compares small type with the browser's drawing.

- One level (64 px/em): small type keeps its serifs and hairlines better than today's hard-cut
  stamps; at 9 px it's antialiased, close to the browser.
- A second level (24 px/em, used under 38 device px/em) is weaker on small marks: a Vietnamese grave
  on ê starts to read as an acute at 13 px, which changes the word. One level keeps it.
- Stress (100 cards, English): one level can't hold the whole board at 64 px/em (83 start-overs,
  84 frames with bars, all at whole-board zoom); two levels: 2 start-overs, 3 frames with bars, 337
  new stamps, 252 stamps made on load in 202 ms. So the small level is needed for room, and its
  fidelity is the open question (a 32 px/em level, or only for type under `hardEm`).

### Why the browser reads cleaner: the screen, and a stencil
With the screen off, today's stamps and distance fields both look close to the browser: the type's
antialiased edge pixels are grays, and the print screens them like any tint (ink or paper per pixel
against the dot pattern), so small type comes out ragged. (Earlier comparisons were also hurt by the
pages asking for fonts before Google's stylesheet arrived; fixed.)

`small.html` tries a stencil setting (owner's names: `cut`, `screened`): the artwork writes the
drum's blue as "cut" for type and hairlines; the print screens the tint under cut type (the drum's
value over its coverage) and takes the edge from the coverage instead of the screen's dither.

- Solid small type, cut: as clean as with the screen off, with either atlas: the stencil, not the
  distance field, is what fixes small type.
- Tinted type (60%): still broken up at 18 px, cut or not: the default screen's dots are coarse
  next to the strokes. Open.
- In the spike the print reads pinned drawing from green alone (it was green minus blue); the
  library would need its own place for the mark.

### The second level, with type cut
Re-checked with type cut: a 24 px/em second level still turns Vietnamese ề into é at 13 px; a 32
px/em level keeps it at 13 px. At 9 px both small levels blur stacked tone marks; one level (64)
keeps them. Stress (100 cards, English): 64 + 32 fits the board too, 1 start-over, 2 frames with
bars, 248 new stamps, 252 stamps made on load in 225 ms.

### Hundreds of cards
`index.html` now takes 300 and 1,000 cards (the path and room scale with the board) and a "every
card different" text option. Variants: big type as distance fields on load (A), two levels on load
(64 + 32), and a level chain (16/32/64: 16 and 32 on load, 64 when close within 4 ms a frame, kept
stamps under 32 MB).

| start-overs / frames with bars | 100 | 300 | 1,000 | 300 unique | 1,000 unique |
|---|---|---|---|---|---|
| today | 612 / 610 | 567 / 551 | 442 / 434 | | |
| A | 6 / 40 | 6 / 42 | 8 / 46 | 28 / 91 | 22 / 102 |
| two levels | 1 / 2 | 2 / 1 | 0 / 6 | 137 / 137 | 105 / 118 |
| chain | 5 / 8 | 13 / 12 | 11 / 19 | 173 / 214 | 90 / 200 |

- With a shared deck (the same values on many cards), two levels hold at every size: identical text
  shares stamps (282 stamps for 1,000 cards).
- With every card different, nothing holds while zooming to and from the whole board: card prompts
  at 6–20 device px per em are stamped at 32 px per em, 2–5× too fine each way, and hundreds are on
  screen. Making everything on load takes 3.6 s (300) to 12 s (1,000) and 139–463 MB (1 byte/px).
- The chain kept memory at its cap but spent its time converting and standing in.
- At 1,000 cards every variant, today's too, takes about 6 ms a frame on the CPU: moving and
  rebuilding 1,000 pinned placements, not the atlas.

What would bound it by the screen instead of the card count: levels chosen to the size on screen
(ratio about 1, down to 8 px per em), type too small to read set as bars sooner, a larger or paged
atlas, and stamps made when first seen within a budget rather than all on load.

### C: bars by rule only, levels to size, stand-ins
The owner's rule: gray bars only where type is too small on screen (a size anyone can learn), never
because of the atlas or timing. Variant C: bars under 8 device px per em; levels 8/16/32/64 chosen
to the size on screen; 8 and 16 made for every card on load, 32 and 64 when needed (4 ms a frame);
until then the nearest level already made stands in, enlarged or shrunk; kept stamps under 64 MB.

| C | start-overs | frames with fallback bars | 95th-pct frame | today, same board |
|---|---|---|---|---|
| 100 shared | 3 | 0 | 8.2 ms | 612 / 610 / 5.2 ms |
| 1,000 shared | 3 | 1 | 10.0 ms | 442 / 434 / 9.2 ms |
| 300 unique | 82 | 67 | 12.6 ms | |
| 1,000 unique | 58 | 42 | 15.8 ms | 460 / 458 / 9.6 ms |

With a shared deck it meets the goal at every size. With every card different it's far more
readable than today but slower at the worst frames: when a zoom step changes the level for hundreds
of cards at once, all their kept stamps are copied back in one frame (copies aren't limited per
frame), and the 2048 atlas still fills. Next, if needed: a per-frame limit on copies too (the old
level stays until the new one is in), and a 4096 atlas.

### The slow frames, measured
1,000 unique cards, the slowest 5% of frames (CPU, draw + print):

| | total | converting | copying kept stamps |
|---|---|---|---|
| today | 11.7 ms | | (start-overs: 136 stamps set again) |
| D (copies limited to 2 ms) | 17.5 ms | 8.4 ms | 0.4 ms |
| E (conversions limited by expected cost) | 15.5 ms | 6.8 ms | 0.4 ms |

Copies weren't the cause; conversions are. A single stamp of long text at 64 px per em (a card's
two-line prompt, zoomed in: about 1,600 × 250 px) takes 7–10 ms to turn into a distance field on the
main thread, and no per-frame limit can split one. The distance transform is plain arithmetic on the
pixels: drawing the line stays on the main thread (fast), the transform can run in a worker while a
level already made stands in.

### F: conversions in a worker
`sdf-worker.js`: the main thread draws a stamp's coverage (fast, it has the page's fonts) and posts
the pixels; the worker runs the distance transform and sends the field back to be kept; the
nearest level already made stands in meanwhile.

| | avg | 95th pct | slowest 5% | fallback-bar frames |
|---|---|---|---|---|
| today, 1,000 unique | 6.2 ms | 10.1 ms | 12.1 ms | 458 |
| C, 1,000 unique | 8.2 ms | 15.5 ms | 17.4 ms | 42 |
| **F, 1,000 unique** | **6.4 ms** | **9.9 ms** | **12.2 ms** | 53 |
| F, 1,000 shared | 5.6 ms | 9.1 ms | 9.6 ms | 0 |
| F, 100 shared | 1.9 ms | 3.6 ms | 4.3 ms | 1 |

Frame times now match today's at 1,000 unique cards (1.2 s of conversions moved off the main
thread). The fallback bars left there come with start-overs (56) while zooming to and from the
whole board: the 2048 atlas fills. A 4096 atlas is the next thing to try for that case.

The remaining bars are small type at whole-board zoom (still a picture per px/em step), not the
distance fields: distance fields for all type would remove them, if small type looks right.

Not decided: any library change goes through an ADR.

Note: `small.html`'s stencil patch targets the print source before #126 removed the masters
preview; run it against a build of `4ae2f37`.
