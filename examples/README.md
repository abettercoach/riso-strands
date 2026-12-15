# Examples

Each folder is one sketch: an `index.html` and a `sketch.js`, written the p5 editor's usual way
(global mode: `createCanvas`, `fill`, `riso.createPress(...)`, no `p.`). They share no files.
What each one shows is listed in the [main README](../README.md#examples).

**In the p5 editor:** make a new sketch at [editor.p5js.org](https://editor.p5js.org), replace
its `index.html` and `sketch.js` with the example's, and press play. `index.html` loads p5 and
drumroll from jsDelivr, so there's nothing to upload.

**From this repo:** `just dev` serves them at http://localhost:8000/examples/, with drumroll built
from the repo in place of the copy on jsDelivr, and rebuilt when you change it.
