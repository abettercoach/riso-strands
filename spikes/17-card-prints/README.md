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

## Second part: memory bounded (`tiles.js`)

Same session and page. Separations become tiles of 512 × 512 device px, made only where on screen
(several per library draw), two textures a tile (8 bytes a pixel), keyed by the artwork's content,
kept to a byte budget (least recently used out). Measured step by step (`--modes=tiles:<MB>[:options]`):

| Board | over 33 ms (cold / warm) | 90th (ms) | 99th (ms) | made | most one frame needs |
|---|---|---|---|---|---|
| tiles, 256–1024 MB | 13–16% / 12–13% | 54–90 | 170–220 | 7,000+ tiles, most evicted again | 670 MB |
| + ink amounts as data (fades), 1–2 GB | 8–9% / 7–8% | 22–28 | 170–220 | 4,000 tiles | 670 MB |
| + cards under cards skipped, nearest level | 2.2% / 0% | 8 | 35 / 23 | 2,000 tiles | 159 MB |
| + 6 ms making budget a frame, 384 MB | 2.2% / 0.6% | 11 / 10 | 35 / 31 | 2,700 tiles | 159 MB |
| the same, 192 MB | 2.2% / 0.6% | 14 | 35 / 33 | 3,000 tiles | 159 MB |
| app as it is (fades rebuild artwork), 384 MB | 2.2% / 0.6% | 20 / 18 | 35 / 33 | 3,800 tiles | 157 MB |
| today's press | 8.4% | 22 | 274 | | |

- **What churns.** 1,251 artwork objects, 979 different; of the cards, 325 different, but **37**
  once ink amounts are set aside: fades are ~90% of the cards' churn. Each card is seen at 6 levels
  on average (up to 11) as the view zooms. With ink amounts as a per-placement value in the table
  (as ink sets are), the cache stops chasing fades.
- **What fills memory** is cards: zoomed cards and piles. Skipping tiles under a later card's paper
  (cards are opaque) and levels to the nearest half-octave (not the one above) take one frame's
  need from 670 to 159 MB (cards 108 MB, the app's screen overlays 86 MB).
- **The making budget** (6 ms a frame; past it, the nearest level already made stands in, scaled,
  refined next frames) rarely triggers here (22–255 stand-ins); the 33-ms frames left (2.2% cold)
  are first appearances, which have nothing to stand in.
- **Look.** Frame 107 matches today's card for card. Tiles of type made while its glyphs were
  pending stay rougher (not remade; a real build would remake them when type is ready).
- **The print pass** alone costs 0.2 ms median in today's press on this page, so the stand-in print
  doesn't flatter the board.
- **A bug found on the way:** framebuffer textures sampled from the drums have their top rows at
  v = 0 (`bench.js`'s first part read them the other way and was right only where two flips
  cancelled; tiles exposed it).

### What it showed, both parts
On this session the board does what today's press can't: per-card inks, screens and
misregistration, with 2.2% of frames over 33 ms cold and almost none warm (today 8.4%), and a
memory budget of about 200–400 MB. It needs, beyond the three layers: tiles made where on screen,
skipping what later cards cover, nearest levels, a content-keyed cache with a budget; and from the
app's side, fades as data rather than rebuilt artwork (otherwise the 90th percentile doubles). Not
measured yet: the real print pass with measured colour per ink set (a 32-row table of 2^N primaries),
non-card overlays drawn as today instead of tiled, edges between cards at 1×, and phones (memory).

## Third part: the print pass, and frame times measured on the GPU

**A correction first.** Every frame time above was taken around `gl.finish()`, which in Chromium
returns without waiting for the GPU: they measured the CPU's side only (commands issued, not drawn).
Measured again with a one-pixel read-back after each frame (which does wait), same session and page:

| | median | 90th | 99th | over 33 ms |
|---|---|---|---|---|
| today's press | 19.9 | 37.7 | 63.6 | 15.6% |
| board, fades as data, 384 MB (cold / warm) | 5.3 / 4.6 | 18.2 / 17.5 | 41.7 / 37.6 | 3.9% / 3.4% |
| board, app as it is, 384 MB (cold / warm) | 5.3 / 4.9 | 28.2 / 28.9 | 43.5 / 45 | 7.8% / 6.7% |

The board still takes slow frames from 15.6% to 3–4% (with fades as data; 7–8% without), and the
median from 20 to 5 ms; the board's print here is still the stand-in. The in-page replays of #169
(`timing.mjs`) used `gl.finish()` too: their CPU/GPU split is unreliable; the owner's in-app
recordings (frame intervals) are not affected.

**The print pass per card** (`printbench.js`, `printmeasure.mjs`): two stand-in prints with the
work of today's print with every effect on (wobble, raggedness, streaks, drift, mottle's eight
reads, the sheet's tooth and texture, Yule–Nielsen Neugebauer over 2^5 colours), at 3008 × 1618 on
the M5 Pro, one draw per measurement (an Apple GPU skips repeated opaque full-screen draws), each
then waited for; a bare wait costs 0.28 ms:

| print | ms a frame |
|---|---|
| today's real print (five drums, every effect) | 0.82 |
| stand-in, today's shape: kinds compiled in, colours as uniforms | 1.57 |
| stand-in, per card: kinds chosen per pixel, colours from a table (32 reads) | 2.85 |
| per card, colours from the table only | 2.91 |
| per card, kinds chosen only | 2.60 |

Per card costs about twice the print pass (here +1.3 ms over the stand-in; about +0.5 to +1.3 ms over
today's real print), and neither change costs it alone: what costs is losing the compile-time
specialisation (today's shader is unrolled with each slot's screen known). Options if it matters on
phones: variants compiled for the screen sets in use; colours from the table only where rows
differ.

**On a phone** (`phonebench.html`, published as a private page, results saved for reading back;
iPhone, iOS 18.7, in the Claude app, 1179 × 2556): today's shape 6.08 ms; per-card inks from a
uniform array of the ink sets on screen 6.83 (+12%); per-card screens chosen per pixel, written out
per slot, 6.67 (+10%); both in one shader 10.5 (+73%; on the Mac +10%); colours from a texture table
11.0; the first try (a loop over slots, colours from a texture) 15.9; the board's composite, 25
cards, 1.53. The first compile took 494 ms, the next run 11 (the driver's cache). The first split in
this README ("neither change costs it alone") was wrong: both variants kept the loop over slots,
which the compiler couldn't write out; written out, each change alone is cheap.
