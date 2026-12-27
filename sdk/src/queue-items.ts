/** The queue in words. */
import type { Queue } from "./contract";
import type { QueueItem } from "./engine-types";
import { STROOPS_PER_CENT } from "./network";

export const centsOf = (stroops: bigint): number => Number(stroops / STROOPS_PER_CENT);
export const dollarsText = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

export function queueItems(queue: Queue, thief?: string): QueueItem[] {
  const transfers: QueueItem[] = queue.transfers.map((t) => ({
    id: t.id, kind: "transfer", usdCents: centsOf(t.amount), executableAtLedger: t.executableAtLedger,
    label: `Send ${dollarsText(centsOf(t.amount))} to ${t.to === thief ? "the thief" : `${t.to.slice(0, 4)}...${t.to.slice(-4)}`}`,
  }));
  const changes: QueueItem[] = queue.changes.map((c) => {
    const amount = c.change.type === "RaiseDailyCap" ? centsOf(BigInt(c.change.fields[0] as bigint)) : null;
    const names: Record<string, string> = {
      SetRecoveryKey: "Replace the recovery key", SetGuardians: "Replace the guardians", AddFreezeKey: "Add a freeze key",
      RemoveFreezeKey: "Remove a freeze key", RaiseDailyCap: `Raise the daily limit to ${dollarsText(amount ?? 0)}`,
      AddSession: "Add an automatic payment key", SetOracle: "Change the price feed",
    };
    return { id: c.id, kind: "change", label: names[c.change.type] ?? c.change.type, usdCents: amount, executableAtLedger: c.executableAtLedger };
  });
  return [...transfers, ...changes].sort((a, b) => a.id - b.id);
}
