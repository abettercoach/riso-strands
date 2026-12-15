// The single-file build's entry: everything in index.js as the one global, `riso`. drumroll-layout's
// single file adds `riso.artwork`, loaded before or after this one; without it, `riso.artwork`
// says what's missing.
import * as api from "./index.js";

const g = /** @type {any} */ (globalThis);
g.riso = {
  ...api,
  artwork:
    g.riso?.artwork ??
    (() => {
      throw new Error(
        "riso: riso.artwork comes with drumroll-layout, which isn't loaded: add drumroll-layout.min.js to the page (if it's there, an earlier error says why it didn't load)",
      );
    }),
};
