#!/usr/bin/env bash
# Which lines the tests reach: of the five contracts, the library and the alert service. Under ten minutes the first time.
#   scripts/coverage.sh
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

"$root/scripts/cargo.sh" env CARGO_TARGET_DIR=/cache/coverage/target CARGO_PROFILE_TEST_DEBUG=0 bash -euc '
  export PATH="$PATH:/cache/cargo/bin"
  rustup -q component add llvm-tools 2>/dev/null
  command -v cargo-llvm-cov >/dev/null || CARGO_TARGET_DIR=/cache/coverage/tool cargo install cargo-llvm-cov --locked --version 0.9.4
  # Only what is deployed: neither the tests nor their recorded signatures.
  report=(--locked --ignore-filename-regex "/tests?[_a-z]*(\.rs|/)|golden\.rs")
  cargo llvm-cov --workspace "${report[@]}"
  cargo llvm-cov --manifest-path contracts/hybrid-verifier/Cargo.toml "${report[@]}"
'
for part in sdk push; do
  (cd "$root/$part" && node --import tsx --enable-source-maps --experimental-test-coverage --test-coverage-include="src/**" --test test/*.test.ts) | sed -n '/start of coverage/,$p'
done
