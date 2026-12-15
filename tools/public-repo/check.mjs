// Fails if a file that goes to the public repo mentions anything private (files.mjs).
// `--report` lists the same and always passes. Run with `just public-check`.

import fs from "node:fs";
import { mentions, publicFiles } from "./files.mjs";

const report = process.argv.includes("--report");
const found = mentions(publicFiles(), (f) => fs.readFileSync(f, "utf8"));
for (const m of found) console.log(`${m.file}:${m.line}: ${m.what} ("${m.match}"): ${m.instead}`);
if (found.length) {
  const byWhat = new Map();
  for (const m of found) byWhat.set(m.what, (byWhat.get(m.what) ?? 0) + 1);
  console.log(`\n${found.length} mentions of private things in public files:`);
  for (const [what, n] of byWhat) console.log(`  ${n} × ${what}`);
  if (!report) process.exit(1);
} else console.log("Public files mention nothing private.");
