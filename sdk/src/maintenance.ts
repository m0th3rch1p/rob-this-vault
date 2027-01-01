/** Chores for whoever publishes the contracts: paying rent and reading how long it lasts. */
import { fromBase64, toBase64, toHex } from "./bytes";
import type { VaultNetwork } from "./network";
import type { Rpc } from "./rpc";
import { waitForTransaction } from "./sponsor";
import { feeBumpEnvelope, signedEnvelope, unsignedEnvelope, type FeeKey } from "./tx";
import { XdrWriter } from "./xdr";

export const LEDGERS_PER_DAY = 17_280;

/** The ledger an entry is paid until, or null where it does not exist. */
export async function liveUntil(rpc: Rpc, key: Uint8Array): Promise<{ until: number; latest: number } | null> {
  const r = await rpc.call<{ entries?: Array<{ liveUntilLedgerSeq?: number }>; latestLedger: number }>(
    "getLedgerEntries", { keys: [toBase64(key)] });
  const entry = r.entries?.[0];
  return entry ? { until: entry.liveUntilLedgerSeq ?? 0, latest: r.latestLedger } : null;
}

/**
 * Extend entries to `days` from now, all in one transaction. Returns what it cost in stroops, or null where the price
 * is above `maxStroops` and nothing was sent.
 */
export async function extendEntry(
  rpc: Rpc, net: VaultNetwork, payer: FeeKey, ledgerKeys: Uint8Array[], days: number, maxStroops: number,
): Promise<number | null> {
  const account = await rpc.account(payer.address);
  if (!account) throw new Error("the paying account does not exist");
  // Footprint: read these entries, write nothing.
  const footprint = ledgerKeys.reduce((w, key) => w.raw(key), new XdrWriter().u32(0).u32(ledgerKeys.length)).u32(0).u32(0).u32(0).u32(0).u64(0n).bytes();
  const base = {
    source: payer.address, sequence: account.sequence + 1n, validUntil: Math.floor(Date.now() / 1000) + 180,
    operation: { type: "extend" as const, ledgers: days * LEDGERS_PER_DAY },
  };
  const sim = await rpc.simulate(unsignedEnvelope({ ...base, fee: 100, sorobanData: footprint }));
  if (sim.error || !sim.transactionData) throw new Error(`cannot price the extension: ${sim.error ?? "no data"}`);
  const price = Number(sim.minResourceFee ?? 0);
  if (price === 0) return 0;
  if (price > maxStroops) return null;
  const fee = price + 1_000_000;
  const sorobanData = fromBase64(sim.transactionData);
  const signed = fee <= 0xffffffff
    ? await signedEnvelope(net.passphrase, { ...base, fee, sorobanData }, payer)
    : await feeBumpEnvelope(net.passphrase, { ...base, fee: 100_000, sorobanData }, BigInt(fee) + 100_000n, payer);
  const sent = await rpc.send(signed.envelope);
  if (sent.status !== "PENDING" || await waitForTransaction(rpc, toHex(signed.hash), { attempts: 40, delayMs: 1_500 }) !== "SUCCESS") {
    throw new Error(`the extension did not go through (${sent.status})`);
  }
  return price;
}
