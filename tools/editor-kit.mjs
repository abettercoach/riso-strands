// Every example as a p5 editor sketch that runs before drumroll is on npm, in release/editor-kit/
// (`just editor-kit`, after `just build`). Each index.html loads this repo's packages from
// jsDelivr; here those addresses become the built files, copied beside the sketch to upload with it.

import fs from "node:fs";
import path from "node:path";

const out = "release/editor-kit";
const packages = new Map(
  fs
    .readdirSync("packages")
    .filter((d) => fs.existsSync(`packages/${d}/package.json`))
    .map((d) => [JSON.parse(fs.readFileSync(`packages/${d}/package.json`, "utf8")).name, `packages/${d}`]),
);

/** Folders under examples/ that hold a sketch. */
function sketches(dir) {
  const here = fs.existsSync(path.join(dir, "sketch.js")) ? [dir] : [];
  const below = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .flatMap((e) => sketches(path.join(dir, e.name)));
  return [...here, ...below];
}

fs.rmSync(out, { recursive: true, force: true });
const made = [];
for (const dir of sketches("examples")) {
  const name = path.relative("examples", dir).replaceAll(path.sep, "-");
  const to = path.join(out, name);
  fs.cpSync(dir, to, { recursive: true });
  const index = path.join(to, "index.html");
  const html = fs.readFileSync(index, "utf8").replace(/(<script[^>]*\ssrc=")([^"]+)"/g, (all, a, url) => {
    const m = url.match(/^https:\/\/cdn\.jsdelivr\.net\/npm\/([^/@]+)(?:@[^/]+)?\/(.+)$/);
    const dir = m && packages.get(m[1]);
    if (!dir) return all;
    const file = path.basename(m[2]);
    fs.copyFileSync(path.join(dir, m[2]), path.join(to, file));
    return `${a}${file}"`;
  });
  fs.writeFileSync(index, html);
  made.push(name);
}
fs.writeFileSync(
  path.join(out, "README.md"),
  `# Sketches for the p5 editor, before drumroll is on npm

For each: make a new sketch at https://editor.p5js.org, replace its \`index.html\` and \`sketch.js\`
with the folder's, upload the folder's \`.min.js\` files into the sketch, and press play.

${made.map((n) => `- \`${n}\``).join("\n")}
`,
);
console.log(`${made.length} sketches in ${out}/`);
