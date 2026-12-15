# drumroll-p5

Risograph printing for p5.js 2.x sketches, live on the GPU. The overview, a first sketch and the
examples are in the [drumroll README](../../README.md); this page lists everything you can set.

```sh
npm install drumroll-p5 p5
```

Or load `drumroll-p5.min.js` after p5 for the global `riso`, from
`https://cdn.jsdelivr.net/npm/drumroll-p5`. In global mode, `riso.createPress({ inks: [...] })`;
in instance mode, `createPress(p, { inks: [...] })`.

## What you can set

**Build options** (`createPress(p, options)`; changing one rebuilds the shader): `inks` (1–6 of
Riso's 77 inks in `riso.inks`, nine measured and the rest fitted to Riso's published colors, or
your own), `screens` (per drum, below), `effects`, `units` (`"mm"`, `"in"`, `"px"`), `lpi`,
`seed`, and the starting `view` and `display` (below).

**Screens**, the way each drum turns grays into ink (the `screens` example shows them all):

| Screen            | What prints                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------- |
| `"dot"` (default) | Round dots that meet at 50% and turn into round holes                                        |
| `"square"`        | Square dots, corners meeting at 50% in a checkerboard                                        |
| `"elliptical"`    | Elliptical (chain) dots, linking into chains at 40% and 60%                                  |
| `"line"`          | Lines that thicken with the tone                                                             |
| `"grain"`         | Riso's grain screen: fine scattered dots, one per 1/120 inch                                 |
| `"bayer"`         | Ordered dither: a Bayer 8×8 pattern of square dots, one per screen cell, square to the sheet |
| `"solid"`         | No screen: grays print as flat tints                                                         |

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
  (the `gradients` example).
- `press.effects`: strengths 0–1 for `edges`, `tooth`, `paperTexture`, `pinholes`, `streaks`,
  `drift`, `mottle` (off by default); `false` leaves one out of the shader. `edges` is the
  stencil's cut edge: fine raggedness, and a wander of up to about 0.065 mm on the paper that
  shows as you zoom in (none at zoom 0.4, all of it from zoom 2).
- `press.boil`: `rate` (new pulls per second, default 12, 0 freezes), which effects change per
  pull, and `registration` jitter.
- **Where you're looking**, `press.view`: `x`, `y`, `zoom` pan and zoom the print over the sheet,
  its texture anchored to the sheet. `pinned: true` on a swatch or a drum draw keeps that drawing
  put on the screen. Option: `sheet` (`[w, h]`).
- **How this screen renders it**, `press.display`:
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
  - The older `quality`, `dpi`, `antialias`, `maxDensity`, `view.exact` and `view.show` still
    work, with a warning once.
- `press.color(...inks)`: the p5 color one ink or an overprint prints, solid on the paper, at the
  current densities and order (no inks: the paper). `press.lightness(...inks)`: its L\* (0–100).

## Speed

The print is one shader pass; swatches and drum drawing cost one pass per drum per frame, and
artwork two passes for all its inks together.
`display.quality` trades look for speed. `"normal"` (the default) prints and draws the
separations at 2× (or the device's density, if lower): crisp dots and type. `"fast"` draws the
separations at 1×, a quarter of the pixels, for apps that move a lot of artwork on weak devices
(softer type); `"fastest"` prints at 1× too; `"full"` uses the screen's full density. On an
iPhone 15 every preset held 60 fps on the artwork example. The repo's examples show a
performance meter (`?perf=0` hides it).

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

## License

Anti-Capitalist Software License v1.4 (`LICENSE`). Keep `LICENSE` and `NOTICE.md` with the files
when you copy them into a project.
