/** Many vaults in as few `getLedgerEntries` calls as the key limit allows. */
import { fromBase64, toBase64 } from "../../sdk/src/bytes";
import { balanceLedgerKey, decodeBalanceEntry, decodeVaultInstance, instanceLedgerKey } from "../../sdk/src/instance";
import type { VaultNetwork } from "../../sdk/src/network";
import { Rpc, type FetchLike } from "../../sdk/src/rpc";
import { stateOf, type VaultState } from "./diff";

export const KEYS_PER_CALL = 100;

export interface Wanted {
  vault: string;
  /** The balance is only needed where a queued payment may be collected. */
  balance: boolean;
}

/** `null`: there is no live vault of this app there. Absent from the map: nothing was learned. */
export type Snapshots = Map<string, VaultState | null>;

interface Entry { key: string; xdr: string; liveUntilLedgerSeq?: number; lastModifiedLedgerSeq?: number }

export async function readVaults(net: VaultNetwork, fetchFn: FetchLike, wanted: Wanted[]): Promise<Snapshots> {
  const rpc = new Rpc(net.rpcUrl, fetchFn);
  const out: Snapshots = new Map();
  const calls: Array<Array<{ item: Wanted; instance: string; balance: string | null }>> = [];
  let size = KEYS_PER_CALL;
  for (const item of wanted) {
    const instance = toBase64(instanceLedgerKey(item.vault));
    const balance = item.balance ? toBase64(balanceLedgerKey(net.dollar.contract, item.vault)) : null;
    const cost = balance ? 2 : 1;
    if (size + cost > KEYS_PER_CALL) {
      calls.push([]);
      size = 0;
    }
    calls.at(-1)!.push({ item, instance, balance });
    size += cost;
  }
  for (const call of calls) {
    let found: Map<string, Uint8Array>;
    let touched: Map<string, number>;
    let ledger: number;
    try {
      const answer = await rpc.call<{ entries?: Entry[] | null; latestLedger: number }>(
        "getLedgerEntries", { keys: call.flatMap((c) => (c.balance ? [c.instance, c.balance] : [c.instance])) });
      ledger = answer.latestLedger;
      if (!Number.isInteger(ledger) || (answer.entries != null && !Array.isArray(answer.entries))) continue;
      found = new Map((answer.entries ?? [])
        // An archived entry is still returned; it says nothing about what the vault does now.
        .filter((e) => e.liveUntilLedgerSeq === undefined || e.liveUntilLedgerSeq >= ledger)
        .map((e) => [e.key, fromBase64(e.xdr)]));
      touched = new Map((answer.entries ?? []).map((e) => [e.key, e.lastModifiedLedgerSeq ?? ledger]));
    } catch {
      continue;
    }
    for (const { item, instance, balance } of call) {
      try {
        const raw = found.get(instance);
        if (!raw) {
          out.set(item.vault, null);
          continue;
        }
        const vault = decodeVaultInstance(raw);
        if (vault.wasmHash !== net.contracts.vaultWasmHash) {
          out.set(item.vault, null);
          continue;
        }
        const held = balance === null ? null : found.has(balance) ? decodeBalanceEntry(found.get(balance)!) : 0n;
        // Whatever the owner signs changes this entry: the limit's log or the queue.
        out.set(item.vault, { ...stateOf(vault, ledger, held, net.dollar.contract), touched: touched.get(instance)! });
      } catch {
        // One unreadable entry costs that vault one look, not the others.
      }
    }
  }
  return out;
}
