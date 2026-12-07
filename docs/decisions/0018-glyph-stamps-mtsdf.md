# ADR-0018: Big glyphs stamped as multi-channel distance fields

- **Status:** Accepted, 2026-12-07
- **Deciders:** Owner
- **Supersedes:** how ADR-0017 makes a glyph's stamp (decision 1, "a glyph's outline as a distance
  field"); the rest of ADR-0017 stands
- **Evidence:** `spikes/15-msdf-glyphs/` (method, numbers, sources); app captures at 0.2–7.6×

## Context
Since ADR-0017, glyphs are checked one by one and outlines are drawn from glyph stamps (#157,
#158), and line-stamp tiles are gone from the app's views. What fills the atlas up close is big
glyphs: each stamped whole at the top level, 512 px per em, about 6% of the atlas. In four app
captures the atlas need was 78, 95, 122 and 38% (1.4, 4.4, 6.6, 7.6×). A plain distance field rounds
corners when enlarged, which is why big type needs big stamps; a better packer or a bigger atlas only
moves the limit.

A multi-channel distance field (MSDF; msdfgen) stores three distances, each to a different set of the
glyph's edges, so their median keeps corners sharp from a small stamp. Spike 15, against the exact
outline:

- **Edges:** an MSDF at 128 px per em is as close as today's stamps at every size from 48 to 2,400
  px per em and closer up close (worst 1.4–2.0 px at 2,400 against 3.6–4.0), from stamps 21–24×
  smaller (about 10K texels against 230K).
- **Moving the edge** (paper gap, overlap, holdback, outline, ink spread): an MSDF alone fails far
  from the edge; an MSDF for the edge plus the exact distance in alpha (MTSDF) has fewer wrong
  pixels than today at every size, its worst pixel a little farther out at 10–19× (4–9 px against
  3–6), the 8-bit limit.
- **Time:** 15–42 ms per glyph at 128 against 5 ms today at 512, once per glyph and font.

## Decision
1. **Big glyphs are stamped as MTSDF.** Glyphs at 128 px per em or more on screen are stamped at 128
   px per em: red, green and blue an MSDF of HarfBuzz's outline (msdfgen-ts, range 6 texels), alpha
   the exact distance to the outline, reaching past the text's largest move (⅛, ¼ or ½ em, as now).
   Smaller glyphs keep today's stamps (cheap, and as close there).
2. **One shader.** Type's edge is the median of red, green and blue; when the edge moves, the cut is
   shifted on alpha. A gray stamp (today's, and line stamps) has all four equal, so it's unchanged.
3. **Made in the worker**, with the distance computed only within reach (a cull per curve), and kept
   like today's fields.
4. **msdfgen-ts** (MIT, a port of msdfgen, MIT) is bundled, pinned exactly at the newest version at
   least 7 days old, and credited in NOTICE.md (with potpack, MIT). HarfBuzz stays the font reader,
   so OpenType CFF, variable fonts and WOFF2 work.
5. **Line stamps don't change** (fonts the app didn't supply, text with a character its font lacks).

## Consequences
- Atlas: big glyphs take about 4–11% of what they do now (an MSDF stamp of about 10K texels, about
  26K with a reach for a gap); the captures' 78–122% should drop to roughly 5–12%. Measured when built.
- Levels for glyph stamps stop at 128; giant type is sharper than now up close.
- Making a big glyph's stamp costs 15–42 ms (less with the cull), off the main thread; small glyphs
  are as fast as now.
- The bundle grows by about 30 KB gzipped.
- Tested when built: every case of the glyph tests (shaping, outlines, gaps, ink spread, tiles) on
  MTSDF stamps; thin features (hairline serifs); accented glyphs with overlapping contours; the
  scripts spike 14 checked.
- msdfgen-ts is young (first release October 2026, one author); its output is checked against
  msdfgen on 1,158 cases. If it stalls, the parts used (shape, edge colouring, MSDF generation) are a
  small, well-specified port to keep.
