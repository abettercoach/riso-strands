# Placed images: where the work stands

**Paused on 2026-12-14** by the owner, so that making the repo public comes first. Nothing here is
merged or released. Read this, then the design draft `docs/decisions/NNNN-images.md`.

The goal: pictures in artwork, with the range of Spectrolite's "RISO-ify" (its documentation was
read for the feature list only): a greyscale picture in one ink, posterize, C/M/Y/K mapped to inks,
each colour best-matched to the inks, dithering in one ink, and later video. The constraint: an
app on a phone keeps its frame time.

## The branch
- **2026-12-15:** the branch now holds the run features too (099e6a2: the runs on fresh merged in,
  `just check` green). Merging took four conflicts in pass 2 (its programs are keyed by ink count,
  form, runs, plate group and picture) and two fixes: an unchanged frame kept the artwork pending
  only for runs' screens, not for pictures still loading; and the picture programs compiled ahead
  must be in the frame's own tint form. A picture never owns pixels for a run. The fresh line
  (with 0.3.0-fresh.6) goes into `main`, so images land on `main` next.
- Before that: `feat/images-1a`, 37 commits on top of `next/fresh` (merge base 4e8dcf9).
- Two commits are on `next/fresh` too, in equivalent form, and drop out in a rebase: the drum
  index limited to 0–5 (d6b711c, there 227bf6e) and a drum's ink change bumping its version
  only when the ink really changes (9ad1e58 + 6f484f0, there 72591f2).
- The branch is checked out, clean, in the worktree `.claude/worktrees/agent-ae9fc7c83a4cbcdbc`.
  To check it out elsewhere: `git worktree remove .claude/worktrees/agent-ae9fc7c83a4cbcdbc`.
- `just check`: see the end of this note for the last run.

## What is built
**Phase 1, one ink (style `"ink"`)**, end to end:
- `packages/drumroll/src/separate/`: separating a picture into ink amounts. A JS reference
  (`settings.js`) and a GPU pass (`separation.js`, `glsl.js`) into a mipmapped texture: R8 for
  one ink; RGBA8 packed as the print packs plates for several (ink i in texture i >> 2, channel
  i & 3; two textures for 5 or 6 inks). Programs, framebuffer and upload texture are shared per
  context.
- Pass 2 draws a picture as a rect whose tone is one read of its separation, first thing in
  `main()`: a shader *variant* (`image` option in `packages/drumroll/src/draw/glsl.js`), used only
  by draws that have a picture. With no picture every shader source is character for character
  what `next/fresh` has, which is what protects the frame time. (The draft's "kind 7" was not
  needed.) Both forms (plain and `own`) are the same arithmetic, tested to 0 bytes.
- `packages/artwork/src/image.js`: `loadImage`. Header checked against the limits before decoding
  (body read in chunks, stopped past the byte limit; a JPEG's segments walked to its start of
  frame), decoded upright off the frame with `createImageBitmap`, shrunk to a 2048 px long side.
  The decoded bitmap is not kept: about 1.33 bytes a pixel stay (R8 with mipmaps), 4.2 MB for a
  2048 × 1536 picture.
- `packages/artwork/src/pictures.js`: pictures shared by source and settings, loaded two at a time,
  separated off the frame, freed when nothing holds them. While new settings load, the last ready
  separation stays on screen. One place deletes a separation's textures and bumps what kept rows
  depend on, so no row ever binds a deleted texture. `art._pictures = false` (internal) draws
  none, for measuring.
- Schema (`packages/artwork/src/schema.js`, `docs/artwork-schema.md`): an `images` table and the
  `image` object, with limits for untrusted artwork (below).
- `examples/images/`: a picture placed in a card and printed, beside the layers the printer would
  get, with every control and a file chooser.

**Phase 2, several inks:** style `"posterize"` (up to 8 tone bands, sorted, the first at 0, each one
ink solid or none) and style `"channels"` (c, m, y, k each to a swatch, a strength each),
`density` per ink (a number or a map by swatch). Band edges are compared as whole numbers in the
reference and the shader, so every device prints the same bands from the same 8-bit input.

**Phase 3a, best match, the Python reference only:** `tools/color-data/best_match.py` builds the
table from sRGB to ink amounts (33-point grid) with its own bounded solver (projected
Levenberg–Marquardt, numpy only, written to port line for line to JS). Fixtures in
`packages/drumroll/test/fixtures/best-match.json` (`just fixtures` regenerates them),
checked by `packages/drumroll/test/best-match.test.js`. What it found is in the draft's "Best
match" section: the neighbour term alone didn't hold; coarse to fine plus a robust loss did.

## Evidence
**Frame cost on the owner's iPhone**, in an app's scripted drag session: 19 cards, each with its own
512 × 384 picture covering 45% of the card's width, pictures flipped on and off each second, two
runs a series. Frames in the same second, on minus off (± standard error):

| Style | Usual zoom | Zoomed in | Late frames, usual zoom |
|---|---|---|---|
| ink (e6c322b) | +0.40 ± 0.24, +0.34 ± 0.28 | +0.28 ± 0.37, +0.26 ± 0.70 | +4 points, +4 |
| ink (2f48294) | −0.24 ± 0.26 | +0.53 ± 0.37 | −1 |
| posterize, 5 drums, 2 reads | +0.14 ± 0.17, +0.19 ± 0.22 | +0.88 ± 0.55, +0.24 ± 0.43 | +1, +1 |
| channels, 4 drums, 1 read | +0.01 ± 0.27 | +0.37 ± 0.33 | +1 |

The budget set before the runs: at most 0.5 ms at the usual zoom, 1.0 zoomed in, late frames up by
at most 5 points. Every style is within it. An artwork with no pictures pays nothing measurable
(Chrome, 12 alternated rounds of 3600 frames: 0.994 against 0.995 ms a drawn frame; plates 0 bytes
from `next/fresh`).

**Reviews:** three independent reads of the code (the whole of phase 1; phase 2; the fixes) found
real faults, and every one was fixed after a failing test showed it: an uncapped number of
separations; declared sizes trusted; the body read whole before the byte check; a URL scheme check
dodged by whitespace; `__proto__` and `Object.prototype` names as ids; JPEG headers past 256 KB
refused; `changed()` not reaching pictures; no context-loss handling; a deleted texture bound by
kept rows after a failed reload; the limits undercounting separations by density; a third texture
that nothing reads; band edges that differed between JS and the GPU; per-frame scans for
artwork without pictures; plates not redrawn when a drum's ink changed (also on `next/fresh`).

## Open for the owner
1. **The look** of each style (the example page; contact sheets below).
2. **The public names and schema** as proposed in the draft, with where each name comes from.
3. **Posterize's default stencil:** `"cut"` (proposed) or `"screened"`. It only shows below
   density 1.
4. **The limits** (provisional, "Limits for untrusted artwork" in `docs/artwork-schema.md`):
   32 images; 16,777,216 pixels a picture and 33,554,432 in all, as declared and as loaded;
   8 MiB a picture; shrunk to 2,048 px on the long side; 16 separations and 16,777,216 of their
   pixels in all (times the textures each holds); http(s) and relative URLs unless
   `imageUrls: false`; 2 loads at a time; 1024 JPEG segments.
5. **Where a picture's bytes live:** inside the artwork (`data:` URL, large) or beside it (an
   app's concern).
6. **Best match:** the total ink limit (2.5 is a placeholder); white as paper (media-relative, as
   built); colours the inks can't reach (now: lightness kept before hue, so with pink and blue
   alone yellows go to paper and oranges to pink); dark tones moving to black where black is an
   ink (steps in the darkest part of a ramp, a ring on a round gradient: they could show under
   misregistration); the tie rule for equal inks (a 0.001 preference for less ink on later drums).
7. **Provisional formulas:** brightness `v + b`; contrast `(v − 0.5)(1 + c) + 0.5`; Rec. 709 luma
   on encoded sRGB; channels as c = 1 − r, m = 1 − g, y = 1 − b over white, k = min(c, m, y)
   taken out of all three when `k` is mapped; band edges as whole numbers of the exact luma.
8. Merging `feat/images-1a`, and accepting the draft (it gets its number then).

## Known limits and gaps
- A multi-ink separation standing by prints nothing on a drum whose ink has moved since it was
  made, until the new one is ready (pass 2 can't remap channels).
- The 8-bit input itself can differ by browser (`createImageBitmap`'s resize, JPEG decoders), so
  layers can differ by device even though the band comparison is exact.
- The drum-by-drum fallback path (a GPU with fewer draw buffers than drums) neither loads nor
  draws pictures. No drum past the sixth gets ink from a picture.
- The artwork handles WebGL context loss for pictures only, not for its other GL resources (an
  existing gap).
- In the app the press has five black drums, so multi-ink styles there print black: the phone
  runs were a cost test, not a look test.
- Not tried on the iPhone: 12, 24 and 48 MP photos (time, memory, failure) and EXIF orientation
  (WebKit bug 237895 loses it from a Blob). Export at 600 dpi isn't built.

## What comes next, in order
1. The owner's look and decisions above; then the draft is updated, numbered and accepted, and the
   branch merges (after `next/fresh`, or rebased).
2. **Best match, the JS port:** the solver in drumroll, held to every amount in the fixtures; the
   table built off the frame once per ink set and paper (estimated 1–2 s for five inks on the
   phone, 0.2 s for three: measure it, and move it off the main thread if a frame would wait
   more than 4 ms); the table as two RGBA8 3D textures read by the separation pass; style
   `"match"`; tests as for phase 2; the phone's budget run.
3. **Dithers (phase 4), not started.** Settled before the pause: methods named as the tools name
   them (Spectrolite offers "Jarvis Judice Ninke" and "Atkinson"; RISO's ComColor driver has an
   "Error Diffusion" screening; Grain Touch is the machine's own diffusion dither, at 600 dpi);
   made on the CPU once, at import, in one ink; deterministic dots (float64 with + − × ÷ in a
   fixed order and a baked sRGB table, so every engine gives the same dots); dots made from the
   object's size in the artwork's units at a printer's dpi, not from the view. Open: diffusing in
   linear light or on the encoded tone (show both on a ramp); drawing a binary picture crisp when
   magnified and without shimmer when minified (nearest for magnifying and mipmaps for minifying
   may need no shader change: check); the CPU time on a 2048 × 1536 picture and whether it needs
   slices or a worker.
4. **Video and camera (phase 5):** measure a video frame's upload on the phone first (WebKit bugs
   226830 and 260460 report 7–36 ms); a camera needs an https page.

## How the phone numbers were made, to repeat them
With the recorder in `tools/bench-app/` on `next/fresh` (newer than this branch's copy):
- Build the branch (`just build`) and copy `packages/riso-strands/dist/riso-strands.js` and
  `packages/artwork/dist/riso-strands-artwork.js` into an engine folder under `.devdata/engines/`.
- Serve the app with the recorder: `node tools/bench-app/phone-record.mjs --from=<the app's local
  port> --port=8100 --own=.devdata/engines/<folder>`.
- Page options: `pictures=all` (a made-up picture on every card), `picstyle=posterize|channels`
  (several inks), `ab=pictures` (flip each second), `script=drag&runs=2`.
- A phone left on `/__phone-standby` runs the plans named in `.devdata/phone/queue.json`. A run
  counts only if the page's JavaScript speed reading is 1.5–2.1 ns.

`.devdata/` is git-ignored and local to the owner's Mac: the dated working record is
`.devdata/images-loop/ledger.md`, the contact sheets and example screenshots are in
`.devdata/images-loop/look/`, and the read-out scripts are `.devdata/tools/phone-costs.py` and
`phone-zoom.py`.

Last full check: `just check` exit 0 on 2026-12-14 at a589888 (unit tests 37 + 4 + 26, browser tests 9 + 58 + 115).
