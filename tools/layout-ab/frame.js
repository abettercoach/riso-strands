// The bridge from today's engine to drumroll for the A/Bs and for the passes swapped into a running
// app (tools/bench-app/new-passes.js): the artwork's frame (the artwork package's own), and the
// print config as a riso.strands press has it.

import { EFFECTS } from "../../packages/drumroll/src/index.js";

export { frameBuilder } from "../../packages/drumroll-layout/src/frame.js";

/**
 * The print config, as the press has it, with one plate per ink for the new plates.
 * @param {any} press
 */
export function printConfig(press) {
  const n = press.drums.length;
  const [effectList, boilList, pinnedS, cutS] = press.printerKey.split("|");
  return {
    inks: n,
    screens: press.screens,
    effects: effectList ? effectList.split(",").filter((/** @type {string} */ e) => EFFECTS.includes(e)) : [],
    boiling: boilList ? boilList.split(",") : [],
    pinned: pinnedS === "true",
    cut: cutS === "true",
    perInk: true,
  };
}
