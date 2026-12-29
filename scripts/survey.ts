/**
 * How are smart accounts on Stellar mainnet set up? Finds every contract that announced a rule the way OpenZeppelin's
 * `stellar-accounts` does during the last week, reads its rules, and counts how many let one key send everything at once.
 * Reads only. It prints totals and no addresses: a list of weakly protected wallets helps nobody but a thief.
 *
 *   npx tsx scripts/survey.ts            print the totals (one to three minutes)
 *   npx tsx scripts/survey.ts --publish  also write them to smart-accounts-survey.json
 *   npx tsx scripts/survey.ts --latch    write only how many run a program the latch is tested on
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fromBase64, toBase64 } from "../sdk/src/bytes";
import { judge, type HorizonAccount } from "../sdk/src/exposure";
import { balanceLedgerKey, decodeBalanceEntry } from "../sdk/src/instance";
import { MAINNET_READ } from "../sdk/src/network";
import { Rpc, getJson, type FetchLike } from "../sdk/src/rpc";
import { WALLET_PROGRAMS } from "../sdk/src/oz-account";
import { accountPower, readAccountRules } from "../sdk/src/smart-account";
import { encodeScVal, sc } from "../sdk/src/xdr";

const fetchFn: FetchLike = (url, init) => fetch(url, init);
const servers = MAINNET_READ.rpcUrls.map((url) => new Rpc(url, fetchFn));
const rpc = servers[0]!;
const WINDOW = 9_500;

const last = (await rpc.call<{ sequence: number }>("getLatestLedger")).sequence;
const accounts = new Set<string>();
let first = last;
let since = "";
const topic = toBase64(encodeScVal(sc.symbol("context_rule_added")));
// The server scans about 10,000 ledgers per request and keeps about a week.
for (let k = 1; k <= 20; k++) {
  try {
    const { events } = await rpc.call<{ events: Array<{ contractId: string; ledgerClosedAt: string }> }>("getEvents", {
      startLedger: last - WINDOW * k, endLedger: last - WINDOW * (k - 1), filters: [{ type: "contract", topics: [[topic, "*"]] }], pagination: { limit: 1_000 },
    });
    if (events.length === 1_000) throw new Error("more events in one window than this script reads");
    first = last - WINDOW * k;
    for (const e of events) {
      accounts.add(e.contractId);
      if (!since || e.ledgerClosedAt < since) since = e.ledgerClosedAt;
    }
  } catch (e) {
    if (/ledger range/.test((e as Error).message)) break;
    throw e;
  }
}
console.log(`${accounts.size} accounts announced a rule between ledgers ${first} and ${last}, since ${since.slice(0, 10)}`);

type Answer = "one key sends everything" | "one ordinary account signs, and one key is enough there" | "one key sends some tokens" | "several must sign" | "a rule of its own decides" | "could not be read";
const ONE_KEY: Answer[] = ["one key sends everything", "one ordinary account signs, and one key is enough there"];
const answers = new Map<Answer, number>();
const programs = new Map<string, Set<Answer>>();
const perProgram = new Map<string, number>();
let holding = 0;
/** Accounts that one key can empty and whose exact program the latch (contracts/latch) is tested on. */
let latchable = 0;
const queue = [...accounts];

async function answer(server: Rpc, address: string): Promise<Answer> {
  const rules = await readAccountRules(server, address);
  if (!rules) return "could not be read";
  const power = accountPower(rules, address, [MAINNET_READ.dollar.contract, MAINNET_READ.nativeContract]);
  if (power.kind === "tokens") return "one key sends some tokens";
  if (power.kind === "several") return "several must sign";
  if (power.kind === "unknown" || power.kind === "latched") return "a rule of its own decides";
  if (power.address === null) return "one key sends everything";
  if (!power.address.startsWith("G")) return "a rule of its own decides";
  const { status, body } = await getJson(fetchFn, `${MAINNET_READ.horizonUrl}/accounts/${power.address}`);
  // An address with no account yet has one key: its own.
  const verdict = status === 404 ? "one-key" : judge(body as HorizonAccount, MAINNET_READ.dollar).verdict.kind;
  return verdict === "one-key" ? "one ordinary account signs, and one key is enough there" : "several must sign";
}

await Promise.all(servers.flatMap((server) => [0, 1, 2, 3].map(async () => {
  for (let address = queue.pop(); address; address = queue.pop()) {
    let found: Answer = "could not be read";
    try {
      const [code, held] = await Promise.all([
        server.contractCode(address),
        server.call<{ entries?: Array<{ xdr: string }> }>("getLedgerEntries", { keys: [MAINNET_READ.dollar.contract, MAINNET_READ.nativeContract].map((t) => toBase64(balanceLedgerKey(t, address!))) }),
      ]);
      found = await answer(server, address);
      if (code && code in WALLET_PROGRAMS && ONE_KEY.includes(found)) latchable += 1;
      programs.set(code ?? "none", (programs.get(code ?? "none") ?? new Set()).add(found));
      perProgram.set(code ?? "none", (perProgram.get(code ?? "none") ?? 0) + 1);
      if (held.entries?.some((e) => decodeBalanceEntry(fromBase64(e.xdr)) > 0n)) holding += 1;
    } catch (e) {
      console.error(`  one account skipped: ${(e as Error).message.slice(0, 80)}`);
    }
    answers.set(found, (answers.get(found) ?? 0) + 1);
  }
})));

const count = (a: Answer) => answers.get(a) ?? 0;
const alone = ONE_KEY.reduce((sum, a) => sum + count(a), 0);
const readable = accounts.size - count("could not be read");
for (const [name, n] of [...answers].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(5), name);
const open = [...programs.values()].filter((s) => ONE_KEY.some((a) => s.has(a))).length;
const largest = Math.max(...perProgram.values());
// The latch (contracts/latch) is tested on the exact bytes of these.
const common = [...perProgram].sort((a, b) => b[1] - a[1]).map(([hash, n]) => ({ code: hash, accounts: n, latch: hash in WALLET_PROGRAMS }));
for (const { code, accounts: n, latch } of common) console.log(`${String(n).padStart(5)} ${code.slice(0, 8)} ${latch ? "tested with the latch" : ""}`);
console.log(`Of the ${alone} accounts that one key can empty, ${latchable} run a program the latch is tested on.`);
console.log(`\nIn ${alone} of the ${readable} that could be read, one key sends everything at once.`);
console.log(`They run ${programs.size} different programs; in ${open} of those at least one account is set up like that. The most common one has ${largest} accounts. ${holding} hold any USDC or XLM now.`);
const file = new URL("../smart-accounts-survey.json", import.meta.url);
const today = new Date().toISOString().slice(0, 10);
if (process.argv.includes("--latch")) {
  const before = JSON.parse(readFileSync(file, "utf8")) as object;
  writeFileSync(file, `${JSON.stringify({ ...before, latch: { date: today, accounts: accounts.size, readable, oneKey: alone, onTestedPrograms: latchable } }, null, 2)}\n`);
} else if (process.argv.includes("--publish")) {
  writeFileSync(file, `${JSON.stringify({
    network: "mainnet", date: today, ledgers: { first, last }, accounts: accounts.size, readable, oneKey: alone, answers: Object.fromEntries(answers), programs: programs.size, programsWithOneKey: open, largestProgram: largest, holdingNow: holding, latch: { date: today, accounts: accounts.size, readable, oneKey: alone, onTestedPrograms: latchable },
  }, null, 2)}\n`);
}
