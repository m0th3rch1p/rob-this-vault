/**
 * The small part of Stellar XDR that we need (Protocol 30). It writes what the vault uses. It reads everything that can stand
 * in an authorization, whoever made it, because an alarm that cannot be read is an alarm that nobody hears.
 *
 * Hand written so that the page needs no Stellar SDK, which alone is larger than the whole page. Vectors from the Rust tests
 * pin the encoding, and sdk/compare holds it against Stellar's SDK, with random values of every kind that the SDK knows.
 */
import { compareBytes, concat, decodeStrKey, encodeStrKey, utf8 } from "./bytes";

export class XdrWriter {
  private parts: Uint8Array[] = [];
  u32(v: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v >>> 0);
    this.parts.push(b);
    return this;
  }
  i32(v: number): this {
    return this.u32(v >>> 0);
  }
  u64(v: bigint): this {
    const n = BigInt.asUintN(64, v);
    return this.u32(Number(n >> 32n)).u32(Number(n & 0xffffffffn));
  }
  raw(b: Uint8Array): this {
    this.parts.push(b);
    return this;
  }
  /** Fixed-length opaque with padding. */
  opaque(b: Uint8Array): this {
    this.parts.push(b);
    const pad = (4 - (b.length % 4)) % 4;
    if (pad) this.parts.push(new Uint8Array(pad));
    return this;
  }
  varOpaque(b: Uint8Array): this {
    return this.u32(b.length).opaque(b);
  }
  str(s: string): this {
    return this.varOpaque(utf8(s));
  }
  bytes(): Uint8Array {
    return concat(...this.parts);
  }
}

export class XdrReader {
  private at = 0;
  constructor(private readonly data: Uint8Array) {}
  u32(): number {
    const b = this.take(4);
    return new DataView(b.buffer, b.byteOffset, 4).getUint32(0);
  }
  i32(): number {
    return this.u32() | 0;
  }
  u64(): bigint {
    return (BigInt(this.u32()) << 32n) | BigInt(this.u32());
  }
  i64(): bigint {
    return BigInt.asIntN(64, this.u64());
  }
  take(n: number): Uint8Array {
    if (n < 0 || this.at + n > this.data.length) throw new Error("XDR ended early");
    const out = this.data.slice(this.at, this.at + n);
    this.at += n;
    return out;
  }
  opaque(n: number): Uint8Array {
    const out = this.take(n);
    this.take((4 - (n % 4)) % 4);
    return out;
  }
  varOpaque(): Uint8Array {
    return this.opaque(this.u32());
  }
  /** Symbols and names are ASCII. */
  str(): string {
    let out = "";
    for (const b of this.varOpaque()) out += String.fromCharCode(b);
    return out;
  }
  position(): number {
    return this.at;
  }
  slice(from: number): Uint8Array {
    return this.data.slice(from, this.at);
  }
  done(): boolean {
    return this.at === this.data.length;
  }
}

export type ScVal =
  | { t: "bool"; v: boolean }
  | { t: "void" }
  | { t: "u32"; v: number }
  | { t: "i32"; v: number }
  | { t: "u64"; v: bigint }
  | { t: "i64"; v: bigint }
  | { t: "u128"; v: bigint }
  | { t: "i128"; v: bigint }
  | { t: "bytes"; v: Uint8Array }
  | { t: "string"; v: string }
  | { t: "symbol"; v: string }
  | { t: "vec"; v: ScVal[] }
  | { t: "map"; v: Array<[ScVal, ScVal]> }
  | { t: "address"; v: string }
  | { t: "nonceKey"; v: bigint }
  | { t: "instanceKey" }
  | { t: "error"; type: number; code: number }
  /** Read past, and not kept: `type` is its number in SCValType. */
  | { t: "other"; type: number };

export const sc = {
  bool: (v: boolean): ScVal => ({ t: "bool", v }),
  void: (): ScVal => ({ t: "void" }),
  u32: (v: number): ScVal => ({ t: "u32", v }),
  i128: (v: bigint): ScVal => ({ t: "i128", v }),
  bytes: (v: Uint8Array): ScVal => ({ t: "bytes", v }),
  symbol: (v: string): ScVal => ({ t: "symbol", v }),
  vec: (v: ScVal[]): ScVal => ({ t: "vec", v }),
  address: (v: string): ScVal => ({ t: "address", v }),
  /** A `#[contracttype]` struct: symbol keys in lexical order. */
  struct: (fields: Record<string, ScVal>): ScVal => ({
    t: "map",
    v: Object.keys(fields).sort().map((k) => [{ t: "symbol", v: k }, fields[k]!]),
  }),
};

const TYPE = {
  bool: 0, void: 1, u32: 3, i32: 4, u64: 5, i64: 6, u128: 9, i128: 10, bytes: 13, string: 14,
  symbol: 15, vec: 16, map: 17, address: 18, instanceKey: 20, nonceKey: 21,
} as const;

export function writeAddress(w: XdrWriter, address: string): XdrWriter {
  const { kind, payload } = decodeStrKey(address);
  if (kind === "account") return w.u32(0).u32(0).opaque(payload);
  if (kind === "contract") return w.u32(1).opaque(payload);
  throw new Error("not an account or contract address");
}

/** null: an address that is neither an account nor a contract, such as one with a number in it (M…), which exchanges give out. */
function readAnyAddress(r: XdrReader): string | null {
  const type = r.u32();
  switch (type) {
    case 0:
      r.u32();
      return encodeStrKey("account", r.opaque(32));
    case 1: return encodeStrKey("contract", r.opaque(32));
    // An account and a contract with a number, a claimable balance, a liquidity pool.
    case 2:
    case 5: r.take(40); return null;
    case 3: r.take(36); return null;
    case 4: r.take(32); return null;
    default: throw new Error(`unsupported address type ${type}`);
  }
}

export function readAddress(r: XdrReader): string {
  const address = readAnyAddress(r);
  if (address === null) throw new Error("not an account or contract address");
  return address;
}

export function writeScVal(w: XdrWriter, val: ScVal): XdrWriter {
  if (val.t === "other" || val.t === "error") throw new Error("cannot encode this value");
  w.u32(TYPE[val.t]);
  switch (val.t) {
    case "bool": return w.u32(val.v ? 1 : 0);
    case "void":
    case "instanceKey": return w;
    case "u32": return w.u32(val.v);
    case "i32": return w.i32(val.v);
    case "u64":
    case "i64":
    case "nonceKey": return w.u64(val.v);
    case "u128":
    case "i128": return w.u64(val.v >> 64n).u64(val.v);
    case "bytes": return w.varOpaque(val.v);
    case "string":
    case "symbol": return w.str(val.v);
    case "vec":
      w.u32(1).u32(val.v.length);
      for (const item of val.v) writeScVal(w, item);
      return w;
    case "map":
      w.u32(1).u32(val.v.length);
      for (const [k, v] of val.v) writeScVal(writeScVal(w, k), v);
      return w;
    case "address": return writeAddress(w, val.v);
  }
}

export function readScVal(r: XdrReader): ScVal {
  const type = r.u32();
  switch (type) {
    case 0: return { t: "bool", v: r.u32() === 1 };
    case 1: return { t: "void" };
    // ScError: every arm is one 32-bit code; arm 0 is a contract's own error.
    case 2: return { t: "error", type: r.u32(), code: r.u32() };
    case 3: return { t: "u32", v: r.u32() };
    case 4: return { t: "i32", v: r.i32() };
    case 5: return { t: "u64", v: r.u64() };
    case 6: return { t: "i64", v: r.i64() };
    case 7:
    case 8: return { t: "u64", v: r.u64() };
    case 9: return { t: "u128", v: (r.u64() << 64n) | r.u64() };
    case 10: return { t: "i128", v: BigInt.asIntN(128, (r.u64() << 64n) | r.u64()) };
    // 256 bits, with and without a sign.
    case 11:
    case 12: r.take(32); return { t: "other", type };
    case 13: return { t: "bytes", v: r.varOpaque() };
    case 14: return { t: "string", v: r.str() };
    case 15: return { t: "symbol", v: r.str() };
    case 16: {
      if (r.u32() !== 1) return { t: "vec", v: [] };
      const n = r.u32();
      const v: ScVal[] = [];
      for (let i = 0; i < n; i++) v.push(readScVal(r));
      return { t: "vec", v };
    }
    case 17: {
      if (r.u32() !== 1) return { t: "map", v: [] };
      const n = r.u32();
      const v: Array<[ScVal, ScVal]> = [];
      for (let i = 0; i < n; i++) v.push([readScVal(r), readScVal(r)]);
      return { t: "map", v };
    }
    case 18: {
      const v = readAnyAddress(r);
      return v === null ? { t: "other", type } : { t: "address", v };
    }
    case 19: {
      // ScContractInstance: executable then optional storage map.
      skipExecutable(r);
      if (r.u32() === 1) {
        const n = r.u32();
        for (let i = 0; i < n; i++) {
          readScVal(r);
          readScVal(r);
        }
      }
      return { t: "other", type };
    }
    case 20: return { t: "instanceKey" };
    case 21: return { t: "nonceKey", v: r.i64() };
    case 22: r.varOpaque(); return { t: "other", type };
    default: throw new Error(`unsupported value type ${type}`);
  }
}

/** What a contract runs: a program, the network's own token, or whatever another contract names. */
function skipExecutable(r: XdrReader): void {
  const type = r.u32();
  if (type === 0) r.opaque(32);
  else if (type === 2) {
    readAnyAddress(r);
    r.varOpaque();
  } else if (type !== 1) throw new Error("unsupported executable");
}

/** The first error in the diagnostic events that `wanted` accepts. */
function diagnosticError(events: Uint8Array[], wanted: (type: number, code: number) => boolean): number | null {
  const find = (v: ScVal): number | null => {
    if (v.t === "error") return wanted(v.type, v.code) ? v.code : null;
    const items = v.t === "vec" ? v.v : v.t === "map" ? v.v.flat() : [];
    for (const item of items) {
      const found = find(item);
      if (found !== null) return found;
    }
    return null;
  };
  for (const bytes of events) {
    try {
      const r = new XdrReader(bytes);
      r.u32(); // in successful contract call
      r.u32(); // extension
      if (r.u32() === 1) r.opaque(32);
      r.u32(); // event type
      r.u32(); // body version
      const topics = r.u32();
      const values: ScVal[] = [];
      for (let i = 0; i < topics; i++) values.push(readScVal(r));
      values.push(readScVal(r));
      const found = find({ t: "vec", v: values });
      if (found !== null) return found;
    } catch {
      // An event shape we do not read says nothing either way.
    }
  }
  return null;
}

/** A contract's own error code, where the events name one. */
export const diagnosticContractError = (events: Uint8Array[]): number | null => diagnosticError(events, (type) => type === 0);

/**
 * Whether a signature check inside the host failed (ScErrorType Crypto, InvalidInput). That is
 * how a P-256 signature over anything but the vault's current digest ends: no contract code.
 */
export const diagnosticSignatureFailure = (events: Uint8Array[]): boolean =>
  diagnosticError(events, (type, code) => type === 5 && code === 2) !== null;

export function encodeScVal(v: ScVal): Uint8Array {
  return writeScVal(new XdrWriter(), v).bytes();
}

export function decodeScVal(b: Uint8Array): ScVal {
  return readScVal(new XdrReader(b));
}

/** Host ordering for the value shapes used as map keys here (signer vectors). */
export function compareScVal(a: ScVal, b: ScVal): number {
  if (a.t === "vec" && b.t === "vec") {
    for (let i = 0; i < Math.min(a.v.length, b.v.length); i++) {
      const c = compareScVal(a.v[i]!, b.v[i]!);
      if (c !== 0) return c;
    }
    return a.v.length - b.v.length;
  }
  if (a.t === "bytes" && b.t === "bytes") return compareBytes(a.v, b.v);
  if (a.t === "symbol" && b.t === "symbol") return compareBytes(utf8(a.v), utf8(b.v));
  if (a.t === "address" && b.t === "address") {
    return compareBytes(encodeScVal(a), encodeScVal(b));
  }
  return compareBytes(encodeScVal(a), encodeScVal(b));
}

export type Native = null | boolean | number | bigint | string | Uint8Array | Native[] | { [k: string]: Native };

/** Plain JS view of a returned value. Maps with symbol keys become objects. */
export function toNative(v: ScVal): Native {
  switch (v.t) {
    case "void": return null;
    case "bool":
    case "u32":
    case "i32":
    case "u64":
    case "i64":
    case "u128":
    case "i128":
    case "bytes":
    case "string":
    case "symbol":
    case "address":
    case "nonceKey": return v.v;
    case "vec": return v.v.map(toNative);
    case "map": {
      const out: { [k: string]: Native } = {};
      for (const [k, val] of v.v) out[String(toNative(k))] = toNative(val);
      return out;
    }
    default: return null;
  }
}

// ---- invocations and authorization entries ---------------------------------

export interface InvokeContract {
  contract: string;
  fn: string;
  args: ScVal[];
}

export function writeInvoke(w: XdrWriter, i: InvokeContract): XdrWriter {
  writeAddress(w, i.contract).str(i.fn).u32(i.args.length);
  for (const a of i.args) writeScVal(w, a);
  return w;
}

export function readInvoke(r: XdrReader): InvokeContract {
  const contract = readAddress(r);
  const fn = r.str();
  const n = r.u32();
  const args: ScVal[] = [];
  for (let i = 0; i < n; i++) args.push(readScVal(r));
  return { contract, fn, args };
}

/** Skip one SorobanAuthorizedInvocation; the caller keeps the raw bytes. */
function skipInvocation(r: XdrReader): void {
  const type = r.u32();
  if (type === 0) {
    readInvoke(r);
  } else if (type === 1 || type === 2) {
    // CreateContractArgs(V2): preimage, executable, (constructor args).
    const pre = r.u32();
    if (pre === 0) {
      readAnyAddress(r);
      r.opaque(32);
    } else {
      readAsset(r);
    }
    skipExecutable(r);
    if (type === 2) {
      const n = r.u32();
      for (let i = 0; i < n; i++) readScVal(r);
    }
  } else {
    throw new Error("unsupported authorized function");
  }
  const subs = r.u32();
  for (let i = 0; i < subs; i++) skipInvocation(r);
}

function readAsset(r: XdrReader): void {
  const t = r.u32();
  if (t === 0) return;
  r.opaque(t === 1 ? 4 : 12);
  r.u32();
  r.opaque(32);
}

/** The signatures of those who sign for somebody else, and of those who sign for them. */
function skipDelegates(r: XdrReader): void {
  for (let left = r.u32(); left > 0; left--) {
    readAnyAddress(r);
    readScVal(r);
    skipDelegates(r);
  }
}

export interface AddressCredentials {
  /** 2: what gets signed names the address too. 3: that, and somebody else may sign for it. Both came with Protocol 27. */
  version: 1 | 2 | 3;
  address: string;
  nonce: bigint;
  signatureExpirationLedger: number;
  signature: ScVal;
  /** With version 3: the raw list of those who sign for this address, carried unchanged. */
  delegates?: Uint8Array;
}

export interface AuthEntry {
  /** null = the transaction source account authorizes. */
  credentials: AddressCredentials | null;
  /** Raw SorobanAuthorizedInvocation bytes, carried unchanged. */
  invocation: Uint8Array;
}

export function decodeAuthEntry(b: Uint8Array): AuthEntry {
  const r = new XdrReader(b);
  const type = r.u32();
  let credentials: AddressCredentials | null = null;
  if (type === 1 || type === 2 || type === 3) {
    const address = readAddress(r);
    const nonce = r.i64();
    const signatureExpirationLedger = r.u32();
    credentials = { version: type, address, nonce, signatureExpirationLedger, signature: readScVal(r) };
    if (type === 3) {
      const start = r.position();
      skipDelegates(r);
      credentials.delegates = r.slice(start);
    }
  } else if (type !== 0) {
    throw new Error("unsupported credential type");
  }
  const from = r.position();
  skipInvocation(r);
  return { credentials, invocation: r.slice(from) };
}

export function encodeAuthEntry(e: AuthEntry): Uint8Array {
  const w = new XdrWriter();
  const c = e.credentials;
  if (!c) w.u32(0);
  else {
    w.u32(c.version);
    writeAddress(w, c.address).u64(c.nonce).u32(c.signatureExpirationLedger);
    writeScVal(w, c.signature);
    if (c.version === 3) w.raw(c.delegates ?? new Uint8Array(4));
  }
  return w.raw(e.invocation).bytes();
}

/** An authorized invocation with no sub-invocations. */
export function encodeInvocation(i: InvokeContract): Uint8Array {
  return writeInvoke(new XdrWriter().u32(0), i).u32(0).bytes();
}

export interface InvocationNode {
  call: InvokeContract;
  subs?: InvocationNode[];
}

/** A call with the calls it makes on the signer's behalf, all covered by one signature. */
export function encodeInvocationTree(node: InvocationNode): Uint8Array {
  const w = writeInvoke(new XdrWriter().u32(0), node.call).u32(node.subs?.length ?? 0);
  for (const sub of node.subs ?? []) w.raw(encodeInvocationTree(sub));
  return w.bytes();
}

/** The function and sub-invocation count of an authorized invocation. */
export function decodeInvocation(b: Uint8Array): { call: InvokeContract; subInvocations: number } | null {
  const r = new XdrReader(b);
  if (r.u32() !== 0) return null;
  const call = readInvoke(r);
  return { call, subInvocations: r.u32() };
}
