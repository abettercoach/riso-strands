// Every shader source the artwork passes and the print compile without runs, over the settings a
// press can ask for, hashed in groups: the list sources.test.js compares with 0.3.0-fresh.5's.
import { createHash } from "node:crypto";

/**
 * @param {{draw: any, print: any, screens: readonly string[]}} m The modules' exports: draw/glsl.js,
 *   print/shader.js, and the screen kinds.
 * @returns {{count: number, digests: Record<string, string>}}
 */
export function shaderDigests({ draw, print, screens }) {
  /** @type {Map<string, import("node:crypto").Hash>} */
  const groups = new Map();
  let count = 0;
  const add = (/** @type {string} */ group, /** @type {string} */ name, /** @type {string} */ src) => {
    let h = groups.get(group);
    if (!h) {
      h = createHash("sha256");
      groups.set(group, h);
    }
    h.update(`${name}\n${src}\n`);
    count++;
  };
  add("passes", "paper vertex", draw.PAPER_VERTEX);
  for (const own of [false, true]) add("passes", `shape vertex own=${own}`, draw.shapeVertex(own));
  for (let inks = 1; inks <= 6; inks++) {
    add("passes", `paper fragment ${inks}`, draw.paperFragment(inks));
    for (const own of [false, true])
      add("passes", `shape fragment ${inks} own=${own}`, draw.shapeFragment(inks, { own }));
  }
  add("print", "fullscreen vertex", print.FULLSCREEN_VERTEX);
  const app = ["edges", "tooth", "paperTexture", "pinholes", "streaks", "drift"];
  const flags = ["pinned", "cut", "perInk", "lean", "still"];
  for (const inks of [1, 3, 5, 6]) {
    // Each kind on every drum, and the kinds mixed.
    const sets = screens.map((k) => new Array(inks).fill(k));
    sets.push(Array.from({ length: inks }, (_, i) => screens[i % screens.length]));
    for (const set of sets)
      for (const effects of [[], app, [...print.EFFECTS]])
        for (const boiling of [[], ["edges", "sheet"]])
          for (let f = 0; f < 1 << flags.length; f++) {
            const config = /** @type {any} */ ({ inks, screens: set, effects, boiling });
            flags.forEach((k, i) => {
              config[k] = !!(f & (1 << i));
            });
            const name = JSON.stringify(config);
            const group = `print ${inks} inks`;
            add(group, name, print.printFragment(config));
            for (const [j, b] of print.bakeFragments(config).entries()) add(group, `${name} bake ${j}`, b);
            for (const [j, g] of print.stillGroups(config).entries())
              add(group, `${name} still ${j}`, print.stillBakeFragment(g));
          }
  }
  return { count, digests: Object.fromEntries([...groups].map(([k, h]) => [k, h.digest("hex")])) };
}
