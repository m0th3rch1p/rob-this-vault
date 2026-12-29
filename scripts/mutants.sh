#!/usr/bin/env bash
# Tests the tests. Changes the contracts in hundreds of small ways, one at a time (a < becomes <=, a check always says
# yes), and runs their tests against each. A change that no test notices is a hole in the tests.
# It works on a copy in .cache/mutants, so nothing changes here.
#
#   scripts/mutants.sh                                    all five contracts: about 80 minutes on four cores
#   scripts/mutants.sh -f contracts/latch/src/rules.rs    one file (not of the hybrid verifier): a few minutes
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
copy="$root/.cache/mutants/src"
mkdir -p "$copy" "$root/.cache/mutants/tmp"
cp -r "$root/contracts" "$root/Cargo.lock" "$copy/"
# The simulated network is compiled with optimisations, which the tests here do without. The contracts are not.
cat "$root/Cargo.toml" - > "$copy/Cargo.toml" <<'PROFILE'

[profile.mutants]
inherits = "test"
debug = 0

[profile.mutants.package."*"]
opt-level = 2
PROFILE

# Two changes make no difference, so no test can notice them. When a limit is used up exactly, what is left is 0 with
# either sign; and a call that was announced but may not run yet is refused like one that was never announced.
same=(--exclude-re 'latch/src/rules\.rs:40:26: replace < with <=' --exclude-re 'latch/src/lib\.rs:171:20: replace \|\| with &&')

"$root/scripts/cargo.sh" env -u CARGO_TARGET_DIR TMPDIR=/cache/mutants/tmp bash -euc '
  export PATH="$PATH:/cache/cargo/bin"
  command -v cargo-mutants >/dev/null || CARGO_TARGET_DIR=/cache/mutants/tool cargo install cargo-mutants --locked --version 27.1.0
  # In place, because this is a copy already: so each change compiles in seconds.
  options=(--in-place --timeout 240 --build-timeout 900 --cap-lints true --no-shuffle --colors never)
  code=0
  cd /cache/mutants/src
  cargo mutants -p smart-vault -p latch -p p256-verifier -p webauthn-verifier --profile mutants "${options[@]}" --output /cache/mutants/out "$@" || code=$?
  if [ $# -eq 4 ]; then
    cd contracts/hybrid-verifier
    cargo mutants "${options[@]}" --output /cache/mutants/out-hybrid || code=$?
  fi
  exit $code
' mutants "${same[@]}" "$@"
