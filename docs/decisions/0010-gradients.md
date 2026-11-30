# ADR-0010: Gradients in swatches

- **Status:** Accepted, 2026-11-30
- **Deciders:** Owner
- **Issue:** #48
- **Number:** provisional; ADR-0009 (the press's view) is on another branch. Renumber at merge if
  they land in the other order.

## Context
A swatch draws a shape once and writes it into several drums, each at a fixed amount. Its mask is
both coverage and tone (cover: `mix(drum, amount, mask)`), so the only fade today is drawing the
shape in grays: a fade from whatever ink is already there to the amount, not from one amount to
another. It also needs per-vertex colors or a custom shader in WEBGL, and a triangle fan for a
radial fade. A blend between two inks needs two swatches with masks m and 1 − m.

The canvas prototype keeps coverage (the antialiased edge) and amount apart, so any object fades
from one amount to another, linear along an angle or radial, in any mode, with knockout; real cards
use it.

On a riso the gradient lives in the artwork: each ink's grayscale separation holds it, and the
master halftones it. There is no fade setting on the machine.

## Decision
**An ink's amount in a swatch can be a gradient**, per ink:
```js
const sky = press.swatch({
  blue: riso.gradient(1, 0, { angle: 90 }),    // 100% → 0%, top to bottom
  yellow: riso.gradient(0, 0.8, { angle: 90 }), // the other way: blue turns into yellow
}, { over: [x, y, w, h] });
sky.draw(() => p.rect(x, y, w, h));
```
- `riso.gradient(from, to, options)`, top level of the library (it doesn't depend on a press).
  `angle` (degrees, 0 = left to right, 90 = top to bottom) for a linear gradient; `radial: true`
  for one from the center of the area out to its edge. Two values for now; more stops later if
  needed, without breaking this form.
- `over`, a swatch option, is the area the gradients run across:
  - `[x, y, w, h]` in the press's units (sheet units, ADR-0009);
  - omitted: the whole sheet;
  - `"drawn"`: the box of what `draw()` actually drew. Measuring it reads the drawn mask back from
    the GPU, which stalls the frame until the GPU catches up: roughly a millisecond or more per
    swatch draw, more on phones. Fine for a drawing made once; not for hundreds of objects a frame,
    where the app (or the object layer, #50) passes the box it already knows.
- Coverage stays the shape's edge; the gradient changes only the amount. Works in every mode
  (cover, add, invert), with knockout and with `overlap`.
- Nothing changes in the press: each drum's screen halftones the gradient, as the master would.

**Where the names come from (rule 11).** *Gradient* is what riso studios' file-prep guides call it
(e.g. MICA's riso file preparation, College for Creative Studies' imaging center: the Riso's "two
gradient techniques", Good Press's file preparation). *Linear* and *radial* are the usual names in
design tools. *Over* reads as "the gradient runs over this area".

## Consequences
- A swatch's amounts become per-pixel in the compose pass: each write carries from, to, the
  gradient's kind and angle, and its area. This goes with making the compose shader compile once
  (#47): amounts and gradients become uniforms or data, not a new shader per pattern of writes.
- `over: "drawn"` needs a readback path in the composer; its cost is documented on the option.
- The object layer (#50) uses the same gradient values and computes `over` from each object's box.
