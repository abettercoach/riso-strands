# Spike 15: glyph stamps as multi-channel distance fields (MSDF)

**Question.** Up close, big type fills the atlas: in four app captures (1.4–7.6×), with glyphs
checked one by one and outlines drawn from glyph stamps, the atlas need was still 78 / 95 / 122 /
38% of the 2048 atlas, all glyphs stamped whole at the top level (512 px per em, about 6% of the
atlas each). A plain distance field rounds corners when enlarged, so big type needs big stamps. An
MSDF keeps corners sharp from a small stamp. Does it, for our fonts and our sizes, and can paper gaps,
outlines and ink spread still work?

**How.** `bench.js` (in the page) makes one glyph's stamp three ways and draws it with a small WebGL2
shader at sizes on screen from 48 to 2400 px per em, against the glyph's outline filled by the canvas
at that size (the exact shape; with a gap, the outline grown by an exact distance transform):

- **today**: the outline drawn at the library's level (at or below the size, at most 512) and turned
  into a distance field by the library's own `field()`, reaching ⅛ em (or the gap's reach step);
- **msdf N**: an MSDF at N px per em, by msdfgen-ts from HarfBuzz's outline (`generateShapeMSDF`);
- **mtsdf**: an MSDF for the edge (range 6 texels) plus a true distance in alpha, reaching past the
  gap, for moving the edge: from today's `field()` (**mtsdf**) or exact, from msdfgen-ts's own
  per-curve distance with the sign from the canvas's fill test (**mtsdf exact**).

The shader takes the median of red, green and blue (for today's gray stamps that's the value itself),
or alpha when the edge moves, plus the move as a shift of the cut. Fonts: Space Grotesk and Fraunces
(spike 14's), Zorzal Bold (the app's, for ACCOUNTABILITY; `fonts/`, not committed). Chromium on the
M5 Pro's GPU (Metal). `node spikes/15-msdf-glyphs/measure.mjs` (and `measure-gap.mjs`,
`measure-time.mjs`), with a static server at the repo root on 8040.

**Library.** [msdfgen-ts](https://github.com/w8r/msdfgen-ts) 0.3.0 (MIT; a TypeScript port of
[msdfgen](https://github.com/Chlumsky/msdfgen), MIT, matching it to 1e-4 per texel on 1,158 golden
cases; 30 KB gzipped, no WebAssembly, one dependency, potpack, MIT). It takes our outlines
(`generateShapeMSDF(shape, pixelsPerUnit, pxrange)`), so HarfBuzz stays the font reader (its own
parser reads TrueType only; Zorzal and Sato are OpenType CFF, Fraunces is variable). Young: first
release October 2026, one author. 0.3.0 is the newest past the 7-day rule. Alternatives looked at:
@playcanvas/msdfgen-wasm and @zappar/msdf-generator (msdfgen in WebAssembly, ~700 KB and ~440 KB,
built around font files, not outlines), MSDF-Kit (not on npm).

## Results

**Edges** (11 glyphs each of Space Grotesk and Fraunces, 10 of Zorzal; worst = farthest wrong pixel
from the true edge; area = texels per glyph stamp):

| On screen (px/em) | today: worst px | MSDF 64 | MSDF 128 | today area | MSDF 128 area |
|---|---|---|---|---|---|
| 48 | 1.0 | 1.0–1.4 | 1.0–1.4 | ~1K | ~10K |
| 160 | 1.0 | 1.0–1.4 | 1.0–1.4 | ~14K | ~10K |
| 512 | 1.0 | 1.0–2.0 | 1.0–1.4 | ~230K | ~10K |
| 1200 | 2.0 | 3.2–5.0 | 1.0–1.4 | ~230K | ~10K |
| 2400 | 3.6–4.0 | 6.7–10 | 1.4–2.0 | ~230K | ~10K |

MSDF at 128 px per em is as close to the outline as today's stamps at every size and closer up close,
from stamps **21–24× smaller** than today's top level (the atlas already stores four bytes a texel,
so the extra channels cost nothing). MSDF 64 holds up to 512 px per em; MSDF 32 isn't enough.

**Paper gaps** (0.1 and 0.25 em; 5 glyphs of Space Grotesk, 3 of Zorzal; wrong = pixels more than
1.5 px off):

| On screen | today (512): worst / wrong | mtsdf: worst / wrong | mtsdf exact: worst / wrong | area: today / mtsdf |
|---|---|---|---|---|
| 160 | 2.0 / 3–9 | 2.0 / 1–9 | 2.0 / 2–8 | 22–46K / 26–50K |
| 1200 | 3.0–3.2 / 2.6K–8.9K | 7.8–8.5 / 59K–66K | 4.0–4.5 / 0.4K–4.8K | 351–720K / 26–50K |
| 2400 | 5.0–6.3 / 40K–78K | 16–18 / 308K–351K | 7.2–8.9 / 13K–59K | 351–720K / 26–50K |

- An MSDF stretched to cover the gap fails (errors of 30–1,100 px): far from the edge its channels
  mean nothing (the known limit; msdfgen's MTSDF adds a true distance for that).
- A true distance made the way today's are (drawn, then `field()`) is off by about a texel, 19 px at
  2400 px per em from 128.
- **Exact** (from the curves): fewer wrong pixels than today at every size; the single worst pixel is
  a little farther out at 1200–2400 px per em (4–9 px against 3–6), the 8-bit limit at 10–19×.
- With no gap, MTSDF's edge is 1.4–2.0 px at worst at every size.

**Time to make a stamp** (per glyph, main thread):

| | today 128 | today 512 | MTSDF 64 | MTSDF 128 | MTSDF 128, reach ¼ em |
|---|---|---|---|---|---|
| Space Grotesk | 0.6 ms | 4.6 | 6.8 | 14.5 | 17.8 |
| Fraunces | 0.4 | 4.9 | 11.0 | 34.0 | 42.3 |
| Zorzal Bold | 0.4 | 5.4 | 6.1 | 18.7 | 23.5 |

3–8× today's top level, once per glyph and font (stamps are kept); the exact distance here measures
every curve at every texel and could be much faster (only texels within reach, a bounding-box cull).

**Atlas need, estimated.** In the four captures nearly all the need was top-level glyph stamps
(~230K texels each); at ~10K (edge) to ~26K (with a reach for a gap) they'd take 4–11% of what they
do: 78 / 95 / 122 / 38% becomes roughly 5–12%. To be measured when built.

## What it shows

- **MSDF fixes big type**: sharper than today up close from stamps ~20× smaller, so the levels can
  stop at 128 for glyphs, and zoomed-in atlas pressure goes away.
- **Moving the edge needs a true distance**: MTSDF, the MSDF in red, green and blue for the edge and
  the exact distance in alpha (reaching past the gap, as today) for paper gaps, outlines and ink
  spread. Better than today on wrong pixels, similar on the worst.
- **One shader for everything**: the median of red, green and blue is today's value for gray stamps,
  so line stamps and small glyph stamps work unchanged.
- **Cost moves to making stamps**: 15–42 ms per glyph at 128, in the worker, or keep today's stamps
  for small sizes (they're cheap and as good there).

## Open questions

- The exact distance's speed (a cull, or msdfgen's own true-distance generator, not exported by
  msdfgen-ts); the worker for both.
- Small sizes: keep today's stamps below 128 px per em (cheap, as good), or MSDF 32/64 throughout.
- Edge cases not covered here: very thin features (hairline serifs), overlapping contours in
  accented glyphs (msdfgen-ts merges them), and every script spike 14 checked.
- The dependency is the owner's call (young, one author; MIT; 30 KB).
