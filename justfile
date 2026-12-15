# Every command for this project. Run `just` to list them. Tools and their versions come from mise
# (mise.toml).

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

# The ink table, the color-model fixtures (from the Python reference) and the grain screen's noise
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

# The p5 editor sketches, each with the built files it loads, in release/editor-kit/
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

# Maintainer commands that aren't published, if present.
import? "tools/private.just"
