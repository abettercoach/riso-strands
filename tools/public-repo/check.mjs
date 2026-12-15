// Fails if a file that goes to the public repo mentions anything private (files.mjs).
// `--report` lists the same and always passes. Run with `just public-check`.

import fs from "node:fs";
import { PRIVATE, publicFiles, readable } from "./files.mjs";

const report = process.argv.includes("--report");
let found = 0;
const byWhat = new Map();
for (const file of publicFiles().filter(readable)) {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, i) => {
    for (const p of PRIVATE) {
      const m = line.match(p.re);
      if (!m) continue;
      found++;
      byWhat.set(p.what, (byWhat.get(p.what) ?? 0) + 1);
      console.log(`${file}:${i + 1}: ${p.what} ("${m[0]}"): ${p.instead}`);
    }
  });
}
if (found) {
  console.log(`\n${found} mentions of private things in public files:`);
  for (const [what, n] of byWhat) console.log(`  ${n} × ${what}`);
  if (!report) process.exit(1);
} else console.log("Public files mention nothing private.");
