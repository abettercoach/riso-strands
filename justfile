# Every command for this project. Run `just` to list them. Tools come from mise (mise.toml);
# the stack is ADR-0004.

core := "packages/drumroll"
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
    cd {{core}} && pnpm exec tsc -p tsconfig.json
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
    cd {{core}} && node --test test/
    cd {{lib}} && node --test test/
    cd {{art}} && node --test test/
    cd {{core}} && pnpm exec playwright test
    cd {{lib}} && pnpm exec playwright test
    cd {{art}} && pnpm exec playwright test

# Lint and format check (no changes)
lint:
    pnpm exec biome check .

# Typecheck the JSDoc-typed sources
typecheck:
    cd {{core}} && pnpm exec tsc -p tsconfig.json
    cd {{lib}} && pnpm exec tsc -p tsconfig.json --noEmit
    cd {{art}} && pnpm exec tsc -p tsconfig.json --noEmit

# Regenerate generated data: the ink table, the color-model and best-match fixtures (Python
# reference), and the grain screen's blue noise
fixtures:
    cd tools/color-data && uv run --frozen python gen.py && uv run --frozen python best_match.py
    node tools/blue-noise.mjs
    pnpm exec biome format --write {{core}}/src/color/data.js {{core}}/src/print/blue-noise.js {{core}}/test/fixtures

# Build and pack the release files into release/riso-strands-<version>.zip (for apps to vendor)
pack: check
    #!/usr/bin/env bash
    set -euo pipefail
    v=$(node -p "require('./{{lib}}/package.json').version")
    out="release/riso-strands-$v"
    rm -rf "$out" "$out.zip"
    mkdir -p "$out"
    cp {{lib}}/dist/riso-strands.js {{lib}}/dist/riso-strands.min.js {{lib}}/dist/riso-strands.esm.js "$out/"
    cp {{art}}/dist/riso-strands-artwork.js {{art}}/dist/riso-strands-artwork.min.js {{art}}/dist/riso-strands-artwork.esm.js "$out/"
    cp LICENSE {{lib}}/NOTICE.md {{lib}}/CHANGELOG.md "$out/"
    cp README.md "$out/README.md"
    cp {{art}}/README.md "$out/ARTWORK.md"
    cp {{art}}/NOTICE.md "$out/ARTWORK-NOTICE.md"
    cp docs/artwork-schema.md "$out/ARTWORK-SCHEMA.md"
    (cd release && zip -qr "riso-strands-$v.zip" "riso-strands-$v")
    echo "$out.zip"

# Fix formatting and safe lint issues
fmt:
    pnpm exec biome check --write .

# Speed benches on this machine's GPU: serves spikes/ at http://localhost:8766/ (not in CI)
bench:
    cd spikes && python3 -m http.server 8766 --bind 127.0.0.1

# Replay an app's recorded sessions (.devdata/captures) on engine builds, GPU-timed (not in CI).
# e.g. just bench-app --engines=0.3.0-runs.13,head --app=<the app's public folder>
bench-app *args:
    node tools/bench-app/run.mjs {{args}}

# Create or update the GitHub labels in .github/labels.txt (safe to re-run)
labels:
    #!/usr/bin/env bash
    set -euo pipefail
    while IFS='|' read -r name color desc; do
      [[ -z "$name" || "$name" == \#* ]] && continue
      gh label create "$name" --color "$color" --description "$desc" --force
    done < .github/labels.txt
