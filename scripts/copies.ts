/**
 * Robs copies of the smart wallets that exist on Stellar mainnet. It takes every wallet that announced a rule during the
 * last week and that one key can empty, and copies it into the Soroban SDK's test host: the same address, program, rules
 * and history, next to the real USDC contract. There our key takes the place of the owner's, the wallet gets $100, and
 * contracts/latch/src/test/copies.rs robs it twice: as it is, and after its owner has attached the latch.
 * It only reads from mainnet. It prints totals and no addresses.
 *
 *   npx tsx scripts/copies.ts            about five minutes; needs Docker
 *   npx tsx scripts/copies.ts --publish  also write the totals to mainnet-copies.json
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { WALLET_PROGRAMS } from "../sdk/src/oz-account";
import { attachPlan, readAccountRules } from "../sdk/src/smart-account";
import { ONE_KEY, findWallets, forEach, servers, whoCanSend } from "./mainnet-wallets";

const root = fileURLToPath(new URL("../", import.meta.url));
const folder = `${root}.cache/copies/`;
mkdirSync(folder, { recursive: true });

const { accounts, last, since } = await findWallets();
const wallets = new Map<string, string>();
/** Those that carry another policy already. It would refuse the helpers' rescue, so the latch brings a rule for that. */
const beside = new Set<string>();
await forEach(accounts, async (server, address) => {
  const [code, rules] = await Promise.all([server.contractCode(address), readAccountRules(server, address)]);
  if (!code || !ONE_KEY.includes(await whoCanSend(address, rules))) return;
  wallets.set(address, code);
  if (attachPlan(rules!, address)?.wayOut) beside.add(address);
});
console.log(`${accounts.size} smart wallets announced a rule on mainnet since ${since}. One key can empty ${wallets.size} of them.`);
/** Each wallet with the release of the library it was built with. For a program we have not seen before, all of them. */
let todo = [...wallets].flatMap(([address, code]) => (code in WALLET_PROGRAMS ? [WALLET_PROGRAMS[code]!] : [8, 7, 5]).map((library) => `${address} ${library}`)).sort();

/** What mainnet has under each key: the entry and the ledger it is paid until, or nothing. */
const ledger = new Map<string, string>();
const MOST = 200;
async function ask(keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += MOST) {
    const some = keys.slice(i, i + MOST);
    const got = await servers[0]!.call<{ entries?: Array<{ key: string; xdr: string; liveUntilLedgerSeq?: number }> }>("getLedgerEntries", { keys: some });
    for (const key of some) ledger.set(key, "- -");
    for (const e of got.entries ?? []) ledger.set(e.key, `${e.xdr} ${e.liveUntilLedgerSeq ?? "-"}`);
  }
}

// The test host says which parts of the ledger it needs. Nobody else has to know how each program stores its rules.
const time = Math.floor(Date.now() / 1000);
const said = new Map<string, string>();
while (todo.length) {
  writeFileSync(`${folder}wallets.txt`, todo.join("\n"));
  writeFileSync(`${folder}ledger.txt`, [`${last} ${time}`, ...[...ledger].map(([key, entry]) => `${key} ${entry}`)].join("\n"));
  const run = spawnSync(`${root}scripts/cargo.sh`, ["cargo", "test", "--locked", "-p", "latch", "copies", "--", "--ignored"], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`the test did not run:\n${run.stdout.slice(-2_000)}${run.stderr.slice(-2_000)}`);
  todo = [];
  for (const line of readFileSync(`${folder}results.txt`, "utf8").split("\n")) {
    const [address, library, ...rest] = line.split(" ");
    const result = rest.join(" ");
    if (result === "again") todo.push(`${address} ${library}`);
    else if (said.get(address!) !== "ok") said.set(address!, result);
  }
  await ask(readFileSync(`${folder}unknown.txt`, "utf8").split("\n").filter(Boolean));
  console.log(`  ${said.size} of ${wallets.size} done, with ${[...ledger.values()].filter((e) => !e.startsWith("-")).length} ledger entries copied`);
}

const held = [...said].filter(([, result]) => result === "ok").map(([address]) => address);
const programs = new Set(held.map((address) => wallets.get(address)));
const heldBeside = held.filter((address) => beside.has(address)).length;
/** "at <place>: no Symbol(execute)" is a wallet that works differently. Anything else is a story that went wrong. */
const others = new Map<string, number>();
for (const result of said.values()) {
  if (result === "ok") continue;
  const lacks = /: no Symbol\((\w+)\)/.exec(result)?.[1];
  const why = lacks ? `no function ${lacks}` : result.slice(0, 200);
  others.set(why, (others.get(why) ?? 0) + 1);
}
console.log(`\nWithout the latch the key took all $100 from ${held.length} of ${said.size} copies. With it, the same key got its daily $15,`);
console.log(`the rest had to wait, the paper code stopped it, and two helpers gave the wallet a new key. ${programs.size} different programs; ${heldBeside} of the wallets carry another policy already.`);
for (const [why, n] of others) console.log(`${n} could not take the latch: ${why}.`);
if (process.argv.includes("--publish")) {
  writeFileSync(`${root}mainnet-copies.json`, `${JSON.stringify({
    network: "mainnet", since, date: new Date().toISOString().slice(0, 10), ledger: last, wallets: accounts.size, oneKeyCanEmpty: said.size,
    robbedWithoutAndHeldWithTheLatch: held.length, ofThoseBesideAnotherPolicy: heldBeside, couldNotTakeTheLatch: Object.fromEntries(others), programs: programs.size,
  }, null, 2)}\n`);
}
