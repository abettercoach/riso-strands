# riso-strands-artwork

Artwork for [riso.strands](../riso-strands): shapes, type, cut patterns, gradients, frames and
masks as plain JSON ([the schema](../../docs/artwork-schema.md)), printed by a press (ADR-0011).
It draws the press's plates with drumroll's artwork passes, every ink at once (ADR-0020).

```html
<script src="p5.min.js"></script>
<script src="riso-strands.js"></script>
<script src="riso-strands-artwork.js"></script>
<script>
  new p5((p) => {
    let press, art;
    p.setup = () => {
      p.createCanvas(800, 600, p.WEBGL);
      press = riso.createPress(p, { inks: ["black", "blue"], units: "px" });
      art = riso.artwork(press, { fonts: [{ family: "Inter", weight: 700, url: "fonts/Inter-Bold.woff2" }] });
      const { artwork, errors } = riso.artwork.parse(cardJson, { untrusted: true });
      if (artwork) art.place(artwork, { x: 40, y: 40, scale: 0.5, rotate: -3 });
    };
    p.draw = () => {
      art.draw();
      press.print();
    };
  });
</script>
```

- `riso.artwork.parse(json, { untrusted })`: validates and upgrades; untrusted artwork loses
  unknown fields and is held to limits (`riso.artwork.LIMITS`).
- `riso.artwork.fromPrototype(card, { swatches })`: converts the canvas prototype's cards.
- `art.place(artwork, { x, y, scale, rotate, pinned, frame, run })` → `placed`;
  `placed.move({...})`, `placed.set(artwork)`, `placed.remove()`; `art.order([...])`. Both
  `place()` and `set()` take artwork from `parse()` as it is and parse anything else with the
  limits for untrusted artwork (`LIMITS`), or `{ limits }` given in their options; artwork you
  trust can be bigger.
- `run`: the placement prints as its own run, as a card printed separately and laid on the
  others. `tint` (0 to 1: every ink amount multiplied, as printing with less ink); its own `inks`
  per drum, by name; its own `screens` per drum (`kind`, `lpi`, `angle`); its own `registration`
  per drum (`offset` [x, y], `rotation`); its own `paper` (its overprints are measured on it);
  `ownSheet: true` keeps its screens and texture on it as it moves, turns and scales. Where
  placements meet, a pixel prints as the run of the top paper on it. Any number of runs.
- `art.draw()` draws the press's plates (replacing what the drums held); `await art.ready()`
  waits for fonts and type.
- Fonts: pass them as `fonts`, or load them yourself (a stylesheet, `FontFace`): type is set again
  as each finishes loading. `art.fontsChanged()` does that by hand.
- `art.hit(placed, x, y)` → `{ object, path, groups }`; `art.bounds(placed, path)`;
  `art.placedAt(x, y)`; `art.layoutText(textObject)` → lines with positions and widths.

Fonts come from the app; none ship with the package. Example: `examples/artwork/`.

Known limits: add and invert set the pinned mark only where they draw pinned; positions are
32-bit floats, so artwork a million pixels from the sheet's origin is placed to within 1/16 px; a
nested group's masks replace its parent's.
