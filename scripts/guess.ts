/**
 * What anybody can read in the recorded demands, and the program that guesses from it which PIN was typed (demands.ts).
 * Nothing in here needs Node, so a browser can guess again too (checks.ts).
 */
import { alarmSight, carriesAlarm, placeIn } from "../sdk/src/hidden-alarm";
import { signedBy } from "../sdk/src/signed";
import { TESTNET, decodeInvocation, fromBase64, fromHex, toNative } from "../sdk/src/index";
import { packPlace, placeText, unpackPlace } from "../sdk/src/place";

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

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
export interface Spot { name: string; lat: number; lon: number }
/** A transaction as Horizon gives it to anybody. */
export interface Public { successful: boolean; envelope_xdr: string; result_xdr: string; fee_charged: string; max_fee: string; created_at: string; ledger: number }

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

/**
 * The result, and what the same program gets when the answers of each phone are swapped at random: 19 of 20 times it is
 * between `low` and `high`. It lets others work in between, so that a page or a connection that waits does not die.
 */
export async function guess(rounds: Demand[], seen: number[][]): Promise<{ right: number; low: number; high: number }> {
  const vaults = rounds.map((r) => r.vault);
  const alarms = rounds.map((r) => r.pin === "alarm");
  const attempt = guesser(vaults, seen);
  // Always the same swaps, so that everybody gets the same result.
  let state = 1;
  const random = (below: number) => { state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0; return Math.floor((state / 2 ** 32) * below); };
  const swapped: number[] = [];
  for (let turn = 0; turn < 200; turn++) {
    const answers = [...alarms];
    for (const vault of new Set(vaults)) {
      const mine = vaults.flatMap((v, i) => (v === vault ? [i] : []));
      for (let i = mine.length - 1; i > 0; i--) { const j = random(i + 1); [answers[mine[i]!], answers[mine[j]!]] = [answers[mine[j]!]!, answers[mine[i]!]!]; }
    }
    swapped.push(attempt(answers));
    await sleep(0);
  }
  swapped.sort((a, b) => a - b);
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
