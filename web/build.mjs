// Static build. `--scripted` swaps in the test engine and writes to dist-scripted, never to dist.
import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const require_ = (await import("node:module")).createRequire(import.meta.url);

/** Public evidence, read at build time. Only what the publish script wrote; nothing is invented. */
export async function readEvidence(root = resolve(here, "..")) {
  const links = [];
  let code = process.env.ORBIT_REPO_URL ?? null;
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  const repo = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
  if (!code && repo) code = repo.replace(/^git\+/, "").replace(/\.git$/, "");
  const file = join(root, "testnet-deployment.json");
  if (existsSync(file)) {
    const seen = new Set();
    const walk = (value, path) => {
      if (typeof value === "string") {
        const kind = /^C[A-Z2-7]{55}$/.test(value) ? "contract" : /^[0-9a-f]{64}$/.test(value) && /tx|transaction|proof|evidence/i.test(path) ? "tx" : null;
        if (!kind || seen.has(value)) return;
        seen.add(value);
        const label = path.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " ").replace(/\b\d+\b/g, "").replace(/\s+/g, " ").trim().toLowerCase();
        links.push({ label: label || kind, url: `https://stellar.expert/explorer/testnet/${kind}/${value}` });
      } else if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) walk(child, path ? `${path}.${key}` : key);
      }
    };
    walk(JSON.parse(await readFile(file, "utf8")), "");
  }
  return { code, links: links.slice(0, 8) };
}

export async function buildWeb({ scripted = false, outdir = join(here, scripted ? "dist-scripted" : "dist") } = {}) {
  await rm(outdir, { recursive: true, force: true });
  await mkdir(join(outdir, "fonts"), { recursive: true });
  const evidence = await readEvidence();
  const result = await build({
    absWorkingDir: here,
    entryPoints: { app: "src/main.tsx" },
    bundle: true,
    minify: true,
    format: "esm",
    target: "es2022",
    platform: "browser",
    jsx: "automatic",
    jsxImportSource: "preact",
    define: { "process.env.NODE_ENV": '"production"', global: "globalThis", __EVIDENCE__: JSON.stringify(evidence) },
    outdir,
    metafile: true,
    legalComments: "none",
    logLevel: "warning",
    external: ["/fonts/*"],
    plugins: scripted
      ? [{ name: "scripted-engine", setup: (b) => b.onResolve({ filter: /^\.\/engine$/ }, () => ({ path: join(here, "test/scripted-entry.ts") })) }]
      : [],
  });
  await cp(join(here, "public"), outdir, { recursive: true });
  const fonts = [
    ["@fontsource-variable/archivo", "archivo-latin-wdth-normal.woff2", "archivo.woff2"],
    ["@fontsource/courier-prime", "courier-prime-latin-400-normal.woff2", "courier.woff2"],
    ["@fontsource/courier-prime", "courier-prime-latin-700-normal.woff2", "courier-bold.woff2"],
  ];
  for (const [name, file, as] of fonts) {
    await cp(join(dirname(require_.resolve(`${name}/package.json`)), "files", file), join(outdir, "fonts", as));
  }
  let gzip = 0;
  for (const file of Object.keys(result.metafile.outputs)) {
    if (file.endsWith(".js")) gzip += gzipSync(await readFile(resolve(here, file))).length;
  }
  await writeFile(join(here, scripted ? ".meta-scripted.json" : ".meta.json"), JSON.stringify(result.metafile));
  return { outdir, gzip, metafile: result.metafile };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { gzip, outdir } = await buildWeb({ scripted: process.argv.includes("--scripted") });
  console.log(`built ${outdir}: ${(gzip / 1024).toFixed(1)} KB JS gzipped`);
}
