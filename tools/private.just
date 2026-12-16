# Commands for working on drumroll that don't go to the public repo (ADR-0023).
# Imported by the justfile.

art := "packages/drumroll-layout"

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

# Lists what public files mention that's private (tools/public-repo/files.mjs).
public-check *args:
    node tools/public-repo/check.mjs {{args}}

# The public repo's files in release/public/, checked on their own (ADR-0023). --no-check: copy only.
public-preview *args:
    node tools/public-repo/preview.mjs {{args}}

# Commit the public copy to drumroll as <version> (or `draft`) in release/drumroll/; --push sends it
public-release version *args:
    node tools/public-repo/release.mjs {{version}} {{args}}

# Pack release/drumroll-<version>.zip, with drumroll-layout, for an app to vendor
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

# Every example as a p5 editor sketch with the built files beside it, in release/editor-kit/
editor-kit: build
    node tools/editor-kit.mjs
