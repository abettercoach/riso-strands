// drumroll: the core. No p5. The colour model, and the print engine; prepress follows
// (docs/decisions/0020-drumroll-packages-and-frame.md).
export * from "./color/index.js";
export * from "./print/index.js";

/** @typedef {import("./color/data.js").InkName} InkName */
/** @typedef {import("./color/types.js").Ink} Ink */
/** @typedef {import("./print/index.js").DrumState} DrumState */
/** @typedef {import("./print/index.js").PrintState} PrintState */
/** @typedef {import("./print/index.js").PrintConfig} PrintConfig */
/** @typedef {import("./print/index.js").BakeRegion} BakeRegion */
/** @typedef {import("./print/index.js").Run} Run */
/** @typedef {import("./print/index.js").ShaderConfig} ShaderConfig */
