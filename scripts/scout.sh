#!/usr/bin/env bash
# Runs inside Scout's own image, version 0.3.19, with this repository at /code: see .github/workflows/scanner.yml.
#
# Scout builds its driver anew on every run, with a compiler of September 2025 and the newest libraries. On 1 January 2027 two of
# those needed a newer compiler, and the image stopped before it had looked at anything. So we hold dylint-link at a version that
# fits, and let cargo choose libraries that fit too. What Scout looks for is not touched.
set -euo pipefail
toolchain=nightly-2025-09-18
git config --global --add safe.directory '*'

cargo="$(rustup which --toolchain "$toolchain" cargo)"
mv "$cargo" "$cargo.real"
cat > "$cargo" <<WRAP
#!/bin/bash
if [[ " \$* " == *" install "* && " \$* " == *" dylint-link "* ]]; then exec "$cargo.real" "\$@" --version 6.3.0 --locked; fi
exec "$cargo.real" "\$@"
WRAP
chmod +x "$cargo"
export CARGO_RESOLVER_INCOMPATIBLE_RUST_VERSIONS=fallback

# The detectors are the ones in the image, and its telemetry is off (SCOUT_OFFLINE).
for folder in /code /code/contracts/hybrid-verifier; do
  cd "$folder"
  cargo scout-audit --local-detectors /scout-audit/nightly --scout-source /scout-audit --output-format json,md
done
