// The page of the robber test by link: the app's own phone screen and styles, nothing else of the app.
import { build } from "esbuild";
import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

export async function buildPeople(outdir = join(here, "dist")) {
  await rm(outdir, { recursive: true, force: true });
  const { metafile } = await build({
    absWorkingDir: here, entryPoints: { page: "src/page.tsx" }, outdir, bundle: true, minify: true, format: "esm", target: "es2022",
    platform: "browser", jsx: "automatic", jsxImportSource: "preact", metafile: true, legalComments: "none", logLevel: "warning", external: ["/fonts/*"],
  });
  await cp(join(here, "public"), outdir, { recursive: true });
  await cp(join(here, "../web/public/favicon.svg"), join(outdir, "favicon.svg"));
  const fonts = [
    ["@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2", "archivo.woff2"],
    ["@fontsource/courier-prime/files/courier-prime-latin-400-normal.woff2", "courier.woff2"],
    ["@fontsource/courier-prime/files/courier-prime-latin-700-normal.woff2", "courier-bold.woff2"],
  ];
  for (const [file, as] of fonts) await cp(fileURLToPath(import.meta.resolve(file)), join(outdir, "fonts", as));
  return { outdir, metafile };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { outdir, metafile } = await buildPeople();
  const { bytes } = Object.entries(metafile.outputs).find(([file]) => file.endsWith("page.js"))[1];
  console.log(`built ${outdir}: ${(bytes / 1024).toFixed(1)} KB of JS`);
}
