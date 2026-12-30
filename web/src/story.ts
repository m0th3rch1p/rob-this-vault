// Where the judge is in the story, derived from the vault itself so a reload lands in the same place.
import type { ActionId, Attempt, EngineState, QueueItem } from "@rob-this-vault/sdk";

export interface Memory {
  /** The judge has taken the paper card and handed over the phone. */
  cardTaken: boolean;
  role: "thief" | "victim";
  /** What a freeze wiped, kept so it can be shown struck out. */
  wiped: QueueItem[];
  freezeAnyway: boolean;
}
export const FRESH: Memory = { cardTaken: false, role: "thief", wiped: [], freezeAnyway: false };

export type Scene = "opening" | "creating" | "card" | "thief" | "victim" | "frozen" | "matured" | "lost" | "return" | "ending";

export const START_CENTS = 10_000;
export const DRAIN_CENTS = 8_500;

export const accepted = (attempts: Attempt[], action: ActionId) =>
  attempts.some((a) => a.action === action && a.outcome.status === "accepted");

export function queuedTransfer(state: EngineState): QueueItem | undefined {
  return state.vault?.queue.find((item) => item.kind === "transfer");
}

/** The queued $85 has passed its delay and nothing has stopped it: the thief may collect. */
export function drainMatured(state: EngineState): boolean {
  const vault = state.vault;
  if (!vault || vault.freeze !== "none" || vault.originalOwnerRevoked) return false;
  const queued = queuedTransfer(state);
  return !!queued && queued.executableAtLedger <= vault.latestLedger;
}

/** The money is gone: collected here, or by someone else running the queued payment. */
export function drainTaken(state: EngineState): boolean {
  if (accepted(state.attempts, "collect-drain")) return true;
  return (
    accepted(state.attempts, "queue-drain") && !accepted(state.attempts, "panic-freeze") && !queuedTransfer(state) &&
    !!state.vault && state.vault.balanceCents <= START_CENTS - DRAIN_CENTS
  );
}

export function sceneFor(state: EngineState, memory: Memory): Scene {
  if (state.phase === "empty") return "opening";
  if (state.phase === "creating" || !state.vault) return "creating";
  const vault = state.vault;
  if (vault.originalOwnerRevoked) return "ending";
  if (drainTaken(state)) return "lost";
  if (vault.recovery) return "return";
  if (vault.freeze !== "none") return "frozen";
  if (drainMatured(state)) return memory.freezeAnyway ? "victim" : "matured";
  if (!memory.cardTaken && state.attempts.length === 0) return "card";
  return memory.role;
}

/** The most telling thing not yet tried. */
export function nextForThief(state: EngineState): ActionId | "victim" {
  const tried = (action: ActionId) => state.attempts.some((a) => a.action === action && a.outcome.status !== "problem");
  if (queuedTransfer(state)) return "victim";
  if (!tried("drain-now")) return "drain-now";
  if (!tried("buy-coffee")) return "buy-coffee";
  if (!tried("queue-drain")) return "queue-drain";
  return "victim";
}

export function stolenCents(state: EngineState): number {
  const coffees = state.attempts.filter((a) => a.action === "buy-coffee" && a.outcome.status === "accepted").length;
  return 1_000 * coffees + (drainTaken(state) ? DRAIN_CENTS : 0)
}
