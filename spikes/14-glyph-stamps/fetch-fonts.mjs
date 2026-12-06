// Downloads the spike's fonts as whole TTF files from Google Fonts (asked with a plain user agent,
// it serves TrueType, one file per family and weight). They stay out of git.
// node spikes/14-glyph-stamps/fetch-fonts.mjs
import { mkdirSync, writeFileSync } from "node:fs";

const here = new URL("./", import.meta.url).pathname;
export const FONT_FILES = [
  ["Fraunces", 400], ["Fraunces", 500], ["Fraunces", 700], ["Space Grotesk", 400], ["Space Grotesk", 700],
  ["Noto Sans Arabic", 400], ["Noto Sans Hebrew", 400], ["Noto Sans Devanagari", 400], ["Noto Sans Thai", 400],
  ["Noto Sans JP", 400], ["Noto Sans SC", 400], ["Noto Sans KR", 400], ["Noto Serif", 400],
];
mkdirSync(`${here}fonts`, { recursive: true });
for (const [family, weight] of FONT_FILES) {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=${family.replaceAll(" ", "+")}:wght@${weight}`, { headers: { "user-agent": "curl/8" } })).text();
  const urls = [...css.matchAll(/url\((https:[^)]+\.ttf)\)/g)].map((m) => m[1]);
  if (urls.length !== 1) throw new Error(`${family} ${weight}: ${urls.length} files`);
  const bytes = new Uint8Array(await (await fetch(urls[0])).arrayBuffer());
  const name = `${family.replaceAll(" ", "")}-${weight}.ttf`;
  writeFileSync(`${here}fonts/${name}`, bytes);
  console.log(name, (bytes.length / 1024).toFixed(0), "KB");
}
