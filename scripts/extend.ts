/**
 * Show how long everything that this repository recorded on testnet stays paid for, and extend it: our contracts and
 * vaults, and the wallets of other makers that `./demo.sh verify` looks at.
 *
 *   npx tsx scripts/extend.ts                show what runs out first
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
  LEDGERS_PER_DAY, Rpc, TESTNET, codeLedgerKey, extendEntry, feeKeyFromSeed, fromHex, instanceLedgerKey, toBase64, toHex,
} from "../sdk/src/index";
import { balanceLedgerKey } from "../sdk/src/instance";
import { DEMO_PROGRAM } from "../sdk/src/latch-demo";

const RECORDS = ["testnet-deployment.json", "testnet-demands.json", "testnet-robberies.json"];
const CONTRACT = /^C[A-Z2-7]{55}$/;
const AT_ONCE = 8;
/** So many entries in one question, and in one transaction. */
const IN_ONE = { question: 100, transaction: 20 };

/** Every contract and every program that a record names, wherever it stands, with the way to it as its name. */
function named(value: unknown, way: string[] = [], found = { contracts: new Map<string, string>(), programs: new Map<string, string>() }) {
  if (typeof value === "string") {
    const name = way.join(" ");
    if (CONTRACT.test(value) && !found.contracts.has(value)) found.contracts.set(value, name);
    if (/^(wasmHash|program|policyCode)$/.test(way.at(-1) ?? "") && /^[0-9a-f]{64}$/.test(value)) found.programs.set(value, name);
  } else if (value && typeof value === "object") {
    for (const [key, inside] of Object.entries(value)) named(inside, [...way, key], found);
  }
  return found;
}

const groups = <T>(all: T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));

/** Asks a few at a time, and not a public server for everything at once. */
async function each<T, R>(all: T[], ask: (one: T) => Promise<R>): Promise<R[]> {
  const answers: R[] = [];
  for (const some of groups(all, AT_ONCE)) answers.push(...await Promise.all(some.map(ask)));
  return answers;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const at = args.indexOf("--days");
  const days = at >= 0 ? Number(args[at + 1]) : 0;
  if (at >= 0 && !(days > 0 && days <= 180)) throw new Error("--days needs a number from 1 to 180");

  const files = RECORDS.map((name) => [name.replace(/^testnet-|\.json$/g, ""), new URL(`../${name}`, import.meta.url)] as const).filter(([, file]) => existsSync(file));
  if (!files.length) throw new Error("testnet-deployment.json is not there: nothing has been published");
  const { contracts, programs } = named(Object.fromEntries(files.map(([name, file]) => [name, JSON.parse(readFileSync(file, "utf8")) as unknown])));
  const rpc = new Rpc(TESTNET.rpcUrl, (url, init) => fetch(url, init));
  /** By ledger key, because vaults share their code. `may`: not every contract holds test dollars. */
  const targets = new Map<string, { name: string; key: Uint8Array; may?: boolean }>();
  const add = (name: string, key: Uint8Array, may?: boolean) => { if (!targets.has(toHex(key))) targets.set(toHex(key), { name, key, may }); };
  const runs = await each([...contracts.keys()], (id) => rpc.contractCode(id));
  for (const [i, [id, name]] of [...contracts].entries()) {
    add(name, instanceLedgerKey(id));
    if (runs[i]) add(`${name}, its code`, codeLedgerKey(fromHex(runs[i])));
    add(`${name}, its test dollars`, balanceLedgerKey(TESTNET.dollar.contract, id), true);
  }
  for (const [hash, name] of programs) add(name, codeLedgerKey(fromHex(hash)), true);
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

  const until = new Map<string, number>();
  let latest = 0;
  for (const keys of groups([...targets.values()].map(({ key }) => toBase64(key)), IN_ONE.question)) {
    const r = await rpc.call<{ entries?: Array<{ key: string; liveUntilLedgerSeq?: number }>; latestLedger: number }>("getLedgerEntries", { keys });
    for (const { key, liveUntilLedgerSeq = 0 } of r.entries ?? []) until.set(key, liveUntilLedgerSeq);
    latest = r.latestLedger;
  }
  const left = ({ key }: { key: Uint8Array }) => ((until.get(toBase64(key)) ?? 0) - latest) / LEDGERS_PER_DAY;
  const entries = [...targets.values()].filter(({ key }) => until.has(toBase64(key))).sort((a, b) => left(a) - left(b));
  for (const { name, key, may } of targets.values()) if (!may && !until.has(toBase64(key))) console.log(`${name}: not found`);

  const short = days ? entries.filter((entry) => left(entry) < days) : entries.slice(0, 10);
  for (const entry of short) console.log(`${entry.name}: ${left(entry).toFixed(1)} days left`);
  console.log(days ? `${entries.length - short.length} of ${entries.length} entries have ${days} days or more.` : `These are the first of ${entries.length} entries.`);
  if (!payer) return;
  for (const some of groups(short, IN_ONE.transaction)) {
    const cost = await extendEntry(rpc, TESTNET, payer, some.map(({ key }) => key), days, 50_000_000_000);
    console.log(cost === null ? `${some.length} not extended, too expensive today` : `${some.length} extended to ${days} days for ${(cost / 1e7).toFixed(2)} XLM`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
