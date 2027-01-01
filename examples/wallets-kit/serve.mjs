/** Builds the app and serves it on this computer. PORT=5000 npm start takes another port. */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";

const here = (path) => new URL(path, import.meta.url);
await build({
  absWorkingDir: here(".").pathname, entryPoints: ["app.ts"], outfile: "dist/app.js", bundle: true, format: "esm", target: "es2022",
  platform: "browser", define: { global: "globalThis", "process.env.NODE_ENV": '"production"' }, logLevel: "warning",
});
const files = { "/": ["index.html", "text/html"], "/app.js": ["dist/app.js", "text/javascript"] };
const port = Number(process.env.PORT ?? 4180);
createServer(async ({ url }, response) => {
  const found = files[url?.split("?")[0] ?? ""];
  if (!found) return response.writeHead(404).end();
  response.writeHead(200, { "content-type": `${found[1]}; charset=utf-8` }).end(await readFile(here(found[0])));
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}`));
