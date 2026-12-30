/**
 * Show how long everything this repository published on testnet stays paid for, and extend it.
 *
 *   npx tsx scripts/extend.ts                show
 *   npx tsx scripts/extend.ts --days 60      extend what has less than 60 days left
 *
 * A contract and the code it runs are paid for separately, and it needs both. Archived entries are not lost: they are
 * restored the next time they are used, and that transaction pays for it.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  LEDGERS_PER_DAY, Rpc, TESTNET, codeLedgerKey, extendEntry, feeKeyFromSeed, fromHex, instanceLedgerKey, liveUntil, toHex,
} from "../sdk/src/index";
import { DEMO_PROGRAM } from "../sdk/src/latch-demo";

type Named = Record<string, string | { id?: string; wasmHash?: string }>;
interface Recorded { contracts?: Named; vaults?: Named; phone?: { vault: string } }

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const at = args.indexOf("--days");
  const days = at >= 0 ? Number(args[at + 1]) : 0;
  if (at >= 0 && !(days > 0 && days <= 180)) throw new Error("--days needs a number from 1 to 180");

  const file = new URL("../testnet-deployment.json", import.meta.url);
  if (!existsSync(file)) throw new Error("testnet-deployment.json is not there: nothing has been published");
  const recorded = JSON.parse(readFileSync(file, "utf8")) as Recorded;
  const rpc = new Rpc(TESTNET.rpcUrl, (url, init) => fetch(url, init));
  /** By ledger key, because vaults share their code. */
  const targets = new Map<string, { name: string; key: Uint8Array }>();
  const add = (name: string, key: Uint8Array) => { if (!targets.has(toHex(key))) targets.set(toHex(key), { name, key }); };
  const named: Named = { ...recorded.contracts, ...recorded.vaults, "phone vault": { id: recorded.phone?.vault } };
  for (const [name, value] of Object.entries(named)) {
    const { id, wasmHash } = typeof value === "string" ? { id: value, wasmHash: undefined } : value;
    if (id) add(name, instanceLedgerKey(id));
    const code = wasmHash ?? (id && await rpc.contractCode(id));
    if (code) add(id ? `${name}, its code` : name, codeLedgerKey(fromHex(code)));
  }
  add("code of the wallet in the latch demo", codeLedgerKey(fromHex(DEMO_PROGRAM)));

  let payer = null;
  if (days) {
    const dir = join(homedir(), ".config", "orbit-vault");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const seedFile = join(dir, "deployer");
    if (!existsSync(seedFile)) writeFileSync(seedFile, randomBytes(32).toString("hex"), { mode: 0o600 });
    chmodSync(seedFile, 0o600);
    payer = await feeKeyFromSeed(fromHex(readFileSync(seedFile, "utf8").trim()));
    if (!await rpc.account(payer.address)) await fetch(`${TESTNET.friendbotUrl}?addr=${payer.address}`);
  }

  for (const { name, key } of targets.values()) {
    const entry = await liveUntil(rpc, key);
    if (!entry) {
      console.log(`${name}: not found`);
      continue;
    }
    const left = (entry.until - entry.latest) / LEDGERS_PER_DAY;
    let note = "";
    if (payer && left < days) {
      const cost = await extendEntry(rpc, TESTNET, payer, key, days, 50_000_000_000);
      note = cost === null ? "; not extended, too expensive today" : `; extended to ${days} days for ${(cost / 1e7).toFixed(2)} XLM`;
    }
    console.log(`${name}: paid until ledger ${entry.until}, ${left.toFixed(1)} days${note}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
