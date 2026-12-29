#!/usr/bin/env bash
# Proves the latch's rules for every possible input. Needs Docker, and about 3 GB the first time.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
image="rob-this-vault-prover:kani0.69.0"
docker image inspect "$image" >/dev/null 2>&1 || docker build -t "$image" "$root/scripts/prover" >&2
mkdir -p "$root/.cache/prover"
exec docker run --rm --init --user "$(id -u):$(id -g)" --security-opt label=disable \
  -v "$root:/work:ro" -v "$root/.cache/prover:/target" -w /work/contracts/latch/proofs \
  -e HOME=/tmp -e CARGO_TARGET_DIR=/target "$image" cargo kani --output-format terse "$@"
