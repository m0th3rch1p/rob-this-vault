#!/usr/bin/env node
/**
 * Builds the npm package `rob-this-vault` from the SDK into sdk/npm: one module, one command, their types.
 *   node scripts/pack.mjs           build
 *   npm publish ./sdk/npm           publish (needs a login)
 */
import { execFileSync } from "node:child_process";
import { chmod, cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const out = at("sdk/npm");
const sdk = JSON.parse(await readFile(at("sdk/package.json"), "utf8"));
const root = JSON.parse(await readFile(at("package.json"), "utf8"));

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await build({
  absWorkingDir: at("sdk"), entryPoints: { index: "src/package.ts", cli: "src/cli.ts" }, outdir: "npm/dist", bundle: true, splitting: true, chunkNames: "[name]-[hash]",
  format: "esm", target: "es2022", platform: "neutral", mainFields: ["module", "main"], packages: "external", legalComments: "none", logLevel: "warning",
});
await chmod(`${out}/dist/cli.js`, 0o755);

// Types: the compiler's own, with the file names that every module setting understands.
execFileSync(process.execPath, [at("node_modules/typescript/bin/tsc"), "-p", at("sdk/tsconfig.npm.json")], { stdio: "inherit" });
const needed = new Set();
async function keep(name) {
  if (needed.has(name)) return;
  needed.add(name);
  const file = `${out}/types/${name}.d.ts`;
  const text = await readFile(file, "utf8");
  await writeFile(file, text.replace(/(from |import\()"\.\/([\w-]+)"/g, '$1"./$2.js"'));
  for (const [, other] of text.matchAll(/(?:from |import\()"\.\/([\w-]+)"/g)) await keep(other);
}
await keep("package");
for (const file of await readdir(`${out}/types`)) if (!needed.has(file.replace(/\.d\.ts$/, ""))) await rm(`${out}/types/${file}`, { recursive: true });

for (const file of ["LICENSE", "NOTICE"]) await cp(at(file), `${out}/${file}`);
await cp(at("sdk/README.md"), `${out}/README.md`);
const used = (await Promise.all((await readdir(`${out}/dist`)).map((file) => readFile(`${out}/dist/${file}`, "utf8")))).join("\n");
await writeFile(`${out}/package.json`, `${JSON.stringify({
  name: "rob-this-vault",
  version: sdk.version,
  description: "They make you pay. The payment calls for help: a hidden alarm and a place inside an ordinary Stellar payment. And a daily limit for a smart wallet you already have. Unaudited.",
  keywords: ["stellar", "soroban", "smart-account", "wallet", "passkey", "security", "duress", "openzeppelin"],
  license: sdk.license,
  repository: { type: "git", url: `git+${root.repository}.git`, directory: "sdk" },
  homepage: "https://rob-this-vault.blackcat.co.ke",
  type: "module",
  sideEffects: false,
  // What the @noble packages need. Working on this repository takes a newer one.
  engines: { node: ">=20.19" },
  bin: { "rob-this-vault": "dist/cli.js" },
  exports: { ".": { types: "./types/package.d.ts", default: "./dist/index.js" }, "./package.json": "./package.json" },
  types: "./types/package.d.ts",
  files: ["dist", "types", "NOTICE"],
  // Only what is used in here. The way to a wallet app on a phone is for our page, and needs one more.
  dependencies: Object.fromEntries(Object.entries(sdk.dependencies).filter(([name]) => used.includes(`"${name}`))),
}, null, 2)}\n`);
console.log(`rob-this-vault ${sdk.version} is in sdk/npm`);
