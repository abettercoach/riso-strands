# ADR (proposed): Drums and the print pass

- **Status:** Proposed, 2026-11-24
- **Deciders:** Owner
- **Issue:** #7. Evidence: spikes 01–05 (`spikes/*/README.md`), issues #2, #3, #4, #5, #16.

## Context
riso.strands takes what a sketch draws, one grayscale image per ink ("drum"), and prints it
as a risograph on the GPU every frame. The spikes measured the options on an Apple M5 Pro (Chrome)
and an iPhone 15 (Safari), which bracket the hardware we care about:

- **Drum input** (spike 02): GPU framebuffer drums cost 1–3 ms per frame on the Mac and 18–28 ms on
  the iPhone at 1–2 MP. Canvas 2D drums cost up to 1 ms more on the Mac, 8–21 ms more on the iPhone,
  and 4–7× more once Chrome moves the canvas to the CPU. Packing drums into one texture saved
  nothing.
- **Ink model** (spike 03): precomputing every overlap color (Neugebauer, Riso Room's model) is the
  cheapest up to 6 drums (iPhone 720p: 2 ms at 3 drums, 5 ms at 6). Spectral-per-pixel at 12 bands
  is close behind and grows more slowly (4 → 6 ms), with no 2^N ceiling. One pass per drum is
  6–10× slower: p5 2.4 has no multiple render targets. Spectral-36 reproduces Riso Room's solid
  overlaps exactly; halftones differ by ΔE ≈ 2, mostly from Riso Room's Yule–Nielsen blending at
  dot edges.
- **Print pass** (spikes 04, 05): Riso Room's shader costs 10.6 ms (Mac) and 115 ms (iPhone) at
  1080p. About 78–90% is `noise()` (18 calls × 4 octaves per pixel), and on the iPhone p5's
  `filter()` adds ~21 ms by itself. Baking the static noise fields, reading the animated ones
  from a tileable noise texture and drawing directly brings it to **0.44 ms (Mac) and 5 ms
  (iPhone)**. The owner judged that version to still read as a real print (2026-11-24).
- **Export** (spikes 02, 04): a whole A4 sheet at 600 dpi doesn't fit one canvas (Chrome silently
  shrinks it), and readback costs ~4 ms/MP on the Mac, less on the iPhone.
- **Instance mode** (spike 01): works if the p5 instance and state go into the strands callback
  through `scope`, with every strands name prefixed by the instance.

## Decision
**Drums**
1. **Each drum is a `p5.Framebuffer`** that the sketch draws into with ordinary p5 calls, on the
   GPU. White = full ink. One texture per drum, **no packing**.
2. A **Canvas 2D path is an optional adapter, not in M1.** If built, it copies only changed drums
   and never reads drum canvases back.

**Ink model**
3. **Neugebauer, up to 6 drums**: the CPU computes every overlap color (spectral physics, print
   order, trapping) when inks or order change, and the shader blends them. This keeps Riso Room's
   look, including Yule–Nielsen (see open question 2).
4. The color model is a plain JS module, and the shader is generated per configuration (drum count,
   screen modes). So a **spectral-12 generator can be added later** for more than 6 drums (M2/M3)
   without changing the rest.

**Print pass**
5. **The print shader is drawn straight to the canvas**: bind it and draw one plane with `tex0`,
   `canvasSize` and `texelSize` set. **No `filter()`.** (Pixel-identical, and saves ~21 ms per frame
   on the iPhone at 1080p.)
6. **Texture effects:** fields that don't change between frames (paper formation, fibers, ragged
   edges, solid detection) are **baked into textures** once per size, zoom or export tile. Animated
   fields (streaks, drift, mottle, …) come from a **tileable noise texture shipped as a file** and
   shifted by the seed. No per-pixel `noise()` in the print shader. The boil controls (#15) decide
   which fields animate, and so which are baked.
7. **The library chooses the render resolution** (with a sketch override), instead of following
   the screen's device pixel ratio (3 on the iPhone 15).

**Export**
8. **Export renders in tiles**, sized from the device's limits, read back per tile.

## Options not chosen
- **Packed drums (Riso Room's `colorMask` packing):** no speed gain measured, and it ties drum
  count to texture channels.
- **Canvas 2D drums by default:** slower on phones, and much slower on CPU-backed canvases.
- **One pass per drum:** 9 draws per drum without multiple render targets.
- **Spectral-per-pixel from the start:** slower than Neugebauer up to 6 drums, and it changes the
  halftone look slightly (ΔE ≈ 2). Kept as the path past 6 drums.
- **Keeping `noise()` in the shader:** 23× slower; not viable on phones.

## Open questions for the owner (decide before accepting)
1. **Drum limit for M1.** Proposed: 6. p5.riso has no limit; more than 6 needs the spectral path.
2. **Yule–Nielsen:** keep it (Riso Room's look) or drop it (plain area mixing, ΔE ≈ 2 on halftones,
   slightly cheaper)? Proposed: keep for M1.
3. **Antialiasing of drums:** proposed MSAA 4× (closest to Canvas 2D edges, +0.3–1.2 ms Mac,
   +4–7 ms iPhone), confirmed by eye in M1.

## Consequences
- Sketches draw drums with the p5 API they know, in instance mode, and need no Canvas 2D.
- The library ships one binary asset (the noise texture). Its size and format go in the packaging
  ADR (#6).
- Text in drums has WEBGL's limits (TTF/OTF/WOFF only, no letter spacing, no stroke); the
  workarounds are #12.
- The shader is generated code: tests must cover each generated configuration. Spike 03's ΔE chart
  is a ready-made test against the CPU color model.
- Riso Room isn't changed by this ADR. Whether to rewrite it on this path is #10.
- Bake time (94 ms on the iPhone at 1080p) shows up on resize; the old bake can stay on screen
  until the new one is ready.
