# Retros

One entry per milestone (newest first). Three questions, one change.

```
## M<n>: <date>
- Helped:
- Got in the way:
- One change: (link the commit that updates working-agreement.md)
- Seed: (link the project-seed PR, or "project-specific")
```

## Between milestones: 2026-12-06
- Got in the way: the type atlas's packing was patched symptom by symptom, each patch tested
  on a scene made for the test; in the app it failed with the atlas half empty.
- One change: core algorithms are researched, compared on traffic recorded from an app, and
  shown to the owner before one is built (working-agreement.md, Rhythm).
- Seed: project-specific for now.

## Between milestones: 2026-12-06 (later)
- Got in the way: the type atlas kept the line as its stamp from the prototype through two ADRs;
  the constraint behind it (no shaping library) was never put to the owner, and five patches
  followed the first ADR before the approach was questioned again (ADR-0017's retrospective).
- One change: list a subsystem's inherited decisions when a problem starts, and stop at the third
  patch (working-agreement.md, Rhythm).
- Seed: project-specific for now.

## At each retro, the agent also
1. Asks whether the one change would help every project. If yes, it opens a PR against
   `abettercoach/project-seed` (branch `retro/riso-strands-m<n>`), changing the seed's generic
   files with placeholders instead of this project's names. It links the PR above and never
   merges it.
2. Lists project-seed PRs merged since this project started (or since the last retro), so
   the owner can decide whether to bring any of them here:
   `gh pr list --repo abettercoach/project-seed --state merged --search "merged:>=<date>"`
