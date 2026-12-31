/** The robbery story: one vault, its owner, a thief with the owner's key, and the victim. */
import { sha256 } from "@noble/hashes/sha2.js";
import type { VaultSigner } from "./auth";
import { concat, fromHex, toBase64Url, toHex, utf8 } from "./bytes";
import { ChainProblem, type ChainPort, type Outfit } from "./chain";
import {
  constructorArgs, recoveryChallenge, tokenCalls, vaultCalls,
  type Policy, type Protection, type Queue, type Rule, type VaultConfig, type VaultKey, type Verifiers,
} from "./contract";
import type { CreateOptions, ActionId, Actor, EngineState, Outcome, OwnerKind, RobberyEngine, SetupStep, VaultView } from "./engine-types";
import { panicFreeze } from "./freeze";
import { STROOPS_PER_CENT, type VaultNetwork } from "./network";
import { p256RandomScalar, p256Sign } from "./p256";
import { PANIC_SEED_BYTES, cardKeySeed, encodePanicCode, panicSigner } from "./panic";
import { centsOf as cents, queueItems } from "./queue-items";
import { recordKeys } from "./record-keys";
import { callWithRule, ruleOf } from "./rules";
import type { RecordStore, VaultRecord } from "./store";
import { explorerTx, problem, problemFrom } from "./submit";
import { contractIdFor, feeKeyFromSeed, type FeeKey } from "./tx";
import type { PasskeyProvider } from "./webauthn";
import type { InvokeContract } from "./xdr";

const usd = (dollars: number): bigint => BigInt(Math.round(dollars * 100)) * STROOPS_PER_CENT;

export const DEMO = {
  balance: usd(100),
  instantDailyCap: usd(15),
  transferDelayLedgers: 120,
  recoveryDelayLedgers: 12,
  coffee: usd(10),
  drain: usd(85),
  raisedCap: usd(100),
  smallSpend: usd(5),
} as const;

const STEPS: SetupStep[] = ["make-keys", "fund-fees", "deploy", "verify-config", "add-dollars"];
const MAX_ATTEMPTS = 50;
/** Seconds between refreshes while something is counting down, and otherwise. */
const BUSY_REFRESH_MS = 5_000;
const IDLE_REFRESH_MS = 12_000;
const MAX_BACKOFF_MS = 45_000;

const ACTORS: Record<ActionId, Actor> = {
  "buy-coffee": "thief", "drain-now": "thief", "approve-allowance": "thief", "swap-guardians": "thief",
  "raise-limit": "thief", "queue-drain": "thief", "collect-drain": "thief", "panic-freeze": "victim", "start-recovery": "victim",
  "thief-veto": "thief", "thief-spend-frozen": "thief", "finalize-recovery": "anyone", "new-owner-spend": "victim",
};

/** What leaves the vault when one of these is accepted. */
const PAYS: Partial<Record<ActionId, bigint>> = {
  "buy-coffee": DEMO.coffee, "drain-now": DEMO.drain, "collect-drain": DEMO.drain, "thief-spend-frozen": DEMO.smallSpend, "new-owner-spend": DEMO.smallSpend,
};

export interface EngineDeps {
  net: VaultNetwork;
  store: RecordStore;
  chain: ChainPort;
  passkeys: PasskeyProvider;
  random(n: number): Uint8Array;
  now(): number;
  /** Returns a function that cancels it. */
  schedule(run: () => void, ms: number): () => void;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => toHex(a) === toHex(b);

export function createEngine(deps: EngineDeps): RobberyEngine {
  const { net, store, chain } = deps;
  const listeners = new Set<(state: EngineState) => void>();
  let busy: ActionId | null = null;
  let connection: EngineState["connection"] = "ok";
  let creating: Promise<Outcome> | null = null;
  let activeStep: SetupStep | null = null;
  let failedStep: SetupStep | null = null;
  let generation = 0;
  let cancelTimer: (() => void) | null = null;
  let failures = 0;
  let refreshing: Promise<void> | null = null;

  const ready = (r: VaultRecord | null): r is VaultRecord & { vault: string } =>
    !!r && !!r.vault && STEPS.every((s) => r.done.includes(s));

  function state(): EngineState {
    const r = store.get();
    return {
      phase: !r ? "empty" : ready(r) ? "ready" : "creating",
      kind: r?.kind ?? null,
      setup: r || activeStep || failedStep ? STEPS.map((step) => ({
        step,
        status: r?.done.includes(step) ? "done" : step === activeStep ? "active" : step === failedStep ? "failed" : "waiting",
      })) : [],
      vault: ready(r) ? r.view : null,
      // Never shown for a vault whose setup has not been checked.
      panicCode: r?.vault && r.done.includes("verify-config") ? encodePanicCode(fromHex(r.panicSeed)) : null,
      helperCodes: r?.cards && r.vault && r.done.includes("verify-config") ? {
        recovery: encodePanicCode(fromHex(r.cards.recovery)),
        guardians: r.cards.guardians.map((seed) => encodePanicCode(fromHex(seed))),
      } : null,
      busy,
      attempts: r?.attempts ?? [],
      connection,
    };
  }

  function emit(): void {
    const next = state();
    for (const listener of listeners) listener(next);
  }

  function patch(change: Partial<VaultRecord>): VaultRecord {
    const r = store.get();
    if (!r) throw new ChainProblem(problem("not-ready", "The vault was reset.", false));
    const next = { ...r, ...change };
    store.set(next);
    return next;
  }

  // ---- keys -----------------------------------------------------------------

  const hex = (n: number) => toHex(deps.random(n));
  const scalarHex = () => toHex(p256RandomScalar(deps.random));
  const feeKey = (seed: string): Promise<FeeKey> => feeKeyFromSeed(fromHex(seed));
  const { softKey, soft, savedKey, saved, ownerKey, ownerSigner } = recordKeys(deps.passkeys);

  const verifiers = (): Verifiers => ({ p256: net.contracts.p256Verifier, webauthn: net.contracts.webauthnVerifier });
  const policy = (): Policy => ({
    token: net.dollar.contract,
    instantDailyCap: DEMO.instantDailyCap,
    transferDelayLedgers: DEMO.transferDelayLedgers,
    recoveryDelayLedgers: DEMO.recoveryDelayLedgers,
  });
  const protection = (r: VaultRecord): Protection => ({
    recoveryKey: savedKey(r.recoverySeed),
    guardians: r.guardianSeeds.map(savedKey),
    // The panic card first, then the alarm PIN: see who-froze.ts.
    freezeKeys: [panicSigner(fromHex(r.panicSeed)).publicKey, ...(r.alarmKey ? [fromHex(r.alarmKey)] : [])].map((publicKey) => ({ kind: "p256", publicKey })),
  });

  // ---- creation ---------------------------------------------------------------

  /** More accounts to prepare with the others. Only for this visit: their keys are not in the record. */
  let also: Outfit[] = [];
  /** The two accounts the faucet fills. A passkey prompt that was closed leaves them for the next try. */
  let opened: { feeSeed: string; shopSeed: string } | null = null;

  async function makeKeys(kind: OwnerKind, alarmKey?: string): Promise<VaultRecord> {
    opened ??= { feeSeed: hex(32), shopSeed: hex(32) };
    // They need nothing from the owner, so the faucet works while the passkey prompt is open. The next step
    // asks again, and reports what went wrong here.
    for (const seed of [opened.feeSeed, opened.shopSeed]) void feeKey(seed).then((key) => chain.ensureAccount(key)).catch(() => {});
    let passkey: VaultRecord["passkey"] = null;
    if (kind === "passkey") {
      const made = await deps.passkeys.create("Rob This Vault owner");
      passkey = { credentialId: toBase64Url(made.credentialId), publicKey: toHex(made.publicKey) };
    }
    const card = () => hex(PANIC_SEED_BYTES);
    const cards = { recovery: card(), guardians: [card(), card(), card()] as [string, string, string] };
    const guardianSeed = (i: 0 | 1 | 2) => toHex(cardKeySeed("guardian", fromHex(cards.guardians[i])));
    const record: VaultRecord = {
      version: 3, kind, passkey,
      ownerScalar: kind === "browser-key" ? scalarHex() : null,
      ...opened, thiefSeed: hex(32),
      cards,
      recoverySeed: toHex(cardKeySeed("recovery", fromHex(cards.recovery))),
      guardianSeeds: [guardianSeed(0), guardianSeed(1), guardianSeed(2)],
      panicSeed: hex(PANIC_SEED_BYTES), ...(alarmKey ? { alarmKey } : {}),
      newOwnerScalar: scalarHex(),
      channelsKey: null, done: ["make-keys"], vault: null, deployHash: null, fundHash: null,
      drainId: null, view: null, attempts: [],
    };
    store.set(record);
    opened = null;
    return record;
  }

  /** Every field, compared with what was asked for. Anything else means: do not fund it. */
  function wrongSetup(r: VaultRecord, c: VaultConfig, queue: Queue): string | null {
    const want = protection(r);
    const wantPolicy = policy();
    const keyIs = (a: VaultKey | null | undefined, b: VaultKey) => !!a && a.kind === b.kind && same(a.publicKey, b.publicKey);
    const keysAre = (a: VaultKey[], b: VaultKey[]) => a.length === b.length && a.every((k, i) => keyIs(k, b[i]!));
    const checks: Array<[string, boolean]> = [
      ["owner", keyIs(c.owner, ownerKey(r))],
      ["recovery key", keyIs(c.recoveryKey, want.recoveryKey!)],
      ["guardians", keysAre(c.guardians, want.guardians)],
      ["freeze keys", keysAre(c.freezeKeys, want.freezeKeys)],
      ["passkey verifier", c.verifiers.webauthn === net.contracts.webauthnVerifier],
      ["key verifier", c.verifiers.p256 === net.contracts.p256Verifier],
      ["price feed", c.oracle.oracle === net.oracle.contract && c.oracle.decimals === net.oracle.decimals && c.oracle.asset.other === net.oracle.asset.other],
      ["token", c.policy.token === wantPolicy.token],
      ["instant limit", c.policy.instantDailyCap === wantPolicy.instantDailyCap],
      ["transfer delay", c.policy.transferDelayLedgers === wantPolicy.transferDelayLedgers],
      ["recovery delay", c.policy.recoveryDelayLedgers === wantPolicy.recoveryDelayLedgers],
      ["freeze state", c.freezeKind === "none"],
      ["lockdown", c.lockdownUntilLedger === 0],
      ["delay label", !c.productionDelays],
      ["queue", queue.transfers.length === 0 && queue.changes.length === 0],
    ];
    const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
    return failed.length ? `The vault on the network does not match what was asked for (${failed.join(", ")}). No money was sent to it.` : null;
  }

  async function deployVault(): Promise<void> {
    const r = store.get()!;
    const fee = await feeKey(r.feeSeed);
    const owner = ownerKey(r);
    const salt = sha256(concat(utf8("orbit-vault-v2"), owner.publicKey));
    const vault = contractIdFor(net.passphrase, fee.address, salt);
    patch({ vault });
    if (await chain.contractExists(vault)) return;
    const args = constructorArgs({
      owner, verifiers: verifiers(),
      oracle: { oracle: net.oracle.contract, asset: net.oracle.asset, decimals: net.oracle.decimals },
      policy: policy(), protection: protection(r),
    });
    try {
      patch({ deployHash: await chain.deploy(fee, salt, args) });
    } catch (e) {
      // A deployment whose answer was lost may still have happened.
      if (!await chain.contractExists(vault)) throw e;
    }
  }

  /** The dollars for the vault, and everyone who will be paid. The money stays here until the vault was checked. */
  async function fillShop(others: Outfit[] = []): Promise<void> {
    const r = store.get()!;
    const [shop, thief] = await Promise.all([r.shopSeed, r.thiefSeed].map(feeKey));
    await chain.outfit(shop!, [{ key: shop!, dollars: DEMO.balance }, { key: thief!, dollars: 0n }, ...others]);
  }

  const runners: Record<Exclude<SetupStep, "make-keys">, () => Promise<void>> = {
    "fund-fees": async () => {
      const r = store.get()!;
      await Promise.all([r.feeSeed, r.shopSeed].map(async (seed) => chain.ensureAccount(await feeKey(seed))));
    },
    // Two transactions side by side. They come from different accounts, so their sequence numbers do not clash.
    deploy: async () => {
      const both = await Promise.allSettled([deployVault(), fillShop(also)]);
      for (const one of both) if (one.status === "rejected") throw one.reason;
    },
    "verify-config": async () => {
      const r = store.get()!;
      const vault = r.vault!;
      const [config, queue, pending] = await Promise.all([
        chain.readConfig(vault), chain.readQueue(vault), chain.readPending(vault),
      ]);
      const wrong = wrongSetup(r, config, queue) ?? (pending ? "A recovery is already waiting on this vault. No money was sent to it." : null);
      if (wrong) throw new ChainProblem(problem("unknown", wrong, false));
    },
    "add-dollars": async () => {
      const r = store.get()!;
      const short = DEMO.balance - await chain.dollars(r.vault!);
      if (short > 0n) {
        // The shop lends the money it bought while the vault was made.
        await fillShop();
        patch({ fundHash: await chain.sendDollars(await feeKey(r.shopSeed), r.vault!, short) });
      }
      await refreshView();
    },
  };

  function created(r: VaultRecord): Outcome {
    const hash = r.fundHash ?? r.deployHash;
    return {
      status: "accepted",
      sponsoredBy: "Throwaway fee account",
      proof: hash ? { kind: "ledger", hash, url: explorerTx(net, hash), succeeded: true } : { kind: "simulation", ledger: r.view?.latestLedger ?? 0 },
    };
  }

  async function runCreate(kind: OwnerKind, { alarmKey, also: extra = [] }: CreateOptions = {}): Promise<Outcome> {
    also = extra;
    const mine = generation;
    failedStep = null;
    let step: SetupStep = "make-keys";
    try {
      let r = store.get();
      // Choosing the other kind of key is possible until something exists on the network.
      if (r && r.kind !== kind && !r.vault) {
        store.set(null);
        r = null;
      }
      if (!r) {
        activeStep = step;
        emit();
        r = await makeKeys(kind, alarmKey);
      }
      for (step of STEPS.slice(1) as Array<Exclude<SetupStep, "make-keys">>) {
        if (generation !== mine) return problem("not-ready", "The vault was reset.", false);
        if (store.get()!.done.includes(step)) continue;
        activeStep = step;
        emit();
        await runners[step as Exclude<SetupStep, "make-keys">]();
        if (generation !== mine) return problem("not-ready", "The vault was reset.", false);
        patch({ done: [...store.get()!.done, step] });
      }
      connection = "ok";
      return created(store.get()!);
    } catch (e) {
      failedStep = step;
      const out = e instanceof ChainProblem ? e.problem : problemFrom(e);
      if (out.reason === "offline") connection = "offline";
      return out;
    } finally {
      if (generation === mine) {
        activeStep = null;
        creating = null;
        emit();
        startPolling();
      }
    }
  }

  // ---- reading ------------------------------------------------------------------

  async function refreshView(): Promise<void> {
    const r = store.get();
    if (!r?.vault) return;
    const mine = generation;
    const vault = r.vault;
    const original = ownerKey(r).publicKey;
    const [config, queue, pending, balance, remaining, revoked, latest, thief] = await Promise.all([
      chain.readConfig(vault), chain.readQueue(vault), chain.readPending(vault), chain.dollars(vault),
      chain.readInstantRemaining(vault), chain.readRevoked(vault, original), chain.latestLedger(), feeKey(r.thiefSeed),
    ]);
    if (generation !== mine) return;
    const view: VaultView = {
      address: vault,
      explorerUrl: `${net.explorer}/contract/${vault}`,
      ownerKind: r.kind,
      balanceCents: cents(balance),
      capCents: cents(config.policy.instantDailyCap),
      instantRemainingCents: cents(remaining),
      freeze: config.freezeKind,
      queue: queueItems(queue, { dollar: net.dollar.contract, policyToken: config.policy.token }, thief.address),
      recovery: pending ? { executableAtLedger: pending.executableAtLedger } : null,
      originalOwnerRevoked: revoked,
      productionDelays: config.productionDelays,
      transferDelayLedgers: config.policy.transferDelayLedgers,
      recoveryDelayLedgers: config.policy.recoveryDelayLedgers,
      latestLedger: latest,
      secondsPerLedger: net.ledgerSeconds,
    };
    patch({ view });
  }

  function refresh(): Promise<void> {
    refreshing ??= (async () => {
      const started = deps.now();
      try {
        if (ready(store.get())) {
          await refreshView();
          failures = 0;
          connection = deps.now() - started > 8_000 ? "slow" : "ok";
        }
      } catch {
        failures += 1;
        connection = failures > 1 ? "offline" : "slow";
      } finally {
        refreshing = null;
        emit();
      }
    })();
    return refreshing;
  }

  function startPolling(): void {
    cancelTimer?.();
    cancelTimer = null;
    if (listeners.size === 0 || !ready(store.get())) return;
    const view = store.get()!.view;
    const counting = !!view && (view.queue.length > 0 || view.recovery !== null);
    const base = counting ? BUSY_REFRESH_MS : IDLE_REFRESH_MS;
    const delay = Math.min(base * 2 ** failures, MAX_BACKOFF_MS);
    cancelTimer = deps.schedule(() => {
      void (busy ? Promise.resolve() : refresh()).then(startPolling);
    }, delay);
  }

  // ---- actions ----------------------------------------------------------------

  async function latestDrain(vault: string, thief: string): Promise<number | null> {
    const transfers = (await chain.readQueue(vault)).transfers.filter((t) => t.to === thief);
    return transfers.at(-1)?.id ?? null;
  }

  async function perform(action: ActionId, r: VaultRecord & { vault: string }, input?: { panicCode?: string }): Promise<Outcome> {
    const vault = r.vault;
    const calls = vaultCalls(vault);
    const token = tokenCalls(net.dollar.contract);
    const [shop, thief] = await Promise.all([feeKey(r.shopSeed), feeKey(r.thiefSeed)]);
    // Refusals by software keys are also put on the ledger, sized from an accepted call.
    const small = token.transfer(vault, shop.address, 1n);
    const panic = calls.setFrozen(true);
    const send = (call: InvokeContract, signers: VaultSigner[], pick: ((rules: Rule[]) => Rule) | null) => callWithRule(chain,
      { vault, call, signers, verifiers: verifiers(), twins: call.contract === vault ? [panic, small] : [small, panic] }, pick);
    const ownerRule = (rules: Rule[]) => ruleOf(rules, "Owner");
    // After a recovery the old key still tries, against whatever the owner rule is now.
    const asThief = (call: InvokeContract) => send(call, [ownerSigner(r)], ownerRule);

    switch (action) {
      case "buy-coffee": return asThief(token.transfer(vault, shop.address, DEMO.coffee));
      case "drain-now": return asThief(token.transfer(vault, thief.address, DEMO.drain));
      case "approve-allowance":
        return asThief(token.approve(vault, thief.address, DEMO.balance, await chain.latestLedger() + 17_280));
      case "swap-guardians":
        return asThief(calls.queueChange({ type: "SetGuardians", keys: [scalarHex(), scalarHex(), scalarHex()].map(softKey) }));
      case "raise-limit": return asThief(calls.queueChange({ type: "RaiseDailyCap", cap: DEMO.raisedCap }));
      case "queue-drain": {
        const out = await asThief(calls.queueTransfer(net.dollar.contract, thief.address, DEMO.drain));
        if (out.status === "accepted") {
          // Remembered so that collecting asks for this very transfer, even after it is wiped.
          const mine = await latestDrain(vault, thief.address).catch(() => null);
          if (mine !== null) patch({ drainId: mine });
        }
        return out;
      }
      case "collect-drain": {
        // Anyone may execute a matured transfer: no key is involved.
        const id = store.get()!.drainId ?? await latestDrain(vault, thief.address);
        if (id === null) return problem("not-ready", "Nothing is queued for the thief yet.");
        return send(calls.executeTransfer(id), [], null);
      }
      case "thief-veto": return asThief(calls.vetoRecovery());
      case "thief-spend-frozen": return asThief(token.transfer(vault, thief.address, DEMO.smallSpend));
      case "panic-freeze": return panicFreeze(chain, vault, input?.panicCode, verifiers(), [panic, small]);
      case "start-recovery": {
        const newOwner = softKey(r.newOwnerScalar);
        const proof = p256Sign(recoveryChallenge(vault, newOwner), fromHex(r.newOwnerScalar));
        return send(calls.initiateRecovery({ type: "Guardians", i: 0, j: 1 }, newOwner, proof),
          [saved(r.guardianSeeds[0]), saved(r.guardianSeeds[1])], (rules) => ruleOf(rules, "Guardians", [0, 1]));
      }
      case "finalize-recovery": return send(calls.finalizeRecovery(), [], null);
      case "new-owner-spend": {
        const config = await chain.readConfig(vault);
        if (!same(config.owner.publicKey, softKey(r.newOwnerScalar).publicKey)) {
          return problem("not-ready", "The new phone does not own the vault yet. Finish the recovery first.");
        }
        return send(token.transfer(vault, shop.address, DEMO.smallSpend), [soft(r.newOwnerScalar)], ownerRule);
      }
    }
  }

  async function attempt(action: ActionId, input?: { panicCode?: string }): Promise<Outcome> {
    const r = store.get();
    if (!ready(r)) return problem("not-ready", "Create the vault first.");
    if (busy) return problem("not-ready", "Wait for the current action to finish.");
    const mine = generation;
    busy = action;
    emit();
    let outcome: Outcome;
    try {
      outcome = await perform(action, r, input);
    } catch (e) {
      outcome = e instanceof ChainProblem ? e.problem : problemFrom(e);
    }
    if (generation !== mine) return outcome;
    const at = deps.now();
    const { attempts, view } = store.get()!;
    const paid = outcome.status === "accepted" ? cents(PAYS[action] ?? 0n) : 0;
    // The answer is known now, and so is what it took. Reading the vault again takes seconds more and must not hide it.
    patch({
      attempts: [...attempts, { id: `${at}-${hex(4)}`, action, actor: ACTORS[action], at, outcome }].slice(-MAX_ATTEMPTS),
      ...(view && paid ? { view: { ...view, balanceCents: view.balanceCents - paid, instantRemainingCents: view.instantRemainingCents - (action === "collect-drain" ? 0 : paid) } } : {}),
    });
    emit();
    if (outcome.status === "problem" && outcome.reason === "offline") connection = "offline";
    // A mistyped code sent nothing, so there is nothing new to read.
    else if (!(outcome.status === "problem" && outcome.reason === "wrong-code")) {
      // A refresh already under way may have read the vault from before this action.
      await refreshing;
      await refresh();
    }
    if (generation === mine) {
      busy = null;
      emit();
      startPolling();
    }
    return outcome;
  }

  return {
    getState: state,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1 && ready(store.get())) void refresh().then(startPolling);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          cancelTimer?.();
          cancelTimer = null;
        }
      };
    },
    passkeysAvailable: () => deps.passkeys.available().catch(() => false),
    create(kind, options) {
      const r = store.get();
      if (ready(r)) return Promise.resolve(created(r));
      creating ??= runCreate(kind, options);
      return creating;
    },
    attempt,
    refresh,
    async reset() {
      generation += 1;
      cancelTimer?.();
      cancelTimer = null;
      creating = null;
      activeStep = null;
      failedStep = null;
      busy = null;
      connection = "ok";
      failures = 0;
      store.set(null);
      emit();
    },
  };
}
