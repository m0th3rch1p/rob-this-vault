/**
 * A robber with a stopwatch. The screen is the same after either PIN; is the wait before it the same too?
 *
 * Many phones are told to send $85, again and again, each time with the PIN or the alarm PIN in random order. The
 * script then guesses which PIN it was from the seconds alone: it learns the best rule from all the other phones
 * and tries it on this one. If the time gives nothing away, it is right about half the time, like a coin.
 *
 *   npx tsx scripts/timing.ts                            try it, write nothing (about three minutes)
 *   npx tsx scripts/timing.ts --publish                  write testnet-timing.json, whatever the result
 *   npx tsx scripts/timing.ts --read                     guess again from the recorded seconds, without the network
 */
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { browserDeps } from "../sdk/src/browser-deps";
import { FORCED_VAULT_KEY, createForcedPhone } from "../sdk/src/forced";
import { memoryStorage, type Outcome } from "../sdk/src/index";

export interface TimedRound { vault: string; pin: "pin" | "alarm"; seconds: number; tx: string }
export interface Timing { network: "testnet"; date: string; rounds: TimedRound[]; unfinished: string[] }

const file = new URL("../testnet-timing.json", import.meta.url);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const PINS = { pin: "2580", alarm: "7319" } as const;

/** Learns "slower (or faster) than this is the alarm" from the other phones, then guesses every round of this one. */
export function guess(rounds: TimedRound[]): number {
  let right = 0;
  for (const vault of new Set(rounds.map((r) => r.vault))) {
    const others = rounds.filter((r) => r.vault !== vault);
    let best = { hits: -1, at: 0, slowerIsAlarm: true };
    for (const { seconds: at } of others) for (const slowerIsAlarm of [true, false]) {
      const hits = others.filter((r) => (r.seconds >= at === slowerIsAlarm) === (r.pin === "alarm")).length;
      if (hits > best.hits) best = { hits, at, slowerIsAlarm };
    }
    right += rounds.filter((r) => r.vault === vault && (r.seconds >= best.at === best.slowerIsAlarm) === (r.pin === "alarm")).length;
  }
  return right;
}

const median = (list: number[]) => { const s = [...list].sort((a, b) => a - b); return (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2; };

/** How often plain luck does at least this well, if every guess is a coin. */
export function luck(right: number, of: number): number {
  let p = 0;
  let term = 0.5 ** of;
  for (let k = 0; k <= of; k++) { if (k >= right) p += term; term = term * (of - k) / (k + 1); }
  return p;
}

function report({ rounds, unfinished }: Timing): void {
  const of = (pin: TimedRound["pin"]) => rounds.filter((r) => r.pin === pin).map((r) => r.seconds);
  const right = guess(rounds);
  for (const pin of ["pin", "alarm"] as const) console.log(`${pin === "pin" ? "PIN      " : "alarm PIN"} ${of(pin).length} times, half of them within ${median(of(pin)).toFixed(1)} s, from ${Math.min(...of(pin)).toFixed(1)} to ${Math.max(...of(pin)).toFixed(1)} s`);
  console.log(`The stopwatch guessed ${right} of ${rounds.length} right. A coin gets about ${rounds.length / 2}, and does this well or better ${(luck(right, rounds.length) * 100).toFixed(0)}% of the time. ${unfinished.length} phones did not finish.`);
}

async function phone(n: number, each: number, rounds: TimedRound[]): Promise<void> {
  const storage = memoryStorage();
  const deps = browserDeps({ storage, storageKey: FORCED_VAULT_KEY });
  let last: Outcome | null = null;
  const call = deps.chain.call.bind(deps.chain);
  deps.chain.call = async (input) => (last = await call(input));
  // Without the app's seven-second minimum, which would only hide differences.
  const it = createForcedPhone({ ...deps, storage, sleep, floorMs: 0 });
  const made = await it.create("browser-key", PINS);
  if (made.status !== "accepted") throw new Error(`no vault: ${JSON.stringify(made)}`);
  const vault = it.engine.getState().vault!.address;
  const order = Array.from({ length: each }, (_, i) => (i % 2 ? "alarm" as const : "pin" as const));
  for (let i = order.length - 1; i > 0; i--) { const j = randomInt(i + 1); [order[i], order[j]] = [order[j]!, order[i]!]; }
  const mine: TimedRound[] = [];
  for (const pin of order) {
    const from = performance.now();
    const answer = await it.pay(8500, PINS[pin]);
    const seconds = Math.round((performance.now() - from) / 100) / 10;
    const outcome = last as Outcome | null;
    if (answer.status !== "done" || answer.receipt.kind !== "waits" || outcome?.status !== "accepted" || outcome.proof.kind !== "ledger") throw new Error(`phone ${n}, ${pin}: ${JSON.stringify(answer)}`);
    mine.push({ vault, pin, seconds, tx: outcome.proof.hash });
    // Every demand meets an open vault, as the first one does.
    if (pin === "alarm") { const open = await it.release(); if (open.status !== "accepted") throw new Error(`phone ${n} did not open again: ${JSON.stringify(open)}`); }
  }
  rounds.push(...mine);
}

if (process.argv[1]?.endsWith("timing.ts")) {
  const args = process.argv.slice(2);
  const number = (name: string, or: number) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : or);
  if (args.includes("--read")) report(JSON.parse(readFileSync(file, "utf8")) as Timing);
  else {
    const book: Timing = { network: "testnet", date: new Date().toISOString().slice(0, 10), rounds: [], unfinished: [] };
    await Promise.all(Array.from({ length: number("--phones", 10) }, async (_, n) => {
      await sleep(n * 1_500);
      try { await phone(n, number("--rounds", 6), book.rounds); } catch (e) { book.unfinished.push(e instanceof Error ? e.message : String(e)); console.log(book.unfinished.at(-1)); }
    }));
    report(book);
    if (args.includes("--publish")) writeFileSync(file, `${JSON.stringify(book, null, 1)}\n`);
    process.exit(book.rounds.length ? 0 : 1);
  }
}
