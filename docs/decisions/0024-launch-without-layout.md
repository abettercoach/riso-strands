# ADR-0024: The first public release is drumroll and drumroll-p5, without drumroll-layout

- **Status:** Accepted, 2026-12-15
- **Deciders:** Owner
- **Changes:** ADR-0023's list of what goes public

## Context
ADR-0023 put every package in `packages/` in the public repo. drumroll-layout's interface is
artwork as data, a format designed for an app that stores cards, sends them between players and
checks cards that come from someone else. Nobody designed it for people writing sketches, who
would expect to add artwork with code, the way p5 works. The format lives only in drumroll-layout:
the engine draws rows of numbers, one per shape or glyph, and drumroll-p5 has one internal hook
(`setPlates`) for what's drawn that way. So the package can be held back without touching the
other two.

## Decision
- The first public release is drumroll, the engine, and drumroll-p5. As in ADR-0020, the engine
  ships inside drumroll-p5's builds and isn't on npm by itself yet.
- drumroll-layout stays in this repo, serving the app, until a release of its own with two ways in
  over the same engine: an API from code and one from data (#225).
- What goes public: `packages/drumroll/` and `packages/drumroll-p5/`; the examples except the
  artwork ones; not `docs/artwork-schema.md`.
- The shared commands (`build`, `dev`, `test`, `typecheck`, `editor-kit`) work over whichever
  packages are there, so the public justfile is the same file. `just pack`, the zip an app
  vendors, moves to the private recipes.
- Public files don't mention drumroll-layout until its release; the public check enforces it.

## Consequences
- The public library has no type set from font files, no patterns, no frames with their own inks
  and screens, no cards and no hit testing yet. The README's picture and its phone speed figure
  came from artwork, so they're replaced.
- drumroll-p5's single file no longer puts a placeholder `riso.artwork` in place. It still keeps a
  `riso.artwork` that loaded before it, which the app relies on.
- The engine ships its artwork passes with no public way to reach them yet.
