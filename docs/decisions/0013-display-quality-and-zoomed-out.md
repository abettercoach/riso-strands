# ADR-0013: The display, quality presets, and what's shown when zoomed out

- **Status:** Accepted, 2026-12-05
- **Deciders:** Owner
- **Supersedes:** ADR-0008. **Amends:** ADR-0006 (`quality`, `dpi`, `antialias`, `maxDensity`),
  ADR-0009 (`press.view`).
- **Spike:** `spikes/07-sheet-wobble/` (PR #75)

## Context
On the owner's iPhone, the artwork example's words were unreadable: "fast" drew the drums at 1×,
so a letter's edge was a blurred band about three screen pixels wide, and the print's screen, dot
gain and ragged edges acted inside it. Zoomed in that read as a riso wobble; zoomed out it ate the
letters. Spike 07 showed that drums at 2× give crisp type at any zoom, that an edge wobble sized on
the paper brings the zoomed-in character back on purpose, and that fading the screen to tone when
its dots get too small for a pixel keeps the board readable far out.

The discussion also showed the API mixing three kinds of setting: what's printed, where you're
looking, and how this screen renders it.

### How a frame works, in riso terms
- **Separations:** the drums hold one grayscale image per ink (how much ink goes where), traced
  from the artwork for the current view at screen resolution. No dots yet. On a real riso these are
  the layers you prepare.
- **Masters and prints:** each print screens the separations into dots (making the masters, the
  stencils) and pulls them onto the paper with the inks, misregistration and texture, in one pass.
  The masters exist only inside that pass. Export (#52) is where a master is made once, at 600 ppi
  on the paper, for a region.

## Decision

### Three places for settings
| Object | Holds | Changes |
|---|---|---|
| `press` | what's printed: inks, paper, order, screens and ruling, effects, misregistration, seed, sheet, units | rarely |
| `press.view` | where you're looking: `x`, `y`, `zoom` | every frame, from gestures |
| `press.display` | how this screen renders it: `quality`, `pixelDensity`, `masterDensity`, `zoomedOut`, `antialias`, `ppi`, `show` | per device, per setting, or a proof toggle |

The test for each setting: would it change a real print, or an export at 600 dpi? Then it's the
press's. If it only changes how this screen shows the print, it's the display's. Every
`createPress` option is the starting value of a live property of the same name, and that holds for
the two objects too: `createPress(p, { view: {...}, display: {...} })`, then `press.view.zoom = 2`,
`press.display.zoomedOut = "exact"`.

### Quality: one dial between look and speed
`display.quality` sets the starting values of the two densities. Setting either density directly
overrides what the preset chose for it.

| `quality` | `pixelDensity` | `masterDensity` | pixels drawn (separations + print) |
|---|---|---|---|
| `"full"` | `"device"` | `"dense"` | 9 + 9 on a 3× phone |
| **`"normal"`** (default) | 2 (or the device's, if lower) | `"dense"` | 4 + 4 |
| `"fast"` | 2 | `"light"` | 1 + 4 (ADR-0008's "fast", unchanged) |
| `"fastest"` | 1 | `"lightest"` | 1 + 1 |

- **`pixelDensity`:** device pixels per canvas pixel for the print (dots, ink, texture): `"device"`,
  3, 2 or 1. p5's word for the same ratio.
- **`masterDensity`:** how sharply the separations are drawn, relative to `pixelDensity`: `"dense"`
  (the same), `"light"` (one step lower; at 1 it stays 1), `"lightest"` (always 1). Sharper than the
  print is never offered: the print can't show it.

The default moves from the old "fast" (1× separations) to `"normal"` (2×): readable type at any
zoom. `"fast"` keeps exactly its old meaning.

### Zoomed out
`display.zoomedOut` decides what happens to detail too small for the screen (screen cells under
about 3.5 device pixels; texture finer than a pixel):

- **`"fade"`** (default): the ruling stays true on the paper and the screen fades into the flat
  tone it averages to, as a print does seen from across a room; fine texture fades too.
- **`"coarsen"`**: the ruling doubles as needed so the dots stay visible (today's default); fine
  texture fades.
- **`"exact"`**: the true ruling and texture at any zoom, moiré included (today's `view.exact`).

### Edges wobble on the paper
The `edges` effect gains a wander sized on the paper: each separation is read a little off from
the pixel, by a noise field in sheet units, so every edge waves by fractions of a millimeter while
the screen's dots stay on their grid. It's in millimeters, not a share of the dot: on a press the
wander comes from the master's resolution and the ink's spread into the paper, the same at any
ruling. Strength 1 is about 0.13 mm; `edges: 0` turns off both the raggedness and the wander.

How much of it shows follows how big the paper looks, as the owner chose by eye on the spike:
none at zoom 0.4 and below, rising evenly per doubling to full at zoom 2 and above (about 0.3 of
full at zoom 1). Full is strength 0.5 (about 0.065 mm).

- **The curve lives in the library, in the display.** Apps only set `press.view.zoom`; they never
  change `press.effects` as they zoom. The press says how much the ink wanders; the display decides
  how much of it this screen shows, like fade to tone.
- **It's keyed to the paper's size on screen,** canvas pixels per millimeter of paper (`ppi / 25.4
  × zoom`), not to the zoom number: none below about 1.5 px/mm, full above about 7.6 px/mm. At the
  default 96 per inch these are the owner's zoom 0.4 and 2; with another `ppi` the look stays the
  same at the same size on screen.
- **`zoomedOut: "fade"` and `"coarsen"` apply it; `"exact"` turns it off** (full strength at any
  zoom).
- **Fixed for now.** The two endpoints can become display settings later (for example
  `display.wobbleFrom` / `wobbleTo`, names to decide then) without breaking anything.

### Pixels per inch
`dpi` (canvas pixels per inch of paper at zoom 1, default 96) becomes `display.ppi`: pixels in the
image per inch of paper, as print prep and photography use it. "dpi" stays free for what the
machine puts on paper (a master's 600 dpi, export). The docs say it isn't the screen's physical
ppi: 96 is the web's standard inch.

### Moving over (through the beta; removed at 1.0)
| Before | Now |
|---|---|
| `quality: "fast"` (default) | `display.quality: "fast"`; the default is now `"normal"` |
| `quality: "full"` | `display.quality: "full"` |
| `maxDensity: n` | `display.pixelDensity: n` |
| `antialias` | `display.antialias` |
| `dpi` | `display.ppi` |
| `press.view.exact = true` | `press.display.zoomedOut = "exact"` |
| `press.view.show` | `press.display.show` |

The old names keep working as aliases, with a warning once.

## Consequences
- Sketches and apps that set nothing get 2× separations: crisp type, four times the separation
  pixels of the old default. On the owner's iPhone 15 the spike ran smoothly in every mode, `"full"`
  included; weaker devices keep `"fast"` one word away.
- Zoomed far out, the board reads as clean tone and type rather than coarse dots.
- The docs describe separations and masters as above, and the places that call a drum a "master"
  are corrected (see the open question).

## Names
`masterDensity` for now, though the drums hold separations (masters exist only inside the print):
"master" is the more familiar riso word. The docs describe what it controls in the exact terms
above; renaming it to `separationDensity` stays open until 1.0.
