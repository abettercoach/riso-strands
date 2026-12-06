// What stamping glyphs instead of lines would need in the atlas, estimated from a trace's stamp
// keys: per frame, the distinct (font, character, level) of every text wanted, each a glyph stamp of
// about 0.6 em by 1.3 em with the field's reach (1/8 em) each side. Characters stand in for shaped
// glyphs (right for Latin type without ligatures). No visibility: every glyph of a wanted text counts.
// node spikes/12-atlas-packing/glyph-estimate.mjs <trace.json …>

import { readFileSync } from "node:fs";
import { basename } from "node:path";

/** @param {number} L */
const glyphPx = (L) => (0.6 * L + L / 4 + 2) * (1.3 * L + L / 4 + 2);

for (const file of process.argv.slice(2)) {
  const trace = JSON.parse(readFileSync(file, "utf8"));
  if (!trace.keys) {
    console.log(`${basename(file)}: no keys`);
    continue;
  }
  const parsed = trace.keys.map((/** @type {string} */ k) => {
    const p = k.split("|");
    const level = Number(p[6]);
    let rest = p.slice(7).join("|");
    const ti = rest.lastIndexOf("|tile ");
    if (ti >= 0) rest = rest.slice(0, ti);
    const chars = new Set();
    for (const line of rest.split("\n")) for (const c of line.split(",").slice(2).join(",")) if (c.trim()) chars.add(c);
    return { font: p[0], level, chars };
  });
  let linePeak = 0;
  let glyphPeak = 0;
  let lineSum = 0;
  let glyphSum = 0;
  for (const fr of trace.frames) {
    const seen = new Map();
    for (let i = 0; i < fr.s.length; i += 3) seen.set(fr.s[i], fr.s[i + 1] * fr.s[i + 2]);
    const line = [...seen.values()].reduce((a, b) => a + b, 0);
    const glyphs = new Set();
    let g = 0;
    for (const id of seen.keys()) {
      const { font, level, chars } = parsed[id];
      if (!(level > 0)) continue;
      for (const c of chars) {
        const k = `${font}|${level}|${c}`;
        if (glyphs.has(k)) continue;
        glyphs.add(k);
        g += glyphPx(level);
      }
    }
    linePeak = Math.max(linePeak, line);
    glyphPeak = Math.max(glyphPeak, g);
    lineSum += line;
    glyphSum += g;
  }
  const A2 = trace.A * trace.A;
  const pc = (/** @type {number} */ v) => `${((v / A2) * 100).toFixed(0)}%`;
  const n = trace.frames.length;
  console.log(
    `${basename(file)}: lines need ${pc(linePeak)} of the atlas at the busiest frame (${pc(lineSum / n)} on average); glyphs ${pc(glyphPeak)} (${pc(glyphSum / n)})`,
  );
}
