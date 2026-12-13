// Separating: pictures into ink amounts (docs/decisions/NNNN-images.md). The JS reference, and the
// GPU pass that does the same when the picture or its settings change.
export { createSeparation, uploadPicture } from "./separation.js";
export { separatePixel } from "./settings.js";

/** @typedef {import("./settings.js").SeparationSettings} SeparationSettings */
/** @typedef {import("./separation.js").SeparationSource} SeparationSource */
