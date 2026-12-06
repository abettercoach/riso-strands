# riso-strands-artwork

Artwork for [riso.strands](../riso-strands): shapes, type, cut patterns, gradients, frames and
masks as plain JSON ([the schema](../../docs/artwork-schema.md)), printed by a press. Built on p5
and the press's public API (ADR-0011).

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
- `art.place(artwork, { x, y, scale, rotate, pinned, frame })` → `placed`; `placed.move({...})`,
  `placed.set(artwork)`, `placed.remove()`; `art.order([...])`. Both `place()` and `set()` take
  artwork from `parse()` as it is and parse anything else with the limits for untrusted artwork
  (`LIMITS`), or `{ limits }` given in their options; a board you trust can be bigger.
- `art.draw()` draws into the drums (replacing them); `await art.ready()` waits for fonts and type.
- Fonts: pass them as `fonts`, or load them yourself (a stylesheet, `FontFace`): type is set again
  as each finishes loading. `art.fontsChanged()` does that by hand.
- `art.hit(placed, x, y)` → `{ object, path, groups }`; `art.bounds(placed, path)`;
  `art.placedAt(x, y)`; `art.layoutText(textObject)` → lines with positions and widths.

Fonts come from the app; none ship with the package. Example: `examples/artwork/`.

Known limits (beta): add and invert set the pinned mark only where they draw pinned; numbers are
packed to about five significant digits, so artwork far from the sheet's origin (beyond about
100,000 px) loses sub-pixel precision; a nested group's masks replace its parent's.
