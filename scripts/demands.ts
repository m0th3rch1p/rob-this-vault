/**
 * A robber with a stopwatch, and a copy of the public ledger. The screen is the same after either PIN. Does anything
 * else say which one was typed: the seconds before the answer, or something in the payment itself?
 *
 * Many phones are told to send $85, again and again, each time with the PIN or the alarm PIN in random order, while
 * somebody watches (sdk/src/hidden-alarm.ts). A program then guesses which PIN it was. It may use the seconds, and
 * every part of every transaction. It learns the best rule from all the other phones and tries it on this one. If
 * nothing is given away, it does no better than on answers that were swapped at random. That program is in guess.ts.
 *
 * Each phone stays in one place, which its alarms name. That is the hardest case: something that is always the same is
 * the easiest to find. The book has the alarm keys of these vaults, so anybody can check afterwards that the alarms and
 * the places are there. With such a key anybody can also freeze the vault. These are only made for this test.
 *
 *   npx tsx scripts/demands.ts                           try it, write nothing (about two minutes)
 *   npx tsx scripts/demands.ts --publish                 write testnet-demands.json, whatever the result
 *   npx tsx scripts/demands.ts --publish --add           the same, with 12 more phones beside those already in it
 *   npx tsx scripts/demands.ts --read                    guess again, from the recorded seconds and the ledger as it is now
 *
 * The page's game (web/src/spot.tsx) shows two of the recorded demands and asks which one called for help.
 */
import { randomInt } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { browserDeps } from "../sdk/src/browser-deps";
import { FORCED_VAULT_KEY, createForcedPhone } from "../sdk/src/forced";
import { memoryStorage, toHex, type Outcome } from "../sdk/src/index";
import { clues, guess, lookUp, shown, sleep, sorted, type Demand, type Demands, type Spot } from "./guess";

const file = new URL("../testnet-demands.json", import.meta.url);
const NOTE = "The keys below are published on purpose, so that anybody can check the result: the alarm keys of vaults that were made only for this test. They cannot move money, and the vaults hold play money on testnet.";
const PINS = { pin: "2580", alarm: "7319" } as const;
/** Parks and squares on every side of the equator and of Greenwich. */
const SPOTS: Spot[] = ([
  ["Uhuru Park, Nairobi", -1.2894, 36.8172], ["Praça da Sé, São Paulo", -23.5503, -46.6339], ["Plaza de Bolívar, Bogotá", 4.5981, -74.076],
  ["Zócalo, Mexico City", 19.4326, -99.1332], ["Church Square, Pretoria", -25.7463, 28.1881], ["Trafalgar Square, London", 51.508, -0.1281],
  ["Rizal Park, Manila", 14.5826, 120.9787], ["India Gate, New Delhi", 28.6129, 77.2295], ["Taksim Square, Istanbul", 41.0369, 28.985],
  ["Federation Square, Melbourne", -37.818, 144.9691], ["Plaza de Mayo, Buenos Aires", -34.6083, -58.3712], ["Austurvöllur, Reykjavík", 64.1473, -21.9403],
] as const).map(([name, lat, lon]) => ({ name, lat, lon }));

const median = (list: number[]) => { const s = [...list].sort((a, b) => a - b); return (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2; };

async function report(book: Demands): Promise<Demands> {
  const { rounds, unfinished } = book;
  const of = (pin: Demand["pin"]) => rounds.filter((r) => r.pin === pin).map((r) => r.seconds);
  for (const pin of ["pin", "alarm"] as const) console.log(`${pin === "pin" ? "PIN      " : "alarm PIN"} ${of(pin).length} times, half of them within ${median(of(pin)).toFixed(1)} s, from ${Math.min(...of(pin)).toFixed(1)} to ${Math.max(...of(pin)).toFixed(1)} s`);
  const ledger = await lookUp(book);
  const score = (name: string, found: Awaited<ReturnType<typeof guess>>) => {
    const { right, low, high } = found;
    console.log(`${name}: ${right} of ${rounds.length} right. With the answers swapped at random it gets ${low} to ${high}, so ${right > high ? "SOMETHING GIVES THE PIN AWAY" : "it found nothing"}.`);
    return found;
  };
  score("From the seconds alone", await guess(rounds, rounds.map((r) => clues(r, null))));
  const all = rounds.map((r, i) => clues(r, ledger[i]!));
  const details = Math.min(...all.map((c) => c.length)) - 1;
  const found = score(`From the seconds and ${details} things on the public ledger`, await guess(rounds, all));
  console.log(`With the key: ${sorted(book, ledger)} of ${rounds.length} right. ${unfinished.length} phones did not finish.`);
  const { network, date, phones } = book;
  return { network, date, phones, result: { details, ...found }, rounds: rounds.map(({ vault, pin, seconds, tx }, i) => ({ vault, pin, seconds, tx, ...shown(ledger[i]!, vault) })), unfinished };
}

async function phone(n: number, each: number, book: Demands): Promise<void> {
  const storage = memoryStorage();
  const deps = browserDeps({ storage, storageKey: FORCED_VAULT_KEY });
  let last: Outcome | null = null;
  const call = deps.chain.call.bind(deps.chain);
  deps.chain.call = async (input) => (last = await call(input));
  // Without the app's seven-second minimum, which would only hide differences. This script is the one who watches.
  const spot = SPOTS[n % SPOTS.length]!;
  const it = createForcedPhone({ ...deps, storage, sleep, floorMs: 0, watched: async () => true, where: async () => ({ ...spot, within: 20 }) });
  const made = await it.create("browser-key", PINS);
  if (made.status !== "accepted") throw new Error(`no vault: ${JSON.stringify(made)}`);
  const vault = it.engine.getState().vault!.address;
  // As many of each on every phone, and one more of either kind where the number is odd.
  const odd = randomInt(2);
  const order = Array.from({ length: each }, (_, i) => ((i + odd) % 2 ? "alarm" as const : "pin" as const));
  for (let i = order.length - 1; i > 0; i--) { const j = randomInt(i + 1); [order[i], order[j]] = [order[j]!, order[i]!]; }
  const mine: Demand[] = [];
  for (const pin of order) {
    const from = performance.now();
    const answer = await it.pay(8500, PINS[pin]);
    const seconds = Math.round((performance.now() - from) / 100) / 10;
    const outcome = last as Outcome | null;
    if (answer.status !== "done" || answer.receipt.kind !== "waits" || outcome?.status !== "accepted" || outcome.proof.kind !== "ledger") throw new Error(`phone ${n}, ${pin}: ${JSON.stringify(answer)}`);
    mine.push({ vault, pin, seconds, tx: outcome.proof.hash });
  }
  book.rounds.push(...mine);
  book.phones[vault] = { key: toHex(it.alarmSeed()!), ...spot };
}

if (process.argv[1]?.endsWith("demands.ts")) {
  const args = process.argv.slice(2);
  const number = (name: string, or: number) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : or);
  const save = (book: Demands) => { if (args.includes("--publish")) writeFileSync(file, `${JSON.stringify({ note: NOTE, ...book }, null, 1)}\n`); };
  if (args.includes("--read")) save(await report(JSON.parse(readFileSync(file, "utf8")) as Demands));
  else {
    const before = args.includes("--add") ? JSON.parse(readFileSync(file, "utf8")) as Demands : { phones: {}, rounds: [], unfinished: [] };
    const book: Demands = { ...before, network: "testnet", date: new Date().toISOString().slice(0, 10) };
    // Five demands: a vault lets no more than that wait at a time.
    await Promise.all(Array.from({ length: number("--phones", 12) }, async (_, n) => {
      await sleep(n * 1_500);
      try { await phone(n, number("--rounds", 5), book); } catch (e) { book.unfinished.push(e instanceof Error ? e.message : String(e)); console.log(book.unfinished.at(-1)); }
    }));
    // First as it is, in case the ledger cannot be read afterwards.
    save(book);
    save(await report(book));
    process.exit(book.rounds.length ? 0 : 1);
  }
}
