#!/usr/bin/env bash
# One command for everything a reviewer needs. No secrets, no accounts.
#   ./demo.sh              start the web app at http://localhost:8788
#   ./demo.sh rob          rob a wallet on testnet, protect it, try again: `npx rob-this-vault`, from this folder
#   ./demo.sh check G…     how much could a thief take from this wallet? Public data only
#   ./demo.sh watch        guard somebody's vault from this computer, or hear when their ordinary account calls for help
#   ./demo.sh testnet      run the whole story headless against Stellar testnet
#   ./demo.sh verify       check the published evidence against the ledger (no keys, about 20 seconds)
#   ./demo.sh contracts    format, lint, test and size checks for the contracts (Docker)
#   ./demo.sh prove        prove the latch's rules for every input (Docker, about 3 GB the first time)
#   ./demo.sh --smoke      build, start, expect HTTP 200, stop
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"
PORT="${PORT:-8788}"
server_pid=""

die() { printf 'demo.sh: %s\n' "$*" >&2; exit 1; }

need_node() {
  command -v node >/dev/null 2>&1 || die "Node.js is not installed. Install Node 22.12 or newer."
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=12)?0:1)' ||
    die "Node 22.12 or newer is needed; this is $(node -v)."
  command -v npm >/dev/null 2>&1 || die "npm is not installed."
}

install_if_needed() {
  if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    echo "Installing dependencies (npm ci)..."
    npm ci
  fi
}

check_port() {
  node -e '
    const s = require("node:net").createServer();
    s.once("error", () => process.exit(1));
    s.listen(Number(process.argv[1]), "127.0.0.1", () => s.close());
  ' "$PORT" || die "port $PORT is in use. Stop what is using it, or run: PORT=8790 ./demo.sh"
}

build() {
  echo "Building..."
  npm run build
  [ -f web/dist/index.html ] || die "the build finished but web/dist/index.html is missing."
}

# web/serve.mjs serves web/dist with the same security headers as the static host.
# `exec` so that $! is the server itself.
serve() {
  PORT="$PORT" exec node web/serve.mjs
}

stop_server() {
  if [ -n "$server_pid" ]; then kill "$server_pid" 2>/dev/null || true; fi
  server_pid=""
}

case "${1:-}" in
  "")
    need_node; check_port; install_if_needed; build
    serve
    ;;
  prove)
    exec scripts/prove.sh
    ;;
  rob|check|watch)
    need_node; install_if_needed
    if [ "$1" = rob ]; then shift; fi
    exec node --import tsx sdk/src/cli.ts ${1+"$@"}
    ;;
  --smoke)
    need_node; check_port; install_if_needed; build
    trap stop_server EXIT
    serve &
    server_pid=$!
    node -e '
      (async () => {
        for (let i = 0; i < 50; i++) {
          try {
            const r = await fetch("http://localhost:" + process.argv[1] + "/");
            if (r.status === 200) return;
          } catch {}
          await new Promise((done) => setTimeout(done, 200));
        }
        process.exit(1);
      })();
    ' "$PORT" || die "smoke test failed: no HTTP 200 on port $PORT."
    kill -0 "$server_pid" 2>/dev/null || die "smoke test failed: the server exited."
    echo "Smoke test passed: HTTP 200 on port $PORT."
    ;;
  testnet)
    need_node; install_if_needed
    [ -f scripts/testnet.ts ] || die "scripts/testnet.ts is missing."
    shift
    npm run testnet -- ${1+"$@"}
    ;;
  verify)
    need_node; install_if_needed
    node --import tsx scripts/check-ledger.ts
    ;;
  contracts)
    command -v docker >/dev/null 2>&1 || die "Docker is needed for contract checks and is not installed."
    docker info >/dev/null 2>&1 || die "Docker is installed but the daemon is not reachable. Start it, or add your user to the docker group."
    [ -x scripts/verify.sh ] || die "scripts/verify.sh is missing or not executable."
    scripts/verify.sh
    ;;
  -h|--help)
    sed -n '2,11s/^# \{0,1\}//p' demo.sh
    ;;
  *)
    die "unknown argument '$1'. Use: ./demo.sh [rob|check|watch|verify|testnet|contracts|prove|--smoke]"
    ;;
esac
