/** The only interface between the web app and the SDK. Frozen: see docs/SPEC.md. */
import type { Outfit } from "./chain";
import type { Place } from "./place";

export type OwnerKind = "passkey" | "browser-key";
export type Actor = "owner" | "thief" | "victim" | "anyone";

export type ActionId =
  | "buy-coffee" | "drain-now" | "approve-allowance" | "swap-guardians" | "raise-limit" | "queue-drain" | "collect-drain"
  | "panic-freeze" | "start-recovery" | "thief-veto" | "thief-spend-frozen" | "finalize-recovery" | "new-owner-spend";

/** `ledger`: a transaction on the public ledger. `simulation`: the network refused before the ledger. */
export type Proof =
  | { kind: "ledger"; hash: string; url: string; succeeded: boolean }
  | { kind: "simulation"; ledger: number };

export type Outcome =
  /** `ledger`: the one it is in, where the network said so. */
  | { status: "accepted"; proof: Proof; sponsoredBy: string; ledger?: number }
  /** The contract said no. This is the product working. */
  | { status: "refused"; code: number; name: string; proof: Proof }
  /** The app or network failed. Never shown as a refusal. */
  | { status: "problem"; reason: "wrong-code" | "cancelled" | "offline" | "rpc" | "faucet" | "timeout" | "not-ready" | "unknown"; detail: string; retryable: boolean };

export interface QueueItem { id: number; kind: "transfer" | "change"; label: string; usdCents: number | null; executableAtLedger: number }

export interface VaultView {
  address: string; explorerUrl: string; ownerKind: OwnerKind;
  balanceCents: number; capCents: number; instantRemainingCents: number;
  freeze: "none" | "recovery" | "panic";
  queue: QueueItem[];
  recovery: { executableAtLedger: number } | null;
  /** True once the thief's key is permanently revoked. */
  originalOwnerRevoked: boolean;
  productionDelays: boolean; transferDelayLedgers: number; recoveryDelayLedgers: number;
  latestLedger: number; secondsPerLedger: number;
}

export type SetupStep = "make-keys" | "fund-fees" | "deploy" | "verify-config" | "add-dollars";
export interface Attempt { id: string; action: ActionId; actor: Actor; at: number; outcome: Outcome }

export interface EngineState {
  phase: "empty" | "creating" | "ready";
  /** The kind of key that this vault is made with, also after the page was closed in the middle. */
  kind: OwnerKind | null;
  setup: Array<{ step: SetupStep; status: "waiting" | "active" | "done" | "failed" }>;
  vault: VaultView | null;
  /** On the victim's paper card: 7 groups of 4 characters, short enough to type. The card also shows the vault address. */
  panicCode: string | null;
  /** For the people who help with a recovery on another phone. Same form as the panic code. */
  helperCodes: { recovery: string; guardians: string[] } | null;
  busy: ActionId | null;
  attempts: Attempt[];
  connection: "ok" | "slow" | "offline";
}

export interface CreateOptions {
  /** Hex public key that the alarm PIN will freeze with. */
  alarmKey?: string;
  /** Accounts to open and fill together with the others. */
  also?: Outfit[];
}

export interface RobberyEngine {
  getState(): EngineState;
  subscribe(listener: (state: EngineState) => void): () => void;
  passkeysAvailable(): Promise<boolean>;
  /** Resumable: a failed step can be retried by calling it again. */
  create(kind: OwnerKind, options?: CreateOptions): Promise<Outcome>;
  /** `collect-drain` runs the queued $85 once its delay has passed: the thief wins that round.
   *  `panic-freeze` needs `panicCode`; spaces, dashes and case are ignored, and a bad one is a `wrong-code` problem. Every action is a real testnet call. */
  attempt(action: ActionId, input?: { panicCode?: string }): Promise<Outcome>;
  refresh(): Promise<void>;
  /** Forgets this browser's vault and keys. */
  reset(): Promise<void>;
}
/** sdk/src/index.ts exports `createRobberyEngine(options?: { storage?: Storage; fetch?: typeof fetch }): RobberyEngine`. */

/** Read-only, needs no key: what a trusted person sees through a watch link. */
export interface WatchView {
  address: string; explorerUrl: string; balanceCents: number; capCents: number;
  freeze: "none" | "recovery" | "panic"; queue: QueueItem[]; recovery: { executableAtLedger: number } | null;
  /** The alarm PIN was used: the owner may be with someone who is forcing them. */
  forced: boolean;
  /** That alarm is still hidden: only this page, which has the alarm key, can see it. The vault is frozen at `freezesAtLedger`. */
  hidden: { usdCents: number | null; freezesAtLedger: number } | null;
  /** Where the phone was each time the alarm PIN was used, newest first; each place only once in a row. Only a helper can read it. Empty where the phone did not know. */
  places: Array<Place & { ledger: number }>;
  /** This page has the vault's alarm key: it sees hidden alarms and can freeze. */
  helper: boolean;
  /** The last things the owner signed, oldest first. Anybody can read these on the ledger, except for `alarm`. Empty for anybody but a helper. */
  signed: Array<{ txHash: string; explorerUrl: string; number: string; usdCents: number | null; alarm: boolean }>;
  latestLedger: number; secondsPerLedger: number; checkedAt: number;
}
export type WatchAlert = { kind: "transfer-queued" | "change-queued" | "frozen" | "forced" | "hidden-alarm" | "recovery-started"; id: string; label: string; usdCents: number | null; executableAtLedger: number | null };
export type WatchUpdate =
  | { status: "ok"; view: WatchView; /** New since the previous update; on the first one, everything already waiting. */ alerts: WatchAlert[] }
  | { status: "problem"; reason: "not-a-vault" | "offline" | "rpc"; detail: string };
/** sdk/src/index.ts exports `watchVault(address: string, onUpdate: (u: WatchUpdate) => void, options?: { fetch?: typeof fetch; intervalMs?: number }): () => void`. */
