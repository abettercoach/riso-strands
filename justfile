# Every command for this project. Run `just` to list them. Tools come from mise (mise.toml);
# the stack is ADR-0004.

core := "packages/drumroll"
lib := "packages/drumroll-p5"
art := "packages/drumroll-layout"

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

# Regenerate generated data: the ink table and color-model fixtures (Python reference), and the
# grain screen's blue noise
fixtures:
    cd tools/color-data && uv run --frozen python gen.py
    node tools/blue-noise.mjs

# Build and pack the release files into release/drumroll-<version>.zip (for apps to vendor)
pack: check
    #!/usr/bin/env bash
    set -euo pipefail
    v=$(node -p "require('./{{lib}}/package.json').version")
    out="release/drumroll-$v"
    rm -rf "$out" "$out.zip"
    mkdir -p "$out"
    cp {{lib}}/dist/drumroll-p5.js {{lib}}/dist/drumroll-p5.min.js {{lib}}/dist/drumroll-p5.esm.js "$out/"
    cp {{art}}/dist/drumroll-layout.js {{art}}/dist/drumroll-layout.min.js {{art}}/dist/drumroll-layout.esm.js "$out/"
    cp LICENSE {{lib}}/NOTICE.md {{lib}}/CHANGELOG.md "$out/"
    cp README.md "$out/README.md"
    cp {{art}}/README.md "$out/ARTWORK.md"
    cp {{art}}/NOTICE.md "$out/ARTWORK-NOTICE.md"
    cp docs/artwork-schema.md "$out/ARTWORK-SCHEMA.md"
    (cd release && zip -qr "drumroll-$v.zip" "drumroll-$v")
    echo "$out.zip"

# The p5 editor sketches (examples/editor), each folder with the built files it loads:
# release/editor-kit/
editor-kit: build
    #!/usr/bin/env bash
    set -euo pipefail
    out=release/editor-kit
    rm -rf "$out"
    mkdir -p "$out"
    cp examples/editor/README.md "$out/"
    for d in examples/editor/*/; do
      n=$(basename "$d")
      cp -R "$d" "$out/$n"
      cp {{lib}}/dist/drumroll-p5.min.js "$out/$n/"
      if grep -q drumroll-layout "$d/index.html"; then cp {{art}}/dist/drumroll-layout.min.js "$out/$n/"; fi
    done
    echo "$out"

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
