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
# The compiler's own processor leaves a trace in the wasm, so on an ARM computer (Apple Silicon) the
# published code is rebuilt with the Intel/AMD image, as it was for the deployment. That one is slower.
if [ "$("$run" uname -m)" != x86_64 ]; then
  export SOROBAN_PLATFORM=linux/amd64
  "$run" stellar contract build --locked
fi
# Inside the container, because macOS has no sha256sum.
built="$("$run" sha256sum /cache/target/wasm32v1-none/release/smart_vault.wasm | cut -d' ' -f1)"
if grep -q "\"wasmHash\": \"$built\"" "$root/testnet-deployment.json"; then
  echo "Deployed vault code matches this source: $built"
else
  echo "The vault built here ($built) is not the one recorded in testnet-deployment.json." >&2
  exit 1
fi
unset SOROBAN_PLATFORM

"$run" cargo test --locked -p smart-vault wasm_limits -- --ignored --nocapture
