# AGENTS.md

This is the onboarding doc for **any** AI coding agent (Claude, Codex, Cursor, local models)
and for humans. Keep it short. If a fact is load-bearing, it belongs here or in a doc linked
from here, not in one tool's private memory.

## What drumroll is
drumroll (ADR-0020): a real-time risograph look for the web, on the GPU: measured ink color with print
order and trapping, misregistration, halftone screens, paper and ink texture, physical units, and riso
settings you can animate every frame. For p5.js 2.x. Inspired by p5.riso, by Sam Lavigne and Tega
Brain. For creative coders, and as the base
for interactive pages with a riso look. Not yet: image separation (branch `feat/images-1a`), 600 dpi
export.

This is the working repo. It goes private once the public repo, `drumroll`, is live: a fresh repo
made from a fixed list of this one's files, without the agent and working files
(`docs/decisions/0023-public-repo.md`). The first public release is drumroll and drumroll-p5;
drumroll-layout comes in its own release, with an API from code and one from data (ADR-0024,
#225), and public files don't mention it until then.

Current design: `docs/notes/design-details.md` (public overview: `docs/architecture.md`) ·
Decisions: `docs/decisions/` ·
How we work: `docs/process/working-agreement.md`

Start with `reference/riso-handoff/HANDOFF.md` (everything learned while prototyping) and
`docs/notes/engines-and-options.md` (the two existing engines and p5.riso's feature list).

## Hard rules
1. **Clean room for p5.riso.** Never copy or paraphrase its code. drumroll is under the same
   Anti-Capitalist license (ADR-0022), but copying would keep it from ever moving to MIT. Its docs
   and examples may be read for the feature list. Credit it as inspiration.
2. **Licenses before anything goes public.** Wherever the ink table ships, credit the measured
   spectra (Studio Tillack Knöll, Sven Tillack: Exploriso; MIT by permission) and riso-colors (MIT):
   `packages/drumroll-p5/NOTICE.md`, ADR-0012. The rest of the check is #8.
3. **A library, not an app:** p5 instance mode, and nothing global except one namespace. No p5
   name collisions (HANDOFF lesson 6).
4. **`reference/` is read-only.** Copy what a spike needs into `spikes/`.
5. **Verify, don't guess:** check p5 / p5.strands behavior against the p5 source or docs before
   relying on it, and say what's approximate (e.g. fitted inks).
6. **Public files stand alone** (ADR-0023). A file that goes to the public repo must make sense to
   a stranger: no issue numbers, decision records, notes, spikes, the handoff, agent files or the
   app's name in it. Write the reason itself. CI fails on it; `just public-check` shows where.
7. **Never read the Keychain or print tokens.** `GH_TOKEN` comes from the owner's shell.
   No secrets in the repo, issues, commits, or PRs.
8. **Ask before deciding** anything in the working agreement's "Owner decides" list
   (interfaces, the public API, the look, ink data, schemas, new dependencies, process changes).
9. Don't push, open or close issues, or change GitHub settings unless the task says to.
10. **project-seed changes only as a PR**, and never merge one. The owner reviews and merges.
11. **Public names are riso names.** Every option, screen, effect and property must make sense to
    someone who prints riso for real: check what printers, Riso machines and riso tools call it,
    and say where a name comes from in its ADR.

## Workflow
- Work is tracked in **GitHub Issues** (milestones = roadmap phases). One issue → one branch
  (`feat/<issue#>-short-name`) → small commits → PR into `main`.
- Labels (`.github/labels.txt`): one `type:` and one `area:` per issue; `ready` when it's clear
  enough to start; `needs-owner` while waiting on an owner decision or check.
- Before calling something done, run `just check` and show how you verified the acceptance
  criteria. List any manual checks that only the owner can do (e.g. FPS on real hardware, how
  it looks).
- End each work session with a handoff comment on the issue: state, open questions, next step.
- End each milestone with a demo and a retro (`docs/process/retros.md`).

## Environment
Tool versions are pinned in `mise.toml` (ADR-0002). First-time setup: `docs/process/dev-setup.md`.
GitHub access and tokens: `docs/process/github-setup.md`.

License: Anti-Capitalist Software License v1.4 (`LICENSE`, ADR-0022); parts by others keep theirs
(`NOTICE.md`).

Stack (ADR-0004): **JavaScript (ESM) with JSDoc types**, type-checked by TypeScript; p5.js 2.x
as a peer dependency (`>=2.4.0 <3`, tested on 2.4.0) and p5.strands; pnpm workspace; esbuild
builds an npm module and a single file (global `riso`); Biome lints and formats; `node:test` for
unit tests and Playwright for browser tests. The color-data scripts are Python (colour-science
0.4.7, uv). How a frame works: `docs/architecture.md`; in full, `docs/notes/design-details.md` (ADR-0003, ADR-0020).

## Commands
Every command is a `just` recipe (`justfile`). Tools come from mise (`mise.toml`).

| Command | What |
|---|---|
| `just setup` | Install dependencies from the lockfile, plus Chromium for browser tests |
| `just build` | Build the library (`dist/`) and its type declarations |
| `just dev` | Rebuild on change; examples at http://localhost:8000/examples/ |
| `just check` | Lint + typecheck + all tests. **Run before calling anything done.** |
| `just test` / `just lint` / `just typecheck` | The parts of `check` |
| `just fixtures` | Regenerate the ink table and color-model fixtures from the Python reference (uv) |
| `just fmt` | Fix formatting |
| `just bench` | Serve the speed spikes for this machine's GPU (not in CI) |
| `just labels` | Create or update the GitHub labels |
| `just public-check` | List what files that go public mention that's private (`--report` always passes) |
| `just editor-kit` | Every example as a p5 editor sketch with the built files beside it, for trying before npm (`release/editor-kit/`) |
| `just public-preview` | Make the public repo's files in `release/public/` and run `just check` on them alone |
| `just public-release <version>` | Commit the checked public copy to `drumroll` as `<version>` (or `draft`, before the first release) in `release/drumroll/`; `--push` sends it, only when the owner says go |

`bench`, `bench-app`, `labels`, `editor-kit`, `pack`, `public-check`, `public-preview` and `public-release` live in `tools/private.just`, which doesn't go public.

New dependencies: pin exact versions, and only versions published at least 7 days ago.

## Repo map
| Path | What |
|---|---|
| `packages/drumroll-p5/` | The library: `src/` (never imports p5; adds no p5 prototype methods), `test/` (unit), `test/browser/` (Playwright) |
| `packages/drumroll/` | The engine (ADR-0020), no p5: colour model, artwork passes and print in WebGL2; bundled into the builds |
| `packages/drumroll-layout/` | Placed artwork as data, type and hit testing (ADR-0011); draws through drumroll. Not public yet (ADR-0024) |
| `examples/` | Example sketches, each an `index.html` + `sketch.js` for the p5 editor, sharing no files; `just dev` serves them with this repo's build in place of jsDelivr (`tools/dev-server.mjs`). `artwork/` and `cards/` need drumroll-layout and stay private |
| `tools/color-data/` | Python reference for the color model (uv, colour-science 0.4.7): writes `packages/drumroll/src/color/data.js` and the test fixtures |
| `tools/blue-noise.mjs` | Writes the grain screen's blue-noise map (`packages/drumroll/src/print/blue-noise.js`) |
| `tools/bench-app/`, `tools/*-ab/`, `tools/gpu-costs/` | Speed work on an app's recorded sessions, on the Mac and the phone (`just bench-app`; not in CI) |
| `reference/riso-handoff/` | The prototype handoff bundle: HANDOFF.md, Riso Room, the prototype shader, color-data scripts, exploratory tests. **Read-only.** |
| `spikes/` | One folder per M0 spike, each with a README (what it tried, what it showed) |
| `docs/notes/` | Working notes, not decisions (e.g. `engines-and-options.md`) |
| `docs/architecture.md` | How drumroll works, for readers of the public repo |
| `docs/notes/design-details.md` | The current design in full (living; updated with each accepted ADR) |
| `docs/decisions/` | ADRs (numbered, short; accepted ADRs are not edited, only superseded) |
| `docs/process/` | Working agreement, retros, setup guides |
| `.github/` | Issue and PR templates, CI |
| `public/` | Files only the public repo has (its `.gitignore`, contributing guide); they go to its root |
| `tools/public-repo/` | What goes public and what it mustn't mention; `just public-check`, `just public-preview` (private) |
