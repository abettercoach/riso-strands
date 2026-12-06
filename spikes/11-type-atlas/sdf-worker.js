// Spike 11: turns stamps into distance fields off the main thread. In: { key, w, h, spread, data }
// (RGBA, transferred); out: the same, the data now the field.
import { fieldFromPixels } from "./sdf.js";

self.onmessage = (e) => {
  const { key, w, h, spread, data } = e.data;
  const t0 = performance.now();
  fieldFromPixels(data, w, h, spread);
  self.postMessage({ key, w, h, data, ms: performance.now() - t0 }, [data.buffer]);
};
