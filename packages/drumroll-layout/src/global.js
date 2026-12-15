// The single-file build's entry: adds `riso.artwork` to the global `riso`, before or after
// drumroll-p5's single file makes it.
import { artwork } from "./index.js";

const g = /** @type {any} */ (globalThis);
g.riso = g.riso ?? {};
g.riso.artwork = artwork;
