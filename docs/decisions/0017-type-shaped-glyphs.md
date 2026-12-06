# ADR-0017: Type stamped as shaped glyphs

- **Status:** Accepted, 2026-12-06
- **Deciders:** Owner
- **Evidence:** `spikes/12-atlas-packing/`, `spikes/13-coverage-map/`, `spikes/14-glyph-stamps/`
  (each README has its method, numbers and sources)

## Context
ADR-0016 stamps type a line at a time: each line is drawn whole by the browser, turned into a
distance field and kept in one 2048² atlas. In an app, the atlas ran out with stamps in use taking
a quarter of it: a pop-up printed as gray bars, the end card went soft. Three spikes found why and
what works:

- **Line stamps grow with the text on screen, and carry its empty space.** Every title and
  paragraph is its own stamp, sized to its line box (line height, margins, word gaps), so stamps
  come in every size and a single giant capital takes four 512-px tiles. Replayed on traces from the
  app, the shelf packer failed 142 stamps in a 127-frame session whose busiest frame wanted 71% of
  the atlas (spike 12).
- **Knowing what's hidden doesn't help line stamps.** A coverage map of later cards' paper finds
  that a third to a half of what's stamped doesn't show, but a line that peeks out is stamped whole,
  and a stamp is shared by every card with that text: the atlas need barely moved (spike 13).
- **Glyph stamps do.** Shaped with HarfBuzz and stamped once per font, glyph and level, the busiest
  frame needs 7% of the atlas on the app's landing (today 77–83%), 13% with 300 or 1,000 cards in
  piles (today 41% and 59–62%), with no glyph missing and comparable drawing time. Every script
  spike 11 tested shapes as the browser does; giant letters keep straighter edges (spike 14).

## Decision
1. **Type is stamped as shaped glyphs.** A line is split into runs by bidi level (the Unicode
   bidirectional algorithm, [bidi-js](https://github.com/lojjic/bidi-js), MIT) and script, and each
   run shaped by [HarfBuzz](https://github.com/harfbuzz/harfbuzzjs) (harfbuzzjs, MIT): ligatures,
   joined forms, conjuncts, kerning and marks as the font has them. A stamp is a glyph's outline as
   a distance field, keyed by font, glyph and level, shared by every text; the levels, the cut, the
   stand-ins and the fields made ahead stay as ADR-0016 set them. Line breaking measures with the
   shaped advances, so breaks and glyphs agree.
2. **Words that don't show aren't set.** Each word is tested against the canvas and a coverage map
   of the paper of later placements (spike 13: per cell, the topmost placement whose paper covers
   all of it). It replaces the test of #146 (one later rect covering all four corners). It saves
   drawing, not atlas room: hidden words use the same glyphs as visible ones.
3. **Fonts come as bytes.** The library fetches each font the app supplies (`fonts: [{ url }]`, as
   now) once and gives the bytes to the browser and to HarfBuzz. WOFF2 files are decompressed first
   (HarfBuzz reads TrueType and OpenType only).
4. **Line stamps stay for what glyphs can't do yet:** type in a font the app didn't supply (no
   bytes: a font the page loads itself, a system font; see 8), outlined type, and emoji and color
   glyphs.
5. **The packer stays** (shelves, ADR-0016) until measuring shows a need; spike 12's comparison
   (merging shelves in four columns of 512, everything above 512 in tiles) is the next step if so.

6. **Small type keeps the exact outline, with a setting to thicken it** (owner, 2026-12-06). Glyphs
   are drawn from the font's outline; line stamps came from the browser's text drawing, which
   thickens small type a little. The setting moves the type's edge outward, as ink spreads on
   paper; riso printers call it ink spread (dot gain, for a screen's dots). Its name and unit are
   settled with the PR that adds it.
7. **WOFF2 is decompressed with `wawoff2`** (owner, 2026-12-06): Google's reference decoder
   compiled to WebAssembly, MIT, about 133 KB gzipped, loaded only when a WOFF2 font is given.
8. **Type in a font the app didn't supply keeps line stamps, with a warning** (owner, 2026-12-06)
   that names the font and suggests passing it in `fonts`.

## Consequences
- Bundle: about 200 KB gzipped for HarfBuzz and 12 KB for bidi-js, loaded with the artwork package;
  133 KB more for `wawoff2`, only when a WOFF2 font is given.
- Deck load makes fields per glyph instead of per line: far fewer for a deck in one font; not yet
  measured.
- A family Google Fonts splits by character range is several files with their own glyph IDs: runs
  are split per file.
- Apple-only system fonts (AAT layout, no OpenType tables) don't shape in this build of HarfBuzz;
  they're system fonts, so they keep line stamps under 4.
- `docs/architecture.md` (type) and the artwork schema's decision 6 (lines break by measuring the
  supplied font) are updated with the implementation.

## Retrospective
This is the second decision about the type atlas in a week, and it changes what ADR-0016 left
standing: the unit of a stamp.

**How ADR-0016 missed it.**
- **The unit was inherited, never questioned.** ADR-0011 took the prototype's text atlas: type drawn
  by the browser's 2D canvas, a line at a time, partly to avoid a WOFF2 decoder and the text library
  planned in #12. ADR-0016 changed how a stamp is made (a distance field), keyed and kept, but kept
  the line as the stamp. Every later problem (giant words, tiles, packing, hidden text) was a cost
  of that unit.
- **Shaping was read as a reason to keep lines.** "The browser draws each line whole, so shaping
  stays right in every script" is only true without a shaper. Nobody asked whether a dependency was
  acceptable; the owner was fine with one all along.
- **The spike measured its own scene, with the wrong measure.** Spike 11 counted frame time,
  start-overs and bars on a grid of cards, with levels capped at 64: the cap hid what big type
  costs, the grid hid piles and pop-ups, and nothing measured how full the atlas was against how
  often it failed.
- **Then the old pattern came back.** Five patches in two days (#142–#146: levels, keys, level
  rule, tiles, covers), each fixing what it aimed at and moving the failure. ADR-0016's own lesson
  (question the approach at the third patch) wasn't applied.
- **The research came last.** GPU text renderers stamp glyphs, shaped by HarfBuzz (troika, msdf
  atlases, MapLibre, Firefox's glyph cache); half a day of reading would have shown it before
  either ADR. As with distance fields, the owner asked the question ("atlas per glyph?") before the
  agent made the case.

**What it would have taken to get here from the first type issue (#79).**
1. **Name the inherited decisions and ask whether they still hold.** The unit of a stamp and the
   no-dependency constraint came from the prototype and ADR-0011; asking the owner "is a shaping
   library acceptable?" would have opened the glyph path on day one.
2. **Research how others solve it before patching.** One pass through how GPU text renderers keep
   their atlases (glyph atlases, distance fields, a shaper, eviction) would have put both ADRs'
   answers on the table together.
3. **Measure on the app's own traffic, with the right measure.** A recorder in the app from the
   first report, replayed through the alternatives, with atlas need per frame against capacity and
   the failures it causes. Spikes 12–14 did this in about a day; it would have settled distance
   fields, glyph stamps and packing at once.
4. **Compare the fundamental alternatives side by side, cheaply.** Line stamps against glyph
   stamps, bitmaps against distance fields, on the same traces and the same scripts page, before
   building either.
5. **Stop at the third patch, mechanically.** Six patches before ADR-0016 and five after it were
   the signal both times.

With those, the first type issue could have led to one ADR (distance fields of shaped glyphs, cut
by the stencil) in a few days, instead of the patches, the masters set aside (ADR-0014/0015), two
spikes on lines and two ADRs. The working agreement now asks for 2–4 on core algorithms
(research, bench on recorded traffic, compare, then build); 1 and 5 belong with it.
