# A fresh architecture: proposal

> **Settled since (owner, 2026-12-11), see `docs/decisions/0020-drumroll-packages-and-frame.md`:**
> - Three packages, not four:
>   - `drumroll` is the core: riso-ink and riso-press below, as modules, with prepress as a module too;
>   - `drumroll-p5` replaces riso-strands;
>   - `drumroll-layout` replaces riso-artwork.
> - The names below are the proposal's placeholders.

> **Where it stands (2026-12-15).** The fresh line is `main` (PR #203): 0.3.0-fresh.6, with the
> run features rebuilt on it and measured with the app's run features on (`runs-on-fresh.md`,
> `packages/riso-strands/CHANGELOG.md`). The paragraph below is how it stood the day before.

> **Where it stood (2026-12-14).** Built on the local branch `next/fresh` (not pushed; 85 commits
> ahead of `main` when written) and released for the app to try as 0.3.0-fresh.4 and 0.3.0-fresh.5
> (`packages/riso-strands/CHANGELOG.md`; what the app should take is in `for-the-app-agent.md`).
> Speed work stopped there by the owner's choice. On the owner's iPhone, in the app's scripted
> drag session with fresh.5's code: 17.2 ms a frame (58 fps), 31% of frames late at the usual zoom,
> against the goal of 16.7 ms; the app's production release ran at about 20–22 fps.
> **Every one of these numbers was taken with the app's per-card run features off:** the app turns
> them off when it is given this engine (`engine=beta`), because the fresh line doesn't have them.
> Card fades by `run.tint`, a card's own inks (`run.inks`) and screens (`run.screens`),
> `run.ownSheet` and `press.display.texture = "canvas"` exist only on `next/runs`. What they cost
> on fresh is unmeasured (the design predicts per-run inks and screens at one ink set's cost, by a
> table the print reads per pixel; spike 17's combined shader cost 10.5 ms against 6.08). What was tried
> after fresh.5 and gave no frame time (the same print, 0 bytes different on the phone): leaving
> out an ink with nothing on its plate, the overprint table's reads where their weight is 0, and
> the noise read from one-channel copies. A frame moved by about a third of what the print's own
> GPU time moved. The lever left, if this is reopened: the print's wander, about 0.3 ms a frame
> over a session and 0.8 zoomed in when left out (a diagnostic, not the same print); a way to skip
> its reads where they can't change the print is untried. The recorder's switches for all of this
> are in `tools/bench-app/phone-record.page.js` (`ab=`). Placed images are on `feat/images-1a`,
> paused: `docs/notes/images.md` there.

**Status:** proposal for the owner, 2026-12-10. Not a decision. Each part that touches the public API,
the look, dependencies or process is the owner's call (working agreement), and every speed claim
below is a **prediction** to be checked on the recorded sessions and the iPhone before anything is
built on it.

**Goal (owner, 2026-12-10):** every feature kept; the app at least twice as fast; a core that p5
users can use in the p5 editor; an artwork library that needn't be p5; both a base for other
real-time riso apps. Standard libraries and tried algorithms wherever possible.

---

## 1. The audit in one page

What the work so far got right, and keeps:

| Kept | Why |
|---|---|
| The colour model (measured spectra, Neugebauer with Demichel weights, Yule–Nielsen, print order, trapping) | Measured, tested against the Python reference; ΔE 5.8 vs 16.9 for multiply (HANDOFF §1) |
| Static texture fields baked, animated ones from a shipped noise texture (spike 05) | 23× faster than `noise()` per pixel; 5 ms vs 115 ms on the iPhone |
| One print pass straight to the screen (ADR-0003) | Spikes 03–05: per-drum passes 6–10× slower |
| Screens math, zoomed-out fade, pinned look, cut solids / screened tints (ADR-0013, 0016) | The owner's look |
| Shaping with HarfBuzz + bidi-js, fonts as bytes, WOFF2 via wawoff2 (ADR-0017) | The standard stack |
| MTSDF glyphs (ADR-0018) | The standard way to draw scalable, turnable glyphs on a GPU |
| The schema (ADR-0011), CPU hit testing (`hit.js`) | Apps already write to it |
| Per-run inks, screens, registration, tint as **data** (runs draft) | Fades stop making new artwork: ~90% of card churn (spike 17) |

What makes it heavy. Every item here is in the code today (audits of both packages, 2026-12-10):

1. **Shapes are shaded about 17 times per pixel.** The classic path draws every shape of every
   placement into every drum, twice (ink, then marks), with no occlusion: ~410 Mpx per moving frame
   on a 1504×809 canvas, about 85 screens' worth (#169). Hidden cards are drawn in full.
2. **One shader for every shape.** Every pixel of every quad evaluates all six shape distances, the
   atlas, gradients, the pattern branch and, when masked, a 64-step unrolled mask loop. Each vertex
   reads 36 packed texels (144 per quad) to decode its own instance.
3. **Data packed into 8-bit textures** (sign, exponent and mantissa per texel) because p5's texture
   path divides by alpha and float framebuffers fail on iPhones. Instances are repacked and
   re-uploaded in full on every changed frame.
4. **The board (runs) is built on top of the classic path, not instead of it.** A separation is the
   whole classic renderer drawn into canvas-sized drums, then copied out into tiles. It adds:
   - a tile cache with levels and stand-ins, plus exact-at-rest tiles keyed by subpixel offset;
   - an owner pass and a stencil pass;
   - one print pass per ink set;
   - a fixed-point runs table.

   Each of these was a fix for something the layer below couldn't do. Spike 17's own number: a new
   card costs ~2.6 ms, and that is what remains of the slow frames.
5. **The print is drawn into a cache and copied to the canvas on every frame**, even unchanged.
   The default boil re-runs the whole print 12 times a second on a still sketch.
6. **Per-frame JavaScript churn:** `JSON.stringify` dirty keys (the press's, the artwork's twice,
   one per placement for "still"), new coverage maps, 4,096 grid arrays and a `Float32Array(15)`
   per shape part, and wholesale cache clears at size caps.
7. **Four ways to print type:**
   - gray bars;
   - distance-field glyph stamps at 8–64 px;
   - MTSDF glyph stamps at 128 px;
   - line stamps at 8–512 px, tiled.

   Each has its own level ladder, stand-ins and keys. msdfgen-ts takes 15–42 ms per glyph.
8. **Much of the code works around p5 / p5.strands.** There are no uniform arrays (64 separate
   `P0…P63` colour uniforms, ~190 uniforms at six inks), no multiple render targets (patched in via
   `_fragSrc`), and alpha is un-premultiplied. Private p5 internals are used in about 15 places.
9. **Leaks and mismatches between docs and code:** old print shaders are never freed; the compose
   shader cache never evicts; changing `press.screens` is silently ignored; export is documented
   but doesn't exist.

**The root cause:** the scene is drawn the way a sketch draws: every shape, every drum, every frame,
through p5. Every speed-up since has been a cache or a skip layered on top of that (coverage map,
stamps, levels, tiles, stand-ins, owner marks, stencils). The fix proposed here is to change the
drawing itself, not to add another cache.

---

## 2. The shape of the libraries

```
            p5 sketches                       apps (no p5 needed)
                 │                                   │
     ┌───────────▼───────────┐          ┌────────────▼────────────┐
     │  riso-strands (p5)    │          │  riso-artwork           │
     │  p5 add-on, global    │          │  scene, type, runs,     │
     │  `riso`; same API as  │          │  hit testing            │
     │  today                │          │  (riso.artwork(press)   │
     └───────────┬───────────┘          │   also works in p5)     │
                 │                      └────────────┬────────────┘
                 └──────────────┬────────────────────┘
                     ┌──────────▼──────────┐
                     │  riso-press         │  WebGL2, no p5: plates, print pass,
                     │  (the engine)       │  bakes, export; takes a GL context
                     └──────────┬──────────┘
                     ┌──────────▼──────────┐
                     │  riso-ink           │  pure JS, no GPU: inks, papers, colour
                     │                     │  model, screens' tables, units
                     └─────────────────────┘
```

Four packages, each depending only on the ones below it. The names are placeholders for the owner.

| Package | Depends on | Holds | Runs in |
|---|---|---|---|
| **riso-ink** | nothing | Ink table and spectra, papers, the colour model (spectra → the 2^N overprint colours), screen tables (elliptical dot, Bayer, blue noise), units | Anywhere, including Node (tests against the Python fixtures, as now) |
| **riso-press** | riso-ink | The GPU engine: plates, the print pass, bakes, the noise texture, tiled export. Raw WebGL2, hand-written GLSL ES 3.00 with compile-time variants | Any WebGL2 context: its own canvas, or p5's |
| **riso-strands** | riso-press, p5 (peer) | The p5 add-on: `createPress(p)`, drums as `p5.Framebuffer`s, swatches, gradients, view, display. The public API stays as today | p5 2.x, instance or global mode, the p5 editor (single file, global `riso`) |
| **riso-artwork** | riso-press (+ HarfBuzz, bidi-js, wawoff2, msdfgen) | Artwork as data, drawn on the GPU from retained buffers: shapes, type, patterns, masks, knockout and trap, runs, hit testing, text layout | Its own canvas (apps) or a riso-strands press (sketches) |

**Why split the engine from p5:** p5 is a fine way to *draw into* a drum, but a poor way to *run* the
engine:
- p5.strands has no uniform arrays, no multiple render targets, no integer textures, no depth
  pre-pass, and no direct vertex attributes;
- p5's framebuffers and `getTexture` force data through 8-bit, un-premultiplied paths.

Most of the complexity in item 8 above exists only because the engine went through p5. Raw
WebGL2 gives all of those features everywhere the library runs today (WebGL2 is already required:
p5's WEBGL mode on 2.x).

**p5.strands, kept where it helps:** the engine's own shaders are GLSL. p5.strands stays a
nice-to-have hook for p5 users, e.g. a custom screen written in strands (later, if wanted).

**Sharing p5's GL context:** riso-strands hands p5's WebGL2 context to riso-press. The engine
saves and restores the GL state it changes around its own passes, which is the standard pattern
for libraries that share a context with an engine that caches state (three.js `resetState`,
regl's state wrapper). p5's private internals drop from ~15 uses to the few needed to find the
context and a framebuffer's texture.

---

## 3. External API (what users touch)

The p5 API is unchanged: existing sketches and examples keep working. Artwork gets a standalone
entry next to its p5 one. New names follow rule 11 and are the owner's call. The ones below are
today's, or the runs draft's.

### p5 sketches (riso-strands): as today
```js
const press = riso.createPress(p, { inks: ["blue", "fluorescentPink"], paper: "natural",
  screens: ["dot", "line"], sheet: [210, 297], units: "mm", effects: { ... } });
p.draw = () => {
  press.drum("blue").draw(() => p.circle(p.mouseX, p.mouseY, 40));
  press.swatch({ blue: 0.6, fluorescentPink: 1 }, { mode: "cover" }).draw(() => p.rect(...));
  press.print();
};
```
Missing today, and added: `press.exportPrint({ dpi })` and `press.exportMasters({ dpi })` (tiled,
spike 04). `press.screens` becomes live, as the docs already say.

### Apps (riso-artwork), standalone
```js
const press = riso.press(canvas, { inks, paper, screens, effects, display });  // engine-backed
const art   = riso.artwork(press, { fonts, defaultFont });
const card  = art.place(artwork, { x, y, scale, rotate, pinned: true,
                                   run: { inks, screens, registration, tint, ownSheet } });
card.move({ x, y, rotate, run: { tint: 0.4 } });   // data only: nothing redrawn into a cache
art.order([...]); art.hit(card, x, y); art.layoutText(textObject); await art.ready();
press.print();   // or press.loop(), which prints on requestAnimationFrame only when dirty
```
`riso.artwork(press)` takes either kind of press, so p5 sketches keep artwork.

What changes for an app, all of it removal:
- no `board` option, no budgets, no `exact`;
- `ready()` waits for fonts and glyphs only.

### Engine (riso-press), for library authors
```js
const engine = createEngine(gl, { maxInks: 6 });
const plates = engine.plates(width, height);   // the textures a frame is drawn into (§4)
engine.print({ plates, runs, view, display, target });   // one pass; target null = screen
engine.export({ ..., dpi: 600, tile: (pixels, x, y) => {} });
```
This is what riso-strands and riso-artwork are built on, and what another app could build on
directly.

---

## 4. The computational pipeline

Plain terms used below:
- A **plate** is a texture holding what each ink covers at each pixel: the separations, as today's
  drums.
- A **pass** is one GPU drawing job into one target.
- **Early depth test:** the GPU skips a pixel's shading when something already drawn there is in
  front of it.

### One frame, for an app

```
 CPU (changed data only)          GPU pass 1: occluders        GPU pass 2: plates          GPU pass 3: print
 ───────────────────────          ─────────────────────        ──────────────────          ─────────────────
 placements' transforms,          each card's paper, front     every shape and glyph,      one full-screen
 runs table, uniforms  ──upload─► to back: writes depth and ─► back to front, all inks ─►  triangle, straight
 (a few KB a frame)               the run's id; no colour      in one go (MRT); hidden     to the canvas:
                                                               pixels skipped by depth     screens, inks, paper,
                                                                                           effects, colour
```

**CPU, per frame.** Only what changed is uploaded:
- each placement's transform, order and run (12–16 floats), into one buffer;
- the runs table and the frame's uniforms, into uniform buffers (WebGL2 UBOs: real arrays, no
  `P0…P63`).

There is no flattening, no batching from scratch, no `JSON.stringify` and no per-frame
allocation. Dirty tracking uses version counters. A placement's artwork is compiled **once per
distinct content** into an instance buffer of its shapes and glyphs in the artwork's own units
(content-hashed, as the board's cache key is today), and stays on the GPU. Geometry is
kilobytes, not the megabytes of cached pixels.

**Pass 1: occluders (a depth pre-pass, the standard technique for opaque layers).**
- Each placement with paper (a card) draws its paper's interior, front to back.
- Into the depth buffer: so nothing behind it is shaded.
- Into a small id target: the run whose inks and screens print at each pixel (the top card at the
  pixel's centre, as the runs draft wants).
- Cost: O(C) quads of trivial shading.

This replaces several systems: the coverage map, the board's "skip tiles under a later card", the
owner pass and the per-set stencil.

**Pass 2: the plates, drawn every frame, exact.**
- Every shape and glyph of every placement is drawn in painter's order into the plates, with the
  early depth test rejecting what pass 1 hid.
- Multiple render targets write all inks in one pass:
  - plate A holds inks 0–3;
  - plate B holds inks 4–5, the cut coverage and the pinned mark.
- Overprint vs knockout is the colour mask of the inks a shape carries. Cover, add and invert stay
  as the blend modes they are today (BLEND, MAX, inverse).
- **One small shader per primitive kind**, each instanced from real vertex attributes (float, no
  packing): rounded rect/ellipse, segment/stroke, triangle, glyph (MTSDF). This is how GPU UI
  renderers draw (instanced SDF primitives, one pipeline per kind). Masks only in the masked
  variant, looping over the shape's actual masks.
- Gradients, the 14 cut patterns, frames and clips stay as per-instance data, as today.
- Cost: O(k_vis·P) with k_vis ≈ 1–2 (spike 17 measured that after skipping covered cards),
  instead of today's 2·D·k·P with k ≈ 17.

Nothing is cached as pixels, so there is:
- no tile cache, levels, stand-ins or memory budget;
- no exact-at-rest (everything is always exact, moving or not, turned or not);
- no first-appearance cost beyond uploading a few KB and making glyphs not yet seen.

Spike 17's board composite (25 cards, a quad per tile) cost 1.53 ms on the phone. Pass 2 does
the same amount of pixel work with shaders of similar cost, so it should land in the same range
without the cache behind it.

**Pass 3: the print, one full-screen triangle, straight to the canvas.**
- Per pixel: misregistration per ink (from the run's row), screens, texture fields (bakes + noise,
  spike 05), cut solids / screened tints, then the colour.
- **Colour as a lookup table.** The Neugebauer blend with Demichel weights *is* multilinear
  interpolation over the 2^N overprint colours. A GPU does exactly that in hardware when it
  filters a 2×2×2 3D texture. So:
  - each ink set's 8 corners (three inks) are stored as R^(1/n) in a layer of one 3D texture;
  - one filtered fetch plus one `pow` gives the Yule–Nielsen blend;
  - four inks take two fetches, six take eight.

  Today's work is O(2^N·N) per pixel (~500 ALU at six inks), from 64 separate uniforms. With the
  table it drops to O(2^(N−3)) fetches, and **per-run ink sets are just the layer index from the
  id target**, with no pass per set. 3D LUTs are the standard way colour management applies a
  colour transform on GPUs. Caveat to check: some GPUs filter with 8-bit weights, an error under
  1/256 at antialiased edges only (screened coverage is mostly 0 or 1).
- Screens per run: ruling and angle from the run's row. The kinds in use are compiled in as
  variants (as today), with the kind chosen per pixel only when more than one is on screen.
- Skipped entirely when nothing changed and nothing boils. Without a cache-and-copy, the last
  frame simply stays on the canvas.

### One frame, for a p5 sketch
The same passes 2 and 3. The sketch fills the drums as today (p5 drawing into `p5.Framebuffer`s);
the swatch compose step writes all drums in one multiple-render-target pass into plates A and B,
instead of one pass per drum plus one per marks layer. There is no pass 1 (no cards); the run id is
0. The marks channels are only written when `pinned` or `cut` is in use.

### Type: one path
All type is glyph quads:
- **Supplied fonts:** HarfBuzz-shaped. Glyphs are MTSDF at one atlas size (e.g. 48 px per em,
  range 8), made in a worker by **msdfgen compiled to WebAssembly** (the reference implementation;
  milliseconds per glyph, against 15–42 ms with msdfgen-ts). One stamp per glyph per font, at
  every size, turned or not. That is how TextMeshPro and msdf-atlas-gen users draw text.
- **Small type** (below roughly 12 device px per em, where a distance field rounds stems off):
  glyph coverage masks at the exact pixel size, as browsers and Skia cache small glyphs, from the
  same outlines. Gray bars below `redactedBelow`, as now.
- **Fonts not supplied, emoji and missing glyphs:** the browser draws the glyph (`fillText`, one
  glyph) into the same coverage atlas. This replaces line stamps, their tiles and their level
  ladder.
- **Atlas:** one packer for both pages. Spike 12's measured winner (shelves in columns, least
  recently used out) or etagere's algorithm (WebRender's, the same idea).
- **SVG paths (spike 16):** handled like glyphs. A path is stamped once as an MTSDF, so overlap,
  trap and holdback move its edge as they do type's.

### Export
The print pass run tile by tile at the export's resolution (600 dpi), read back per tile, as
spike 04 found necessary. Masters are the plates at 600 dpi, thresholded or screened.

---

## 5. Cost model

P screen pixels, D inks, C placements, S shapes and glyphs on screen, k shapes over an average pixel
(17 on the app's deck), k_vis after occlusion (≈1–2), churn = new artwork contents a second.

| | Today, classic | Today, runs/board | Proposed |
|---|---|---|---|
| CPU per frame | O(S) flatten + batch + repack, JSON keys | O(C·tiles) layout, O(tiles·C) visibility, JSON keys | O(changed placements) |
| GPU passes per frame | 2D compose/ink + marks, cache, blit | D composites, owner, stencil, print per set, blit | 3 |
| Shape pixels per frame | 2·D·k·P ≈ 410 Mpx at 1504×809 @2× | k_vis·P per composite × D | k_vis·P, once |
| Print | O(P·2^D·D) | O(P·2^D·D) per ink set | O(P·2^(D−3)) fetches, one pass |
| New content | nothing extra | ~2.6 ms per separation + tiles | upload KB + glyphs not yet seen (worker) |
| Memory | 4 framebuffers × D | + 192–384 MB cache | plates (≈ 9 bytes × P) + atlas |

**What should give at least 2×:**
1. **Shape work:** from 2·D·k·P to k_vis·P, about 50–100× fewer shaded pixels than the classic
   path; about D times fewer than the board, with no cache misses. *Prediction:* pass 2 at or
   below spike 17's composite (1.53 ms on the phone).
2. **First appearances, the board's remaining slow frames, disappear.**
3. **Fewer target switches** (about 1 ms each on a phone, ADR-0006): 3 a frame instead of
   2D + sets + 3.
4. **The print:** one pass for every run instead of one per ink set; colour by table. *Prediction:*
   per-run inks and screens at today's single-set cost (6.08 ms on the iPhone at 1179×2556), not
   the 10.5 ms of spike 17's combined shader.

**Honest limit:** the print pass is the floor. At full resolution on the iPhone, today's is
~6 ms. If the app needs more than 2× there, the levers are in the print shader itself
(specialisation, fewer fetches) and the display's density, not the scene.

**Success is measured, not argued:**
- On the recorded sessions (now kept in `.devdata/captures/`: 11 recordings, including spike 17's
  and #169's), replayed with GPU-synced timing (one-pixel read-back, never `gl.finish`): median,
  90th, 99th and share over 33 ms, against runs.13 and beta.5.
- On the owner's iPhone with the phone bench.
- **Target:** half of today's median and 90th percentile on both, frames over 33 ms under 1%, and
  no regression in the look (screenshots of the same frames compared).

---

## 6. What this deletes

From the classic and runs paths:
- the board (tiles, levels, stand-ins, exact-at-rest, budgets);
- the owner pass, the per-set stencil and print passes, the fixed-point runs table;
- 8-bit float packing (`pack.js`), the 36-texel instance decode;
- the coverage map (the GPU's depth test does it);
- line stamps, the distance-field level ladder and msdfgen-ts;
- the cache-and-copy print, the double-buffered marks framebuffers, the JSON dirty keys;
- the 64 overprint-colour uniforms, and every p5-internal workaround in the engine.

That is most of `board.js`, `scene.js`'s batching, `render.js`, `pack.js`, `coverage.js`, about half
of `text.js`, and `printer.js` / `source.js` as they stand: roughly 4,000 of today's ~8,000
library lines.

---

## 7. How to get there (one change at a time, each verified)

Built on a side line, next to the current release. The app keeps the current release until each step
is shown on the iPhone. Each step writes its prediction before measuring.

1. **The bench first.** Replay the recorded sessions against any engine, GPU-timed, plus the phone
   bench (spike 17's harness, made into `just bench-app`). Baseline: runs.13 and beta.5.
2. **riso-ink**: move the colour model and tables out (pure move, tests unchanged), add the LUT
   form, checked against the Demichel sum on the Python fixtures.
3. **riso-press print pass** in raw WebGL2, A/B against today's print on the phone: same look
   (screenshot diff), per-run inks and screens, cost ≤ today's single-set print.
4. **Artwork passes 1–2** on the recorded sessions: shapes only, then glyphs (MTSDF via msdfgen
   WASM), against runs.13. The step that carries the 2×.
5. **riso-strands on riso-press**: every example and browser test unchanged; p5 editor single-file
   build checked.
6. **Type's other paths** (coverage atlas for small and unsupplied type), export, then delete the
   old code.

### Owner decisions this needs
- **Architecture:** the four-package split, the engine in raw WebGL2 (p5.strands only as an
  optional hook), and drawing every frame (no separation cache) instead of the runs draft's board.
  That would set the runs draft aside, but keep its API (`run`, `tint`, `ownSheet`,
  `display.texture`).
- **Names:** package names; `riso.press(canvas)` for the standalone press; `press.loop()`.
- **Dependencies:**
  - msdfgen as WebAssembly, replacing msdfgen-ts (a build of the reference C++);
  - optionally twgl.js for WebGL boilerplate (or none);
  - optionally etagere's packing algorithm (or keep spike 12's);
  - rbush (R-tree) for hit testing and culling when placements number in the thousands.
- **Look:**
  - the 1-px edges between cards: id by pixel centre, depth by interior (§4 pass 1);
  - small type as exact-size coverage masks (no `inkSpread` below ~12 px/em: under a pixel);
  - whether the LUT's 8-bit filter weights pass a ΔE check.
- **Process:** dropping p5.strands from the engine's own shaders (AGENTS.md calls the library
  "built with p5.strands").

### Risks, and how each is checked
- **Sharing p5's GL context** (p5 caches GL state): save and restore, browser-tested in step 5;
  fallback, resync p5's cache.
- **Phone shader cost of per-pixel screens:** variants per screen set, chosen per run, if the phone
  A/B in step 3 says so.
- **Very heavy cards** (thousands of shapes, so in-card overdraw is high): measured in step 4; the
  fallback is a cached picture for that one placement, the standard layer-promotion trick.
  Optional, not the default.
- **Six inks:** two plates, 8 texture units for the print, within the 16 measured on both devices.
