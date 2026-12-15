# For the app's agent: what to take with the next release

A running list, kept on the library's side. Nothing here has been changed in the app's repo.
Newest first; an item leaves the list when the app has taken it.

## 2026-12-15

### 7. Before taking 0.4.0, keep your own copy of `fromPrototype`

- 0.4.0, the first public release, no longer has `riso.artwork.fromPrototype`. The app calls it
  in two places: `screenArt` in `public/play.js`, each time the room's objects are drawn (every
  pan or zoom), and `tools/convert-artwork.mjs`.
- Copy the converter into the app as it is:
  `git show d0d3c29:packages/drumroll-layout/src/prototype.js` in the library's repo (240 lines).
  Its only import is two constants; put them in the copy: `SCHEMA = "riso-artwork"`,
  `VERSION = 1`. Same arguments, same result.
- Call the copy where `riso.artwork.fromPrototype` was. `tools/convert-artwork.mjs` can keep
  loading the old file it loads today, or use the copy.
- If the artwork format's version goes up later, the copy's output has to follow; this list will
  say so.
- Nothing breaks before then: the builds the app loads now still have it.

### 6. From the next release on, the files are named drumroll

- The zip is `release/drumroll-<version>.zip`. Inside: `drumroll-p5.js` (was `riso-strands.js`) and
  `drumroll-layout.js` (was `riso-strands-artwork.js`), with their `.min.js` and `.esm.js`.
- The globals don't change: `riso`, and `riso.artwork` once the layout file is loaded.
- Error messages don't change either: they start with `riso:` and `riso.artwork:`.
- As modules (later, from npm): `drumroll-p5` and `drumroll-layout`.
- Nothing else changes with the rename. 0.3.0-fresh.6 (item 5) keeps its old names.

### 5. Take 0.3.0-fresh.6 with the run features on: one engine for both

- `release/riso-strands-0.3.0-fresh.6.zip` (the folder is not in git: ask the owner for the zip).
  It carries everything in 0.3.0-fresh.3 to fresh.5 (items 1 to 3 hold as written), and the run
  features the side build `riso-strands-runs/` (0.3.0-runs.10) has: a card's `tint`, `ownSheet`,
  `inks` and `screens`, and `press.display.texture = "canvas"`. So the page can load one engine,
  with the run features on, in place of choosing between the side build and 0.2.0-beta.5.
- In `public/index.html`: load the two scripts of 0.3.0-fresh.6 with `window.RISO_RUNS` on. Today
  `RISO_RUNS` is on only for the side build and off under `?engine=beta`.
- In `public/play.js`: item 4 (remove `board`), or the artwork throws when made.
- Nothing else changes in what the app passes: `run: { tint, ownSheet, inks, screens }` as today.
  A tint of any amount prints without a new artwork, as with the side build.
- Measured in the app on an iPhone 15 with the run features on, the same scripted session, the
  features switched on and off each second: they cost 0.15 ms between the frames you see (95%:
  −0.04 to +0.35); 0.16 with a deck whose cards have their own inks and screens. The owner tried
  the app with it on the phone and accepted it.

## 2026-12-14

### 4. Before taking a release with per-card runs on fresh: remove `board`

- The run features are on the fresh line from 0.3.0-fresh.6 (item 5). Fresh draws every frame whole,
  so it has no `board`: `riso.artwork(press, { board })` throws, saying to remove it.
- In `public/play.js`, where the artwork is made, `board` is passed while `window.RISO_RUNS` is on:
  `true`, or `{ exact: false }` with `?exact=0`. Remove the whole `board` option (with it the
  `?exact=0` address option, which only set `exact` inside it). The other options stay.
- Nothing else in the run options changes: `run: { tint, ownSheet, inks, screens }` as today.

## 2026-12-13

### 3. Take 0.3.0-fresh.5 in place of 0.3.0-fresh.3: the same picture for less

- `release/riso-strands-0.3.0-fresh.5.zip` (the folder is not in git: ask the owner for the zip).
  It carries everything in 0.3.0-fresh.3 and 0.3.0-fresh.4, so an app that hasn't taken those
  takes this one; items 1 and 2 below hold as written.
- Nothing to change in the app, the API or the picture. On the iPhone the plates and the canvas
  came out byte for byte the same in every run, and the owner looked at the app with it.
- What it does, measured with the plain canvas (item 2) in the same played session:
  - Zoomed far out (zoom 0.13 and under), the print's part of a frame goes from 13 ms to 6
    (0.3.0-fresh.4's lean print).
  - Rows kept for placements that haven't changed, the press's own copy onto the canvas, and a
    second artwork pass in which each pixel works out only its own shape: together a frame while
    cards move goes from 18.6 ms to 17.2 (54 a second to 58), and frames that come late from 49%
    to 31% at the usual zoom, 57% to 35% zoomed in.
- As before, a placement's fields set by hand need `art.changed()`; placements changed through the
  artwork's own calls are followed by themselves. Nothing new is asked.
- Only if the app ever draws in 3D onto the print's canvas after `press.print()`: the canvas's
  depth buffer is now left cleared there. Overlays on other canvases are not affected.

## 2026-12-12

All numbers: an iPhone 15, the app's page with `?engine=beta`, cards dragged, the same recorded
session played back by script each time (so the runs are the same touches).

| | frames a second | frames that fit the screen's refresh |
|---|---|---|
| 0.3.0-fresh.2 (what was measured as "today") | 44.0 to 45.5 | 15 to 22% |
| 0.3.0-fresh.3 | 48.7, 49.4 | 29%, 36% |
| 0.3.0-fresh.3 and the plain canvas (item 2) | 52.9, 53.3 | 48%, 51% |

The last two rows are one series, run in turns (release, plain, release, plain). The first row is
from two series earlier the same day; the phone drifts a frame or two a second between series.

### 1. Take 0.3.0-fresh.3

- `release/riso-strands-0.3.0-fresh.3.zip` in the library's repo (the folder is not in git: ask
  the owner for the zip). The two scripts are `riso-strands.js` and `riso-strands-artwork.js`.
- Nothing changes in the API or in the picture: the plates come out byte for byte the same.
  What's in it: `CHANGELOG.md` in the zip.
- It was a side line then (branch `next/fresh`), not a beta. Since 2026-12-15 the fresh line is
  the library's `main`.

### 2. Make the canvas plain: one line

Right after the sketch's `createCanvas`, before anything else in setup (before `noLoop()`, before
the press is made):

```js
sk.createCanvas(W, H, sk.WEBGL);
sk.setAttributes({ antialias: false, preserveDrawingBuffer: false });
```

- Why: p5 asks for a canvas that is multisampled and keeps its picture after showing it. The
  print uses neither, and the phone pays for both on every frame: 1.4 to 1.9 ms of a 20 ms frame.
- It has to come first: p5 makes the canvas again when these change, and what was made on the
  old one is lost.
- Checked on the phone: the call takes effect (no multisampling, picture not kept), no errors,
  and the session plays the same. The owner looked at edges and type, and at switching apps and
  back and rotating, with the same two settings forced from outside the app: no difference seen.
- Checked on a Mac (Chromium): the picture is the same, and "Export PNG" gives the same picture.
- Check in the app after the change:
  - "Export PNG" on an iPhone (only checked on a Mac). It copies the canvas right after drawing,
    which is the one way that still works.
  - Anything else that reads the sketch's canvas later than the turn that drew it (`toDataURL`,
    `drawImage(p.canvas)`, a capture): it would get an empty picture. p5's `loadPixels()` on the
    canvas refuses outright.
  - Shapes drawn straight onto the sketch's canvas with p5 would lose their smoothing. The app
    draws none there today (the print fills it); the overlay canvas is not affected.
