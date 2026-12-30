#!/usr/bin/env bash
# Runs a command in the pinned Rust/Stellar toolchain container. Nothing is installed on the host.
#   scripts/cargo.sh cargo test
#   scripts/cargo.sh stellar contract build
# Cargo home and target live in the gitignored .cache/ folder of this package
# (override with SOROBAN_CACHE_DIR). SOROBAN_PLATFORM=linux/amd64 uses the Intel/AMD image on another processor.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="rob-this-vault-build:rust1.96.0-cli30.1.0"
CACHE="${SOROBAN_CACHE_DIR:-$ROOT/.cache}"
PLATFORM="${SOROBAN_PLATFORM:-}"
if [ -n "$PLATFORM" ]; then
  IMAGE="$IMAGE-${PLATFORM##*/}"
  CACHE="$CACHE/${PLATFORM##*/}"
fi

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  docker build ${PLATFORM:+--platform "$PLATFORM"} -t "$IMAGE" "$ROOT/scripts" >&2
fi

mkdir -p "$CACHE/cargo" "$CACHE/target" "$CACHE/home"

exec docker run --rm --init ${PLATFORM:+--platform "$PLATFORM"} \
  --user "$(id -u):$(id -g)" \
  --security-opt label=disable \
  -v "$ROOT:/work" \
  -v "$CACHE:/cache" \
  -w /work \
  -e HOME=/cache/home \
  -e CARGO_HOME=/cache/cargo \
  -e CARGO_TARGET_DIR=/cache/target \
  -e CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}" \
  -e ROBBERIES \
  "$IMAGE" "$@"
