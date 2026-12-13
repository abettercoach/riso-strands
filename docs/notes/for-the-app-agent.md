# For the app's agent: what to take with the next release

A running list, kept on the library's side. Nothing here has been changed in the app's repo.
Newest first; an item leaves the list when the app has taken it.

## 2026-12-13

### 3. Take 0.3.0-fresh.4 in place of 0.3.0-fresh.3: the print, zoomed out

- `release/riso-strands-0.3.0-fresh.4.zip` (the folder is not in git: ask the owner for the zip).
  It carries everything in 0.3.0-fresh.3, so an app that hasn't taken that one takes this one;
  items 1 and 2 below hold as written.
- Nothing to change in the app, the API or the picture: on the iPhone the print came out byte for
  byte the same at six zooms, in four runs.
- What it does: zoomed far out (zoom 0.13 and under), the print's part of a frame goes from 13 ms
  to 6, and a frame while cards move from 20.4 ms to 16.9 (frames late: 74% to 30%). At the usual
  zoom nothing shows either way.
- Measured with 0.3.0-fresh.3 and the plain canvas (items 1 and 2), the same played session.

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
- It is a side line (branch `next/fresh`), not a beta.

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
