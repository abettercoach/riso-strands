# Architecture

The current design, kept short. **Living doc:** any PR that accepts an ADR updates this file.
The *why* behind each part is in the linked ADR.

Packaging, build and tests aren't decided yet (the packaging ADR, #6). Background:
`reference/riso-handoff/HANDOFF.md` and `docs/notes/engines-and-options.md`.

## How a frame works
1. **The sketch draws into drums.** Each drum (one ink) is a `p5.Framebuffer`, 4× MSAA by
   default. The sketch draws grayscale coverage into it with ordinary p5 calls (white = full ink),
   in p5 instance mode. Up to 6 drums in M1. *(ADR-0003)*
2. **The CPU updates the ink colors** only when inks, print order or density change: the color
   of every overlap (2^N for N drums), from measured spectra with print order and trapping.
   *(ADR-0003)*
3. **The print shader runs once, drawn straight to the canvas** (no `filter()`). Per pixel it:
   - applies misregistration
   - reads each drum's coverage and screens it into dots or another screen
   - applies the texture effects
   - blends the overlap colors by coverage, with Yule–Nielsen
   *(ADR-0003)*
4. **Texture effects come from textures, not `noise()`.** Fields that don't change are baked
   once per size, zoom or export tile. Animated fields ("boil") read a shipped tileable noise
   texture, shifted by the seed. The boil controls (#15) decide which is which. *(ADR-0003)*
5. **Export renders in tiles** sized from the device's limits, read back per tile. *(ADR-0003)*

## Pieces

| Piece | Language | Role | Decided in |
|---|---|---|---|
| Color model | JS (no p5) | Ink spectra → overlap colors (Neugebauer); later a spectral-12 path for >6 drums | ADR-0003 |
| Shader generator | JS + p5.strands | Builds the print shader per configuration (drum count, screen modes) | ADR-0003 |
| Drums | p5 | One `p5.Framebuffer` per ink, drawn by the sketch | ADR-0003 |
| Texture fields | p5.strands + asset | Bake pass for static fields; shipped noise texture for animated ones | ADR-0003 |
| Export | JS | Tiled render + readback | ADR-0003 |
| Color-data scripts | Python (colour-science 0.4.7) | Produce the ink spectra (`reference/riso-handoff/color-data/`) | handoff |

## Data
- **Ink spectra:** 36 bands, 380–730 nm, per ink (measured or fitted), with provenance. Their
  license is unsettled (#8).
- **Noise texture:** one tileable RGBA image shipped with the library (format and size: packaging
  ADR).
