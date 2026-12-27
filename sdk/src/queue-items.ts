/** The queue in words. */
import type { Queue } from "./contract";
import type { QueueItem } from "./engine-types";
import { STROOPS_PER_CENT } from "./network";

export const centsOf = (stroops: bigint): number => Number(stroops / STROOPS_PER_CENT);
export const dollarsText = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

const short = (address: string): string => `${address.slice(0, 4)}...${address.slice(-4)}`;

/**
 * `dollar` is the dollar token's contract and `policyToken` the vault's own. Only a transfer of
 * both is shown as money: another token has unknown decimals and no dollar value.
 */
export function queueItems(queue: Queue, tokens: { dollar: string; policyToken: string | null }, thief?: string): QueueItem[] {
  const transfers: QueueItem[] = queue.transfers.map((t) => {
    const dollars = t.token === tokens.dollar && t.token === tokens.policyToken;
    const what = dollars ? dollarsText(centsOf(t.amount)) : `${t.amount} units of another token (${short(t.token)})`;
    return {
      id: t.id, kind: "transfer", usdCents: dollars ? centsOf(t.amount) : null, executableAtLedger: t.executableAtLedger,
      label: `Send ${what} to ${t.to === thief ? "the thief" : short(t.to)}`,
    };
  });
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
