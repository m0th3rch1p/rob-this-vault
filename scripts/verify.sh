#!/usr/bin/env bash
# Everything a reviewer needs: format, lint, tests, wasm build, deployed code, size and CPU.
set -euo pipefail
run="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/cargo.sh"

"$run" cargo fmt --all --check
"$run" cargo clippy --workspace --all-targets --locked -- -D warnings
"$run" cargo test --workspace --locked
"$run" stellar contract build --locked

# The verifier for backup keys needs soroban-sdk 30, so it is a workspace of its own.
hybrid=(--manifest-path contracts/hybrid-verifier/Cargo.toml)
"$run" cargo fmt "${hybrid[@]}" --check
"$run" cargo clippy "${hybrid[@]}" --all-targets --locked -- -D warnings
"$run" cargo test "${hybrid[@]}" --locked
"$run" stellar contract build "${hybrid[@]}" --locked

# The vault on testnet runs exactly the code built here: same hash as in testnet-deployment.json.
root="$(cd "$(dirname "$run")/.." && pwd)"
built="$(sha256sum "${SOROBAN_CACHE_DIR:-$root/.cache}/target/wasm32v1-none/release/smart_vault.wasm" | cut -d' ' -f1)"
if grep -q "\"wasmHash\": \"$built\"" "$root/testnet-deployment.json"; then
  echo "Deployed vault code matches this source: $built"
else
  echo "The vault built here ($built) is not the one recorded in testnet-deployment.json." >&2
  exit 1
fi

"$run" cargo test --locked -p smart-vault wasm_limits -- --ignored --nocapture
