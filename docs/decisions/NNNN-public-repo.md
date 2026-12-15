# ADR-NNNN: The public repo is a fresh one, made from this one

- **Status:** Proposed, 2026-12-15. The decision below is the owner's; the file list waits for the
  owner.
- **Deciders:** Owner
- **Builds on:** ADR-0001 (repo and workflow), ADR-0020 (names), ADR-0022 (license)

## Context
This repo is where the work happens: instructions for coding agents, working notes, the speed tools
for an app's recorded sessions, spikes, the prototype handoff (with a section about the owner), and
three weeks of issues and pull requests. It was created public on 2026-11-23, though the README said
it was private; it was made private on 2026-12-15. People who use the library need the library, its
docs and its examples, not the working files.

## Decision (owner, 2026-12-15)
- This repo stays private, as the working copy.
- The public repo is a new one named `drumroll`, with a fresh history and none of the agent or
  working files.
- It launches on npm under ADR-0020's names (`drumroll`, `drumroll-p5`, `drumroll-layout`), once
  placed images are in, with a live camera demo.
- No contributor agreement: the library stays under the Anti-Capitalist license (ADR-0022).

## Proposed, for the owner
What goes to the public repo, as a list of what's included, so nothing new goes public by accident:
- `packages/*`: source, tests, READMEs, `NOTICE.md`, `CHANGELOG.md`.
- `examples/`.
- `LICENSE`, a README written for users, the build, lint, test and CI config, `justfile`,
  `mise.toml`.
- `tools/color-data/` and `tools/blue-noise.mjs`, which make the shipped ink table and grain map.

What stays here: `AGENTS.md`, `CLAUDE.md`, `.claude/`, `docs/notes/`, `docs/process/`,
`docs/decisions/`, `spikes/`, `reference/`, the speed tools (`tools/bench-app/`, the A/B tools,
`tools/gpu-costs/`) and `.devdata/`.

Still open:
- `docs/architecture.md` and `docs/artwork-schema.md`: in, after a read for working notes?
- How a release reaches the public repo: one commit per release, made by a script from the list?
- About 220 references like "#203", and some to ADRs and AGENTS.md, in 50 files (code comments
  among them) would point nowhere there.

## Consequences
- The public history starts at the first release; the working history stays here.
- Issues and pull requests opened on the public repo are brought here by hand.
