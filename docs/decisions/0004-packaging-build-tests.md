# ADR-0004: Packaging, build and tests

- **Status:** Accepted, 2026-11-24
- **Deciders:** Owner
- **Issue:** #6. Builds on ADR-0003 (drums and the print pass) and spike 01 (instance mode).

## Context
- **Who uses it:** p5.js 2.x sketches, in two ways:
  - from npm, with a bundler
  - by pasting one file into the p5 web editor or OpenProcessing (p5.riso users install it that
    way; HANDOFF §8.5)
- **How a library attaches to p5 2.x:** `p5.registerAddon(fn)`, which receives `p5`,
  `p5.prototype` and lifecycle hooks (`presetup`, `postsetup`, `predraw`, `postdraw`). Methods
  added to `p5.prototype` become globals in global mode, which hard rule 3 forbids (HANDOFF lesson
  6). Spike 01 showed the library works in instance mode with a single namespace.
- **More than one package:** the owner wants the WEBGL text workarounds as their own small
  library (#12), usable without riso.strands, and maybe published separately.
- **What needs testing:**
  - the color model against the Python reference (colour-science 0.4.7)
  - the generated shaders, for correctness in a real browser
  - speed, which only means something on real GPUs (spikes 02–05)
- **Data and assets:**
  - ink spectra, whose licensing is unsettled (#8): measured inks may need to move into an
    optional pack
  - a tileable noise texture (ADR-0003)
- **Rules already in place:** tools pinned in `mise.toml` (ADR-0002); exact dependency versions,
  each published at least 7 days ago; every new dependency is the owner's call.

## Options
| Question | Options | Recommendation |
|---|---|---|
| Source language | **JS (ESM) + JSDoc types, checked by `tsc`** · TypeScript source | JS: no compile step for the source, closest to p5 (itself JS, shipping its own types), easiest for p5 people to read and contribute to. Types are still checked and published. |
| Build | **esbuild** · Rollup · Vite library mode · tsdown | esbuild: one binary with no dependency tree, builds ESM and a single-file IIFE in milliseconds. Its gaps (no `.d.ts`) are covered by `tsc`. |
| Unit tests | **`node:test` (built in)** · Vitest | `node:test`: nothing to install, and enough for the color model. |
| Browser tests | **Playwright test** · Vitest browser mode | Playwright: already used by the spikes, real Chromium, and pixel/ΔE checks fit naturally. |
| Lint + format | **Biome** · ESLint + Prettier | Biome: one binary instead of dozens of packages. |
| Package manager | **pnpm workspaces** · npm workspaces | pnpm: fast and strict, with the supply-chain guards (`minimumReleaseAge`, `saveExact`) the seed expects. |
| Repo layout | **One repo, `packages/*`** · separate repos | One repo: the text library and riso.strands evolve together; either can be published alone. |

## Decision
**Layout**
```
packages/riso-strands/   the library, npm name `riso-strands` (src/, test/, dist/ built)
packages/<text library>/ later, #12
examples/                example sketches (served by `just dev`; the docs site is M4)
tools/color-data/        Python color-data scripts + fixture generator (uv project; arrives with the color model work in M1)
spikes/, reference/, docs/  as now
```

**Library**
1. **Modern JS (ESM) with JSDoc types**, checked by **TypeScript 7.0.2** (`tsc --checkJs`) against
   p5's own types, and emitted as `.d.ts` for users.
2. **Attaches with `p5.registerAddon`, lifecycle hooks only.** No `p5.prototype` methods, and one
   namespace as the only global in the single-file build.
3. **Builds (esbuild 0.28.2):**
   - `dist/riso-strands.esm.js` for npm
   - `dist/riso-strands.js` and `.min.js`: one file for the web editor and OpenProcessing, exposing
     the global **`riso`** and using the global `p5`

   The library never imports p5: it works with the p5 instance it's given, and finds the `p5` class
   for `registerAddon` at runtime.
4. **p5 is a peer dependency, `>=2.4.0 <3`.** CI tests against 2.4.0. p5.strands is marked beta,
   so each new p5 minor version is tested before the tested-versions list in the README grows.
5. **Ink data ships as JS modules with provenance per ink.** If #8 doesn't clear the measured
   spectra, they move to a separate optional entry point (`riso-strands/inks-measured`), and fitted inks
   stay the default.
6. **The noise texture:** generated on the GPU at startup if M1 shows it's fast. Otherwise it
   ships as a PNG next to the build, loaded by URL (inlining a ~1–4 MB image into the single file
   is too heavy). CPU generation is out: 15.6 s on the iPhone 15 (spike 05).

**Tests and checks** (`just check`, also in CI on Linux)
7. **Unit:** `node:test` for the color model, compared with **fixtures from the Python reference**
   (colour-science 0.4.7) committed as JSON. `just fixtures` regenerates them.
8. **Browser:** **Playwright 1.65.1** (Chromium). Each generated shader configuration renders spike
   03's 125-patch chart and is compared with the CPU model (ΔE thresholds). Plus spike 01's
   instance-mode isolation check, and the text limits (#12). CI renders on software GL, so it
   checks correctness only.
9. **Speed isn't in CI.** `just bench` runs the spike harness on the local GPU; phone runs stay
   manual (the phone page from the spikes).
10. **Lint and format:** Biome 2.6.8. **Types:** `tsc --noEmit`.

**Tools** (pinned in `mise.toml`, all at least 7 days old)

| Tool | Version | Why |
|---|---|---|
| node | 26.13.1 | Current LTS ("Lithium") |
| pnpm | 12.21.0 | `pnpm-workspace.yaml` with `minimumReleaseAge: 10080` and `saveExact: true` |
| python | 3.13.18 | colour-science 0.4.7 needs ≥3.11, <3.15 |
| uv | 0.13.8 | Python dependencies, locked (`uv.lock`) |

npm dev dependencies (exact): `esbuild@0.28.2`, `typescript@7.0.2`, `@biomejs/biome@2.6.8`,
`@playwright/test@1.65.1`, and `p5@2.4.0` (for tests and types). Python: `colour-science==0.4.7`
and its numpy.

## Owner answers (2026-11-24)
1. **Package name `riso-strands`; global `riso`** in the single-file build.
2. **JS + JSDoc**, type-checked; not TypeScript source.
3. **p5 peer range `>=2.4.0 <3`**, CI on 2.4.0; each new p5 minor is tested before it's listed.
4. **The dependencies above** are approved with this ADR's PR (owner review).
5. The package stays `"private": true` until M4 (public release), so nothing is published by
   accident.

## Consequences
- `mise.toml`, the `justfile` recipes, `pnpm-workspace.yaml`, lockfiles, `.gitignore` and
  `docs/architecture.md` change in the accepting PR, and `just check` starts running real checks.
- Setting up needs `pnpm install` plus `playwright install chromium` (~100 MB; cached in CI) and
  `uv sync` (only for regenerating fixtures).
- Checked during setup: TypeScript 7 (the new native compiler) type-checks JSDoc in JS files
  (a planted error failed `just typecheck`), so the 6.x fallback isn't needed.
- pnpm 12 blocks dependencies' install scripts unless allowed. esbuild's script is explicitly
  denied (`allowBuilds` in `pnpm-workspace.yaml`): it only double-checks a binary pnpm installs
  anyway. The release-age guard was tested: pnpm refused a 2-day-old package.
- The text library gets its own package and name when #12 starts.
