// Which of this repo's files go to the public repo, `drumroll` (ADR-0023), and what they must not
// mention. Shared by the check and, later, the copy script. This folder itself stays private.

import { execFileSync } from "node:child_process";

/** Tracked paths that go public, copied unchanged: folders end in "/". */
export const PUBLIC = [
  "packages/",
  "examples/",
  "tools/color-data/",
  "tools/blue-noise.mjs",
  "docs/architecture.md",
  "docs/artwork-schema.md",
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
  { what: "the old name", re: /riso[-.]strands/, instead: "say drumroll, drumroll-p5 or drumroll-layout" },
];

/** The tracked files that go public. */
export function publicFiles() {
  const all = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
  return all.filter((f) => PUBLIC.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p)));
}

/** @param {string} file */
export const readable = (file) => !UNREAD.some((re) => re.test(file));
