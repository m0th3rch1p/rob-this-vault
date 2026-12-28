/** Stellar transaction envelopes for the few operations the vault needs. */
import { ed25519PublicKey, ed25519Sign } from "./ed25519";
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, decodeStrKey, encodeStrKey, utf8 } from "./bytes";
import { networkId } from "./auth";
import { XdrWriter, writeAddress, writeInvoke, writeScVal, type InvokeContract, type ScVal } from "./xdr";

/** A plain Stellar account that pays fees. It has no authority over any vault. */
export interface FeeKey {
  address: string;
  seed: Uint8Array;
}

export async function feeKeyFromSeed(seed: Uint8Array): Promise<FeeKey> {
  return { seed, address: encodeStrKey("account", await ed25519PublicKey(seed)) };
}

export function hostInvoke(call: InvokeContract): Uint8Array {
  return writeInvoke(new XdrWriter().u32(0), call).bytes();
}

export function hostUploadWasm(wasm: Uint8Array): Uint8Array {
  return new XdrWriter().u32(2).varOpaque(wasm).bytes();
}

export function hostCreateContract(input: { deployer: string; salt: Uint8Array; wasmHash: Uint8Array; args: ScVal[] }): Uint8Array {
  const w = new XdrWriter().u32(3).u32(0);
  writeAddress(w, input.deployer).opaque(input.salt).u32(0).opaque(input.wasmHash).u32(input.args.length);
  for (const a of input.args) writeScVal(w, a);
  return w.bytes();
}

/** The address a deployment from `deployer` with `salt` will get. */
export function contractIdFor(passphrase: string, deployer: string, salt: Uint8Array): string {
  const w = new XdrWriter().u32(8).opaque(networkId(passphrase)).u32(0);
  writeAddress(w, deployer).opaque(salt);
  return encodeStrKey("contract", sha256(w.bytes()));
}

export function writeAsset(w: XdrWriter, asset: { code: string; issuer: string } | null): XdrWriter {
  if (!asset) return w.u32(0);
  const code = new Uint8Array(4);
  code.set(utf8(asset.code));
  return w.u32(1).opaque(code).u32(0).opaque(decodeStrKey(asset.issuer).payload);
}

export function assetContractId(passphrase: string, asset: { code: string; issuer: string }): string {
  const w = new XdrWriter().u32(8).opaque(networkId(passphrase)).u32(1);
  writeAsset(w, asset);
  return encodeStrKey("contract", sha256(w.bytes()));
}

/** The operations that can share a transaction. */
export type PlainOperation =
  | { type: "create"; address: string; xlm: bigint }
  | { type: "trust"; asset: { code: string; issuer: string } }
  /** `to` receives what the source account pays for. */
  | { type: "buyWithXlm"; asset: { code: string; issuer: string }; amount: bigint; maxXlm: bigint; to: string };

export type Operation =
  | { type: "invoke"; host: Uint8Array; auth: Uint8Array[] }
  /** All of them happen or none does. `by` is the account an operation acts for, where that is not the one paying. */
  | { type: "batch"; steps: Array<{ op: PlainOperation; by?: FeeKey }> }
  | { type: "restore" }
  | { type: "extend"; ledgers: number }
  /** Moves the whole XLM balance into another account and removes this one. */
  | { type: "merge"; into: string };

const writeAccount = (w: XdrWriter, address: string): XdrWriter => w.u32(0).opaque(decodeStrKey(address).payload);

function writePlainOperation(w: XdrWriter, op: PlainOperation, by?: string): void {
  if (by) writeAccount(w.u32(1), by);
  else w.u32(0);
  switch (op.type) {
    case "create":
      writeAccount(w.u32(0), op.address).u64(op.xlm);
      return;
    case "trust":
      writeAsset(w.u32(6), op.asset).u64(0x7fffffffffffffffn);
      return;
    case "buyWithXlm":
      writeAsset(w.u32(2), null).u64(op.maxXlm);
      writeAsset(writeAccount(w, op.to), op.asset).u64(op.amount).u32(0);
      return;
  }
}

function writeOperations(w: XdrWriter, op: Operation): void {
  if (op.type === "batch") {
    w.u32(op.steps.length);
    for (const step of op.steps) writePlainOperation(w, step.op, step.by?.address);
    return;
  }
  w.u32(1).u32(0); // one operation, by the transaction's own account
  switch (op.type) {
    case "invoke":
      w.u32(24).raw(op.host).u32(op.auth.length);
      for (const a of op.auth) w.raw(a);
      return;
    case "restore":
      w.u32(26).u32(0);
      return;
    case "extend":
      w.u32(25).u32(0).u32(op.ledgers);
      return;
    case "merge":
      w.u32(8).u32(0).opaque(decodeStrKey(op.into).payload);
      return;
  }
}

export interface TxInput {
  source: string;
  sequence: bigint;
  fee: number;
  operation: Operation;
  /** SorobanTransactionData from simulation. */
  sorobanData?: Uint8Array;
  /** Unix seconds after which the network must not apply it. */
  validUntil: number;
}

function writeTransaction(t: TxInput): Uint8Array {
  const w = new XdrWriter();
  w.u32(0).opaque(decodeStrKey(t.source).payload).u32(t.fee).u64(t.sequence);
  w.u32(1).u64(0n).u64(BigInt(t.validUntil)); // time bounds
  w.u32(0); // no memo
  writeOperations(w, t.operation);
  if (t.sorobanData) w.u32(1).raw(t.sorobanData);
  else w.u32(0);
  return w.bytes();
}

/** Envelope without a signature, enough for simulation. */
export function unsignedEnvelope(t: TxInput): Uint8Array {
  return new XdrWriter().u32(2).raw(writeTransaction(t)).u32(0).bytes();
}

export async function signedEnvelope(passphrase: string, t: TxInput, key: FeeKey): Promise<{ envelope: Uint8Array; hash: Uint8Array }> {
  const body = writeTransaction(t);
  const hash = sha256(concat(networkId(passphrase), Uint8Array.of(0, 0, 0, 2), body));
  // Everyone the transaction acts for signs it, once.
  const others = t.operation.type === "batch" ? t.operation.steps.flatMap((s) => (s.by && s.by.address !== key.address ? [s.by] : [])) : [];
  const signers = [...new Map([key, ...others].map((k) => [k.address, k])).values()];
  const w = new XdrWriter().u32(2).raw(body).u32(signers.length);
  for (const k of signers) w.opaque(decodeStrKey(k.address).payload.slice(28)).varOpaque(await ed25519Sign(hash, k.seed));
  return { envelope: w.bytes(), hash };
}

/**
 * The same transaction wrapped in a fee bump from the same account. A fee bump's fee is 64-bit,
 * so it can carry a resource fee the inner transaction's 32-bit field cannot (protocol 23 on).
 */
export async function feeBumpEnvelope(passphrase: string, t: TxInput, fee: bigint, key: FeeKey): Promise<{ envelope: Uint8Array; hash: Uint8Array }> {
  const inner = await signedEnvelope(passphrase, t, key);
  const source = decodeStrKey(key.address).payload;
  const body = new XdrWriter().u32(0).opaque(source).u64(fee).raw(inner.envelope).u32(0).bytes();
  const hash = sha256(concat(networkId(passphrase), Uint8Array.of(0, 0, 0, 5), body));
  const signature = await ed25519Sign(hash, key.seed);
  const envelope = new XdrWriter().u32(5).raw(body).u32(1).opaque(source.slice(28)).varOpaque(signature).bytes();
  return { envelope, hash };
}
