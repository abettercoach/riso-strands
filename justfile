# Every command for this project. Run `just` to list them. Tools and their versions come from mise
# (mise.toml).

core := "packages/drumroll"
lib := "packages/drumroll-p5"

# List recipes
default:
    @just --list

# Install all dependencies from the lockfile, plus the Chromium the browser tests use
setup:
    pnpm install --frozen-lockfile
    pnpm exec playwright install chromium

# Build every package (ESM + single file) and its type declarations
build:
    #!/usr/bin/env bash
    set -euo pipefail
    (cd {{core}} && pnpm exec tsc -p tsconfig.json)
    for d in packages/*/; do
      [ -f "$d/build.mjs" ] || continue
      (cd "$d" && node build.mjs && pnpm exec tsc -p tsconfig.json)
    done

# Rebuild on change and serve the examples at http://localhost:8000/examples/
dev:
    #!/usr/bin/env bash
    set -euo pipefail
    for d in packages/*/; do
      if [ -f "$d/build.mjs" ]; then (cd "$d" && node build.mjs --watch) & fi
    done
    node tools/dev-server.mjs

# Lint, typecheck, and test: run before every PR
check: lint typecheck test

# Run all tests: unit (node:test) and browser (Playwright, on a fresh build), in every package
test: build
    #!/usr/bin/env bash
    set -euo pipefail
    for d in packages/*/; do (cd "$d" && node --test test/); done
    for d in packages/*/; do
      [ -f "$d/playwright.config.js" ] || continue
      (cd "$d" && pnpm exec playwright test)
    done

# Lint and format check (no changes), and each package's copy of the license
lint:
    #!/usr/bin/env bash
    set -euo pipefail
    pnpm exec biome check .
    for d in packages/*/; do
      cmp -s LICENSE "${d}LICENSE" || { echo "${d}LICENSE must be a copy of LICENSE (npm ships it)"; exit 1; }
    done
    cmp -s packages/drumroll/NOTICE.md packages/drumroll-p5/NOTICE.md || { echo "drumroll-p5 bundles drumroll: their NOTICE.md must match"; exit 1; }

# Typecheck the JSDoc-typed sources
typecheck:
    #!/usr/bin/env bash
    set -euo pipefail
    (cd {{core}} && pnpm exec tsc -p tsconfig.json)
    for d in packages/*/; do
      [ -f "$d/build.mjs" ] || continue
      (cd "$d" && pnpm exec tsc -p tsconfig.json --noEmit)
    done

# The ink table, the color-model fixtures (from the Python reference) and the grain screen's noise
fixtures:
    cd tools/color-data && uv run --frozen python gen.py
    node tools/blue-noise.mjs

# Fix formatting and safe lint issues
fmt:
    pnpm exec biome check --write .

# Maintainer commands that aren't published, if present.
import? "tools/private.just"
