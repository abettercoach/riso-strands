# Spike 17: cards as separate prints on one board

**Question.** Could each card in an app have its own inks, screens and misregistration (a card printed
on its own run, the board a collage of prints), and would splitting the engine that way also make
moving frames cheap? Today one press draws every shape of every placement into every drum on every
frame that moves (#169: ~410 Mpx shaded per moving frame on an app's deck).

**How.** Three layers, against today's press, on an app's recorded session (the owner's custom deck,
44 s; 179 frames, every 8th; all placements pinned, as the app places everything), in one page on
the M5 Pro's GPU (Chromium, Metal), frame time with the GPU finished:

1. **Separations, per artwork and size, cached** (`separation` in `bench.js`): the library's own
   artwork drawing makes one artwork's drums at its size on screen (half-octave levels at or above
   it, as type's stamps), unturned, copied into textures: slots 0–3 in one RGBA texture, slot 4 and
   the cut mark in a second, and the artwork's coverage (it drawn again with everything full on
   drum 0, ink or paper) in a third. The marks layer's alpha can't serve as coverage: the drums
   clear to opaque.
2. **The board, every frame**: each placement one quad sampling its separation (turned about the
   root frame's center as `scene.js` does, each slot shifted by that card's own misregistration),
   covering what's under it where its coverage is over half, into screen-size slot textures with
   the card's row in a table.
3. **The print**: one full-screen pass reading the row: each slot's ink colour, screen kind (dot,
   line, square, bayer, grain; chosen per pixel by branching), ruling and angle, and the cut mark.
   Colour is the inks' published colours multiplied, not the library's measured model; no paper
   texture or effects. A stand-in for cost, not look.

Each card gets a row from a few palettes, screens and misregistrations; everything else row 0 (the
press's own inks). `node spikes/17-card-prints/measure.mjs <recording.json> [--every=8]
[--modes=today,board] [--shots=dir]`, with a static server at the repo root on 8040.
`probe.mjs`, `probe2.mjs`, `debug.mjs` and `isolate.mjs` are the checks used to find the bugs below.

## Results

**Look.** The board's frame matches today's (same cards, places, sizes, turns; screenshots compared
at frame 107), each card in its own inks and screens. Separations of type made while fonts were
still pending keep what they had (not remade).

**Frame time** (ms; same page, same frames):

| | median | 90th | 99th | over 33 ms |
|---|---|---|---|---|
| today's press | 4.5 | 21.9 | 312 | 6.7% |
| board, cold (separations made when first needed) | 0.7 | 9.8 | 117 | 3.9% |
| board, warm (all made) | 0.2 | 0.4 | 0.6 | 0 |

- Cold: 329 separations made in 0.86 s in all (~2.6 ms each, two library draws), bunched where
  many new artworks appear at once. The app hands 1,251 artwork objects in 44 s, 979 different in
  content (fades and rebuilt overlays); a cache keyed by content would make fewer.
- Warm: the board itself costs well under a millisecond. Today's print pass (texture, effects,
  measured colour) costs 1–3 ms more than this stand-in, so a real board frame would be about the
  print pass alone.
- Today's numbers here are lower than the in-app replay of #169 (47 ms median): this page runs only
  the artwork and the print, not the app. The comparison is between columns, not with #169.

**Memory**, the limit: 354 separations cached, **9.6 GB** in all (no eviction), and **868 MB**
for the most any one frame used. Three causes:
- Screen-size overlays (the app's 1504 × 809 pinned frames, mostly empty) became screen-size
  separations, 58 MB each.
- Three RGBA textures (12 bytes a pixel) where two would do (8): slots 0–3; slot 4, cut, coverage.
- Zoomed cards: 214 separations were capped at what the drums can draw (a 4× card is 1,614 px
  square, 31 MB); up close a card wants tiles, only the visible ones, as type's do.

## What it showed

- Per-card inks, screens and misregistration work with one press, one shader and one print pass:
  colour and screens are a table, not shader builds.
- Once separations exist, a moving frame is the print pass plus a few quads: the cost of moving
  stops depending on how many shapes the cards hold.
- What it costs is making separations (when a card changes, appears, or crosses a size level) and
  keeping them. Before an ADR, a second spike should bound memory: separations only for artworks
  that are cards (overlays drawn as today, or tight boxes), two textures, tiles above a size,
  eviction to a budget (and its effect on cold frames), a content-keyed cache; and the real print
  pass (texture, effects, measured colour per ink set) in place of the stand-in.
- Bugs found on the way, for whoever builds it: `placed.set()` replaces only the artwork, `move()`
  places it (the #169 replay script reused `set()` with options, so swapped artworks kept their old
  places there); p5 drops a `redraw()` called before `setup` returns; framebuffer textures are
  stored bottom row first.
