#!/usr/bin/env bash
# One command for everything a reviewer needs. No secrets, no accounts.
#   ./demo.sh              start the web app at http://localhost:8788
#   ./demo.sh testnet      run the whole story headless against Stellar testnet
#   ./demo.sh contracts    format, lint, test and size checks for the contracts (Docker)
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

# A static file server with no dependencies. `exec` so that $! is the server itself.
serve() {
  exec node -e '
    const http = require("node:http"), fs = require("node:fs"), path = require("node:path");
    const root = path.resolve("web/dist"), port = Number(process.argv[1]);
    const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
      ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
      ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8" };
    http.createServer((req, res) => {
      let file;
      try { file = path.join(root, decodeURIComponent(new URL(req.url, "http://localhost").pathname)); }
      catch { res.writeHead(400).end(); return; }
      if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
      fs.readFile(file, (err, body) => {
        if (err) { res.writeHead(404).end("Not found"); return; }
        res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream",
          "cache-control": "no-store" }).end(body);
      });
    }).listen(port, "127.0.0.1", () => console.log("Rob This Vault: http://localhost:" + port + "  (Ctrl+C to stop)"));
  ' "$PORT"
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
  --smoke)
    need_node; check_port; install_if_needed; build
    trap stop_server EXIT
    serve &
    server_pid=$!
    node -e '
      (async () => {
        for (let i = 0; i < 50; i++) {
          try {
            const r = await fetch("http://127.0.0.1:" + process.argv[1] + "/");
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
    [ -f contracts/scripts/testnet.ts ] || die "contracts/scripts/testnet.ts is missing."
    npx --no-install tsx contracts/scripts/testnet.ts "${@:2}"
    ;;
  contracts)
    command -v docker >/dev/null 2>&1 || die "Docker is needed for contract checks and is not installed."
    docker info >/dev/null 2>&1 || die "Docker is installed but the daemon is not reachable. Start it, or add your user to the docker group."
    [ -x contracts/scripts/verify.sh ] || die "contracts/scripts/verify.sh is missing or not executable."
    contracts/scripts/verify.sh
    ;;
  -h|--help)
    sed -n '2,6s/^# \{0,1\}//p' demo.sh
    ;;
  *)
    die "unknown argument '$1'. Use: ./demo.sh [testnet|contracts|--smoke]"
    ;;
esac
