// Makes the public repo's files in release/public/ (ADR-0023): the listed files and the public
// folder's, copied unchanged. Then checks them as the public repo would: nothing private
// mentioned, and `just check` passing with nothing but these files. Run with `just public-preview`.
// `--no-check` stops after the copy.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { mentions, publicFiles } from "./files.mjs";

const out = "release/public";
const run = (/** @type {string} */ cmd, /** @type {string[]} */ args) =>
  execFileSync(cmd, args, { cwd: out, stdio: "inherit" });

fs.rmSync(out, { recursive: true, force: true });
const files = publicFiles();
for (const f of files) {
  fs.mkdirSync(path.join(out, path.dirname(f.to)), { recursive: true });
  fs.copyFileSync(f.from, path.join(out, f.to));
}
console.log(`${files.length} files in ${out}/`);

const found = mentions(files, (f) => fs.readFileSync(f, "utf8"));
if (found.length) {
  for (const m of found) console.log(`${m.file}:${m.line}: ${m.what} ("${m.match}")`);
  console.log(`${found.length} mentions of private things: not ready to publish.`);
  process.exitCode = 1;
}
if (process.argv.includes("--no-check")) process.exit();

// A repo of its own, so the tools that read .gitignore see the public one.
run("git", ["init", "-q"]);
run("git", ["add", "-A"]);
run("pnpm", ["install", "--frozen-lockfile", "--offline"]);
run("just", ["check"]);
console.log(found.length ? "The public copy works on its own, but still mentions private things." : "The public copy is ready.");
