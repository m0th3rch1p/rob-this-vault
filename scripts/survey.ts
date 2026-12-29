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
import { balanceLedgerKey, decodeBalanceEntry } from "../sdk/src/instance";
import { MAINNET_READ } from "../sdk/src/network";
import { WALLET_PROGRAMS } from "../sdk/src/oz-account";
import { readAccountRules } from "../sdk/src/smart-account";
import { ONE_KEY, findWallets, forEach, whoCanSend, type Answer } from "./mainnet-wallets";

const { accounts, first, last, since } = await findWallets();
console.log(`${accounts.size} accounts announced a rule between ledgers ${first} and ${last}, since ${since}`);

const answers = new Map<Answer, number>();
const programs = new Map<string, Set<Answer>>();
const perProgram = new Map<string, number>();
let holding = 0;
/** Accounts that one key can empty and whose exact program the latch (contracts/latch) is tested on. */
let latchable = 0;

await forEach(accounts, async (server, address) => {
  const [code, held, found] = await Promise.all([
    server.contractCode(address),
    server.call<{ entries?: Array<{ xdr: string }> }>("getLedgerEntries", { keys: [MAINNET_READ.dollar.contract, MAINNET_READ.nativeContract].map((t) => toBase64(balanceLedgerKey(t, address))) }),
    readAccountRules(server, address).then((rules) => whoCanSend(address, rules)),
  ]);
  if (code && code in WALLET_PROGRAMS && ONE_KEY.includes(found)) latchable += 1;
  programs.set(code ?? "none", (programs.get(code ?? "none") ?? new Set()).add(found));
  perProgram.set(code ?? "none", (perProgram.get(code ?? "none") ?? 0) + 1);
  if (held.entries?.some((e) => decodeBalanceEntry(fromBase64(e.xdr)) > 0n)) holding += 1;
  answers.set(found, (answers.get(found) ?? 0) + 1);
});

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
