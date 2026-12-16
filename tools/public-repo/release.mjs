// Puts the public copy on the public repo, `drumroll` (ADR-0023). Run with `just public-release`.
//
//   just public-release 0.4.0-rc.1           make the release commit in release/drumroll/ and show it
//   just public-release 0.4.0-rc.1 --push    and push it, with its tag
//   just public-release draft [--push]       a draft on main, to read on GitHub before any release
//
// A release is one commit, titled with the version, with the changelog entry as its message, and
// tagged v<version>. Its files are the public copy, checked first (preview.mjs). Until the first
// release, each push replaces main with its one commit, so the public history starts at the first
// release. After that a release goes on top, and the script refuses if main has a commit it didn't
// make: a change made there is applied here first.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { publicFiles } from "./files.mjs";

// DRUMROLL_REMOTE: another repo, to try the script on.
const REMOTE = process.env.DRUMROLL_REMOTE ?? "https://github.com/abettercoach/drumroll.git";
const CLONE = "release/drumroll";
const PACKAGES = ["packages/drumroll", "packages/drumroll-p5"];
const CHANGELOG = "packages/drumroll-p5/CHANGELOG.md";
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const args = process.argv.slice(2);
const version = args.find((a) => !a.startsWith("--"));
const push = args.includes("--push");
const draft = version === "draft";

/** @param {string} why */
function fail(why) {
  console.error(why);
  process.exit(1);
}

/**
 * git, borrowing the token from gh for this one command (nothing saved to git's config).
 * @param {string} cwd
 * @param {string[]} a
 * @param {string} [input]
 */
const git = (cwd, a, input) =>
  execFileSync("git", ["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", ...a], {
    cwd,
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  }).trim();

/** The same, or "" where git says no. @param {string} cwd @param {string[]} a */
const maybe = (cwd, a) => {
  try {
    return execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
};

/** The changelog's first entry: its heading and what's under it. @param {string} text */
function firstEntry(text) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.startsWith("## "));
  if (start < 0) return null;
  const next = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  return {
    heading: lines[start].slice(3).trim(),
    body: lines
      .slice(start + 1, next < 0 ? lines.length : next)
      .join("\n")
      .trim(),
  };
}

if (!version || !(draft || /^\d+\.\d+\.\d+(-rc\.\d+)?$/.test(version))) {
  fail("Usage: just public-release <version> [--push], with a version like 0.4.0-rc.1 or 0.4.0, or draft");
}

// 1. This repo: committed, on main, level with GitHub, and its versions and changelog saying this release.
if (maybe(".", ["status", "--porcelain"])) fail("Commit your changes first: the copy is made from the files as they are.");
if (maybe(".", ["branch", "--show-current"]) !== "main") fail("Release from main.");
git(".", ["fetch", "-q", "origin", "main"]);
if (maybe(".", ["rev-parse", "HEAD"]) !== maybe(".", ["rev-parse", "origin/main"])) {
  fail("main isn't level with GitHub's: pull or push first.");
}
let message = "Draft\n\nNot released yet: the first release replaces this commit.";
if (!draft) {
  for (const p of PACKAGES) {
    const v = JSON.parse(fs.readFileSync(`${p}/package.json`, "utf8")).version;
    if (v !== version) fail(`${p}/package.json says ${v}, not ${version}.`);
  }
  const base = version.replace(/-.*/, "");
  const entry = firstEntry(fs.readFileSync(CHANGELOG, "utf8"));
  if (!entry?.heading.startsWith(base) || !entry.body) fail(`${CHANGELOG}'s first entry should be "## ${base}".`);
  message = `${version}\n\n${entry?.body}\n`;
}

// 2. The public repo as it is now, fetched fresh.
fs.rmSync(CLONE, { recursive: true, force: true });
fs.mkdirSync(CLONE, { recursive: true });
git(CLONE, ["init", "-q", "-b", "main"]);
git(CLONE, ["remote", "add", "origin", REMOTE]);
git(CLONE, ["fetch", "-q", "--tags", "origin"]);
const head = maybe(CLONE, ["rev-parse", "-q", "--verify", "refs/remotes/origin/main"]);
const released = maybe(CLONE, ["tag", "--list", "v*"]) !== "";
if (released) {
  if (draft) fail("drumroll has had a release: a draft can't replace main any more.");
  if (maybe(CLONE, ["rev-parse", "-q", "--verify", `refs/tags/v${version}`])) fail(`drumroll already has v${version}.`);
  if (!maybe(CLONE, ["tag", "--points-at", head, "--list", "v*"])) {
    const it = maybe(CLONE, ["log", "-1", "--format=%h %s (%an)", head]);
    fail(`drumroll's main has a commit this script didn't make: ${it}. Apply it here first, then release.`);
  }
  git(CLONE, ["checkout", "-q", "-B", "main", head]);
}

// 3. The public copy, checked on its own.
execFileSync("node", ["tools/public-repo/preview.mjs"], { stdio: "inherit" });

// 4. The commit: the public files and nothing else, by this repo's author.
for (const e of fs.readdirSync(CLONE)) if (e !== ".git") fs.rmSync(path.join(CLONE, e), { recursive: true });
for (const f of publicFiles()) {
  fs.mkdirSync(path.join(CLONE, path.dirname(f.to)), { recursive: true });
  fs.copyFileSync(f.from, path.join(CLONE, f.to));
}
const who = ["user.name", "user.email"].flatMap((k) => ["-c", `${k}=${maybe(".", ["config", k])}`]);
git(CLONE, ["add", "-A"]);
git(CLONE, [...who, "commit", "-q", "--allow-empty", "-F", "-"], message);
if (!draft) git(CLONE, [...who, "tag", "-a", `v${version}`, "-m", version]);

console.log(`\n${draft ? "Draft" : `v${version}`} against ${head ? `drumroll's main (${head.slice(0, 7)})` : "an empty repo"}:`);
console.log(git(CLONE, ["diff", head ? "--stat=100" : "--shortstat", head || EMPTY_TREE, "HEAD"]) || "No file changes.");
console.log(`\n${git(CLONE, ["log", "-1", "--format=%B"])}`);

// 5. Push, if asked. Before the first release, main is replaced (only if it's still what was fetched).
const refs = ["main", ...(draft ? [] : [`refs/tags/v${version}`])];
if (!push) {
  console.log(`Nothing pushed. The commit is in ${CLONE}/. To push it: just public-release ${version} --push`);
  process.exit();
}
const lease = released ? [] : [`--force-with-lease=main:${head}`];
git(CLONE, ["push", "-q", ...lease, "origin", ...refs]);
console.log(`Pushed to ${REMOTE}`);
