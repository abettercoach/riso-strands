# Spike 12: packing the type atlas

In an app, the type atlas printed a pop-up's text as gray bars with the atlas half empty: stamps in
use took 1.1 of its 4.2 Mpx, yet a 512-px tile found no room. The packer (full-width
shelves, freed a whole shelf at a time and reused at its old height) had cut the atlas into many
short shelves; nothing could make a shelf tall enough. This spike looks at how renderers pack their
glyph atlases, replays traces of real stamp traffic through the candidates and measures them.

## What renderers do
- **Firefox (WebRender)** packs glyphs and images with the shelf allocator of
  [étagère](https://nical.github.io/posts/etagere.html), configured with two columns per 2048²
  texture. Items are freed one by one; freed space merges with its neighbours, and an empty shelf
  is removed and its height merged back, wherever it is. Anything taller than 512 px never enters
  the shared atlas ([texture_cache.rs](https://docs.rs/crate/webrender/latest/source/src/texture_cache.rs):
  `TEXTURE_REGION_DIMENSIONS = 512`). Glyphs and images use separate atlases so very different sizes
  don't fragment each other. Eviction is least recently used, never anything used in the previous
  frame.
- The same author's guillotine allocator ([guillotière](https://docs.rs/guillotiere)) packs best of
  what he tried but is slower with thousands of items and fragments in some recorded workloads;
  Firefox keeps it for atlases that live one frame.
- [Jylänki's survey](https://github.com/juj/RectangleBinPack) compares shelf, skyline, guillotine
  and MaxRects packing for static sets; it doesn't cover freeing.

## The bench
- `record-board.mjs <cards> <out.json>`: records a trace from the current library on a board of
  cards in piles (a title, a line of small type, every fourth a giant letter) under a camera that
  zooms from the whole board into piles, pans, into a giant letter and out.
- The app's traces were recorded through a test proxy (not in the repo) with the same hooks: every
  stamp the type wanted in the atlas each frame (hits, stamps tried, stand-ins).
- `bench.mjs <trace.json …>` replays each trace through each packer (`packers.mjs`). A stamp not
  in the atlas is placed; to make room, packers that free one stamp at a time evict the one used
  longest ago (never one used this frame), or (“evict to fit”) the fewest pixels whose removal
  opens a hole of the right shape. **Fails** counts stamps that found no room (they print softer
  or as bars); **adds** counts stamps put in (each a copy into the atlas).
- Each trace is replayed as recorded, with tiles sized exactly 512, and with everything above
  512 px cut into tiles (Firefox's limit).

## Results
Traces: the owner's session in the app (landing, pop-ups, board; 127 frames; its busiest frame
wants 71% of the atlas), a zoom over the app's board (514 frames; two frames want more than the
whole atlas), boards of 300 and 1,000 cards (316 frames each; 36% and 60% at most).

Failed stamps (frames with a failure):

| | owner's session | app board zoom | 300 cards | 1,000 cards |
|---|---|---|---|---|
| shelves today | 142 (58) | 674 (210) | 9 (8) | 8 (7) |
| shelves merging, 2 columns | 8 (6) | 164 (53) | 0 | 1 (1) |
| guillotine merging | 65 (51) | 224 (70) | 0 | 0 |
| **tiled above 512, shelves merging, 4 columns** | **0** | **14 (8)** | **0** | **0** |
| tiled above 512, pages of 512 | 8 (6) | 15 (4) | 0 | 0 |
| tiled above 512, 2 columns, evict to fit | 2 (2) | 65 (21) | 0 | 0 |

- Cutting everything above 512 into tiles is what makes columns work: as recorded, stamps up to
  1,024 wide don't fit a 512 column (490 fails with 4 columns).
- Evicting to fit adds fewer stamps but fails more; with 4 columns, evicting the oldest does as
  well and is simpler.
- Every packer here costs under 0.03 ms a frame on average, 1.5 ms at worst (evict to fit), far
  below drawing a stamp.

## What it showed
Shelves of four 512-px columns that free and merge space stamp by stamp, with everything above
512 px cut into tiles of 512 and the least recently used stamp evicted first (never one in use this
frame), failed no stamp on the owner's session and on both boards, and 14 on the app zoom, where
two frames want more than the whole atlas. Today's packer failed 142 on the owner's session.
