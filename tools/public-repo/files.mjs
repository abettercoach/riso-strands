// Which of this repo's files go to the public repo, `drumroll` (ADR-0023, ADR-0024), and what they must not
// mention. Shared by the check and, later, the copy script. This folder itself stays private.

import { execFileSync } from "node:child_process";

/** Tracked paths that go public, copied unchanged: folders end in "/". */
export const PUBLIC = [
  // drumroll-layout waits for a release of its own (ADR-0024).
  "packages/drumroll/",
  "packages/drumroll-p5/",
  "examples/editor/README.md",
  "examples/editor/press/",
  "examples/editor/swatches/",
  "examples/gradients/",
  "examples/hello/",
  "examples/ideas/",
  "examples/pinned/",
  "examples/press/",
  "examples/screens/",
  "examples/shared/",
  "examples/swatches/",
  "tools/color-data/",
  "tools/blue-noise.mjs",
  "docs/architecture.md",
  "docs/images/",
  "LICENSE",
  "README.md",
  "justfile",
  "mise.toml",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "biome.json",
  ".gitattributes",
  ".github/workflows/ci.yml",
];

/** Public files with nothing to read: generated, fixed text, or binary. */
const UNREAD = [
  /^pnpm-lock\.yaml$/,
  /^LICENSE$/,
  /\/test\/fixtures\//,
  /^packages\/drumroll\/src\/color\/data\.js$/,
  /^packages\/drumroll\/src\/print\/blue-noise\.js$/,
  /\.(ttf|otf|woff2?|png|jpe?g|gif|wasm|zip|ico)$/i,
];

/**
 * What a public file must not mention, and what to do instead. A public file has to make sense to
 * someone who can only see the public repo.
 */
export const PRIVATE = [
  {
    what: "an issue or PR number",
    // (Not a colour: "#333" in quotes or after a colon.)
    re: /(?<![\w&/#-])(?<!["'`]\s*)(?<!:\s*)#(?!0)\d{1,4}(?![\w-])/,
    instead: "say what it was about",
  },
  { what: "a decision record", re: /\bADR[- ]?\d{1,4}\b|docs\/decisions/, instead: "give the reason itself" },
  { what: "the working notes", re: /docs\/(notes|process)\b/, instead: "give the reason itself" },
  { what: "a spike", re: /\bspikes?\/|\bspikes? \d+/i, instead: "give what it showed" },
  { what: "the prototype handoff", re: /\bHANDOFF\b|reference\/|\bRiso Room\b/, instead: "give the reason itself" },
  { what: "private data", re: /\.devdata\b/, instead: "leave it out" },
  { what: "the agent files", re: /\bAGENTS\.md\b|\bCLAUDE\.md\b|\bClaude\b|\.claude\//, instead: "leave it out" },
  { what: "the speed tools", re: /\b(bench-app|print-ab|layout-ab|gpu-costs)\b/, instead: "give the result" },
  { what: "a milestone", re: /\bM\d(\.\d)?\b/, instead: "leave it out" },
  { what: "the app's name", re: /values[ -]?sort|abetter[- ]inventory/i, instead: "say \"an app\"" },
  { what: "the owner's domain", re: /abetter\.coach/, instead: "leave it out" },
  { what: "the old name", re: /riso[-.]strands/, instead: "say drumroll or drumroll-p5" },
  {
    what: "the artwork package",
    re: /drumroll-layout|riso\.artwork|artwork-schema|\bscene\.js\b/,
    instead: "leave it out until it's released (ADR-0024)",
  },
];

/** Files only the public repo has live here under this folder, and go to its root. */
export const OVERLAY = "public/";

const tracked = () =>
  execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);

/**
 * Every file of the public repo: where it is here (`from`) and where it goes there (`to`). The
 * public folder's files win over a listed file at the same place.
 * @returns {{from: string, to: string}[]}
 */
export function publicFiles() {
  const all = tracked();
  const overlay = all.filter((f) => f.startsWith(OVERLAY)).map((f) => ({ from: f, to: f.slice(OVERLAY.length) }));
  const taken = new Set(overlay.map((o) => o.to));
  const listed = all
    .filter((f) => PUBLIC.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p)))
    .filter((f) => !taken.has(f))
    .map((f) => ({ from: f, to: f }));
  return [...listed, ...overlay].sort((a, b) => a.to.localeCompare(b.to));
}

/**
 * The lines of these files that mention something private.
 * @param {{from: string, to: string}[]} files
 * @param {(file: string) => string} read
 */
export function mentions(files, read) {
  const out = [];
  for (const f of files.filter((f) => readable(f.to))) {
    read(f.from)
      .split("\n")
      .forEach((line, i) => {
        for (const p of PRIVATE) {
          const m = line.match(p.re);
          if (m) out.push({ file: f.from, line: i + 1, what: p.what, match: m[0], instead: p.instead });
        }
      });
  }
  return out;
}

/** @param {string} file */
export const readable = (file) => !UNREAD.some((re) => re.test(file));
