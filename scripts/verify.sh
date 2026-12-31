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

# Our four programs on the main network are exactly the code built here: the same hashes as in mainnet-robbery.json.
# For the vault and the latch, testnet-deployment.json records the hash on testnet too.
root="$(cd "$(dirname "$run")/.." && pwd)"
# The compiler's own processor leaves a trace in the wasm, so on an ARM computer (Apple Silicon) the
# published code is rebuilt with the Intel/AMD image, as it was for the deployment. That one is slower.
if [ "$("$run" uname -m)" != x86_64 ]; then
  export SOROBAN_PLATFORM=linux/amd64
  "$run" stellar contract build --locked
  "$run" stellar contract build "${hybrid[@]}" --locked
fi
# Inside the container, because macOS has no sha256sum.
for name in smart_vault latch hybrid_verifier webauthn_verifier; do
  built="$("$run" sha256sum "/cache/target/wasm32v1-none/release/$name.wasm" | cut -d' ' -f1)"
  records=(mainnet-robbery.json)
  case "$name" in smart_vault | latch) records+=(testnet-deployment.json) ;; esac
  for record in "${records[@]}"; do
    if ! grep -q "\"$built\"" "$root/$record"; then
      echo "The $name built here ($built) is not the one recorded in $record." >&2
      exit 1
    fi
  done
  echo "Deployed code of $name matches this source: $built"
done
unset SOROBAN_PLATFORM

"$run" cargo test --locked -p smart-vault wasm_limits -- --ignored --nocapture

# The latch on the exact programs of wallets on mainnet. They are fetched by hash, not kept here.
if command -v node >/dev/null && node "$root/scripts/programs.mjs"; then
  "$run" cargo test --locked -p latch mainnet -- --ignored
else
  echo "Skipped: the latch on mainnet's wallet programs. It needs Node and the public Stellar servers."
fi
