// The page of the robber test by link: the app's own phone screen in a plain look, and nothing else of the app. It
// went online before the app did, so the people who take part, and everybody else, learn only what the test needs.
import { build } from "esbuild";
import { cp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

/** Of the recorded payments only what is played: which PIN, and the seconds. */
const played = {
  name: "played",
  setup: (b) => b.onLoad({ filter: /testnet-demands\.json$/ }, async ({ path }) => ({
    loader: "json", contents: JSON.stringify({ rounds: JSON.parse(await readFile(path, "utf8")).rounds.map(({ pin, seconds }) => ({ pin, seconds })) }),
  })),
};

/** The words of the phone's screen. Its other texts belong to the app, and this page never has a problem to show. */
const words = {
  name: "words",
  setup: (b) => b.onResolve({ filter: /^\.\/copy$/ }, ({ importer }) => (importer.endsWith("payphone.tsx") ? { path: join(here, "src/words.ts") } : undefined)),
};

export async function buildPeople(outdir = join(here, "dist")) {
  await rm(outdir, { recursive: true, force: true });
  const { metafile } = await build({
    absWorkingDir: here, entryPoints: { page: "src/page.tsx", _worker: "src/pages.ts" }, outdir, bundle: true, minify: true, format: "esm", target: "es2022",
    platform: "browser", jsx: "automatic", jsxImportSource: "preact", metafile: true, legalComments: "none", logLevel: "warning", plugins: [played, words], mangleProps: /Ledger$/,
  });
  await cp(join(here, "public"), outdir, { recursive: true });
  return { outdir, metafile };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { outdir, metafile } = await buildPeople();
  const { bytes } = Object.entries(metafile.outputs).find(([file]) => file.endsWith("page.js"))[1];
  console.log(`built ${outdir}: ${(bytes / 1024).toFixed(1)} KB of JS`);
}
