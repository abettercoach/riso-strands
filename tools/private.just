# Commands for working on drumroll that don't go to the public repo (ADR-0023).
# Imported by the justfile.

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
