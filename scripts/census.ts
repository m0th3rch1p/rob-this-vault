/**
 * Every smart wallet on Stellar's main network, and in how many of them one key can send everything at once. Reads the
 * complete state of the network (state.ts), 5 GB: about two minutes on a fast line. It prints totals and no addresses,
 * because a list of weakly protected wallets helps nobody but a thief.
 *
 *   npx tsx scripts/census.ts            print the totals
 *   npx tsx scripts/census.ts --publish  also write them to mainnet-census.json
 *   gh workflow run census               let GitHub's computer count. The published totals come from such a run
 *
 * A smart wallet is a contract that decides itself whose signature it accepts (`__check_auth`). What its keys may do is
 * read from its storage (makers.ts), for the programs of four makers whose source is public. All others count as not read.
 */
import { writeFileSync } from "node:fs";
import { checkWallet } from "../sdk/src/exposure";
import { MAINNET_READ } from "../sdk/src/network";
import { MAKERS, NAMES, fields, list, makerOf, type Power, type Wallet } from "./makers";
import { readState } from "./state";

/** What the network answers now, for an address that has to be asked. */
async function ask(address: string): Promise<Power> {
  for (let tries = 0; tries < 10; tries++) {
    const found = await checkWallet(address);
    if ("verdict" in found) return found.network !== "mainnet" ? "not read" : found.verdict.kind === "one-key" ? { alone: [address] } : found.verdict.kind === "several-keys" ? "several" : "not read";
    if (!found.retryable) return "not read";
    await new Promise((done) => setTimeout(done, 5_000));
  }
  throw new Error("the public server does not answer");
}

const { ledger, closed, contracts, programs, entries } = await readState(["Balance", ...NAMES], { tell: console.error });
const wallets = new Map<string, Wallet>();
for (const [address, contract] of contracts) {
  const functions = programs.get(contract.code ?? "");
  if (functions?.includes("__check_auth")) wallets.set(address, { ...contract, address, functions, entries: [], policies: new Map() });
}
const holders = new Map<string, Map<string, bigint>>();
for (const entry of entries) {
  const [name, whose, rule] = list(entry.key);
  if (name === "Balance") {
    const amount = fields(entry.value)?.amount ?? entry.value;
    if (typeof whose === "string" && wallets.has(whose) && typeof amount === "bigint" && amount > 0n) holders.set(whose, (holders.get(whose) ?? new Map<string, bigint>()).set(entry.contract, amount));
  } else if (name === "AccountContext") wallets.get(String(whose))?.policies.set(`${entry.contract} ${String(rule)}`, entry.value);
  else wallets.get(entry.contract)?.entries.push(entry);
}

const powers = new Map([...wallets.values()].map((wallet) => [wallet, makerOf(wallet).power(wallet, ledger, closed)] as const));
const open = [...powers].flatMap(([wallet, power]) => (typeof power === "object" && "ask" in power ? [{ wallet, address: power.ask }] : []));
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let next = open.pop(); next; next = open.pop()) powers.set(next.wallet, await ask(next.address));
}));

const nothing = { wallets: 0, asleep: 0, holding: 0, oneKey: 0, several: 0, limited: 0, notRead: 0, usdc: 0n, xlm: 0n };
type Total = typeof nothing;
function sum(some: Array<[Wallet, Power]>) {
  const total: Total = { ...nothing };
  for (const [wallet, power] of some) {
    const held = holders.get(wallet.address);
    total.wallets += 1;
    total.asleep += Number(wallet.asleep);
    total.holding += Number(held !== undefined);
    total[typeof power === "object" ? "oneKey" : power === "not read" ? "notRead" : power] += 1;
    total.usdc += held?.get(MAINNET_READ.dollar.contract) ?? 0n;
    total.xlm += held?.get(MAINNET_READ.nativeContract) ?? 0n;
  }
  return { ...total, usdc: Number(total.usdc / 10_000_000n), xlm: Number(total.xlm / 10_000_000n) };
}
function tally<T>(some: Iterable<T>): Array<[T, number]> {
  const times = new Map<T, number>();
  for (const one of some) times.set(one, (times.get(one) ?? 0) + 1);
  return [...times].sort((a, b) => b[1] - a[1]);
}

const every = [...powers];
const { GITHUB_SERVER_URL: hub, GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run } = process.env;
const keys = tally(every.flatMap(([, power]) => (typeof power === "object" && "alone" in power ? [...new Set(power.alone)] : [])));
const result = {
  network: "mainnet", ledger, closed, ...(run && { run: `${hub}/${repository}/actions/runs/${run}` }), contracts: contracts.size, ...sum(every),
  awake: sum(every.filter(([wallet]) => !wallet.asleep)),
  keys: { different: keys.length, mostWalletsWithOne: keys[0]?.[1] ?? 0 },
  makers: MAKERS.map(({ name }) => {
    const own = every.filter(([wallet]) => makerOf(wallet).name === name);
    const runs = tally(own.map(([wallet]) => wallet.code!));
    return { name, ...sum(own), programs: runs.length, mostCommon: Object.fromEntries(runs.filter(([, n]) => n >= 100)) };
  }),
};
console.log(JSON.stringify(result, null, 2));
if (process.argv.includes("--publish")) writeFileSync(new URL("../mainnet-census.json", import.meta.url), `${JSON.stringify(result, null, 2)}\n`);
