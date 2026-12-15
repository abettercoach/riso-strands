# drumroll

Risograph printing, live in the browser. drumroll gives p5.js sketches the look of a real
risograph print, drawn on the GPU every frame: the colors of Riso's inks, printed one over
another as they are on paper, halftone screens, misregistration, and the texture of paper and
ink. Anything in it can move.

![Three inks on cream paper: a pink gradient in dots, blue bars in lines and a yellow sun in grain, printing purple, green and coral where they overlap](docs/images/print.jpg)

## What's a risograph?
A risograph prints one ink at a time, each from its own drum, through a stencil (the master).
The inks are see-through, so where two overlap you get a third color. The drums never line up
exactly, so each color lands a little off (misregistration). Grays print as patterns of dots,
lines or grain (screens). drumroll does all of this as you draw, so a sketch looks printed.

## Try it in the p5 editor
Make a new sketch at [editor.p5js.org](https://editor.p5js.org). In `index.html`, load p5 2.4 or
newer, then drumroll:

```html
<script src="https://cdn.jsdelivr.net/npm/p5@2.4.0/lib/p5.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/drumroll-p5@0.4/dist/drumroll-p5.min.js"></script>
```

Then put this in `sketch.js`:

```js
let press, plum;

function setup() {
  createCanvas(600, 400, WEBGL); // drumroll prints onto a WEBGL canvas
  press = riso.createPress({ inks: ["fluorescentPink", "blue", "yellow"], paper: "natural" });
  plum = press.swatch({ fluorescentPink: 0.8, blue: 0.5 }); // a color made of ink amounts
}

function draw() {
  press.clear();

  // Draw straight onto one drum: white is full ink, grays are lighter tints.
  press.drum("yellow").draw(() => {
    noStroke();
    fill(255);
    rect(-260, -180, 520, 90);
  });

  // A swatch draws into every drum it names: here, pink and blue.
  plum.draw(() => circle(sin(millis() / 1000) * 150, 40, 200));

  press.print();
}
```

This is the [`hello`](examples/hello) example. Every example is a sketch like it, ready to paste
into the editor.

## Install
```sh
npm install drumroll-p5 p5
```

```js
import p5 from "p5";
import { createPress } from "drumroll-p5";

new p5((p) => {
  let press;
  p.setup = () => {
    p.createCanvas(600, 400, p.WEBGL);
    press = createPress(p, { inks: ["blue", "yellow"] });
  };
  p.draw = () => {
    // draw into press.drum(...) or with swatches, then:
    press.print();
  };
});
```

In instance mode, pass the sketch as the first argument: `createPress(p, options)`. The
single-file build (`drumroll-p5.js`) adds one global, `riso`, with the same functions.

## The ideas, in riso words
- **Inks:** one to six of Riso's 77 inks (`riso.inks`), or your own. Nine are measured from real
  prints; the others are fitted to Riso's published colors, so they're close but approximate. They
  print in order, so a later ink sits on top of an earlier one, as on paper.
- **Drums:** one for each ink. You draw into a drum with ordinary p5 calls: white is full ink,
  gray is a tint.
- **Swatches:** a color made of ink amounts, such as `{ fluorescentPink: 0.8, blue: 0.5 }`.
  Drawing with a swatch puts each ink on its own drum.
- **Screens:** how a drum turns grays into ink: round dots, square dots, chains, lines, Riso's
  grain, an ordered dither, or flat tints.
- **Misregistration:** how far each drum's print lands from where it should, as an offset and a
  turn.
- **Paper:** its color, and texture effects for the paper and the ink.

Every one of these can change from one frame to the next. The full list of options is in
[`packages/drumroll-p5`](packages/drumroll-p5/README.md).

## Examples
Each is an `index.html` and a `sketch.js`: paste both into a new editor sketch, or run `just dev`
to see them all at http://localhost:8000/examples/ ([more](examples/README.md)).

| Example | What it shows |
|---|---|
| [`hello`](examples/hello) | The smallest sketch: one drum drawn straight, and a swatch |
| [`press`](examples/press) | Three inks, one drawing on each drum; the mouse pushes blue out of register; keys show each drum's master |
| [`swatches`](examples/swatches) | Colors made of ink amounts, overprinting and knocking out |
| [`gradients`](examples/gradients) | Gradients inside swatches |
| [`screens`](examples/screens) | Every screen, side by side |
| [`pinned`](examples/pinned) | Drawing that stays put on the screen while the sheet moves |
| [`ideas`](examples/ideas) | Six sketches, each on one idea shared by a generative artist and a riso maker |

## Packages
| Package | What it is |
|---|---|
| [`drumroll-p5`](packages/drumroll-p5) | The p5 add-on. Start here. |
| [`drumroll`](packages/drumroll) | The engine underneath: the ink color model and the print, in WebGL2, without p5 |

## Speed
drumroll is built to print every frame. The print is one pass over the canvas, and each drum's
drawing is one more. `display.quality` trades sharpness for speed when a page needs it, on a
phone for example.

## Status
0.x: usable, but names can still change before 1.0. Not yet: artwork (type set from font files,
patterns, frames with their own inks and screens, cards you can pick up), export at 600 dpi for
printing on a real machine, and images.

## Working on it
[mise](https://mise.jdx.dev) installs the tools; then `just setup` once, `just dev` for the
examples, and `just check` for lint, types and every test.

## License
drumroll is anti-capitalist software, under the
[Anti-Capitalist Software License v1.4](LICENSE): individuals, non-profits, schools and
worker-owned co-operatives may use, change and sell it. It isn't open source. The parts by others
inside it keep their own licenses (MIT and BSD; see the notices in each package).

## Credits
Inspired by [p5.riso](https://antiboredom.github.io/p5.riso/), by Sam Lavigne and Tega Brain;
drumroll contains none of its code. Measured ink spectra: the Exploriso color profiles by Studio
Tillack Knöll, Sven Tillack (MIT, with their permission), extracted with hafacc/color-separation.
Ink names and colors from riso-colors (MIT). Details in
[`packages/drumroll-p5/NOTICE.md`](packages/drumroll-p5/NOTICE.md).
