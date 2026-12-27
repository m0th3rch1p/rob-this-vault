/** Ledger keys, and the one edit ever made to simulated resource data. */
import { decodeStrKey } from "./bytes";
import { XdrWriter } from "./xdr";

export function instanceLedgerKey(contract: string): Uint8Array {
  // LedgerKey CONTRACT_DATA = 6, contract address, ScVal LedgerKeyContractInstance = 20, persistent = 1.
  return new XdrWriter().u32(6).u32(1).opaque(decodeStrKey(contract).payload).u32(20).u32(1).bytes();
}

export function codeLedgerKey(wasmHash: Uint8Array): Uint8Array {
  return new XdrWriter().u32(7).opaque(wasmHash).bytes();
}

/**
 * Add one key to the read-only footprint of SorobanTransactionData. Only for the plain form
 * (extension 0); anything else is returned unchanged.
 */
export function addReadOnly(sorobanData: Uint8Array, key: Uint8Array): Uint8Array {
  const view = new DataView(sorobanData.buffer, sorobanData.byteOffset, sorobanData.byteLength);
  if (view.getUint32(0) !== 0) return sorobanData;
  const out = new Uint8Array(sorobanData.length + key.length);
  out.set(sorobanData.subarray(0, 8));
  new DataView(out.buffer).setUint32(4, view.getUint32(4) + 1);
  out.set(key, 8);
  out.set(sorobanData.subarray(8), 8 + key.length);
  return out;
}
