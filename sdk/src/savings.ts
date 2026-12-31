/**
 * Savings that the wallet app somebody has already opens.
 *
 * The app keeps its account and its usual money, and is not changed. The savings are a smart wallet of their own on the
 * network, and that account is its only key. It has the latch from its first moment: a daily limit, a wait for
 * everything above it, and a freeze. This page asks for one of two PINs before it asks the app to sign. After the alarm
 * PIN the payment's number calls for help and says where the phone is (hidden-alarm.ts). The page and the app show the
 * same after both.
 *
 * What it does not have, and a vault does: when nobody is watching, nothing here freezes by itself.
 */
import type { AccountKey } from "./account-key";
import { openPin, pinTrouble, sealPins, type PinBox } from "./alarm-pin";
import { fromHex, toHex } from "./bytes";
import { ChainProblem, TestnetChain } from "./chain";
import { tokenCalls } from "./contract";
import type { Outcome } from "./engine-types";
import type { PayAnswer, PhoneView, Receipt } from "./forced";
import { alarmNumbers } from "./hidden-alarm";
import { createWallet, latchCodeSigner, latchOn, latchPolicy, type LatchSettings } from "./latch";
import { DEMO_PROGRAM, type LatchStep } from "./latch-demo";
import { alarmCode } from "./latch-helper";
import { LEDGERS_PER_DAY } from "./maintenance";
import { STROOPS_PER_CENT, TESTNET } from "./network";
import { WALLET_PROGRAMS, type SmartWallet } from "./oz-account";
import { encodePanicCode } from "./panic";
import type { Place } from "./place";
import { centsOf } from "./queue-items";
import type { FetchLike } from "./rpc";
import type { KeyValue } from "./store";
import { problem, problemFrom } from "./submit";
import { contractIdFor, feeKeyFromSeed } from "./tx";

export const SAVINGS_KEY = "orbit.savings.v1";
const SPONSOR_KEY = "orbit.savings.sponsor";
const FIRST = 100n * 100n * STROOPS_PER_CENT;
const DAILY = 15n * 100n * STROOPS_PER_CENT;

export interface SavingsState {
  phase: "empty" | "creating" | "ready";
  step: LatchStep | null;
  /** The savings. */
  address: string | null;
  /** The account in the wallet app that opens them. */
  owner: string | null;
  view: PhoneView | null;
  frozen: boolean;
  /** On the page because this is a demo. A real one is written down and kept elsewhere. */
  paper: string | null;
}

export interface SavingsPhone {
  getState(): SavingsState;
  subscribe(listener: (state: SavingsState) => void): () => void;
  /** The first time it needs all of it. Called again without, it goes on where it stopped. */
  create(first?: { app: string; owner: string; pin: string; alarm: string }): Promise<Outcome | null>;
  /** To hand to a helper right after `create`. Later only the alarm PIN opens it, and this is null. */
  alarmSeed(): Uint8Array | null;
  pay(cents: number, pin: string): Promise<PayAnswer>;
  refresh(): Promise<void>;
  reset(): void;
}

export interface SavingsDeps {
  chain: TestnetChain;
  storage: KeyValue;
  random(n: number): Uint8Array;
  now(): number;
  /** The key in one of the wallet apps that this page can ask. */
  keyIn(app: string, owner: string): AccountKey;
  /** Where the phone is, with nothing new on the screen. */
  where?(): Promise<Place | null>;
  /** Only for tests: how slow one guess at a PIN is. */
  pinRounds?: number;
}

interface Saved { app: string; owner: string; fee: string; paper: string; salt: string; alarmCode: string; box: PinBox; made: boolean; receipts: Receipt[] }

const read = (storage: KeyValue): Saved | null => {
  try {
    return JSON.parse(storage.getItem(SAVINGS_KEY) ?? "null") as Saved | null;
  } catch {
    // Unreadable or blocked: new savings are made.
    return null;
  }
};
/** The network, with an account that pays its fees for this page and has no say over the savings. */
export const savingsChain = (storage: KeyValue, fetch: FetchLike): TestnetChain => new TestnetChain({
  net: TESTNET, fetch,
  async feeKey() {
    const saved = read(storage);
    if (!saved) throw new ChainProblem(problem("not-ready", "Make the savings first."));
    return feeKeyFromSeed(fromHex(saved.fee));
  },
  channelsKeys: {
    get: async () => storage.getItem(SPONSOR_KEY),
    set: async (key) => storage.setItem(SPONSOR_KEY, key),
  },
});

export function createSavingsPhone(deps: SavingsDeps): SavingsPhone {
  const { chain, storage } = deps;
  const net = TESTNET;
  const verifiers = { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier };
  const library = WALLET_PROGRAMS[DEMO_PROGRAM]!;
  const token = net.dollar.contract;
  let saved = read(storage);
  const keep = (next: Saved | null) => {
    saved = next;
    try {
      if (next) storage.setItem(SAVINGS_KEY, JSON.stringify(next));
      else storage.removeItem(SAVINGS_KEY);
    } catch { /* Kept until the page is closed. */ }
  };
  /** Never written down: it would show that there was an alarm, or what it takes to see one. */
  let handOver: Uint8Array | null = null;
  const used = new Map<string, number>();
  let busy = false;

  const EMPTY: SavingsState = { phase: "empty", step: null, address: null, owner: null, view: null, frozen: false, paper: null };
  const listeners = new Set<(state: SavingsState) => void>();
  let state: SavingsState = saved ? { ...EMPTY, phase: "creating", owner: saved.owner, paper: encodePanicCode(fromHex(saved.paper)) } : EMPTY;
  const set = (patch: Partial<SavingsState>) => {
    state = { ...state, ...patch };
    for (const tell of listeners) tell(state);
  };
  const guarded = async <T>(work: () => Promise<T>): Promise<T | Extract<Outcome, { status: "problem" }>> => {
    try {
      return await work();
    } catch (e) {
      return e instanceof ChainProblem ? e.problem : problemFrom(e);
    }
  };

  async function cast() {
    const payer = await feeKeyFromSeed(fromHex(saved!.fee));
    const wallet: SmartWallet = { address: contractIdFor(net.passphrase, payer.address, fromHex(saved!.salt)), library, verifiers };
    return { payer, wallet, key: deps.keyIn(saved!.app, saved!.owner), on: latchOn(chain, net.contracts.latch, wallet) };
  }

  async function refresh(): Promise<void> {
    const { wallet, on } = await cast();
    const [held, latest, latch] = await Promise.all([chain.dollars(wallet.address), chain.latestLedger(), on.state()]);
    if (!saved) return;
    const frozen = latch !== null && latch.frozenBy !== null;
    // A freeze threw away whatever was waiting.
    if (frozen && saved.receipts.some((x) => x.kind === "waits")) keep({ ...saved, receipts: saved.receipts.filter((x) => x.kind === "paid") });
    set({
      phase: "ready", step: null, address: wallet.address, frozen,
      view: { balanceCents: centsOf(held), receipts: saved.receipts, latestLedger: latest, secondsPerLedger: net.ledgerSeconds },
    });
  }

  async function make(): Promise<void> {
    const { payer, wallet, key } = await cast();
    set({ phase: "creating", step: "money", address: wallet.address });
    if (!saved!.made) {
      // The network asks the ledger who may sign for an account, so the one in the wallet app has to be there too.
      await Promise.all([payer.address, saved!.owner].map((address) => chain.ensureAccount({ address })));
      if (!await chain.contractExists(wallet.address)) {
        await chain.outfit(payer, [{ key: payer, dollars: FIRST }]);
        set({ step: "wallet" });
        // Two friends, by their Stellar address. Nobody has these keys: the page does not play that part.
        const helpers = await Promise.all([1, 2].map(async () => (await feeKeyFromSeed(deps.random(32))).address));
        const settings: LatchSettings = { token, daily: DAILY, delayLedgers: LEDGERS_PER_DAY, codes: [latchCodeSigner(fromHex(saved!.paper)).publicKey, fromHex(saved!.alarmCode)], helpers };
        await createWallet(chain, payer, fromHex(saved!.salt), DEMO_PROGRAM, { library, verifiers }, key, [latchPolicy(net.contracts.latch, settings)]);
      }
      set({ step: "fill" });
      if (await chain.dollars(wallet.address) === 0n) await chain.sendDollars(payer, wallet.address, FIRST);
      keep({ ...saved!, made: true });
    }
    await refresh();
  }

  async function send(cents: number, alarm: Uint8Array | null): Promise<Omit<Receipt, "id" | "at"> | Extract<Outcome, { status: "problem" }>> {
    const { payer, wallet, key, on } = await cast();
    const amount = BigInt(cents) * STROOPS_PER_CENT;
    // The place is looked up with either PIN. After the everyday one it is thrown away.
    const [held, left, latch, place] = await Promise.all([chain.dollars(wallet.address), on.left(), on.state(), deps.where?.().catch(() => null) ?? null]);
    if (latch?.frozenBy != null) return problem("not-ready", "The savings are frozen. Nothing leaves now.", false);
    if (amount > held) return problem("not-ready", "That is more than the savings hold.", false);
    // All that the alarm PIN changes: where the payment's number comes from. The money goes back to the account that pays the fees, because this robber is only a part in a play.
    const nonce = alarm ? alarmNumbers(alarm, net.passphrase, used, place) : undefined;
    const now = amount <= left;
    const out = now ? await on.pay(key, token, payer.address, amount, undefined, nonce) : await on.announce(key, tokenCalls(token).transfer(wallet.address, payer.address, amount), nonce);
    if (out.status === "problem") return out;
    if (out.status === "refused") return problem("rpc", "The payment could not be sent. Try again.");
    return now ? { cents, kind: "paid", readyAtLedger: null } : { cents, kind: "waits", readyAtLedger: (out.ledger ?? await chain.latestLedger()) + latch!.settings.delayLedgers };
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async create(first) {
      if (!saved) {
        if (!first) return problem("not-ready", "Choose your two PINs first.");
        const trouble = pinTrouble(first.pin, first.alarm);
        if (trouble) return problem("not-ready", trouble, false);
        const [alarm, paper] = [deps.random(32), deps.random(16)];
        // There is no pocket money here, so that part of the box is noise.
        const box = await sealPins(first.pin, first.alarm, { alarm, pocket: deps.random(32) }, deps.random, deps.pinRounds);
        handOver = alarm;
        keep({
          app: first.app, owner: first.owner, fee: toHex(deps.random(32)), paper: toHex(paper), salt: toHex(deps.random(32)), alarmCode: toHex(alarmCode(alarm).publicKey), box, made: false, receipts: [],
        });
        set({ owner: first.owner, paper: encodePanicCode(paper) });
      }
      const failure = await guarded(async () => {
        await make();
        return null;
      });
      if (failure) set({ step: null });
      return failure;
    },
    alarmSeed: () => handOver,
    async pay(cents, pin) {
      if (!saved || !state.view) return problem("not-ready", "Make the savings first.");
      if (busy) return problem("not-ready", "Wait for the payment before this one.");
      busy = true;
      try {
        const opened = await openPin(saved.box, pin);
        if (!opened) return { status: "wrong-pin" };
        const answer = await guarded(() => send(cents, opened.alarm));
        if ("status" in answer) return answer;
        const receipt: Receipt = { id: toHex(deps.random(8)), at: deps.now(), ...answer };
        keep({ ...saved, receipts: [receipt, ...saved.receipts] });
        // The payment is made. A phone that cannot read its balance must not say that it is not.
        await refresh().catch(() => set({ view: { ...state.view!, receipts: saved!.receipts } }));
        return { status: "done", receipt };
      } finally {
        busy = false;
      }
    },
    refresh: () => (saved?.made ? refresh().catch(() => {}) : Promise.resolve()),
    reset() {
      handOver = null;
      keep(null);
      set(EMPTY);
    },
  };
}
