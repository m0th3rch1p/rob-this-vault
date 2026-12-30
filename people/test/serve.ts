/** The built page and the answer box behind one local address, as the worker serves them. */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error A plain script without types.
import { buildPeople } from "../build.mjs";
import { Box, type Store } from "../src/box";
import { ROUNDS } from "../src/rounds";

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };

export function memoryStore(): { store: Store; kept: Map<string, unknown> } {
  const kept = new Map<string, unknown>();
  return {
    kept,
    store: {
      get: async (key) => structuredClone(kept.get(key)) as never,
      put: async (key, value) => void kept.set(key, structuredClone(value)),
      delete: async (key) => kept.delete(key),
      list: async ({ prefix }) => new Map([...kept].filter(([key]) => key.startsWith(prefix))) as never,
    },
  };
}

export async function servePeople(port = 0): Promise<{ url: string; outdir: string; kept: Map<string, unknown>; close(): Promise<void> }> {
  const { outdir } = await buildPeople();
  const { store, kept } = memoryStore();
  const box = new Box({ store, rounds: ROUNDS, now: () => Date.now(), ownerToken: "test" });
  const policy = (await readFile(join(outdir, "_headers"), "utf8")).match(/Content-Security-Policy:\s*(.+)/)![1]!;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/")) {
      const parts: Buffer[] = [];
      for await (const part of req) parts.push(part as Buffer);
      const body = req.method === "POST" ? Buffer.concat(parts) : undefined;
      const answer = await box.handle(new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body }), "local");
      return void res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
    }
    try {
      const file = await readFile(join(outdir, url.pathname === "/" ? "index.html" : fileURLToPath(new URL(`file://${url.pathname}`)).slice(1)));
      res.writeHead(200, { "content-type": TYPES[extname(url.pathname)] ?? "text/html; charset=utf-8", "content-security-policy": policy }).end(file);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return { url: `http://localhost:${(server.address() as { port: number }).port}`, outdir, kept, close: () => new Promise((done) => server.close(() => done())) };
}
