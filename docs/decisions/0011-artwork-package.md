# ADR-0011: Artwork, a companion package for objects printed by the press

- **Status:** Accepted, 2026-11-30 (the data schema follows as its own document before the build)
- **Deciders:** Owner
- **Issues:** #50; decides #10 and absorbs #12; builds on spike #53 (`spikes/06-instancing/`)
- **Number:** provisional (ADR-0009 and ADR-0010 are on other branches); renumber at merge.

## Context
Apps built on the library print many objects at once: cards with shapes, type and patterns,
moved and zoomed on a board. Today that only works through the canvas prototype's own raw-WebGL
renderer, which reaches into the press's internals. The owner decided (2026-11-30) that this object
layer is a companion package in this repo, beside the press.

Spike #53 measured how to build it: p5 2.4.0's instancing (`model(geometry, count)`) with one
p5.strands shader and the per-object data in a float texture draws 1,000 moving objects into three
drums in about 0.5 ms of GPU and 0.1 ms of CPU (M5 Pro, 1080p), against about 10 ms for the
prototype's renderer and 45 ms of CPU for the same board as ordinary `rect()` / `ellipse()` calls.
Writing into `drum.framebuffer` and calling `touch()` already works as the way in.

## Decision

**A second package, `riso-strands-artwork`,** in the pnpm workspace (`packages/artwork/`), built on
p5 and the press's public API only. The single-file build adds `riso.artwork(press)`.

**Built on p5 instancing (WebGL 2).** One generated p5.strands shader per configuration, objects in
batches via `model(quad, count)`, per-object data in a float data texture read at `instanceIndex`,
with a packed 8-bit fallback where float textures aren't available. It writes into the drums
through `drum.framebuffer` and `touch()`. No new code touches `p._renderer.GL`, so WebGPU stays a
later option (spike #53).

**Objects are data, with p5-style calls on top.**
- The core is retained: the app keeps a list of objects (plain data that can be saved, shared and
  edited), changes it, and the package prints it each frame.
- For sketches, p5-style calls (`art.rect(x, y, w, h, swatch)`, `art.text(...)`, ...) inside
  `draw()` add to the same batches.
- The data format starts from the canvas prototype's (which already describes real cards), cleaned
  up: units are the press's sheet units (ADR-0009), inks are swatches with gradients (ADR-0010),
  and it carries a version so stored artwork can be migrated. The full schema is its own document,
  decided by the owner before the build.

**Type through the browser's 2D canvas.** Text is set and drawn with the 2D canvas (any font the
browser loads, WOFF2 included; letter spacing, line spacing, stretch, outline, mirrored, turned)
and uploaded as an image, re-rendered by zoom step within a memory budget so it stays sharp at
any zoom (the prototype's text atlas). This covers #12's limits without a WOFF2 decoder; #12 is
absorbed here rather than a separate library.

**In scope:** rectangles (corner radius), ellipses, triangles, lines and arrows, freehand strokes;
fill or outline; type as above, straight or along an arc; solid, gradient and cut-pattern fills (lines, crosshatch, contour,
stipple, wood grain, weave, topographic, fingerprint, brick, rings, rays, ripple, spiral, waves);
swatches with modes (cover, add, invert), knockout and trap on shapes, type and pattern strands;
frames that clip (rounded, turned with the frame); masks, several per group, clipping to their
union; groups; drawing order; hit testing (which object is under a point, respecting clips and
masks).

**Out of scope (the app's):** editing, selection, interface, cursors, multiplayer, color that
isn't printed.

**Riso Room (#10)** is rewritten on this package and becomes its editor: where artwork is made.
Where it lives (`examples/` or its own package) is decided when that work starts.

**Where the names come from (rule 11).** *Artwork* is what riso studios ask clients for ("send us
your artwork", in file-prep guides); each ink's grayscale file of it is the *separation*, and what
the drum holds is the *master*, names the press already uses. The package draws artwork; the press
makes masters of it and prints them.

## Consequences
- The press keeps its scope: drums, inks, screens, texture, the view (ADR-0009), swatches and
  gradients (ADR-0010). Artwork depends on the press; the press never on artwork.
- #47 narrows to making the compose shader compile once; no new drum-write API.
- Follow-up issues: the schema document; the package skeleton and build; shapes and fills;
  patterns; type; frames, masks and groups; knockout and trap; hit testing; the 8-bit fallback;
  Riso Room on artwork.
- Curved type: type can be set along an arc (a curve amount: the baseline bends into a circle's arc,
  up or down), letter by letter, with the same inks, outline and knockout. Type along any drawn line
  is left for later. Owner's choice, 2026-11-30.
