# ADR-0023: The public repo is a fresh one, made from this one

- **Status:** Accepted, 2026-12-15
- **Deciders:** Owner
- **Builds on:** ADR-0001 (repo and workflow), ADR-0020 (names), ADR-0022 (license)

## Context
This repo is where the work happens: instructions for coding agents, working notes, decision
records, speed tools for an app's recorded sessions, spikes, the prototype handoff, and three weeks
of issues and pull requests. It has been public since it was created (2026-11-23) and its link has
been shared, so it stays public until the public repo is live. People who use the library need the
library, its docs and its examples, not the working files.

## Decision
**Two repos.** This one stays the working repo, and goes private once `drumroll` is live.
`drumroll` is a new repo with a fresh history and none of the agent or working files. It launches
with what's on `main`, published on npm as `drumroll`, `drumroll-p5` and `drumroll-layout`
(ADR-0020). Placed images follow in a later release.

**What goes public** is a fixed list of this repo's files, copied unchanged:
- `packages/*`: source, tests, READMEs, `NOTICE.md`, `CHANGELOG.md`;
- `examples/`;
- `LICENSE`, `README.md`, the build, lint and test setup, `justfile`, `mise.toml`;
- `tools/color-data/` and `tools/blue-noise.mjs`, which make the shipped ink table and grain map;
- `docs/architecture.md` (rewritten to explain how it works) and `docs/artwork-schema.md`.

Everything else stays here: `AGENTS.md`, `CLAUDE.md`, `.claude/`, `docs/notes/`, `docs/process/`,
`docs/decisions/`, `spikes/`, `reference/`, the speed tools and `.devdata/`. Files only the public
repo needs (its CI, issue templates, a contributing guide) live in `public/` here and go to its
root. The speed-bench commands move to a private file that the `justfile` loads only when it exists.

**Three rules keep the two in step:**
1. Files go out unchanged, so a public file has to make sense to a stranger here too. A comment
   gives its reason, not a pointer to a decision record, an issue, a note, a spike or the handoff.
2. `just check` fails if a public file mentions anything private: issue numbers, decision records,
   notes, spikes, the handoff, agent files, the app's name, `.devdata`.
3. The public copy works on its own: before each release, the full check runs on it in an empty
   folder.

**Releases** are one commit each on `drumroll`, titled with the version, with the changelog entry
as the message:
1. `just public-preview` makes the public copy in a temporary folder, runs both checks, and shows
   what changed since the last release.
2. The owner reads that and the changelog entry.
3. `just public-release <version>-rc.N` commits it to `drumroll`, tags it and pushes, when the owner
   says go. Its CI publishes that version to npm under the `next` tag.
4. The owner tries it in the p5 editor.
5. The same code is published as `<version>`, under `latest`.

npm publishing logs in through GitHub (no stored token) and records which public commit built each
package. That needs a public repo, so the first publish comes after `drumroll` is public.

**Previews.** A feature that should be tried in public before it merges to `main` goes out from its
branch: to a branch of the same name on `drumroll`, and to npm under its own tag (for example
`drumroll-p5@images`), never `latest`.

**The p5 editor.** Every example is a plain `index.html` and `sketch.js` in global mode, sharing no
files with the others, so it runs when pasted into a new editor sketch. Before launch, the built
files are uploaded into a sketch (the editor takes `.js` files up to 5 MB); after, one script tag
from jsDelivr.

**Other people's changes.** A pull request on `drumroll` is reviewed there, applied here with its
author kept, and goes out in the next release; the pull request is closed with the version it's
in. The release script refuses to run if `drumroll` has a commit it didn't make. Issues opened
there stay there.

**Readable before launch:** the README rewritten for the people who'll use it; a short README for
each package; code comments that stand on their own; `architecture.md` explaining how it works; a
changelog that starts at the first public version (the beta history moves to the notes); the
"pairs" examples renamed for their ideas, with the artists credited in the text.

## Launch order
1. Rename the packages to drumroll.
2. The readable pass and the public check.
3. The copy script, `public/` and the stand-alone check; a first try in the p5 editor from uploaded
   files.
4. `drumroll` created as a private repo, the first copy pushed and read on GitHub.
5. npm: the owner's account, and the link to the public repo's CI.
6. `drumroll` made public; the test version, a try in the editor, then the real one.
7. This repo made private.

## Consequences
- The public history starts at the first release; the working history stays here.
- Anything written in a file that goes public is written for strangers.
- Outside contributions arrive here by hand.
