/** What a watcher should hear about, from two looks at one vault. Pure. */
import type { VaultInstance } from "../../sdk/src/instance";
import { STROOPS_PER_CENT } from "../../sdk/src/network";

export type AlertKind = "transfer-queued" | "change-queued" | "recovery-started" | "frozen" | "forced" | "hidden-alarm" | "collected" | "unfrozen" | "recovered";

/** What a push message says, besides the vault's address. */
export interface Alert { kind: AlertKind; amount: number | null; /** Ledgers until it can happen. */ left?: number; /** Which waiting payment. */ item?: number }

export interface VaultState {
  /** The ledger this was read at: an older answer never overwrites a newer one. */
  ledger: number;
  /** The ledger at which the vault last changed. Whatever its owner signs changes it. */
  touched?: number;
  owner: string;
  freeze: VaultInstance["freeze"];
  /** Hex public key of the alarm PIN, or null. */
  alarmKey: string | null;
  /** Hex. A signature made in one epoch of a vault is void in the next. */
  epoch: string;
  /** The freeze is known to come from the alarm PIN. */
  forced: boolean;
  /** `cents` is null for a token that is not the test dollar. */
  transfers: Array<{ id: number; cents: number | null; executableAt: number }>;
  changes: number[];
  /** Ledger at which a waiting recovery can finish. */
  recovery: number | null;
  /** null where it was not asked for. */
  balanceCents: number | null;
}

export function stateOf(vault: VaultInstance, ledger: number, balance: bigint | null, dollar: string): VaultState {
  const cents = (stroops: bigint) => Number(stroops / STROOPS_PER_CENT);
  return {
    ledger,
    owner: vault.owner,
    freeze: vault.freeze,
    alarmKey: vault.alarmKey,
    epoch: vault.epoch,
    forced: false,
    transfers: vault.queue.transfers.map((t) => ({
      id: t.id, cents: t.token === dollar && vault.policyToken === dollar ? cents(t.amount) : null, executableAt: t.executableAtLedger,
    })),
    changes: vault.queue.changes.map((c) => c.id),
    recovery: vault.pending?.executableAtLedger ?? null,
    balanceCents: balance === null ? null : cents(balance),
  };
}

/** Whether two states differ in anything but when they were read. */
export const changed = (a: VaultState, b: VaultState): boolean => JSON.stringify({ ...a, ledger: 0, touched: 0 }) !== JSON.stringify({ ...b, ledger: 0, touched: 0 });

export const queuedTransfers = (state: VaultState): Alert[] =>
  state.transfers.map((t) => ({ kind: "transfer-queued", amount: t.cents, left: t.executableAt - state.ledger, item: t.id }));

/**
 * A queued payment counts as collected when it left the queue after its delay, nothing wiped it, and
 * the balance fell by at least as much. A cancelled or expired one moves no money.
 */
function collected(before: VaultState, after: VaultState): Alert[] {
  if (after.freeze !== "none" || after.owner !== before.owner) return [];
  const still = new Set(after.transfers.map((t) => t.id));
  const known = before.balanceCents !== null && after.balanceCents !== null;
  let fell = known ? before.balanceCents! - after.balanceCents! : 0;
  const alerts: Alert[] = [];
  for (const item of before.transfers) {
    if (still.has(item.id) || after.ledger < item.executableAt) continue;
    // Another token's balance is not read, so it cannot be told from a cancellation: say nothing.
    if (item.cents === null) continue;
    if (known) {
      if (fell < item.cents) continue;
      fell -= item.cents;
    }
    alerts.push({ kind: "collected", amount: item.cents });
  }
  return alerts;
}

export function alertsBetween(before: VaultState, after: VaultState): Alert[] {
  const alerts: Alert[] = [];
  const transfers = new Set(before.transfers.map((t) => t.id));
  alerts.push(...queuedTransfers({ ...after, transfers: after.transfers.filter((t) => !transfers.has(t.id)) }));
  for (const id of after.changes) if (!before.changes.includes(id)) alerts.push({ kind: "change-queued", amount: null });

  const recoveryStarted = after.recovery !== null && after.recovery !== before.recovery;
  if (recoveryStarted) alerts.push({ kind: "recovery-started", amount: null, left: after.recovery! - after.ledger });
  if (after.forced && !before.forced) {
    // Said instead of the plain news, or after it when the network was slow to tell who froze it.
    alerts.push({ kind: "forced", amount: null });
  } else if (after.freeze !== "none" && after.freeze !== before.freeze) {
    // A recovery freezes the vault by itself: that is one piece of news, not two.
    if (!(after.freeze === "recovery" && recoveryStarted)) {
      alerts.push({ kind: "frozen", amount: null });
    }
  }
  if (after.owner !== before.owner) alerts.push({ kind: "recovered", amount: null });
  else if (before.freeze !== "none" && after.freeze === "none") alerts.push({ kind: "unfrozen", amount: null });
  alerts.push(...collected(before, after));
  return alerts;
}
