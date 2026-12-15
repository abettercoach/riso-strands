# Sketches for the p5 editor

Each folder is one sketch for [editor.p5js.org](https://editor.p5js.org), written the editor's
usual way (global mode: `createCanvas`, `fill`, `riso.createPress(...)`, no `p.`).

- `press`: three inks, one drawing on each drum; the mouse moves one drum out of register.
- `swatches`: colors made of ink amounts, a gradient, and a different screen on each drum; the
  mouse changes the screens.
- `artwork`: a card described as data (shapes, a pattern, type), placed six times as separate
  cards; click one to bring it to the front.

To try one:

1. Make a new sketch in the editor.
2. Replace its `index.html` and `sketch.js` with the folder's.
3. Upload `drumroll-p5.min.js` into the sketch's files (and `drumroll-layout.min.js` for
   `artwork`).
4. Press play.

`just editor-kit` puts each folder, with the built files beside it, in `release/editor-kit/`.
Once drumroll is on npm, step 3 goes away: `index.html` loads the files from jsDelivr instead.
