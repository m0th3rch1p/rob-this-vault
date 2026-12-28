/**
 * Robs many vaults on testnet, each a new vault with new keys and the thief's attempts in a different
 * order, and writes down what each thief got. Every run is recorded, also one that did not finish.
 *
 *   npx tsx scripts/robberies.ts --vaults 3                 try it, write nothing
 *   npx tsx scripts/robberies.ts --vaults 100 --publish     write testnet-robberies.json (continues where it stopped)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { TESTNET, type ActionId, type Outcome } from "../sdk/src/index";
import { engineFor } from "./testnet";

export interface Robbery {
  vault: string;
  /** The order in which the thief tried things. */
  order: ActionId[];
  thiefGotCents: number;
  leftCents: number;
  /** What happened on the ledger: transactions that succeeded, and that the contract rejected. */
  accepted: Record<string, string>;
  rejected: Record<string, string>;
  /** Refused before the ledger, so without a transaction. */
  simulated: string[];
}

const file = new URL("../testnet-robberies.json", import.meta.url);
const THIEF: ActionId[] = ["buy-coffee", "drain-now", "approve-allowance", "swap-guardians", "raise-limit", "queue-drain"];
const REFUSED: Partial<Record<ActionId, number>> = { "drain-now": 134, "approve-allowance": 135, "thief-spend-frozen": 107, "thief-veto": 137 };
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Fisher-Yates over a small generator, so that run number n is always the same robbery. */
function shuffled(n: number): ActionId[] {
  const list = [...THIEF];
  let state = (n + 1) * 2_654_435_761;
  for (let i = list.length - 1; i > 0; i--) {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    const j = state % (i + 1);
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** A network that does not answer is asked again. An answer, whatever it is, is never asked for twice. */
async function answered(ask: () => Promise<Outcome>): Promise<Exclude<Outcome, { status: "problem" }>> {
  for (let tries = 0; ; tries++) {
    const out = await ask();
    if (out.status !== "problem") return out;
    if (tries === 5 || !out.retryable) throw new Error(`${out.reason}: ${out.detail}`);
    await pause(3_000 * (tries + 1));
  }
}

async function rob(n: number): Promise<Robbery> {
  const { engine } = engineFor({ net: TESTNET });
  const vault = () => engine.getState().vault!;
  await answered(() => engine.create("browser-key"));
  const record: Robbery = { vault: vault().address, order: shuffled(n), thiefGotCents: 0, leftCents: 0, accepted: {}, rejected: {}, simulated: [] };

  const act = async (action: ActionId, input?: { panicCode: string }) => {
    const out = await answered(() => engine.attempt(action, input));
    const code = REFUSED[action];
    const right = code === undefined ? out.status === "accepted" : out.status === "refused" && out.code === code;
    if (!right) throw new Error(`${action} was ${out.status}${out.status === "refused" ? ` with #${out.code}` : ""}`);
    if (out.proof.kind === "simulation") record.simulated.push(action);
    else record[out.status === "accepted" ? "accepted" : "rejected"][action] = out.proof.hash;
  };

  for (const action of record.order) await act(action);
  await act("panic-freeze", { panicCode: engine.getState().panicCode! });
  await act("thief-spend-frozen");
  await act("start-recovery");
  await act("thief-veto");
  const until = Date.now() + 5 * 60_000;
  while (vault().latestLedger <= vault().recovery!.executableAtLedger) {
    if (Date.now() > until) throw new Error("the ledger did not move on");
    await pause(5_000);
    await engine.refresh();
  }
  await act("finalize-recovery");
  // The public servers can lag behind the ledger for a few seconds.
  for (let tries = 0; tries < 10 && !(vault().originalOwnerRevoked && vault().freeze === "none" && vault().balanceCents === 9_000); tries++) {
    await pause(2_000);
    await engine.refresh();
  }
  const { originalOwnerRevoked, freeze, balanceCents } = vault();
  if (!originalOwnerRevoked || freeze !== "none") throw new Error(`after the recovery: revoked ${originalOwnerRevoked}, freeze ${freeze}`);
  record.leftCents = balanceCents;
  record.thiefGotCents = 10_000 - balanceCents;
  return record;
}

interface Published { network: "testnet"; date: string; robberies: Robbery[]; unfinished: Array<{ run: number; why: string }> }

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const number = (name: string, or: number) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : or);
  const vaults = number("--vaults", 3);
  const atOnce = number("--at-once", 5);
  const publishing = args.includes("--publish");
  const book: Published = publishing && existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8")) as Published
    : { network: "testnet", date: new Date().toISOString().slice(0, 10), robberies: [], unfinished: [] };
  const save = () => publishing && writeFileSync(file, `${JSON.stringify(book, null, 1)}\n`);

  let next = book.robberies.length + book.unfinished.length;
  await Promise.all(Array.from({ length: atOnce }, async (_, lane) => {
    await pause(lane * 4_000);
    while (book.robberies.length < vaults && next < vaults * 2) {
      const n = next++;
      const from = Date.now();
      try {
        const robbery = await rob(n);
        if (book.robberies.length < vaults) book.robberies.push(robbery);
        console.log(`${book.robberies.length}/${vaults} ${robbery.vault}: the thief got $${robbery.thiefGotCents / 100}, $${robbery.leftCents / 100} saved, ${((Date.now() - from) / 1000).toFixed(0)} s`);
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        book.unfinished.push({ run: n, why });
        console.log(`run ${n} did not finish: ${why}`);
      }
      save();
    }
  }));
  const most = Math.max(...book.robberies.map((r) => r.thiefGotCents));
  const txs = book.robberies.reduce((sum, r) => sum + Object.keys(r.accepted).length + Object.keys(r.rejected).length, 0);
  console.log(`\n${book.robberies.length} vaults robbed, the most any thief got: $${most / 100}. ${txs} transactions on the ledger. ${book.unfinished.length} runs did not finish.`);
  process.exitCode = book.robberies.length === vaults ? 0 : 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
