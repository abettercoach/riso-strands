// The single-file build's entry: everything in index.js as the one global, `riso`. A file that adds
// to `riso` may load before this one; what it added stays.
import * as api from "./index.js";

const g = /** @type {any} */ (globalThis);
g.riso = Object.assign(g.riso ?? {}, api);
