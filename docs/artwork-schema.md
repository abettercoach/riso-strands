# Artwork schema

- **Status:** Accepted, 2026-12-01
- **Issue:** #50
- **Input:** the canvas prototype's object format, and an app's brief listing every field its
  cards, game screens and card maker use (2026-12-01)

Artwork is plain JSON: a list of objects (shapes, type, groups, frames) that `riso-strands-artwork`
prints through a press. Apps store it, send it, edit it and place it on a board. This document is
the format; the package's API is sketched at the end and settled with the build.

## Decisions
Each has a recommendation; the rest of the document assumes it.

1. **Names.** Readable riso and design-tool names replace the prototype's short keys (`t`, `sw`,
   `ko`, `trap`, `st`, `r`, `wt`, `sp`). They match the press where it has a name already
   (`knockout`, `overlap`, `mode`, gradients from ADR-0010). Full table below. Card 011 is 7.0 KB
   in the prototype's form and 4.4 KB in this one (defaults left out, numbers to 0.01), so the
   short keys aren't needed for size.
2. **One length unit per artwork**, including overlap and holdback (the prototype mixes board
   units and millimeters). `units` is the press's: `"px"`, `"mm"` or `"in"`.
3. **Artwork is self-contained:** it carries the swatches it uses. A card shared to a library
   doesn't depend on a deck's swatch table. Fonts are named by family, weight and italic; the app
   supplies the font files (the package ships no fonts).
4. **Groups nest**, with their masks listed on the group, instead of group ids on a flat list.
   Ids only unique within a card stop being a problem; drawing order is the order of the tree.
5. **The package keeps fields it doesn't know.** Parsing keeps them on the object, untouched and
   unprinted, so an editor can open, change and save artwork without losing what it doesn't edit.
   Parsing untrusted artwork (`{ untrusted: true }`) drops them, and enforces the limits below.
6. **Text isn't stored laid out.** Lines break by measuring the supplied font, in artwork units
   before any placement, so a card breaks the same at every size, and moving or scaling a placed
   card never lays it out again. Identical font files measure the same in Chrome, Safari and
   Firefox to within rounding; a line can still break differently if a font fails to load, which
   is why placing waits for fonts (`ready`). An app that needs certainty sets `wrap: false` and
   stores its line breaks as `\n`.
7. **A frame is artwork.** A card is a frame at the root: size, corner radius, border, clip. An
   app that draws its own card edge (a paper back, its own border) places the frame's contents
   with `frame: false` and draws its own frame around them.
8. **Holdback**, the prototype's `hold` (rich black: the other inks held back from the edge of the
   darkest), is the one name without a clear source; prepress also says "keep-away" or
   "pullback". Recommendation: `holdback`.

## The artwork
```jsonc
{
  "schema": "riso-artwork",
  "version": 1,
  "units": "px",            // the press's units: "px", "mm" or "in"
  "name": "Belonging",      // optional; nothing else about who, when or where
  "swatches": {             // optional; ids used by the objects' `swatch`
    "a": { "inks": { "0": 1 } },
    "gray": { "inks": { "0": 0.35 } }
  },
  "items": [ /* objects, printed in order */ ]
}
```
- **`inks`** (on a swatch or an object): ink amounts 0–1, by drum index (`"0"`…`"5"`) or ink name
  (`"blue"`), as `press.swatch()` takes them. An amount can be a gradient,
  `{ "from": 1, "to": 0, "angle": 90 }` or `{ "from": 1, "to": 0, "radial": true }`, across the
  object's own box (ADR-0010).
- **`"paper"`** is a built-in swatch with no ink: in `cover` mode it clears every drum it names; with
  `knockout`, every drum.
- No author, time, device or id fields exist. Apps that want them keep them outside the artwork.

## Objects
Every object has `type`. Positions are from the parent's top-left (the frame's or the artwork's),
`x y w h` is the box before rotation, and `rotate` (degrees, clockwise) turns it about its center.

**Common to all printed objects**
| Field | Default | Meaning | Prototype |
|---|---|---|---|
| `swatch` | none | a swatch id | `sw` |
| `inks` | none | amounts on this object, instead of a swatch | `ink` |
| `mode` | `"cover"` | `cover`, `add` or `invert` (press swatch modes) | `mode` (`normal` → `cover`) |
| `knockout` | false | clear the drums this object doesn't ink, under it; with a gradient, the clearing fades with it | `ko` |
| `overlap` | 0 | where the object takes ink away, the hole shrinks by this much so inks overlap; negative grows it into a paper gap ("trap", "choke") | `trap` (mm) |
| `holdback` | none | rich black: inks other than the darkest are held back this far from the edge | `hold` (mm; the prototype applied 0.6 mm by default on a rich black) |
| `pattern` | none | a cut pattern instead of a solid fill (below) | `fill.style` |
| `rotate` | 0 | degrees about the center | `rot` |
| `name` | none | a label for editors | `name`, `gname` |
| `locked` | false | editors skip it when hit testing | `lock` |
| `stencil` | type and hairlines `"cut"`, the rest `"screened"` | how the master treats its edge: `"cut"` keeps the object's own edge (a tint inside is still screened), `"screened"` screens the edge too (a riso's line and photo work, ADR-0016); on a group or frame, its items take it unless they set their own | none |

**Shapes**
| `type` | Fields | Prototype |
|---|---|---|
| `rect` | `x y w h`, `corner` (radius), `stroke` (outline width; absent means filled) | `rect`, `r`, `st` |
| `ellipse` | `x y w h`, `stroke` | `ellipse` |
| `triangle` | `x y w h`, `stroke`; points at the box's top center and bottom corners, or `points` | `tri` |
| `line` | `points` (`[x0, y0, x1, y1, …]`), `weight`, `arrow` (`"end"`, `"start"`, `"both"`) | `line`, `pts`, `wt`, `head` |

**Type**
| Field | Default | Meaning | Prototype |
|---|---|---|---|
| `text` | | the words; `\n` breaks a line | `text` |
| `font`, `weight`, `italic` | the app's default font, 400, false | a font the app supplied | same |
| `size` | 16 | type size | `size` |
| `align` | `"left"` | `left`, `center`, `right` | `align` |
| `verticalAlign` | `"top"` | `top`, `middle` | `valign` |
| `caps` | false | all caps | `caps` |
| `tracking` | 0 | added letter spacing, in units at this size | `tracking` |
| `leading` | 1.25 | line pitch as a multiple of the size (times the vertical stretch) | `leading` |
| `stretch` | `[1, 1]` | horizontal and vertical scale of the letters | `stretchX`, `stretchY` |
| `inset` | 0 | padding inside the box before wrapping | (fixed 16 in the prototype) |
| `wrap` | true | wrap at the box's width minus the inset; `false` breaks only at `\n` | |
| `outline` | none | `{ "width": 3, "swatch": "b", "only": false }` | `outline`, `outlineSw`, `outlineOnly` |

The box's height doesn't clip type. Type smaller on screen than `redactedBelow` (an option of
`riso.artwork()`, default 8 device pixels per em) prints as gray bars, the same at every zoom.

**Patterns** (`pattern` on any shape or type): cut patterns, drawn into the drums with hard
edges, as in a hand-cut screen. The strands print at the object's amounts times `strands`, the
gaps at its amounts times `gaps`, so a pattern can also sit over a tint.
```json
{ "kind": "lines", "angle": 45, "spacing": 8, "weight": 0.4, "origin": [0.5, 0.5], "strands": 1, "gaps": 0 }
```
- `kind`: `lines`, `crosshatch`, `contour`, `stipple`, `woodgrain`, `weave`, `topographic`,
  `fingerprint`, `brick`, `rings`, `rays`, `ripple`, `spiral`, `waves` (ADR-0011's list; the
  prototype's `cross`, `wood`, `topo` are renamed).
- `spacing` (default 8) and `weight` (line weight as a share of the spacing, default 0.4) are in the
  artwork's units; `angle` defaults to 45.
- `origin`: where `rings`, `rays`, `ripple`, `spiral` and `fingerprint` grow from, as a fraction of
  the box (`[0.5, 0.5]` the center, `[0, 1]` bottom left; the prototype's compass names map to
  these).
- The pattern is fixed to the object's box: it moves and turns with it.

**Groups, masks, frames**
```jsonc
{ "type": "group", "name": "Dots",
  "mask": [ { "type": "ellipse", "x": 33, "y": 32, "w": 296, "h": 296 } ],  // clip to their union
  "items": [ /* printed in order, clipped by the mask */ ] }

{ "type": "frame", "w": 360, "h": 360, "corner": 8,
  "border": { "width": 2.5, "swatch": "a" },   // printed after the items; absent: no border
  "clip": true,
  "items": [ /* ... */ ] }
```
- Mask shapes are `rect`, `ellipse` or `triangle` (up to 64 per group); they don't print and take
  no ink fields.
- A frame's `rotate` turns its clip, border and items together.
- Nesting depth is at most 8.

**Images (proposed)**: the draft decision `docs/decisions/NNNN-images.md`; every name here is
proposed and waits for the owner. Drawn where the artwork draws all inks in one pass; where it
draws each drum in a pass of its own (a GPU with no more draw buffers than drums), pictures are
neither loaded nor drawn and an image object prints nothing.
```jsonc
// On the artwork, beside "swatches": the pictures, so objects can share one.
"images": {
  "cat": { "src": "data:image/jpeg;base64,/9j/…", "width": 1200, "height": 800 }
}
// An object that places one.
{ "type": "image", "image": "cat", "x": 20, "y": 20, "w": 320, "h": 200,
  "fit": "cover", "corner": 8,
  "separation": { "style": "ink", "inks": ["a"], "density": 1, "brightness": 0, "contrast": 0, "invert": false } }
```
| Field | Default | Meaning |
|---|---|---|
| `images.<id>.src` | | a `data:` URL of a PNG, JPEG or WebP in base64, or an http(s) or relative URL (an app can allow `data:` only) |
| `images.<id>.width`, `height` | | the picture's size in pixels, whole numbers |
| `image` | | an id in the artwork's `images` |
| `x y w h` | | the box, as for shapes |
| `fit` | `"cover"` | how the picture fills its box: `cover` (fills it, cropped), `contain` (all of it, inside), `stretch` |
| `corner` | 0 | corner radius of the box |
| `separation.style` | | how the picture becomes ink: `"ink"`, a greyscale picture printed in one ink; `"posterize"`, its tone cut into bands, each one ink solid or nothing; `"channels"`, split into C, M, Y and K, each to an ink (`match` to come) |
| `separation.inks` | | `"ink"` only: a list of one swatch id, not `"paper"` |
| `separation.bands` | | `"posterize"` only: 1 to 8 `{ from, ink }`, sorted by `from` (0–1, each above the one before), the first at 0; `ink` a swatch id, not `"paper"`, or `null` for none. A pixel whose tone (0 black to 1 white, after brightness, contrast and invert) is at or above a band's `from` and below the next one's gets that band's swatch |
| `separation.channels` | | `"channels"` only: `{ c, m, y, k }`, each a swatch id (not `"paper"`) or absent; two channels may share a swatch (their amounts add, then clamp) |
| `separation.strength` | 1 | `"channels"` only: `{ c, m, y, k }`, each 0–2, a channel's multiplier |
| `separation.density` | 1 | 0–2, or a map of swatch id to 0–2 (1 for a swatch it leaves out): the ink amount's multiplier, applied last; the amount is then clamped to 0–1 |
| `separation.brightness`, `contrast` | 0 | −1 to 1: tone before separating (provisional formulas in drumroll's `separate/`) |
| `separation.invert` | false | the negative |

An image also takes `rotate`, `name`, `locked`, `stencil` (default `"screened"`), `mode`,
`knockout` and `overlap`; not `swatch`, `inks`, `holdback` or `pattern`. An image naming a picture
that isn't in `images`, an unknown style, an ink that isn't a swatch, or a value out of range is an
error, in untrusted artwork too (not clamped). `riso.artwork.loadImage(src, limits)` loads a
picture for drawing: it refuses what parsing refuses, decodes off the frame, and shrinks the long
side to `imageSide`. A picture whose header gives another size than `width` × `height` is refused
when it loads, and nothing is drawn for it; `"__proto__"` can't be an image id.

Styles of several inks (proposed): a swatch gives its drum amounts (a gradient's highest), times its
density. `"channels"` is the simplest conversion, provisional: the picture over white (straight
alpha), brightness, contrast and invert on each of r, g, b, then c = 1 − r, m = 1 − g, y = 1 − b;
with `k` mapped, k = min(c, m, y) is taken out of all three (full black generation, no undercolour
limit), and without it k is 0. A separation is packed as the print packs plates: drum i in texture
i >> 2, channel i & 3, so five or six drums take two textures, and it counts twice against
`separationPixels` (an ink named rather than numbered counts as two when the artwork is parsed).

A posterized picture's band edges are the same on every device (provisional rule): its luma is
taken exactly, as a whole number, from its 8-bit channels (2126 r + 7152 g + 722 b, put over white
by its 8-bit alpha); each band's `from` becomes the first such number whose tone, worked out in
double precision, reaches it; pixels are compared with it as whole numbers, in the reference and
on the GPU alike. What isn't the same everywhere is the 8-bit picture itself: browsers decode JPEG
differently, and a picture shrunk on loading (`imageSide`) is resized by the browser's own
high-quality filter, so the same picture's layers can still differ by device where its pixels do.

While a picture's new separation is made (new settings, or the press's inks moved), the last ready
one stays on screen, also when the new one fails to load or separate, until something replaces
it. A separation of several inks standing by prints nothing on a drum whose ink has moved since it
was made (an ink named by drum number prints on). Past an artwork's separation limits, run time
holds no more: the image objects past them draw nothing, and `pictures.errors()` says why.

## Limits for untrusted artwork
Parsing with `{ untrusted: true }` rejects artwork that breaks these, or clamps where noted:
- 512 objects in all; 64 mask shapes per group; depth 8.
- Text: 2,000 characters per object, 10,000 in all.
- Numbers finite; positions and sizes within ±16× the root frame (or ±100,000 units without one);
  sizes clamped to that; amounts clamped to 0–1; pattern spacing clamped to at least 1 device
  pixel when printed.
- Fonts not supplied by the app fall back to the app's default font.
- Unknown fields and unknown `type`s dropped.
- Images (proposed, provisional numbers; `LIMITS` keys in brackets): 32 pictures (`images`);
  16,777,216 pixels per picture, as declared and as its header says on loading (`imagePixels`);
  33,554,432 pixels in all, declared and as loaded (`imagePixelsTotal`); 8 MiB per picture, a
  `data:` URL's characters or the bytes fetched (`imageBytes`); shrunk on loading to 2,048 pixels
  on the long side (`imageSide`); 16 separations, a picture with one set of settings
  (`separations`), and 16,777,216 pixels of them in all, each at its picture's size once shrunk,
  times the textures it holds (`separationPixels`); http(s) and relative URLs allowed unless `imageUrls: false`, judged by the
  scheme they resolve to, with no spaces or control characters. Like the object and text limits,
  these apply whenever artwork is parsed.

The limits are options; an app can lower them.

## From the prototype's format
A function in the package, `fromPrototype(card, { swatches, unitsPerMm })`, converts a card in the
canvas prototype's format, so an app can convert its stored cards once and then store this format:
- `sw` ids resolve through the deck's swatch table into the artwork's `swatches`.
- A gradient fill's `from` / `to` multiply each ink amount into a gradient per ink; a pattern
  fill's become the pattern's `strands` / `gaps`.
- `trap` and `hold` convert from millimeters; text gets `inset: 16`.
- Flat `g` / `mask` objects become nested groups. Objects drawn before a group's lowest mask move
  before the group, unclipped, as the prototype draws them.
- `frame` becomes the root frame; `noBorder`, `bw`, `r` map to `border` and `corner`.
- `"dark"` / `"darkh"` (follow the darkest drum) and `noClip` are the prototype's app logic, not
  artwork; the converter reports them and the app resolves them.

## The package's API (sketch; names settled with the build)
```js
const art = riso.artwork(press, { fonts: [{ family, weight, italic, url }], defaultFont });
const { artwork, errors } = art.parse(json, { untrusted: true });   // validates, upgrades versions
await art.ready();                     // fonts loaded, type drawn

const card = art.place(artwork, { x, y, scale, rotate, pinned, frame: true });
card.move({ x, y, scale, rotate });    // cheap: no layout, no re-upload of type
art.order([cardA, cardB, ...]);        // drawing order of placements; pinned ones included

art.hit(card, x, y);                   // topmost object at a point: respects rotation, clips, masks,
                                       // locked; skips masks; type by its lines
art.bounds(object);                    // box and turned box; type: its laid-out lines
art.layoutText(textObject);            // lines, positions, widths, without printing
```
- Text is laid out once per artwork and font set; placing the same card many times, small or
  large, shares the layout. A versions screen of many small cards is many small placements.
- Pinned placements are in canvas pixels (ADR-0009) and print in the same order as the rest.
- Rendering artwork to an image comes with export (#52).

## Changes this needs in the press
- `overlap` below zero: today the press only shrinks the hole (erodes); a paper gap needs it to grow
  (dilate). Small, in the composer.
- Holdback: erode the other inks' masks of a rich black; the same erosion, per drum.
