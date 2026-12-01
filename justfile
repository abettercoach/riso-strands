# Every command for this project. Run `just` to list them. Tools come from mise (mise.toml);
# the stack is ADR-0004.

lib := "packages/riso-strands"
art := "packages/artwork"

# List recipes
default:
    @just --list

# Install all dependencies from the lockfile, plus the Chromium the browser tests use
setup:
    pnpm install --frozen-lockfile
    pnpm exec playwright install chromium

# Build the library (ESM + single file) and its type declarations
build:
    cd {{lib}} && node build.mjs && pnpm exec tsc -p tsconfig.json
    cd {{art}} && node build.mjs && pnpm exec tsc -p tsconfig.json

# Rebuild on change and serve the repo at http://localhost:8000/examples/
dev:
    #!/usr/bin/env bash
    set -euo pipefail
    cd {{lib}} && node build.mjs --watch &
    cd {{art}} && node build.mjs --watch &
    python3 -m http.server 8000 --bind 127.0.0.1

# Lint, typecheck, and test: run before every PR
check: lint typecheck test

# Run all tests: unit (node:test) and browser (Playwright, on a fresh build)
test: build
    cd {{lib}} && node --test test/
    cd {{art}} && node --test test/
    cd {{lib}} && pnpm exec playwright test
    cd {{art}} && pnpm exec playwright test

# Lint and format check (no changes)
lint:
    pnpm exec biome check .

# Typecheck the JSDoc-typed sources
typecheck:
    cd {{lib}} && pnpm exec tsc -p tsconfig.json --noEmit
    cd {{art}} && pnpm exec tsc -p tsconfig.json --noEmit

# Regenerate generated data: the ink table and color-model fixtures (Python reference), and the
# grain screen's blue noise
fixtures:
    cd tools/color-data && uv run --frozen python gen.py
    node tools/blue-noise.mjs

# Fix formatting and safe lint issues
fmt:
    pnpm exec biome check --write .

# Speed benches on this machine's GPU: serves spikes/ at http://localhost:8766/ (not in CI)
bench:
    cd spikes && python3 -m http.server 8766 --bind 127.0.0.1

# Create or update the GitHub labels in .github/labels.txt (safe to re-run)
labels:
    #!/usr/bin/env bash
    set -euo pipefail
    while IFS='|' read -r name color desc; do
      [[ -z "$name" || "$name" == \#* ]] && continue
      gh label create "$name" --color "$color" --description "$desc" --force
    done < .github/labels.txt
