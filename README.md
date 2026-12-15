# riso-strands

**riso.strands** (to be renamed drumroll): a real-time risograph look for the web, on the GPU: measured ink color with print
order and trapping, misregistration, halftone screens, paper and ink texture, physical units, and riso
settings you can animate every frame. For p5.js 2.x. Inspired by p5.riso, by Sam Lavigne and Tega
Brain.

**Status: 0.3.0-fresh.6.** Usable and measured, but names can still change before 1.0. Since
0.2.0-beta.5 artwork is drawn by the library's own WebGL2 engine (drumroll, ADR-0020): every frame
whole, every ink in one pass, skipping what a card on top hides. In an app on an iPhone 15,
dragging cards ran at 20 frames a second with beta.5 and at 58 with 0.3.0-fresh.5 (separate
sessions). A placed artwork can also print as its own run, with its
own tint, inks, screens, registration and paper ([`packages/artwork`](packages/artwork/README.md)).
Not yet: 600 dpi export, image separation.
This is the working repo. The library goes public as `drumroll`, a fresh repo made from this one,
and this repo goes private once that is live.

## A sketch
```html
<script src="https://cdn.jsdelivr.net/npm/p5@2.4.0/lib/p5.min.js"></script>
<script src="riso-strands.js"></script>
<script>
  new p5((p) => {
    let press, plum;

    p.setup = () => {
      p.createCanvas(600, 400, p.WEBGL); // the press prints onto a WEBGL canvas
      press = riso.createPress(p, { inks: ["fluorescentPink", "blue", "yellow"], paper: "natural" });
      plum = press.swatch({ fluorescentPink: 0.8, blue: 0.5 }); // a color made of ink amounts
    };

    p.draw = () => {
      press.clear();
      // Straight onto one drum: white is full ink, grays are tints.
      press.drum("yellow").draw(() => {
        p.noStroke();
        p.fill(255);
        p.rect(-260, -180, 520, 90);
      });
      // A swatch: drawn once, written into each drum it names.
      plum.draw(() => p.circle(Math.sin(p.millis() / 1000) * 150, 40, 200));
      press.print();
    };
  });
</script>
```
As a module: `import { createPress } from "riso-strands"`. In global mode, leave out `p`:
`riso.createPress({ inks: [...] })`.

## What you can change
**Build options** (`createPress(p, options)`; changing one rebuilds the shader):
`inks` (1–6 of the 77 measured inks in `riso.inks`, or custom), `screens` (per drum, below),
`effects`, `units` (`"mm"`, `"in"`, `"px"`), `lpi`, `seed`, and the starting `view` and
`display` (below).

**Screens**, the way each drum turns grays into ink (`examples/screens` shows them all):

| Screen | What prints |
|---|---|
| `"dot"` (default) | Round dots that meet at 50% and turn into round holes |
| `"square"` | Square dots, corners meeting at 50% in a checkerboard |
| `"elliptical"` | Elliptical (chain) dots, linking into chains at 40% and 60% |
| `"line"` | Lines that thicken with the tone |
| `"grain"` | Riso's grain screen: fine scattered dots, one per 1/120 inch |
| `"bayer"` | Ordered dither: a Bayer 8×8 pattern of square dots, one per screen cell, square to the sheet |
| `"solid"` | No screen: grays print as flat tints |

`drum.screen.lpi` sets the size of every screen but grain (fixed, like the machine's), and
`drum.screen.angle` turns the halftones (bayer is printed square). Every screen inks exactly the
area its gray asks for. Ordered dither on several drums interlocks rather than overlapping at
random, as dithered separations do on a press.

**Live**, any frame:
- `press.paper` (a name from `riso.papers` or `[r, g, b]`), `press.order` (print order),
  `press.seed`, `press.time` (drives the boil, for recordings).
- Per drum (`press.drum(i | inkName)`): `ink`, `density`, `offset` and `rotation`
  (misregistration), `screen.angle`, `screen.lpi`, `visible`, `invert`.
- Drawing straight into a drum (your own shader, for example): take `drum.framebuffer`, draw,
  then call `drum.touch()`. Red is the ink (white = full). Gray (red = green = blue) prints on the
  sheet; to draw pinned, write green 1 and blue 0.
- Swatches (`press.swatch(amounts, { mode, knockout, overlap, over })`): modes `cover`, `add`,
  `invert`; `knockout` clears the other inks under the shape; `overlap` hides the paper gaps
  misregistration opens (negative: opens a paper gap). An amount can be a gradient,
  `riso.gradient(from, to, { angle | radial })`, across `over` (`[x, y, w, h]` as you draw, the
  sheet if omitted, or `"drawn"`). `swatch.amounts` can change between draws
  (`examples/gradients`).
- `press.effects`: strengths 0–1 for `edges`, `tooth`, `paperTexture`, `pinholes`, `streaks`,
  `drift`, `mottle` (off by default); `false` leaves one out of the shader. `edges` is the
  stencil's cut edge: fine raggedness, and a wander of up to about 0.065 mm on the paper that
  shows as you zoom in (none at zoom 0.4, all of it from zoom 2).
- `press.boil`: `rate` (new pulls per second, default 12, 0 freezes), which effects change per
  pull, and `registration` jitter.
- **Where you're looking**, `press.view`: `x`, `y`, `zoom` pan and zoom the print over the sheet,
  its texture anchored to the sheet. `pinned: true` on a swatch or a drum draw keeps that drawing
  put on the screen. Option: `sheet` (`[w, h]`).
- **How this screen renders it**, `press.display` (ADR-0013):
  - `quality`: `"full"`, `"normal"` (default), `"fast"` or `"fastest"`, from sharpest to
    quickest. It sets the two densities below unless you set them.
  - `pixelDensity`: device pixels per canvas pixel for the print (dots, inks, texture):
    `"device"` or a number, never above the device's.
  - `masterDensity`: how sharply the separations (the shapes and type in the drums) are drawn:
    `"dense"` (as the print), `"light"` (one step lower) or `"lightest"` (1).
  - `zoomedOut`: detail too small for the screen: `"fade"` (default; the screen fades into its
    tone, as a print does from across a room), `"coarsen"` (the ruling doubles so dots stay
    visible) or `"exact"` (the true ruling and texture at any zoom, moiré and all).
  - `ppi`: canvas pixels per inch of paper at zoom 1 (default 96, the web's inch; not your
    screen's physical ppi). `antialias`. `show`: `"print"` or one drum's master.
  - `texture`: `"sheet"` (default; the paper's and the ink's texture sit on the sheet with the
    screens) or `"canvas"` (held still on the canvas and sized by the zoom).
  - The old `quality`, `dpi`, `antialias`, `maxDensity`, `view.exact` and `view.show` still
    work through the beta, with a warning once.
- `press.color(...inks)`: the p5 color one ink or an overprint prints, solid on the paper, at the
  current densities and order (no inks: the paper). `press.lightness(...inks)`: its L\* (0–100).

The full design: [`docs/architecture.md`](docs/architecture.md); the API decisions:
[ADR-0005](docs/decisions/0005-press-api.md) and [ADR-0006](docs/decisions/0006-press-api-at-alpha.md).

## Speed
The print is one shader pass; swatches and drum drawing cost one pass per drum per frame, and
artwork two passes for all its inks together.
`display.quality` trades look for speed. `"normal"` (the default) prints and draws the
separations at 2× (or the device's density, if lower): crisp dots and type. `"fast"` draws the
separations at 1×, a quarter of the pixels, for apps that move a lot of artwork on weak devices
(softer type); `"fastest"` prints at 1× too; `"full"` uses the screen's full density. On an
iPhone 15 every preset held 60 fps on the artwork example. The examples show a perf meter
(`?perf=0` hides it).

p5 makes a WEBGL canvas multisampled, and keeps its picture after showing it. The print needs
neither (each pull fills the canvas with one image), and a GPU pays for both on every frame at the
canvas's full size. A sketch that draws nothing else straight onto the canvas can switch them off
right after `createCanvas`, before the press is made (p5 makes the canvas again):

```js
p.createCanvas(600, 400, p.WEBGL);
p.setAttributes({ antialias: false, preserveDrawingBuffer: false });
```

The print comes out the same. In an app on an iPhone 15 it took 1.8 to 2.0 ms off a 22 ms frame.
What changes is p5's own reading of the canvas: `loadPixels()` refuses without the kept picture,
and a canvas copied or saved later than the turn that drew it can come out empty. Shapes a sketch
draws itself straight onto the canvas lose p5's smoothing.

## Using it from another repo (while private)
`just pack` builds `release/riso-strands-<version>.zip`: `riso-strands.js` (one file, global
`riso`) and `riso-strands-artwork.js` (adds `riso.artwork`), their `.min.js` and `.esm.js`
builds, the license, the notices and the changelog. Copy the files you need into your project
(load p5 2.4.0 or later first, then the press, then artwork) and keep `LICENSE` and `NOTICE.md`
with them.

## Working on it
`just dev` serves the examples at http://localhost:8000/examples/; `just check` runs lint,
types and all tests. Agents and contributors: start with [`AGENTS.md`](AGENTS.md).
Prototype background: [`reference/riso-handoff/HANDOFF.md`](reference/riso-handoff/HANDOFF.md).

## License
riso.strands is anti-capitalist software, under the
[Anti-Capitalist Software License v1.4](LICENSE) ([ADR-0022](docs/decisions/0022-license.md)):
individuals, non-profits, schools and worker-owned co-operatives may use, change and sell it. It
isn't open source. The parts by others inside it keep their own licenses (MIT and BSD; see the
notices below).

## Credits
Inspired by [p5.riso](https://antiboredom.github.io/p5.riso/), by Sam Lavigne and Tega Brain. riso.strands contains no p5.riso
code. Measured ink spectra: the Exploriso colour profiles by Studio Tillack Knöll, Sven Tillack
(MIT, with their permission), extracted with hafacc/color-separation. Ink names and colors from
riso-colors (MIT). Details in `packages/riso-strands/NOTICE.md`.
