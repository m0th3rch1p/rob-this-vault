#!/usr/bin/env bash
# Everything a reviewer needs: format, lint, tests, wasm build, size and CPU.
set -euo pipefail
run="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/cargo.sh"

"$run" cargo fmt --all --check
"$run" cargo clippy --workspace --all-targets --locked -- -D warnings
"$run" cargo test --workspace --locked
"$run" stellar contract build --locked
"$run" cargo test --locked -p smart-vault wasm_limits -- --ignored --nocapture
