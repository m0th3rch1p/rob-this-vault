#!/usr/bin/env node
/** Builds the npm package, installs it in an empty folder the way anybody would, and uses it there: types, module and command. */
import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const at = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const node = (...args) => execFileSync(process.execPath, args, { stdio: ["ignore", "ignore", "inherit"] });
node(at("scripts/pack.mjs"));
const folder = await mkdtemp(join(tmpdir(), "rtv-pack-"));
try {
  const npm = (...args) => execFileSync("npm", [...args, "--no-audit", "--no-fund", "--loglevel", "error"], { cwd: folder, encoding: "utf8" });
  npm("pack", at("sdk/npm"));
  const filename = `rob-this-vault-${JSON.parse(await readFile(at("sdk/npm/package.json"), "utf8")).version}.tgz`;
  await writeFile(join(folder, "package.json"), JSON.stringify({ name: "somebody-elses-app", private: true, type: "module" }));
  npm("install", `./${filename}`);
  await writeFile(join(folder, "use.ts"), `
import { TESTNET, WALLET_PROGRAMS, explain, latchCodeSigner, latchOn, randomBytes, softwareSigner, type LatchState, type Outcome, type SmartWallet, type TestnetChain, type WalletCheck } from "rob-this-vault";
export async function protect(chain: TestnetChain, wallet: SmartWallet): Promise<[Outcome, LatchState | null]> {
  const latch = latchOn(chain, TESTNET.contracts.latch, wallet);
  const codes = [latchCodeSigner(randomBytes(16)).publicKey];
  return [await latch.attach(softwareSigner(randomBytes(32)), { token: TESTNET.dollar.contract, daily: 1n, delayLedgers: 17_280, codes, helpers: ["G", "G"] }), await latch.state()];
}
const found: WalletCheck = { address: "", network: "mainnet", explorerUrl: "", verdict: { kind: "one-key", keys: 1 }, holdings: [], smart: false, poolShares: false };
console.log(explain(found).title, Object.keys(WALLET_PROGRAMS).length);
`);
  for (const [module, moduleResolution] of [["NodeNext", "NodeNext"], ["ESNext", "Bundler"]]) {
    await writeFile(join(folder, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, target: "ES2022", lib: ["ES2022", "DOM"], types: [], module, moduleResolution }, include: ["use.ts"] }));
    node(at("node_modules/typescript/bin/tsc"), "-p", folder);
  }
  assert.equal(execFileSync(process.execPath, ["--import", at("node_modules/tsx/dist/loader.mjs"), "use.ts"], { cwd: folder, encoding: "utf8" }).trim(), "Everything you put in. 5");
  const command = (...args) => spawnSync(join(folder, "node_modules/.bin/rob-this-vault"), args, { encoding: "utf8" });
  assert.match(command("--help").stdout, /rob-this-vault check <address>/);
  assert.deepEqual([command("--help").status, command("check").status, command("check", "hello").status], [0, 2, 2]);
  const secret = command("check", ..."one two three four five six seven eight nine ten eleven twelve".split(" "));
  assert.deepEqual([secret.status, /looks like a secret/.test(secret.stdout), /eleven/.test(secret.stdout)], [2, true, false]);
  console.log(`${filename}: installs in an empty folder; its types, module and command work`);
} finally {
  await rm(folder, { recursive: true, force: true });
}
