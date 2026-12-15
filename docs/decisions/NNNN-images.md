# ADR-NNNN: Placed images, separated when they change

- **Status:** Draft, proposed, not accepted (2026-12-13). Three points are decided by the owner
  (below); the rest waits for the owner. Work paused on 2026-12-14: where it stands, what was
  built and what comes next are in `docs/notes/images.md`
- **Deciders:** Owner
- **Evidence:** the frame cost of a picture on every card, in each style built, measured on an
  iPhone (under "The frame budget is a gate"); the best match reference's numbers (under "Best
  match"). Other figures are from the phone sessions behind the lean print and the merged-draws
  test, and from the WebKit bugs named under "Video and camera"

## Context
The owner wants pictures in artwork, with the range of Spectrolite's "RISO-ify": each colour
best-matched to the ink palette; C, M, Y and K mapped to inks ("CMYK-ish"); a greyscale picture in one
ink; posterize (tone bands become solid inks, with movable bounds and order); halftone per ink layer;
dithering in one ink (Atkinson, Jarvis–Judice–Ninke and others); opacity applied last; trapping; paper
colour; a preview. Its documentation was read for the feature list only.

Artwork has no raster objects today. Shapes are worked out per pixel by formula and type is read from
a glyph atlas. But each frame all artwork is drawn into plates (one image of ink amounts per ink) that
the print pass screens, and a p5 drum is already a raster. Nothing turns a colour into ink amounts
yet: the colour model only goes from inks to colour (`neugebauerPrimaries` in
`packages/drumroll/src/color/model.js`, `overprintTable` in `table.js`, the print shader's lookup).

The question to answer: can pictures be added without undoing the frame-time gains on a phone?

## Decided by the owner (2026-12-13)
1. An image is separated when its pixels or its settings change, not in every frame.
2. Halftone stays per ink, on the press's screens, as on a real machine; not per image.
3. Styles come in this order: greyscale to one ink; posterize and channels; best match; dithers.

## Decision (proposed)
**1. Separation runs on change.** Separating ("riso-ify") turns a picture into an amount per ink per
pixel. It runs when the picture's pixels or settings change: a still once, a video on each new video
frame. The per-pixel styles (one ink, posterize, channels, best match by table lookup) are one GPU
pass from the picture into a separation texture of ink amounts (one RGBA8 texture holds 4 inks, two
hold 5 or 6), with mipmaps. Error-diffusion dithers are sequential, so they run on the CPU at import:
one ink, stills only (as ADR-0007 already said of them). The rule behind it: work that depends on the
view happens per frame; work that depends only on the artwork happens when the artwork changes. The
baked still fields were dropped because they were redone on zoom and pan; a separation never is.

**2. Drawing: a variant of the rect in pass 2.** As built: an image is a rect (with its corner
radius) whose tone is one read of its separation, first thing in `main()`, its texture coordinates
in the instance slots type uses for glyphs (8–11). The read is a shader variant used only by draws
that have a picture, so every other draw keeps its shader source character for character; no new
kind was needed. (The first proposal was a kind 7.) It writes each ink's amount to its plate. Other kinds carry one amount per ink per draw;
an image's amounts vary per pixel. The batching key gains the texture: one texture, so one draw, per
image at first (draws are cheap on the phone: merging 75–151 draws into one saved at most 0.8 ms), a
texture array later if counts grow. Mipmaps are required: reading a texture far apart from pixel to
pixel is slow on the phone (the same trap cost the print 13 ms against 6 zoomed far out). This shader
work waits for the restructure of pass 2 in which each pixel does only its own kind's arithmetic, so
other kinds don't pay for images and images don't pay for them. The print pass doesn't change: it
doesn't know what put ink on a plate.

**3. Halftone is not an image setting.** The press's per-ink screens do it, in RISO's own terms
(RISO printer driver guide, Image tab): screening type "Grain-touch" or "Screen-covered", "Screen
frequency" in lpi (38–200, 71 by default on the machine) and "Screen angle". The object field
`stencil` (ADR-0016) applies: an image is `"screened"` by default; posterized and dithered images
default to `"cut"`, since their tones are solid inks.

**4. The schema.** An artwork-level table `images`, like `swatches`: id → `{ src, width, height }`, so
objects share pictures and limits can be enforced. The object:
`{ type: "image", image: "<id>", x, y, w, h, fit, corner, separation: { ... } }`, plus the common fields
that still make sense (`rotate`, `name`, `locked`, `stencil`, `mode`, `knockout`, `overlap`).
`fit` is `"cover"`, `"contain"` or `"stretch"`. Trapping for posterized images is the existing
`overlap`. `separation` holds `style`, then common settings (`inks`, `density`, `brightness`,
`contrast`, `invert`), then the style's own: posterize bands (an ink and a lower bound each, sorted
by their bounds, the first at 0: the list reads as the tone scale does), the channels map with a
strength per channel, the dither method. `density` may be a map by swatch.

## Names, and where they come from
| Name | Meaning | Source |
|---|---|---|
| `image`, `images` | a placed picture; the table of pictures | design tools ("place image") |
| `fit` | how the picture fills its box | CSS `object-fit`; design tools' "fill" and "fit" |
| `separation` | the settings that turn a picture into inks | prepress: colour separation |
| `style: "ink"` | a greyscale picture in one ink | Spectrolite "Original is Greyscale" |
| `style: "posterize"` | tone bands as solid inks | Spectrolite, Photoshop "Posterize" |
| `style: "channels"` | C, M, Y, K each mapped to an ink | Photoshop "Split Channels"; Spectrolite "CMYK-ish" |
| `style: "match"` | each colour best-matched to the inks | RISO driver "Color separation: Auto"; Spectrolite's regular RISO-ify |
| `style: "dither"` | one ink, error diffusion | dither tools; RISO's Grain-touch is the machine's own diffusion dither |
| `inks` | which drums | the press and the schema's swatches |
| `density` | per ink, applied last | RISO "Print density"; Spectrolite "Opacity" |
| `brightness`, `contrast` | tone adjustment before separating | RISO driver "Photo adjustment" |
| `invert` | negative | design tools |

## Best match (proposed)
The forward model is the existing one: Neugebauer primaries from the measured inks, Yule–Nielsen
n = 1.6. The inverse is a table from RGB to up to 6 ink amounts on a 33-point grid (35,937 points; two
RGBA8 3D textures), built per ink set and paper, off the frame, by constrained least squares: minimise
the colour difference in a perceptual space, amounts kept in 0–1, a total ink limit, and a term that
keeps neighbouring grid points' answers close. With more than 3 inks the answer isn't unique, and
jumps between neighbours would show under misregistration. The approach follows Stollnitz,
Ostromoukhov and Salesin, "Reproducing Color Images Using Custom Inks" (SIGGRAPH 1998), who solve it
per image with a pyramid; the neighbour term is this design's stand-in and is unproven. Order of work
as for the colour model: the Python reference in `tools/color-data` first, fixtures, then the JS port
tested against them. Approximate by nature: a match is the closest the chosen inks can print.

The reference (`tools/color-data/best_match.py`) tested the neighbour term. A penalty toward solved
neighbours was not enough on its own. With five inks (yellow, fluorescent pink, teal, blue, black) it
still left jumps of a whole ink between neighbours, where teal and blue + yellow print near-equal
greens. Two changes made it hold:
- **Coarse to fine (Stollnitz's pyramid, on the table):** the 3-point grid is solved from several
  starts, and each finer grid (5, 9, 17, 33) starts from the one before. It is pulled toward that
  start (λ = 10 ΔE76² an amount²) and toward its neighbours (2 passes).
- **A robust colour loss** (Cauchy, scale 2 ΔE76): out of gamut, the colour no longer flips between
  near-equal answers.

Five inks, against solving each point alone:
- jumps over 0.2: 4.5% → 0.18% of neighbour pairs;
- largest jump: 1.0 → 0.42;
- ΔE2000 in gamut: mean 0.07 → 0.10, 95th percentile 0.65 → 0.74.

Targets are media-relative (white is the paper). Equal answers, such as five black drums, resolve one
way: a 0.001 preference for less ink on later drums.

## Loading and limits (proposed)
- Decode off the frame (`createImageBitmap` with resize, iOS 15 and later), shrink at import to what
  the print can show (a cap on the long side; the original kept only for 600 dpi export, not built
  yet), upload once. A blank box until ready; `ready` waits for it.
- Known trap to check: Safari loses EXIF orientation in `createImageBitmap` from a Blob (WebKit bug
  237895).
- Artwork from other people is untrusted input. Add to "Limits for untrusted artwork": a maximum
  number of images, pixels per image and in total, and allowed `src` schemes; enforced where the other
  limits are (`packages/artwork/src/schema.js`).

## Where it lives (proposed)
- The object and its settings: the layout package (drumroll-layout as planned; `packages/artwork`
  today).
- The kind and its textures: drumroll's draw pass.
- The separation: a module of its own beside the colour model, usable from a p5 sketch too (a picture
  separated into drums).

## Video and camera, later
The same GPU pass on each new video frame. Unmeasured and at risk: WebKit bugs report slow uploads of
video frames to WebGL textures on iOS (6.9 ms on an iPhone 12 Pro, bug 226830; about 36 ms for a
2048² frame on an iPad, bug 260460), both on older systems. A camera needs an https page. Measure on
the phone before promising a frame rate.

## The frame budget is a gate
Each slice gets an on/off run of the same scripted session on the phone before it merges. The
estimate on record beforehand was 0.5–1 ms a frame at the usual zoom for an image on every card.
Measured (2026-12-13/14, an app's scripted session, 19 cards each with its own 512 × 384 picture,
flipped each second; budget at most 0.5 ms at the usual zoom, 1.0 zoomed in): style ink −0.24 to
+0.40 ms at the usual zoom over three series; posterize into five drums +0.14 and +0.19;
channels into four +0.01; zoomed in +0.24 to +0.88. Every style is within the budget, and an
artwork without pictures pays nothing measurable. Details in `docs/notes/images.md`.

## What it touches in earlier decisions
- **"No separation cache"** (the drumroll draft, decision 3) is about the artwork's plates: they are
  drawn every frame and nothing drawn is kept. That stands. A picture's separation is the picture's
  own data in ink terms, as the glyph atlas is type's; it is made when the picture changes and never
  because the view moved.
- **"Artwork is self-contained"** (the schema, decision 3): a picture whose `src` points outside the
  artwork breaks it; a `data:` URL keeps it and makes the artwork large. Open for the owner, below.
- **The `stencil` row** of the schema gains the image defaults of decision 3.
- **ADR-0007** names the machine's two screenings "Screen" and "Grain Touch"; RISO's driver guide
  writes "Screen-covered" and "Grain-touch". The press's names stay as they are; this record adds
  none for screens.

## Options considered
- **Separating live in the frame's shader, every style:** every frame pays for it; dithers are
  impossible; one more per-pixel path in pass 2.
- **Halftone per image:** the print would need per-pixel screen settings; not how a master is made.
- **Separation on the CPU only:** too slow for a dragged slider or for video.
- **Pictures packed into the glyph atlas:** no mipmaps, and neighbours bleed into each other.

## Consequences
- Pictures cost a texture read per covered pixel in the frame; separating costs only on change.
- The print, the screens and the stencil stay as they are; images use them.
- Best match brings an inverse colour model, approximate, with its own reference and fixtures.

## Open for the owner
The full list, with best match's own questions, is in `docs/notes/images.md`.
- The public names above.
- The default style on import, and the default total ink limit.
- Whether a picture's bytes travel inside the artwork (`data:` URL) or beside it (an app's concern).
- The phases: (1) the "ink" style end to end, with the kind, loading, limits, tests, an example and
  the phone check; (2) posterize, channels, density; (3) best match; (4) dithers; (5) video.
