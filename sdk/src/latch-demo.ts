/**
 * A wallet of another make, before and after the latch, for the web page. It runs the exact program of real wallets on
 * mainnet, by its hash, with one key and $100 of test money. Everything is real on testnet; the keys are throwaway.
 */
import { softwareSigner } from "./auth";
import { fromHex, toHex } from "./bytes";
import { ChainProblem, TestnetChain, randomBytes } from "./chain";
import { tokenCalls } from "./contract";
import type { Outcome } from "./engine-types";
import { createWallet, latchCodeSigner, latchOn } from "./latch";
import { LEDGERS_PER_DAY } from "./maintenance";
import { TESTNET } from "./network";
import { WALLET_PROGRAMS, type SmartWallet } from "./oz-account";
import { p256RandomScalar } from "./p256";
import { encodePanicCode } from "./panic";
import { centsOf } from "./queue-items";
import type { FetchLike } from "./rpc";
import type { KeyValue } from "./store";
import { problem, problemFrom } from "./submit";
import { contractIdFor, feeKeyFromSeed } from "./tx";

export const LATCH_DEMO_KEY = "orbit.latch-demo.v1";
export const DEMO_PROGRAM = "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
const dollars = (n: number) => BigInt(n) * 10_000_000n;

export type LatchAction = "take-some" | "attach" | "take-rest" | "take-off" | "add-key" | "lunch" | "freeze";
export type LatchStep = "money" | "wallet" | "fill";
export interface LatchView {
  address: string;
  balanceCents: number;
  /** What the key in the phone could send at once now. */
  atOnceCents: number;
  latched: boolean;
  frozen: boolean;
}
export interface LatchDemoState {
  phase: "empty" | "creating" | "ready";
  step: LatchStep | null;
  view: LatchView | null;
  attempts: Array<{ id: number; action: LatchAction; outcome: Outcome }>;
  /** The paper code. It is on the page because this is a demo: a real one is written down and kept elsewhere. */
  code: string | null;
}
export interface LatchDemo {
  getState(): LatchDemoState;
  subscribe(listener: (state: LatchDemoState) => void): () => void;
  /** Safe to call again: it goes on where it stopped. */
  create(): Promise<Outcome | null>;
  attempt(action: LatchAction): Promise<Outcome>;
  reset(): void;
}

/** What is kept in the browser. All of it is throwaway. */
interface Saved { fee: string; owner: string; paper: string; salt: string; made: boolean; channelsKey: string | null; attempts: LatchDemoState["attempts"] }

export function createLatchDemo(options: { storage: KeyValue; fetch?: FetchLike }): LatchDemo {
  const { storage } = options;
  const net = TESTNET;
  let saved: Saved | null = null;
  try {
    saved = JSON.parse(storage.getItem(LATCH_DEMO_KEY) ?? "null") as Saved | null;
  } catch { /* Unreadable or blocked: a new wallet is made. */ }
  const keep = (next: Saved | null) => {
    saved = next;
    try {
      if (next) storage.setItem(LATCH_DEMO_KEY, JSON.stringify(next));
      else storage.removeItem(LATCH_DEMO_KEY);
    } catch { /* Kept until the page is closed. */ }
  };
  const chain = new TestnetChain({
    net, fetch: options.fetch ?? ((url, init) => fetch(url, init)),
    feeKey: async () => {
      if (!saved) throw new ChainProblem(problem("not-ready", "Make the wallet first."));
      return feeKeyFromSeed(fromHex(saved.fee));
    },
    channelsKeys: { get: async () => saved?.channelsKey ?? null, set: async (channelsKey) => { if (saved) keep({ ...saved, channelsKey }); } },
  });
  const verifiers = { p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier };
  const library = WALLET_PROGRAMS[DEMO_PROGRAM]!;

  const listeners = new Set<(state: LatchDemoState) => void>();
  let state: LatchDemoState = {
    phase: saved ? "creating" : "empty", step: null, view: null, attempts: saved?.attempts ?? [], code: saved ? encodePanicCode(fromHex(saved.paper)) : null,
  };
  const set = (patch: Partial<LatchDemoState>) => {
    state = { ...state, ...patch };
    for (const tell of listeners) tell(state);
  };

  /** Everything that follows from what is kept. */
  async function cast() {
    const s = saved!;
    const payer = await feeKeyFromSeed(fromHex(s.fee));
    const wallet: SmartWallet = { address: contractIdFor(net.passphrase, payer.address, fromHex(s.salt)), library, verifiers };
    const owner = softwareSigner(fromHex(s.owner));
    return { payer, wallet, owner, code: latchCodeSigner(fromHex(s.paper)), on: latchOn(chain, net.contracts.latch, wallet) };
  }
  async function look(): Promise<LatchView> {
    const { wallet, on } = await cast();
    const [held, latch] = await Promise.all([chain.dollars(wallet.address), on.state()]);
    let atOnce = latch ? await on.left() : held;
    if (atOnce > held) atOnce = held;
    return { address: wallet.address, balanceCents: centsOf(held), atOnceCents: centsOf(atOnce), latched: latch !== null, frozen: latch !== null && latch.frozenBy !== null };
  }
  const guarded = async <T>(work: () => Promise<T>): Promise<T | Extract<Outcome, { status: "problem" }>> => {
    try {
      return await work();
    } catch (e) {
      return e instanceof ChainProblem ? e.problem : problemFrom(e);
    }
  };

  async function create(): Promise<Outcome | null> {
    if (!saved) {
      keep({
        fee: toHex(randomBytes(32)), owner: toHex(p256RandomScalar(randomBytes)), paper: toHex(randomBytes(16)), salt: toHex(randomBytes(32)),
        made: false, channelsKey: null, attempts: [],
      });
      set({ attempts: [], code: encodePanicCode(fromHex(saved!.paper)) });
    }
    const failure = await guarded(async () => {
      const { payer, wallet, owner } = await cast();
      set({ phase: "creating", step: "money" });
      if (!saved!.made) {
        await chain.ensureAccount(payer);
        if (!await chain.contractExists(wallet.address)) {
          await chain.outfit(payer, [{ key: payer, dollars: dollars(100) }]);
          set({ step: "wallet" });
          await createWallet(chain, payer, fromHex(saved!.salt), DEMO_PROGRAM, { library, verifiers }, owner);
        }
        set({ step: "fill" });
        if (await chain.dollars(wallet.address) === 0n) await chain.sendDollars(payer, wallet.address, dollars(100));
        keep({ ...saved!, made: true });
      }
      set({ phase: "ready", step: null, view: await look() });
      return null;
    });
    if (failure) set({ step: null });
    return failure;
  }

  async function run(action: LatchAction): Promise<Outcome> {
    const { payer, wallet, owner, code, on } = await cast();
    const token = net.dollar.contract;
    // The money goes back to the account that pays the fees: this thief is only a part in a play.
    const pay = (n: number) => tokenCalls(token).transfer(wallet.address, payer.address, dollars(n));
    // A payment that would pass, so that a refusal can be put on the public ledger too.
    const twins = state.view!.latched && !state.view!.frozen && state.view!.atOnceCents >= 100 ? [pay(1)] : [];
    switch (action) {
      case "take-some": return on.sign(owner, pay(30));
      case "take-rest": return on.sign(owner, pay(Math.floor(state.view!.balanceCents / 100)), twins);
      case "lunch": return on.sign(owner, pay(10), twins);
      case "take-off": return on.sign(owner, on.calls.removePolicy(0, net.contracts.latch), twins);
      case "add-key": return on.sign(owner, on.calls.addSigner(0, softwareSigner(p256RandomScalar(randomBytes))), twins);
      case "freeze": return on.freeze(code);
      case "attach": {
        // Two friends, by their Stellar address. Nobody has these keys: the page does not play that part.
        const helpers = await Promise.all([1, 2].map(async () => (await feeKeyFromSeed(randomBytes(32))).address));
        return on.attach(owner, { token, daily: dollars(15), delayLedgers: LEDGERS_PER_DAY, codes: [code.publicKey], helpers });
      }
    }
  }

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    create,
    attempt: async (action) => {
      if (!state.view) return problem("not-ready", "Make the wallet first.");
      const outcome = await guarded(() => run(action));
      if (outcome.status === "problem") return outcome;
      const view = await guarded(look);
      const attempts = [...state.attempts, { id: state.attempts.length + 1, action, outcome }];
      keep({ ...saved!, attempts });
      set({ attempts, ...("address" in view ? { view } : {}) });
      return outcome;
    },
    reset: () => {
      keep(null);
      set({ phase: "empty", step: null, view: null, attempts: [], code: null });
    },
  };
}
