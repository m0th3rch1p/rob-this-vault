/**
 * The raw ledger entries behind a vault, for a reader that watches many vaults at once. The queue,
 * the freeze state and a pending recovery all live in the contract's instance, so one
 * `getLedgerEntries` call answers for many vaults without simulating anything.
 */
import { toHex } from "./bytes";
import { FREEZE_KINDS, decodeKey, decodePending, decodeQueue, type FreezeKind, type PendingRecovery, type Queue } from "./contract";
import { XdrReader, XdrWriter, readAddress, readScVal, toNative, writeAddress, writeScVal, type Native, type ScVal } from "./xdr";

const CONTRACT_DATA = 6;
const PERSISTENT = 1;
const INSTANCE_VALUE = 19;

function dataKey(contract: string, key: ScVal): Uint8Array {
  const w = new XdrWriter().u32(CONTRACT_DATA);
  writeAddress(w, contract);
  writeScVal(w, key);
  return w.u32(PERSISTENT).bytes();
}

export const instanceLedgerKey = (contract: string): Uint8Array => dataKey(contract, { t: "instanceKey" });

/** Where a Stellar asset contract keeps what another contract holds. */
export const balanceLedgerKey = (token: string, holder: string): Uint8Array =>
  dataKey(token, { t: "vec", v: [{ t: "symbol", v: "Balance" }, { t: "address", v: holder }] });

/** Reads up to the value of a CONTRACT_DATA entry. */
function atValue(xdr: Uint8Array): XdrReader {
  const r = new XdrReader(xdr);
  if (r.u32() !== CONTRACT_DATA) throw new Error("not a contract data entry");
  r.u32(); // extension
  readAddress(r);
  readScVal(r);
  r.u32(); // durability
  return r;
}

export interface VaultInstance {
  /** Hex hash of the code the vault runs. */
  wasmHash: string;
  /** Hex public key of the owner. */
  owner: string;
  policyToken: string;
  freeze: FreezeKind;
  /** Hex public key of the alarm PIN, where the vault has one. See who-froze.ts. */
  alarmKey: string | null;
  /** Hex. Every signature covers it, and it changes when the vault leaves a freeze: older signatures are void then. */
  epoch: string;
  queue: Queue;
  pending: PendingRecovery | null;
}

export function decodeVaultInstance(xdr: Uint8Array): VaultInstance {
  const r = atValue(xdr);
  if (r.u32() !== INSTANCE_VALUE || r.u32() !== 0) throw new Error("not a contract instance");
  const wasmHash = toHex(r.opaque(32));
  const storage = new Map<string, ScVal>();
  if (r.u32() === 1) {
    const n = r.u32();
    for (let i = 0; i < n; i++) {
      const key = readScVal(r);
      const value = readScVal(r);
      // The vault's own keys are unit variants: a vector holding one symbol.
      if (key.t === "vec" && key.v.length === 1 && key.v[0]!.t === "symbol") storage.set(key.v[0]!.v, value);
    }
  }
  const field = (name: string, of: string): Native => {
    const value = storage.get(name);
    const native = value ? toNative(value) : null;
    const found = native && typeof native === "object" ? (native as { [k: string]: Native })[of] : undefined;
    if (found === undefined) throw new Error(`the vault has no ${name}`);
    return found;
  };
  const policyToken = field("Policy", "token");
  if (typeof policyToken !== "string") throw new Error("unexpected value from the vault");
  const frozen = storage.get("Freeze");
  if (frozen && frozen.t !== "u32") throw new Error("unknown freeze state");
  const freeze = FREEZE_KINDS[frozen ? frozen.v : 0];
  if (!freeze) throw new Error("unknown freeze state");
  const queue = storage.get("Queue");
  const pending = storage.get("Pending");
  const epoch = storage.get("AuthEpoch");
  if (epoch?.t !== "bytes") throw new Error("the vault has no AuthEpoch");
  const freezeKeys = storage.get("FreezeKeys");
  const alarm = freezeKeys && (toNative(freezeKeys) as Array<{ key: Native }>)[1];
  return {
    wasmHash,
    owner: toHex(decodeKey(field("Owner", "key")).publicKey),
    policyToken,
    freeze,
    alarmKey: alarm ? toHex(decodeKey(alarm.key).publicKey) : null,
    epoch: toHex(epoch.v),
    queue: queue ? decodeQueue(queue) : { transfers: [], changes: [] },
    pending: pending ? decodePending(pending) : null,
  };
}

/** The amount in a Stellar asset contract's balance entry, in stroops. */
export function decodeBalanceEntry(xdr: Uint8Array): bigint {
  const value = toNative(readScVal(atValue(xdr))) as { amount?: unknown } | null;
  if (typeof value?.amount !== "bigint") throw new Error("not a balance");
  return value.amount;
}
