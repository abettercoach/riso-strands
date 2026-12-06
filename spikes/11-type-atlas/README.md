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

Not decided: any library change goes through an ADR.
