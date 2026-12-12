# ADR-NNNN: The print reads its still fields live: nothing is baked

- **Status:** Proposed, 2026-12-12
- **Deciders:** Owner
- **Supersedes:** ADR-0003's decision 7 (still fields baked into textures) and its consequence about
  bake time, for drumroll's print. ADR-0005's "an effect that doesn't boil is baked once (cheaper)"
  no longer describes it. The API of both stays as it is.
- **Evidence:** `tools/print-ab/bake.html` (the controlled test) and `tools/bench-app/` (recordings
  of an app), run on the owner's iPhone on 2026-12-12; spike 05 for the numbers the bake was
  decided on

## Context
The texture fields that don't change between pulls (paper texture, tooth, ragged edges, pinholes)
have been baked into textures since ADR-0003. Spike 05 measured that on the iPhone with the
prototype's shader at 1080p: 5 ms a print baked, 17 ms with every field read from the noise
texture. A bake cost 94 ms and was expected on resize, zoom change or export only.

ADR-0009 then gave the press a view. The bake moved onto the sheet, covering the view plus a
margin, and is made again when the view leaves that area or crosses a zoom step. How the bake
followed the zoom was left to the PR, and its cost while zooming was not measured on the phone.

Measured now, with drumroll's print (786 × 1390, 5 inks, the app's effects):

| Per print, on the iPhone | ms |
|---|---|
| View still, fields baked | 1.6–2.0 |
| Nothing baked (every field read from the noise texture) | 1.4 |
| Baked again, textures the same size (a pan past the margin) | 25 |
| Baked again, textures a new size (a zoom step) | 43–45 |

The first two rows are the same at every zoom from 0.25 to 4.

In the app, zooming baked again 2.7 times a second. Those frames took 68 ms to the next frame
against 25 for the others, and were 65 of the 69 frames over 42 ms. With nothing baked, the same
gesture ran at 37–39 frames a second against 28, with no print step over 19 ms (72 with the bake).

Built into the engine as two builds a change apart (0.3.0-fresh.1 bakes, 0.3.0-fresh.2 doesn't), in
the app on the iPhone: zooming at 41 frames a second against 27, 0.6% of zooming frames over 42 ms
against 23%, the slowest print step 21 ms against 98.

The picture is the same within what the two prints already differ by: against today's print, 304
to 418 of 2.46 million pixels differ by more than 2 levels with nothing baked, 200 to 311 with the
bake (the Mac, an app's page, the pull held still).

Why reading live is now the cheaper way was not isolated. Spike 05 timed the prototype's shader
through p5; drumroll's print is a different shader with its own noise texture.

## Decision
Drumroll's print reads every texture field from the noise texture on every print. It bakes nothing:
not per size, per zoom step, per view, nor per export tile. What boils and what holds still stays
the sketch's choice (`press.boil`); it only decides whether a field's position changes per pull.

Today's print (p5.strands) keeps its bake until drumroll's print replaces it.

## Consequences
- Zooming and panning cost the same as any other print. Nothing is made again when the view moves.
- The baked textures and their memory go, with the code that sized, placed and remade them
  (`bakeRegion`, `bakeTransform`, the bake shaders, the still samplers in the print shader).
- Changing what boils no longer rebuilds anything but the print shader's own variant.
- Export needs no bake per tile.
- Not yet checked: the look side by side at each zoom by the owner's eye, the same test with six
  inks, and a GPU other than Apple's. Each is checked before the bake's code is deleted.
- `docs/architecture.md` item 4 is rewritten when this is accepted (it says a live field costs
  about 3× the shader time, which the phone contradicts for drumroll's print).
