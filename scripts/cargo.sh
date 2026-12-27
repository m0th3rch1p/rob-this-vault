#!/usr/bin/env bash
# Runs a command in the pinned Rust/Stellar toolchain container. Nothing is installed on the host.
#   scripts/cargo.sh cargo test
#   scripts/cargo.sh stellar contract build
# Cargo home and target live in the gitignored .cache/ folder of this package
# (override with SOROBAN_CACHE_DIR).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="maweng-soroban-build:rust1.96.0-cli30.1.0"
CACHE="${SOROBAN_CACHE_DIR:-$ROOT/.cache}"

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  docker build -t "$IMAGE" "$ROOT/scripts" >&2
fi

mkdir -p "$CACHE/cargo" "$CACHE/target" "$CACHE/home"

exec docker run --rm --init \
  --user "$(id -u):$(id -g)" \
  --security-opt label=disable \
  -v "$ROOT:/work" \
  -v "$CACHE:/cache" \
  -w /work \
  -e HOME=/cache/home \
  -e CARGO_HOME=/cache/cargo \
  -e CARGO_TARGET_DIR=/cache/target \
  -e CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}" \
  "$IMAGE" "$@"
