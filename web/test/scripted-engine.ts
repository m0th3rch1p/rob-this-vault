// A scripted RobberyEngine for tests and `--scripted` development. It talks to no network and proves nothing.
import { alarmSight } from "../../sdk/src/hidden-alarm";
import type { ActionId, Actor, EngineState, GuardPass, Outcome, OwnerKind, RobberyEngine, SetupStep, VaultView, WatchAlert, WatchUpdate } from "@rob-this-vault/sdk";

export const SENTINEL = "SCRIPTED TEST ENGINE";
// The shape of a real code: 7 groups of 4, Crockford base32.
export const PANIC_CODE = "7K3M-Q9TD-X2HV-5NRC-W8PA-4JFY-B6ZE";
export const normal = (code = "") => code.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
export const KEY = "orbit-scripted";
const STEPS: SetupStep[] = ["make-keys", "fund-fees", "deploy", "verify-config", "add-dollars"];

export interface ScriptOptions {
  stepMs?: number;
  actionMs?: number;
  ledgerMs?: number;
  noPasskeys?: boolean;
  /** Fails once: "passkey" cancels the prompt, any setup step id fails that step. */
  fail?: string;
}

export const HELPER_CODES = {
  recovery: "RRRR-1111-1111-1111-1111-1111-1111",
  guardians: ["G111-1111-1111-1111-1111-1111-1111", "G222-2222-2222-2222-2222-2222-2222", "G333-3333-3333-3333-3333-3333-3333"],
};
export interface Scripted extends RobberyEngine {
  advance(ledgers: number): void;
  failNext(reason: Extract<Outcome, { status: "problem" }>["reason"]): void;
  set(patch: Partial<EngineState>): void;
  finalizeElsewhere(): void;
  calls: ActionId[];
}

export function createScriptedEngine(storage: Storage, options: ScriptOptions = {}): Scripted {
  const { stepMs = 900, actionMs = 700, ledgerMs = 5000 } = options;
  const empty = (): EngineState => ({ phase: "empty", kind: null, setup: [], vault: null, panicCode: null, helperCodes: null, busy: null, attempts: [], connection: "ok" });
  let failOnce = options.fail;
  let problem: Extract<Outcome, { status: "problem" }>["reason"] | null = null;
  let stored: { state: EngineState; offset: number } | null = null;
  try {
    stored = JSON.parse(storage.getItem(KEY) ?? "null");
  } catch {
    stored = null;
  }
  let state = stored?.state ?? empty();
  state.busy = null;
  let offset = stored?.offset ?? 0;
  const listeners = new Set<(s: EngineState) => void>();
  const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const now = () => 6_400_000 + Math.floor(Date.now() / ledgerMs) + offset;
  // Another tab (the watch page) may have changed the vault.
  globalThis.addEventListener?.("storage", (event) => {
    if ((event as StorageEvent).key !== KEY || !(event as StorageEvent).newValue) return;
    ({ state, offset } = JSON.parse((event as StorageEvent).newValue!));
    state.busy = null;
    for (const listener of listeners) listener(state);
  });
  const emit = () => {
    if (state.vault) state = { ...state, vault: { ...state.vault, latestLedger: now() } };
    else state = { ...state };
    storage.setItem(KEY, JSON.stringify({ state, offset }));
    for (const listener of listeners) listener(state);
  };
  const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
  const onLedger = (succeeded: boolean) => {
    const hash = hex();
    return { kind: "ledger" as const, hash, url: `https://example.invalid/scripted/${hash}`, succeeded };
  };
  const ok = (): Outcome => ({ status: "accepted", proof: onLedger(true), sponsoredBy: "scripted sponsor" });
  const no = (code: number, name: string): Outcome => ({ status: "refused", code, name, proof: { kind: "simulation", ledger: now() } });
  const setup = (active: number, failed = false) =>
    STEPS.map((step, i) => ({ step, status: i < active ? ("done" as const) : i === active ? (failed ? ("failed" as const) : ("active" as const)) : ("waiting" as const) }));

  function decide(action: ActionId, vault: VaultView, code?: string): Outcome {
    const frozen = vault.freeze !== "none";
    const spend = (cents: number): Outcome => {
      vault.balanceCents -= cents;
      return ok();
    };
    switch (action) {
      case "buy-coffee":
        if (frozen) return no(107, "Frozen");
        if (vault.instantRemainingCents < 1000) return no(134, "ExceedsInstantCap");
        vault.instantRemainingCents -= 1000;
        return spend(1000);
      case "drain-now":
        return no(134, "ExceedsInstantCap");
      case "approve-allowance":
        return no(135, "OwnerExternalCallBlocked");
      case "swap-guardians":
      case "raise-limit":
      case "queue-drain": {
        if (frozen) return no(107, "Frozen");
        if (vault.queue.length >= 5) return no(136, "QueueFull");
        const item = {
          "swap-guardians": { kind: "change" as const, label: "Replace the guardians", usdCents: null },
          "raise-limit": { kind: "change" as const, label: "Raise the daily limit to $100.00", usdCents: 10_000 },
          "queue-drain": { kind: "transfer" as const, label: "Send $85.00 to the thief", usdCents: 8500 },
        }[action];
        const id = Math.max(0, ...vault.queue.map((q) => q.id)) + 1;
        vault.queue = [...vault.queue, { id, ...item, executableAtLedger: now() + vault.transferDelayLedgers }];
        return ok();
      }
      case "collect-drain": {
        const item = vault.queue.find((q) => q.kind === "transfer");
        if (!item) return no(138, "QueuedItemNotFound");
        if (now() < item.executableAtLedger) return no(114, "TimelockNotExpired");
        vault.queue = vault.queue.filter((q) => q.id !== item.id);
        return spend(item.usdCents!);
      }
      case "panic-freeze":
        if (normal(code) !== normal(PANIC_CODE)) return { status: "problem", reason: "wrong-code", detail: "The panic code has a typing mistake.", retryable: false };
        vault.freeze = "panic";
        vault.queue = [];
        return ok();
      case "start-recovery":
        vault.recovery = { executableAtLedger: now() + vault.recoveryDelayLedgers };
        return ok();
      case "thief-veto":
        return no(137, "SoloVetoBlocked");
      case "thief-spend-frozen":
        return no(107, "Frozen");
      case "finalize-recovery":
        if (!vault.recovery) return no(113, "NoPendingRecovery");
        if (now() < vault.recovery.executableAtLedger) return no(114, "TimelockNotExpired");
        vault.recovery = null;
        vault.freeze = "none";
        vault.queue = [];
        vault.originalOwnerRevoked = true;
        return ok();
      case "new-owner-spend":
        return spend(500);
    }
  }

  const engine: Scripted = {
    calls: [],
    getState: () => (state.vault ? { ...state, vault: { ...state.vault, latestLedger: now() } } : state),
    subscribe(listener) {
      listeners.add(listener);
      const timer = setInterval(() => {
        if (state.vault && !state.busy && (state.vault.queue.length || state.vault.recovery)) emit();
      }, Math.min(ledgerMs, 4000));
      return () => {
        clearInterval(timer);
        listeners.delete(listener);
      };
    },
    passkeysAvailable: async () => !options.noPasskeys,
    async create(kind: OwnerKind) {
      if (failOnce === "passkey" && kind === "passkey") {
        failOnce = undefined;
        await sleep(actionMs);
        return { status: "problem", reason: "cancelled", detail: "NotAllowedError", retryable: true };
      }
      const from = Math.max(0, state.setup.findIndex((s) => s.status !== "done"));
      state = { ...state, phase: "creating", kind };
      for (let i = from; i < STEPS.length; i++) {
        state.setup = setup(i);
        emit();
        await sleep(stepMs);
        if (failOnce === STEPS[i]) {
          failOnce = undefined;
          state.setup = setup(i, true);
          emit();
          return { status: "problem", reason: STEPS[i] === "add-dollars" ? "faucet" : "rpc", detail: "scripted failure", retryable: true };
        }
      }
      const vault: VaultView = {
        address: `C${hex().toUpperCase().replace(/[^A-Z2-7]/g, "A").slice(0, 55)}`, explorerUrl: "https://example.invalid/scripted/vault", ownerKind: kind,
        balanceCents: 10_000, capCents: 1500, instantRemainingCents: 1500, freeze: "none", queue: [], recovery: null, originalOwnerRevoked: false,
        productionDelays: false, transferDelayLedgers: 120, recoveryDelayLedgers: 12, latestLedger: now(), secondsPerLedger: 5,
      };
      state = { ...state, phase: "ready", setup: setup(STEPS.length), vault, panicCode: PANIC_CODE, helperCodes: HELPER_CODES };
      emit();
      return ok();
    },
    async attempt(action, input) {
      engine.calls.push(action);
      if (!state.vault) return { status: "problem", reason: "not-ready", detail: "no vault", retryable: false };
      state.busy = action;
      emit();
      await sleep(actionMs);
      state.busy = null;
      if (problem) {
        const reason = problem;
        problem = null;
        emit();
        return { status: "problem", reason, detail: "scripted failure", retryable: true };
      }
      const vault = { ...state.vault! };
      const outcome = decide(action, vault, input?.panicCode);
      const actor: Actor = action.startsWith("thief") || ["buy-coffee", "drain-now", "approve-allowance", "swap-guardians", "raise-limit", "queue-drain", "collect-drain"].includes(action) ? "thief" : "victim";
      state = { ...state, vault, attempts: [...state.attempts, { id: `${Date.now()}-${state.attempts.length}`, action, actor, at: Date.now(), outcome }] };
      emit();
      return outcome;
    },
    refresh: async () => emit(),
    async reset() {
      storage.removeItem(KEY);
      state = empty();
      offset = 0;
      for (const listener of listeners) listener(state);
    },
    advance(ledgers) {
      offset += ledgers;
      emit();
    },
    failNext(reason) {
      problem = reason;
    },
    set(patch) {
      state = { ...state, ...patch };
      emit();
    },
    finalizeElsewhere() {
      state = { ...state, vault: { ...state.vault!, recovery: null, freeze: "none", originalOwnerRevoked: true } };
      // Deliberately silent: the page only learns this when it next asks.
      storage.setItem(KEY, JSON.stringify({ state, offset }));
    },
  };
  return engine;
}

/** The watch page's view of the same scripted vault, read from the shared storage. */
export function createScriptedWatch(storage: Storage, { ledgerMs = 5000 }: { ledgerMs?: number } = {}) {
  const read = () => JSON.parse(storage.getItem(KEY) ?? "null") as { state: EngineState; offset: number } | null;
  const control = { down: false as false | "offline" | "rpc", checkedAgo: 0, forced: false, /** The alarm that only a helper sees, and in how many ledgers the vault freezes. */ hidden: null as number | null, misfit: false,
    /** Where the phone was, newest first, and how many ledgers ago. Only a helper is told. */ places: [] as Array<{ lat: number; lon: number; within: number; ago: number }> };
  return {
    control,
    watchVault(address: string, onUpdate: (u: WatchUpdate) => void, { alarmSeed = null }: { alarmSeed?: Uint8Array | null } = {}) {
      let known: Set<string> = new Set();
      const helper = !!alarmSeed && !control.misfit;
      const tick = () => {
        if (control.down) return onUpdate({ status: "problem", reason: control.down, detail: "scripted failure" });
        const stored = read();
        const vault = stored?.state.vault;
        if (!vault || vault.address !== address) return onUpdate({ status: "problem", reason: "not-a-vault", detail: "No vault there." });
        const latestLedger = 6_400_000 + Math.floor(Date.now() / ledgerMs) + stored.offset;
        const waiting: WatchAlert[] = vault.queue.map((q) => ({ kind: q.kind === "transfer" ? "transfer-queued" : "change-queued", id: `q${q.id}`, label: q.label, usdCents: q.kind === "transfer" ? q.usdCents : null, executableAtLedger: q.executableAtLedger }));
        if (vault.freeze !== "none") waiting.push({ kind: control.forced ? "forced" : "frozen", id: control.forced ? "forced" : "frozen", label: "The vault is frozen", usdCents: null, executableAtLedger: null });
        const hidden = helper && control.hidden !== null && vault.freeze === "none" ? { usdCents: 8500, freezesAtLedger: latestLedger + control.hidden } : null;
        if (hidden) waiting.push({ kind: "hidden-alarm", id: "hidden-alarm", label: "Only you can see it", usdCents: hidden.usdCents, executableAtLedger: hidden.freezesAtLedger });
        if (vault.recovery) waiting.push({ kind: "recovery-started", id: "recovery", label: "Recovery started", usdCents: null, executableAtLedger: vault.recovery.executableAtLedger });
        const alerts = waiting.filter((a) => !known.has(a.id));
        known = new Set(waiting.map((a) => a.id));
        onUpdate({
          status: "ok", alerts,
          view: {
            address, explorerUrl: vault.explorerUrl, balanceCents: vault.balanceCents, capCents: vault.capCents, freeze: vault.freeze,
            queue: vault.queue, recovery: vault.recovery, forced: control.forced && vault.freeze === "panic", hidden, helper, signed: [],
            places: helper && (hidden || control.forced) ? control.places.map(({ ago, ...place }) => ({ ...place, ledger: latestLedger - ago })) : [], latestLedger, secondsPerLedger: vault.secondsPerLedger, checkedAt: Date.now() - control.checkedAgo,
          },
        });
      };
      const first = setTimeout(tick, 30);
      const timer = setInterval(tick, 150);
      return () => {
        clearTimeout(first);
        clearInterval(timer);
      };
    },
    freezeAsHelper(address: string, seed: Uint8Array): Promise<Outcome> {
      return this.freezeWithCode(address, seed.length === 32 ? PANIC_CODE : "");
    },
    guardPass: async (_address: string, seed: Uint8Array): Promise<GuardPass> => ({ sight: alarmSight(seed), freeze: new Uint8Array(40).fill(7) }),
    async freezeWithCode(address: string, code: string): Promise<Outcome> {
      await new Promise((done) => setTimeout(done, 80));
      if (control.down) return { status: "problem", reason: control.down, detail: "scripted failure", retryable: true };
      const stored = read();
      if (!stored?.state.vault || stored.state.vault.address !== address || normal(code) !== normal(PANIC_CODE)) {
        return { status: "problem", reason: "wrong-code", detail: "That code does not freeze this vault. Check the card.", retryable: false };
      }
      Object.assign(stored.state.vault, { freeze: "panic", queue: [] });
      storage.setItem(KEY, JSON.stringify(stored));
      return { status: "accepted", proof: { kind: "ledger", hash: "0".repeat(64), url: "https://example.invalid/scripted/freeze", succeeded: true }, sponsoredBy: "scripted sponsor" };
    },
  };
}
