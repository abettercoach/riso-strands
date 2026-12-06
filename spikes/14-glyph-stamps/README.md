# Spike 14: glyph stamps

Type is stamped a line at a time (ADR-0016): every line, title and paragraph is its own stamp, so the
atlas need grows with the text on screen and stamps come in every size. Spike 12 showed the packer
can't keep up with that; spike 13 that the coverage map alone doesn't help line stamps. This spike
stamps **shaped glyphs** instead: each glyph is stamped once per font, glyph and level and shared by
every text that uses it, with the coverage map deciding which words are set.

## How
- **Shaping** (`glyphs.js`): HarfBuzz ([harfbuzzjs](https://github.com/harfbuzz/harfbuzzjs) 1.6.4,
  MIT, about 200 KB gzipped) turns a line into glyphs with advances and offsets: ligatures, joined
  Arabic forms, Devanagari conjuncts, kerning and mark placement come out as the font has them, so
  the atlas key is simply font + glyph + level. A line is first split into runs by bidi level
  ([bidi-js](https://github.com/lojjic/bidi-js) 1.1.0, MIT, the Unicode bidirectional algorithm) and
  by script, each run shaped with its own direction and script, the runs put in visual order.
  Shaping a whole line as one run broke Arabic, Hebrew and Hindi after a Latin label.
- **Stamps**: a glyph's outline (HarfBuzz gives it) is drawn at the level and turned into a
  distance field, as line stamps are; its quad is placed from the shaped advances and offsets.
- **Visibility**: each word (glyphs between spaces) is tested against spike 13's coverage map and
  the canvas; a hidden or off-canvas word isn't set.
- **Stand-ins**: while a glyph's stamp is made, any level of it in the atlas stands in (nearest
  first), else a kept field below is copied in, else the smallest level is made at once.
- `build-variant.mjs <out>` builds the artwork package with all of this on top of spike 13's
  variant; the library's source isn't touched. Type in a font without bytes keeps line stamps.
- `fetch-fonts.mjs` downloads the fonts as whole TTFs (not committed); `page.mjs` opens a page with
  HarfBuzz and the fonts (bytes for the shaper, FontFaces for the canvas, so both builds draw the
  same fonts). Needs `python3 -m http.server 8040 --bind 127.0.0.1` at the repo root.
- `look.mjs <build> <out.png>`: Latin at six sizes and a line in each of spike 11's scripts.
- `measure.mjs <build> <scene> [cell] [png]`: spike 13's scenes with fonts set; `CAM=x,y,zoom`
  holds the camera on one view.

## Results (1000 × 534 canvas at 2×)
| scene | atlas at the peak: today | coverage map only | glyph stamps + map | glyphs without the map |
|---|---|---|---|---|
| landing (stacked cards, pop-up) | 77–83% | 76% | **7%** | 7% |
| 300 cards in piles | 41% | 41% | **13%** | 13% |
| 1,000 cards in piles | 59–62% | 62% | **13%** | 13% |

- No glyph went without a stamp in any scene; 1–2% of glyphs drawn were stand-ins (while zooming).
- Shaping took 3–6 ms over a whole run (each line once, then cached).
- Drawing time was comparable (landing 0.9–1.8 ms median against 0.8–0.9; 1,000 cards 4.4–4.5
  against 4.0–4.3; the headless GPU varies about 1 ms run to run). To measure on real hardware.
- The atlas savings come from sharing glyphs; the coverage map changes the atlas need little (hidden
  words use the same letters as visible ones) but cuts the glyphs drawn: 73,000 → 28,000 over the
  landing run.

## Look
- Every script in spike 11's set shapes as the browser does (`look.mjs`): Latin at 9–72 px,
  Vietnamese, Arabic (joined, right to left after a Latin label), Hebrew, Hindi, Thai, Japanese,
  Chinese, Korean, Russian, Greek, and the `ffi` ligature.
- A giant letter enlarged 6× has straighter edges and crisper corners than today's tiles.
- Small type is a touch lighter than today's: glyphs are drawn from the exact outline, line stamps
  from the browser's text drawing, which thickens small type a little. If today's weight is wanted,
  a setting can thicken the field (riso printers would call it ink spread).

## Not covered yet
- **Fonts as bytes.** The page loads fonts itself; the shaper needs their files. The library has
  their URLs (`riso.artwork(press, { fonts: [{ url }] })`) and would fetch them. Web fonts are
  usually WOFF2, which HarfBuzz can't read: a decoder (62–133 KB gzipped) is needed. Families split
  into files by character range (Google Fonts) need runs per file.
- Line breaking still measures with the canvas; widths can differ slightly from shaped advances.
- Outlined type, emoji and color fonts keep line stamps (color glyphs need bitmap stamps).
- How long deck load takes (fields made ahead are now per glyph, far fewer than per line).
- Apple-only system fonts (AAT, no OpenType layout) don't shape in this HarfBuzz build.
