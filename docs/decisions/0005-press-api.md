# ADR-0005: The press API

- **Status:** Proposed
- **Deciders:** Owner
- **Issue:** #26 (with #15, boil controls). Builds on ADR-0003 (drums and the print pass) and
  ADR-0004 (one global, `riso`).

## Context
The public API is the owner's call (working agreement). This is a proposal to react to, based on
HANDOFF §8.2, ADR-0003 and #15. Three facts from the spikes shape it:
- A drum is a `p5.Framebuffer`. The sketch draws into it with ordinary p5 calls.
- Anything that is a shader uniform can change every frame for free. Anything compiled into the
  shader (drum count, screen type, which effects exist) costs a rebuild of tens of milliseconds.
  So the API separates **live** properties from **build** options.
- The library adds one global, `riso`, and nothing to `p5.prototype`.

## Proposal

### A sketch
```js
new p5((p) => {
  let press;

  p.setup = () => {
    p.createCanvas(800, 600, p.WEBGL);         // the press prints onto a WEBGL canvas
    press = riso.createPress(p, {
      inks: ["fluorescentPink", "blue", "yellow"],   // one drum per ink, up to 6
      paper: "natural",                               // a paper name or [r, g, b]
      units: "mm",                                    // units for offsets and screens
    });
  };

  p.draw = () => {
    const t = p.millis() / 1000;

    press.drum(0).draw(() => {                 // clears the drum to no ink, then draws
      p.fill(255);                             // white = full ink, gray = a tint
      p.circle(p.sin(t) * 200, 0, 300);
    });
    press.drum("blue").draw(() => p.rect(-100, -100, 200, 200));   // by index or ink name

    press.drum(1).offset = [p.sin(t) * 0.5, 0];   // live: misregistration in mm
    press.drum(2).screen.angle = t * 10;          // live: screen angle in degrees

    press.print();                             // draws the print onto the canvas
  };
});
```
Global mode is the same without `p.`: `riso.createPress({ inks: [...] })` finds the running sketch.

### The press
`riso.createPress(p, options)` returns a press. **Build options** (changing one later rebuilds
the shader, so set them once):

| Option | Default | What |
|---|---|---|
| `inks` | required | 1–6 ink names or custom inks. The count is fixed; the inks themselves can change live |
| `screens` | `"dot"` per drum | `"dot"`, `"grain"`, `"line"` or `"solid"` per drum (screen *type* is compiled in) |
| `effects` | all on | Which texture effects exist at all: `grain`, `pinholes`, `streaks`, `mottle`, `edges`, `paperTexture` |
| `quality` | `"auto"` | `"full"`, `"fast"` or `"auto"` (picks by device, e.g. fewer effects on phones) |
| `antialias` | `4` | MSAA samples for the drums (ADR-0003) |
| `units` | `"mm"` | `"mm"`, `"in"` or `"px"` for offsets and screen sizes |
| `dpi` | screen's | How many canvas pixels a physical inch is |

**Live properties** (plain values; set them any time, including every frame):

| Property | What |
|---|---|
| `press.paper` | Paper name or `[r, g, b]` |
| `press.order` | Print order as drum indices, e.g. `[2, 0, 1]` (first printed first) |
| `press.boil` | Boil controls, below |
| `press.seed` | The random seed for the print texture. Set it for repeatable prints |

**Methods:** `press.drum(i | inkName)`, `press.print(target?)` (onto the canvas, or into a
`p5.Framebuffer`), `press.resize()` (follows the canvas by default), `press.remove()`.

### A drum
`press.drum(i)` returns the same drum object every time.

| Member | Live? | What |
|---|---|---|
| `drum.draw(fn)` | | Clears to no ink, calls `fn` with drawing aimed at the drum, restores. `drum.draw(fn, { clear: false })` keeps what's there |
| `drum.framebuffer` | | The `p5.Framebuffer`, for `begin()` / `end()`, or to use as a texture |
| `drum.ink` | live | Ink name or custom ink (recomputes the overlap colors on the CPU, under 1 ms) |
| `drum.density` | live | Ink film thickness, 1 = normal |
| `drum.offset` | live | Misregistration `[x, y]` in `units` |
| `drum.rotation` | live | Misregistration rotation in degrees |
| `drum.screen.angle`, `drum.screen.size` | live | Screen angle (degrees) and cell size (in `units`; see question 4) |
| `drum.visible` | live | Show or hide the drum |

### Boil (#15)
Boil is how the print changes from pull to pull: grain, pinholes, streaks, drift, mottling.

```js
press.boil = { rate: 12 };                    // 12 new "pulls" per second (default)
press.boil = { rate: 0 };                     // frozen: one pull, held
press.boil = { rate: 8, streaks: false };     // only some effects boil; the rest stay fixed
press.boil = { rate: 8, drift: 0.3 };         // or an amount per effect (0–1)
```
- `rate` is separate from the sketch's frame rate. At 60 fps and `rate: 12`, the texture changes
  every 5th frame.
- An effect that doesn't boil is baked once (cheaper).
- If nothing boils and no drum or live property changed, `press.print()` skips the work and
  redraws the last print.
- Export always uses `seed` with boil frozen, so exports are repeatable.

### Custom inks
```js
riso.inks                         // the ink table: { blue: { name, hex, measured, ... }, ... }
riso.ink({ name: "My ink", hex: "#3a7bd5" })                // fitted from a color (approximate)
riso.ink({ name: "Measured", solid: [...36], paper: [...36] })  // from spectra
```

### Export (M1 names only; the code comes later)
- `press.exportPrint({ width: 210, height: 297, dpi: 600 })`: the whole print as a PNG `Blob`,
  rendered in tiles (ADR-0003).
- `press.exportMasters({ dpi: 600 })`: one grayscale PNG per drum, for printing on a real riso.

## Questions for the owner
1. **Names:** `createPress` / `drum` / `print`, or other words? (They live on `riso` and the
   press object, so they can't collide with p5's own `print()`.)
2. **Coverage:** white = full ink (ADR-0003), so `fill(255)` inks. Or black = full ink, like ink
   on paper?
3. **`drum.draw(fn)`** as the main way to draw, with `drum.framebuffer` for advanced use. Or
   `drum.begin()` / `drum.end()` like p5's framebuffers?
4. **Screen size:** in `units` (mm cell size) or in lpi (lines per inch, the riso convention)?
5. **Boil defaults:** on at 12 pulls per second, or off by default?
6. **Live inks:** should changing `drum.ink` be allowed live (it's cheap), or fixed like the
   count?

## Consequences
- The shader generator (#25) compiles from the build options and reads live properties as
  uniforms every frame.
- Every build option is a rebuild. The docs must say which is which.
- The names here become the public API at M4. Until then they can change.
