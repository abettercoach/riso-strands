# Pairs

Five sketches, each pairing a risograph maker with a generative artist who shares an idea with
them. They are homages in spirit, not copies of any work. Click a sketch for a new seed (in
`lieberman-menard`, to change speed).

| Sketch                  | Pair                            | What they share                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `molnar-knust.html`     | Vera Molnár × Knust/Extrapool   | Both took up a machine early (the plotter; stencil duplicators) and made its small imprecision part of the work. Molnár's "1% of Disorder" (1976) shakes concentric squares; her _(Des)Ordres_ removes squares from a grid. Knust began as an artist-run stencil workshop in Nijmegen in the early 1980s and is credited with laying the ground for the riso revival. |
| `hobbs-schuurman.html`  | Tyler Hobbs × Michiel Schuurman | Form from direction and density, with no drawn edge. Hobbs builds images from flow fields (his essay; _Fidenza_). Schuurman, an abstract artist who prints with riso, says he never uses outlines and works in gradients.                                                                                                                                             |
| `lieberman-menard.html` | Zach Lieberman × Nicolas Ménard | Animation as many small, imperfect drawings. Lieberman has posted an animated code sketch nearly every day for about a decade. For _Somewhere_ (2013), Ménard printed the frames on a risograph and scanned them back.                                                                                                                                                |
| `mohr-schimautz.html`   | Manfred Mohr × Julia Schimautz  | Shapes found by moving geometry. Mohr has rotated and projected the hypercube since the 1970s to generate signs. Schimautz works in geometric shapes and animation, printed with riso.                                                                                                                                                                                |
| `reas-hato.html`        | Casey Reas × Hato Press         | Instructions as the work. Each of Reas's _Process_ pieces is an English instruction, then software that carries it out (after Sol LeWitt). Hato is a riso press and publisher that is also a design studio and a programming lab (Hato Labo), and runs workshops to get people making.                                                                                |

What each sketch uses from the library:

- `molnar-knust`: two drums drawn directly, drum offset as live misregistration, slow boil.
- `hobbs-schuurman`: three swatches with partial grays (gradients), grain screens, overprint.
- `lieberman-menard`: everything redrawn per frame, boil at 12 pulls a second with registration
  jitter.
- `mohr-schimautz`: swatches in `add` mode overprinting, heavy and hairline strokes.
- `reas-hato`: drums never cleared (`draw(fn, { clear: false })`) and translucent strokes, so ink
  builds up.

## Sources

- Molnár: [Toledo Museum, _(Des)Ordres_](https://infiniteimages.toledomuseum.org/collection/desordres);
  [Galerie Ropac, obituary](https://ropac.net/news/1609-vera-molnar-pioneer-of-computer-art-dies-at-experimenting-with-algorithms-she-began-to-employ-the/)
- Knust/Extrapool: [Miss Read](https://missread.com/exhibitor/knust-extrapool-2);
  [WePresent, the risograph](https://wepresent.wetransfer.com/stories/tools-of-the-trade-risograph)
- Hobbs: [Flow Fields](https://tylerxhobbs.com/words/flow-fields);
  [Toledo Museum, _Fidenza_](https://infiniteimages.toledomuseum.org/artwork/fidenza-370)
- Schuurman: [It's Nice That](https://www.itsnicethat.com/articles/michiel-schuurman-master-waster-work-illustration-291118)
- Ménard: [It's Nice That, _Somewhere_](https://www.itsnicethat.com/articles/nicolas-menard-somewhere-elsewhere);
  [The Creators Project](https://thecreatorsproject.vice.com/blog/get-lost-in-somewhere-a-galactic-illustration-based-animation-with-an-8-bit-heart)
- Lieberman: [Layer, interview](https://layer.com/artists/zach-lieberman/interview);
  [debug view art](https://debugviewart.substack.com)
- Mohr: [Wikipedia](https://en.wikipedia.org/wiki/Manfred_Mohr);
  [Digital Art Museum](https://dam.org/museum/artists_ui/artists/mohr-manfred/)
- Schimautz: [Rhythm, interview](https://au.rhythmlivin.com/blogs/journal/geometry-in-motion-in-conversation-with-julia-schimautz);
  [It's Nice That](https://www.itsnicethat.com/articles/julia-schimautz-project-animation-021122)
- Reas: [Process](https://reas.com/process); [Process Compendium](https://gray.reas.com/compendium_text/)
- Hato: [Wikipedia](https://en.wikipedia.org/wiki/Hato_Press);
  [Elephant, Studio Hato](https://elephant.art/the-design-studio-that-wants-to-reconnect-people-to-creativity)
