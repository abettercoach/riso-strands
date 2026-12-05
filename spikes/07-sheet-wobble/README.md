# Spike 07: edges that wobble on the paper

## Question
Small type is unreadable in "fast" quality: the drums are drawn at 1×, and the print's screen,
dot gain and ragged edges all act inside that blurred edge, a band of fixed screen pixels. That
band is also where the zoomed-in "riso" wobble comes from. Can the wobble come from a size on the
paper instead, so type reads when zoomed out and wobbles when zoomed in, with sharper drums?

## What I did
- A `wobble` effect in the print shader (on this branch only, off by default): each drum is
  read a little off from the pixel, by a noise field in texture units (1/120 in), so edges wander
  by up to `0.6 × strength` texture units (about 0.13 mm at 1) with a wavelength of a few
  millimeters. The screen's dots stay on their grid. It fades when zoomed out like the other fine
  effects. Cost: two noise texture reads per drum per pixel.
- `index.html`: today's default (fast, 1× drums, no wobble) beside the chosen mode with the
  wobble. Modes: fast 1×, fast 2× (`quality: "full"`, `maxDensity: 2`: on a 3× phone the print is
  at 2× either way, so this is fast with 2× drums) and full. Zoom 0.4 / 1 / 2.5, pinch, and a
  strength slider. "Far out" picks what the screen does once its dots get too small for a pixel
  (under about 3.9 device pixels): coarser dots (today: the ruling doubles, so a card shows fewer
  dots than it really has) or fade to tone (the ruling stays true and the screen fades into the
  flat tone it averages to, as a print seen from across a room; `press.view.far = "fade"` on this
  branch). Run `just dev` and open `/spikes/07-sheet-wobble/`, or serve the repo on the
  local network for a phone.

## What it showed
Mac (Chrome, 400 × 800 at 3×):
- fast 2× with wobble 1: at zoom 1 the words are crisp where today's are blobby; at 2.5 the
  edges and pattern strokes wave. Wobble 2 waves clearly at 2.5.
- Fade to tone: dots stay their true size down to about zoom 0.26 (at 2×, 13 lpi), then fade;
  at 0.15 the cards are clean tone with legible words, where today's are coarse dots and
  unreadable words.
- Still to measure: the owner's iPhone 15, fps and the look per mode, and which strength
  matches the default's zoomed-in character.

## So
To fill in after the phone check: the drum density for "fast", the wobble's strength and scale,
its riso name, and whether it replaces some of `edges`. Then an ADR.
