// Zero-dependency static server. Bound to 127.0.0.1. Passkeys need a name, so whoever opens the number is sent to http://localhost.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json" };

export function serve({ dir = join(here, "dist"), port = 8788 } = {}) {
  const root = resolve(dir);
  const server = createServer(async (req, res) => {
    if (/^127\.0\.0\.1(:|$)/.test(req.headers.host ?? "")) {
      res.writeHead(302, { location: `http://localhost:${req.socket.localPort}${req.url}` }).end();
      return;
    }
    try {
      const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      const file = normalize(join(root, path === "/" ? "index.html" : path));
      if (!file.startsWith(root + sep) || file.endsWith(`${sep}_headers`)) throw new Error("outside");
      const body = await readFile(file);
      const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
      // The same policy the static host applies, read from the built _headers file.
      const policy = (await readFile(join(root, "_headers"), "utf8")).match(/Content-Security-Policy:\s*(.+)/)?.[1];
      if (policy) headers["content-security-policy"] = policy;
      res.writeHead(200, headers).end(body);
    } catch {
      res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    }
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--dir");
  const port = Number(process.env.PORT ?? 8788);
  await serve({ dir: at > 0 ? resolve(here, process.argv[at + 1]) : undefined, port });
  console.log(`Rob This Vault: http://localhost:${port}`);
}
