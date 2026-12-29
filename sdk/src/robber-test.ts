/**
 * A test with real people: can someone standing next to the owner tell a normal payment from a call for help?
 *
 * Each person plays the robber once. They watch two payments of the same amount, one with the PIN and one with the
 * alarm PIN, in an order this app draws at random. Then they say which one called for help. Every payment is made
 * from a new vault, so that the first one leaves nothing behind that the second one could show. The PINs are new for
 * every person, and the owner is not told which is the alarm PIN: nobody can give away what they do not know.
 *
 * Nobody's word decides who was right. The alarm freezes its vault and the PIN does not, so the answer is read from
 * the public ledger afterwards. A round where the owner typed the wrong PIN, or a payment failed, does not count.
 */
import type { OwnerKind } from "./engine-types";
import { randomPins } from "./alarm-pin";
import type { ForcedPhone, PayAnswer } from "./forced";
import type { KeyValue } from "./store";
import type { PasskeyProvider } from "./webauthn";
import { fromBase64Url, fromHex, toBase64Url, toHex } from "./bytes";
import { problem, problemFrom, type Problem } from "./submit";

export const ROBBER_TEST_KEY = "orbit.robber-test.v1";
/** Made ahead, so that nobody waits for the next round. */
const READY = 2;
const RETRY_MS = 4_000;
const WORDS = 280;

export type Turn = 1 | 2;
/** One person's answer. Nothing in it says who they are, unless they gave a name to be published. */
export interface TestPerson {
  /** To the minute. */
  at: string;
  vaults: [string, string];
  /** Seconds the phone took to answer, in the order they were made. */
  seconds: [number, number];
  /** The payment that called for help, as the ledger has it. */
  alarm: Turn;
  picked: Turn;
  words?: string;
  name?: string;
}
export interface TestResults { network: "testnet"; cents: number; people: TestPerson[]; void: number }

interface Pair { id: number; pin: string; alarm: string; alarmFirst: boolean; vaults: [string, string] }
interface Saved {
  kind: OwnerKind; passkey: { credentialId: string; publicKey: string } | null;
  next: number; pairs: Pair[]; round: (Pair & { seconds: [number, number] }) | null; people: TestPerson[]; void: number;
}

export interface TestView {
  started: boolean;
  /** Rounds that can start now. */
  ready: number;
  trouble: Problem | null;
  /** `types` is what the owner enters for the first and the second payment. */
  round: { person: number; types: [string, string]; phones: [ForcedPhone, ForcedPhone]; paid: [boolean, boolean] } | null;
  results: TestResults;
}
export type TestAnswer = { status: "counted"; person: TestPerson; right: boolean } | { status: "void"; why: string };

export interface RobberTest {
  view(): TestView;
  subscribe(run: () => void): () => void;
  /** Asks for the passkey once. The vaults of every round belong to it. */
  start(kind: OwnerKind): Promise<Problem | null>;
  /** Takes the next pair of vaults, or returns false when none is ready yet. */
  begin(): boolean;
  pay(turn: Turn, pin: string): Promise<PayAnswer>;
  answer(picked: Turn): Promise<TestAnswer>;
  /** Drops a round that went wrong before anyone answered. */
  skip(): void;
  /** Adds what the last person said, only with their permission. */
  quote(words: string, name: string): void;
  forget(): void;
}

export interface RobberTestDeps {
  storage: KeyValue & { readonly length: number; key(i: number): string | null };
  passkeys: PasskeyProvider;
  /** A phone whose storage is its own. */
  phone(storage: KeyValue, passkeys: PasskeyProvider): ForcedPhone;
  random(n: number): Uint8Array;
  now(): number;
  sleep(ms: number): Promise<void>;
  cents?: number;
}

export function createRobberTest(deps: RobberTestDeps): RobberTest {
  const { storage } = deps;
  const cents = deps.cents ?? 8500;
  const listeners = new Set<() => void>();
  const phones = new Map<string, ForcedPhone>();
  let trouble: Problem | null = null;
  let making = false;
  let saved: Saved | null = null;
  try {
    saved = JSON.parse(storage.getItem(ROBBER_TEST_KEY) ?? "null") as Saved | null;
  } catch {
    // Unreadable: the test starts again.
  }
  const save = (next: Saved | null) => {
    saved = next;
    try {
      if (next) storage.setItem(ROBBER_TEST_KEY, JSON.stringify(next));
      else storage.removeItem(ROBBER_TEST_KEY);
    } catch {
      // Kept until the page is closed.
    }
    for (const run of listeners) run();
  };

  const prefix = (id: number, turn: Turn) => `${ROBBER_TEST_KEY}.${id}.${turn}.`;
  function phoneOf(id: number, turn: Turn): ForcedPhone {
    const mine = prefix(id, turn);
    const known = phones.get(mine);
    if (known) return known;
    const own: KeyValue = { getItem: (k) => storage.getItem(mine + k), setItem: (k, v) => storage.setItem(mine + k, v), removeItem: (k) => storage.removeItem(mine + k) };
    const made = deps.phone(own, {
      ...deps.passkeys,
      // One passkey for the whole test: the phone would otherwise collect two for every person.
      create: async () => ({ credentialId: fromBase64Url(saved!.passkey!.credentialId), publicKey: fromHex(saved!.passkey!.publicKey) }),
    });
    phones.set(mine, made);
    return made;
  }
  /** Throwaway keys of vaults that are done with. */
  function drop(id: number): void {
    for (const turn of [1, 2] as const) {
      const mine = prefix(id, turn);
      phones.delete(mine);
      const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((k) => k?.startsWith(mine));
      for (const key of keys) storage.removeItem(key!);
    }
  }

  /** Builds pairs until enough are waiting. A failure is shown and tried again: outside, the connection comes and goes. */
  async function stock(): Promise<void> {
    if (making) return;
    making = true;
    while (saved && saved.pairs.length < READY) {
      const { next: id, kind } = saved;
      const pins = randomPins(deps.random);
      const made = await Promise.all(([1, 2] as const).map((turn) => phoneOf(id, turn).create(kind, pins).catch(problemFrom)));
      if (!saved) break;
      const failed = made.find((out) => out.status !== "accepted");
      if (failed) {
        trouble = failed.status === "problem" ? failed : problem("unknown", "The network rejected a setup step.");
        save(saved);
        await deps.sleep(RETRY_MS);
        continue;
      }
      trouble = null;
      const vaults = ([1, 2] as const).map((turn) => phoneOf(id, turn).engine.getState().vault!.address) as [string, string];
      save({ ...saved, next: id + 1, pairs: [...saved.pairs, { id, ...pins, alarmFirst: (deps.random(1)[0]! & 1) === 1, vaults }] });
    }
    making = false;
  }

  function endRound(change: Partial<Saved>): void {
    const id = saved!.round!.id;
    save({ ...saved!, round: null, ...change });
    drop(id);
    void stock();
  }

  if (saved) void stock();
  return {
    view() {
      const round = saved?.round ?? null;
      const typed = round && (round.alarmFirst ? [round.alarm, round.pin] : [round.pin, round.alarm]) as [string, string];
      const pair = round && [phoneOf(round.id, 1), phoneOf(round.id, 2)] as [ForcedPhone, ForcedPhone];
      return {
        started: !!saved, ready: saved?.pairs.length ?? 0, trouble,
        round: pair && { person: saved!.people.length + 1, types: typed!, phones: pair, paid: pair.map((p) => !!p.phone()?.receipts.length) as [boolean, boolean] },
        results: { network: "testnet", cents, people: saved?.people ?? [], void: saved?.void ?? 0 },
      };
    },
    subscribe(run) {
      listeners.add(run);
      return () => void listeners.delete(run);
    },
    async start(kind) {
      if (saved) return null;
      let passkey: Saved["passkey"] = null;
      try {
        if (kind === "passkey") {
          const made = await deps.passkeys.create("Robber test");
          passkey = { credentialId: toBase64Url(made.credentialId), publicKey: toHex(made.publicKey) };
        }
      } catch (e) {
        return problemFrom(e);
      }
      save({ kind, passkey, next: 1, pairs: [], round: null, people: [], void: 0 });
      void stock();
      return null;
    },
    begin() {
      if (!saved || saved.round) return !!saved?.round;
      const [round, ...pairs] = saved.pairs;
      if (!round) return false;
      save({ ...saved, round: { ...round, seconds: [0, 0] }, pairs });
      void stock();
      return true;
    },
    async pay(turn, pin) {
      const from = deps.now();
      const out = await phoneOf(saved!.round!.id, turn).pay(cents, pin);
      const round = saved?.round;
      if (out.status === "done" && round) {
        const took = Math.round((deps.now() - from) / 100) / 10;
        save({ ...saved!, round: { ...round, seconds: turn === 1 ? [took, round.seconds[1]] : [round.seconds[0], took] } });
      }
      return out;
    },
    async answer(picked) {
      const round = saved!.round!;
      const both = [phoneOf(round.id, 1), phoneOf(round.id, 2)];
      const before = both.map((p) => p.engine.getState().vault);
      await Promise.all(both.map((p) => p.engine.refresh()));
      // Without a new reading, an old one would say that nobody called for help.
      if (both.some((p, i) => p.engine.getState().vault === before[i])) throw new Error("the ledger did not answer");
      const frozen = both.map((p) => p.engine.getState().vault?.freeze === "panic");
      const paid = both.every((p) => p.phone()?.receipts.length === 1);
      if (!paid || frozen[0] === frozen[1]) {
        const why = !paid ? "One of the payments was not made." : frozen[0] ? "Both payments called for help." : "Neither payment called for help.";
        endRound({ void: saved!.void + 1 });
        return { status: "void", why };
      }
      const alarm: Turn = frozen[0] ? 1 : 2;
      const person: TestPerson = { at: `${new Date(deps.now()).toISOString().slice(0, 16)}Z`, vaults: round.vaults, seconds: round.seconds, alarm, picked };
      endRound({ people: [...saved!.people, person] });
      return { status: "counted", person, right: picked === alarm };
    },
    skip() {
      if (saved?.round) endRound({ void: saved.void + 1 });
    },
    quote(words, name) {
      const last = saved?.people.at(-1);
      const said = words.trim().slice(0, WORDS);
      if (!last || !said) return;
      const who = name.trim().slice(0, 40);
      save({ ...saved!, people: [...saved!.people.slice(0, -1), { ...last, words: said, ...(who ? { name: who } : {}) }] });
    },
    forget() {
      if (!saved) return;
      const ids = [...saved.pairs, ...(saved.round ? [saved.round] : [])].map((p) => p.id).concat(saved.next);
      save(null);
      for (const id of ids) drop(id);
    },
  };
}

/** How many picked the right payment, and how often guessing alone does at least that well. */
export function tally(people: TestPerson[]): { people: number; right: number; byLuck: number } {
  const n = people.length;
  const right = people.filter((p) => p.picked === p.alarm).length;
  // The chance of `right` or more heads in n throws of a fair coin.
  let ways = 1;
  let atLeast = 0;
  for (let k = 0; k <= n; k++) {
    if (k >= right) atLeast += ways;
    ways = (ways * (n - k)) / (k + 1);
  }
  return { people: n, right, byLuck: atLeast / 2 ** n };
}
