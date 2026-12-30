/**
 * A robber with a stopwatch, and a copy of the public ledger. The screen is the same after either PIN. Does anything
 * else say which one was typed: the seconds before the answer, or something in the payment itself?
 *
 * Many phones are told to send $85, again and again, each time with the PIN or the alarm PIN in random order, while
 * somebody watches (sdk/src/hidden-alarm.ts). A program then guesses which PIN it was. It may use the seconds, and
 * every part of every transaction. It learns the best rule from all the other phones and tries it on this one. If
 * nothing is given away, it does no better than on answers that were swapped at random.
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
import { alarmSight, carriesAlarm, placeIn, signedBy } from "../sdk/src/hidden-alarm";
import { TESTNET, decodeInvocation, fromBase64, fromHex, memoryStorage, toHex, toNative, type Outcome } from "../sdk/src/index";
import { packPlace, placeText, unpackPlace } from "../sdk/src/place";

export interface Demand { vault: string; pin: "pin" | "alarm"; seconds: number; tx: string }
/** What anybody can read in a demand: when, to whom, the ledger it was signed up to, and its number. */
export interface Shown { at: string; to: string; until: number; number: string }
/** How often the program was right, how often with swapped answers, and how many things it could look at besides the seconds. */
export interface Result { details: number; right: number; low: number; high: number }
export interface Demands {
  /** For whoever opens the file and sees keys in it. */
  note?: string;
  network: "testnet"; date: string;
  /** Vault to its alarm key, in hex, and where its phone was. */
  phones: Record<string, { key: string } & Spot>;
  result?: Result; rounds: (Demand & Partial<Shown>)[]; unfinished: string[];
}
interface Spot { name: string; lat: number; lon: number }
/** A transaction as Horizon gives it to anybody. */
export interface Public { successful: boolean; envelope_xdr: string; result_xdr: string; fee_charged: string; max_fee: string; created_at: string; ledger: number }

const file = new URL("../testnet-demands.json", import.meta.url);
const NOTE = "The keys below are published on purpose, so that anybody can check the result: the alarm keys of vaults that were made only for this test. They cannot move money, and the vaults hold play money on testnet.";
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const PINS = { pin: "2580", alarm: "7319" } as const;
/** Parks and squares on every side of the equator and of Greenwich. */
const SPOTS: Spot[] = ([
  ["Uhuru Park, Nairobi", -1.2894, 36.8172], ["Praça da Sé, São Paulo", -23.5503, -46.6339], ["Plaza de Bolívar, Bogotá", 4.5981, -74.076],
  ["Zócalo, Mexico City", 19.4326, -99.1332], ["Church Square, Pretoria", -25.7463, 28.1881], ["Trafalgar Square, London", 51.508, -0.1281],
  ["Rizal Park, Manila", 14.5826, 120.9787], ["India Gate, New Delhi", 28.6129, 77.2295], ["Taksim Square, Istanbul", 41.0369, 28.985],
  ["Federation Square, Melbourne", -37.818, 144.9691], ["Plaza de Mayo, Buenos Aires", -34.6083, -58.3712], ["Austurvöllur, Reykjavík", 64.1473, -21.9403],
] as const).map(([name, lat, lon]) => ({ name, lat, lon }));

/** Everything about a demand that somebody without the key could look at, as numbers. The same places mean the same things in each. */
export function clues(round: Demand, tx: Public | null): number[] {
  if (!tx) return [round.seconds];
  const bytes = fromBase64(tx.envelope_xdr);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const words = Array.from({ length: bytes.length >> 2 }, (_, i) => view.getUint32(i * 4));
  const number = signedBy(bytes, round.vault)[0]!.credentials!.nonce;
  return [
    round.seconds, Number(tx.fee_charged), Number(tx.max_fee), bytes.length, new Date(tx.created_at).getSeconds(), tx.ledger % 2, tx.result_xdr.length,
    ...Array.from({ length: 64 }, (_, i) => Number((BigInt.asUintN(64, number) >> BigInt(i)) & 1n)),
    // Counted from both ends, because the middle can have another length.
    ...words, ...[...words].reverse(),
  ];
}

export function shown(tx: Public, vault: string): Shown {
  const { credentials, invocation } = signedBy(fromBase64(tx.envelope_xdr), vault)[0]!;
  return { at: tx.created_at, to: String(toNative(decodeInvocation(invocation)!.call.args[1]!)), until: credentials!.signatureExpirationLedger, number: String(credentials!.nonce) };
}

/**
 * For each phone: the one clue and limit that sort the other phones' demands best, tried on this phone's. The answers
 * (whether it was the alarm PIN) are given afterwards, so the same program can be tried on answers that are not true.
 */
export function guesser(vaults: string[], seen: number[][]): (alarms: boolean[]) => number {
  // Only the order of the values counts, so of clues that put the demands in the same order the first is enough. Most are the same in all.
  const orders = new Map<string, { ranks: Int32Array<ArrayBuffer>; order: Int32Array<ArrayBuffer> }>();
  for (let clue = 0; clue < Math.min(...seen.map((s) => s.length)); clue++) {
    const values = seen.map((s) => s[clue]!);
    const rankOf = new Map([...new Set(values)].sort((a, b) => a - b).map((value, rank) => [value, rank]));
    const ranks = Int32Array.from(values, (value) => rankOf.get(value)!);
    const same = ranks.join();
    if (!orders.has(same)) orders.set(same, { ranks, order: Int32Array.from(values.keys()).sort((a, b) => ranks[a]! - ranks[b]!) });
  }
  const names = [...new Set(vaults)];
  const phones = Int32Array.from(vaults, (vault) => names.indexOf(vault));
  return (alarms) => {
    const isAlarm = Int32Array.from(alarms, Number);
    let right = 0;
    for (let phone = 0; phone < names.length; phone++) {
      let others = 0;
      let calls = 0;
      phones.forEach((p, i) => { if (p !== phone) { others += 1; calls += isAlarm[i]!; } });
      let best = { hits: -1, ranks: phones, at: 0, above: true };
      for (const { ranks, order } of orders.values()) {
        // Goes up through the values. `hits`: how many are sorted right if everything from here up is called an alarm.
        let hits = calls;
        let last = -1;
        for (let k = 0; k < order.length; k++) {
          const i = order[k]!;
          if (phones[i] === phone) continue;
          const at = ranks[i]!;
          if (at !== last) {
            if (hits > best.hits) best = { hits, ranks, at, above: true };
            if (others - hits > best.hits) best = { hits: others - hits, ranks, at, above: false };
            last = at;
          }
          hits += isAlarm[i] ? -1 : 1;
        }
      }
      phones.forEach((p, i) => { if (p === phone && (best.ranks[i]! >= best.at) === best.above === alarms[i]) right += 1; });
    }
    return right;
  };
}

/** The result, and what the same program gets when the answers of each phone are swapped at random: 19 of 20 times it is between `low` and `high`. */
export function guess(rounds: Demand[], seen: number[][]): { right: number; low: number; high: number } {
  const vaults = rounds.map((r) => r.vault);
  const alarms = rounds.map((r) => r.pin === "alarm");
  const attempt = guesser(vaults, seen);
  // Always the same swaps, so that everybody gets the same result.
  let state = 1;
  const random = (below: number) => { state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0; return Math.floor((state / 2 ** 32) * below); };
  const swapped = Array.from({ length: 200 }, () => {
    const answers = [...alarms];
    for (const vault of new Set(vaults)) {
      const mine = vaults.flatMap((v, i) => (v === vault ? [i] : []));
      for (let i = mine.length - 1; i > 0; i--) { const j = random(i + 1); [answers[mine[i]!], answers[mine[j]!]] = [answers[mine[j]!]!, answers[mine[i]!]!]; }
    }
    return attempt(answers);
  }).sort((a, b) => a - b);
  return { right: attempt(alarms), low: swapped[5]!, high: swapped[194]! };
}

/** Whoever has the key: how many demands show an alarm exactly when the alarm PIN was typed, and name the place of the phone. */
export const sorted = ({ rounds, phones }: Demands, ledger: Public[]): number => rounds.filter(({ vault, pin }, i) => {
  const { key, ...spot } = phones[vault]!;
  const [entry] = signedBy(fromBase64(ledger[i]!.envelope_xdr), vault);
  const place = placeIn(fromHex(key), TESTNET.passphrase, entry!);
  return pin === "alarm"
    ? carriesAlarm(alarmSight(fromHex(key)), TESTNET.passphrase, entry!) && !!place && placeText(place) === placeText(unpackPlace(packPlace({ ...spot, within: 0 }))!)
    : !carriesAlarm(alarmSight(fromHex(key)), TESTNET.passphrase, entry!) && place === null;
}).length;

const median = (list: number[]) => { const s = [...list].sort((a, b) => a - b); return (s[Math.floor((s.length - 1) / 2)]! + s[Math.ceil((s.length - 1) / 2)]!) / 2; };

/** Every transaction of the book, in its order. */
export async function lookUp({ rounds }: { rounds: Array<{ tx: string }> }, horizon = TESTNET.horizonUrl): Promise<Public[]> {
  const found: Public[] = [];
  const rest = rounds.map((r, i) => ({ tx: r.tx, i }));
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next = rest.shift(); next; next = rest.shift()) {
      for (let tries = 0; !found[next.i]; tries++) {
        const response = await fetch(`${horizon}/transactions/${next.tx}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
        if (response?.ok) found[next.i] = await response.json() as Public;
        else if (tries > 4) throw new Error(`Horizon does not have ${next.tx}`);
        else await sleep(1_000 * 2 ** tries);
      }
    }
  }));
  return found;
}

async function report(book: Demands): Promise<Demands> {
  const { rounds, unfinished } = book;
  const of = (pin: Demand["pin"]) => rounds.filter((r) => r.pin === pin).map((r) => r.seconds);
  for (const pin of ["pin", "alarm"] as const) console.log(`${pin === "pin" ? "PIN      " : "alarm PIN"} ${of(pin).length} times, half of them within ${median(of(pin)).toFixed(1)} s, from ${Math.min(...of(pin)).toFixed(1)} to ${Math.max(...of(pin)).toFixed(1)} s`);
  const ledger = await lookUp(book);
  const score = (name: string, found: ReturnType<typeof guess>) => {
    const { right, low, high } = found;
    console.log(`${name}: ${right} of ${rounds.length} right. With the answers swapped at random it gets ${low} to ${high}, so ${right > high ? "SOMETHING GIVES THE PIN AWAY" : "it found nothing"}.`);
    return found;
  };
  score("From the seconds alone", guess(rounds, rounds.map((r) => clues(r, null))));
  const all = rounds.map((r, i) => clues(r, ledger[i]!));
  const details = Math.min(...all.map((c) => c.length)) - 1;
  const found = score(`From the seconds and ${details} things on the public ledger`, guess(rounds, all));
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
