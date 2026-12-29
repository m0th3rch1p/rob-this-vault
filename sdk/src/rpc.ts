/** Soroban JSON-RPC over an injected `fetch`. Only public chain data goes through here. */
import { decodeStrKey, fromBase64, toBase64, toHex } from "./bytes";
import { writeAsset } from "./tx";
import { XdrReader, XdrWriter, diagnosticContractError, readScVal, writeAddress, writeScVal, type ScVal } from "./xdr";

export type FetchLike = (url: string, init?: {
  method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal;
}) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** The network could not be asked. Nothing is known about what happened. */
export class Unreachable extends Error {}
/** The server was reached and answered with something that is not a result. */
export class RpcFault extends Unreachable {}
/** No whole answer within the time allowed. */
export class TimedOut extends Unreachable {}

export async function fetchJson(fetchFn: FetchLike, url: string, init: Parameters<FetchLike>[1] = {}, timeoutMs = 20_000): Promise<{ status: number; body: unknown }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { ...init, signal: abort.signal });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch (e) {
      // A body that stopped half way is a lost connection, not a bad answer.
      if (abort.signal.aborted || !(e instanceof SyntaxError)) throw e;
    }
    return { status: res.status, body };
  } catch (e) {
    if (abort.signal.aborted) throw new TimedOut("no answer in time");
    throw new Unreachable(e instanceof Error ? e.message : "network request failed");
  } finally {
    clearTimeout(timer);
  }
}

/** Pauses after a dropped connection, such as a phone changing networks. */
const DROPPED_PAUSES_MS = [500, 1_500];
const pauseFor = (ms: number) => new Promise((done) => setTimeout(done, ms));
/** A read that stalls is asked again after this long; the second time it gets the full wait. */
const STALLED_MS = 7_000;
/** The connection broke, and the device does not know itself to be offline. */
const dropped = (e: unknown): boolean => e instanceof Unreachable && !(e instanceof RpcFault) && !(e instanceof TimedOut)
  && !(typeof navigator !== "undefined" && navigator.onLine === false);

/** A GET that is safe to repeat, asked again when the connection drops. */
export async function getJson(fetchFn: FetchLike, url: string, timeoutMs?: number): Promise<{ status: number; body: unknown }> {
  for (let tries = 0; ; tries++) {
    try {
      return await fetchJson(fetchFn, url, {}, timeoutMs);
    } catch (e) {
      const pause = DROPPED_PAUSES_MS[tries];
      if (pause === undefined || !dropped(e)) throw e;
      await pauseFor(pause);
    }
  }
}

export interface Simulation {
  error?: string;
  latestLedger: number;
  minResourceFee?: string;
  transactionData?: string;
  results?: Array<{ auth?: string[]; xdr: string }>;
  restorePreamble?: { minResourceFee: string; transactionData: string };
  events?: string[];
}

export interface TxStatus {
  status: "SUCCESS" | "FAILED" | "NOT_FOUND";
  latestLedger: number;
  oldestLedger?: number;
  ledger?: number;
  createdAt?: string | number;
  /** The transaction itself, with everything that signed it. */
  envelopeXdr?: string;
  /** Base64 diagnostic events, where the server keeps them. */
  diagnosticEventsXdr?: string[];
}

export interface SendResult {
  status: "PENDING" | "DUPLICATE" | "TRY_AGAIN_LATER" | "ERROR";
  hash: string;
  latestLedger: number;
}

export interface ContractEvent {
  ledger: number;
  ledgerClosedAt: string;
  txHash: string;
  id: string;
  topics: ScVal[];
  value: ScVal;
}

/** An account's line for one issued asset. `room` is what it can still take in. */
export interface TrustLine {
  balance: bigint;
  room: bigint;
  authorized: boolean;
}

/** Answers that only mean the server was busy. */
export const BUSY = /queue full|retry later|processing limit|too many requests|rate limit|latency .* too high|internal error|answered (429|5\d\d)/i;
const RETRY_PAUSES_MS = [1_000, 3_000, 6_000, 10_000];

export class Rpc {
  constructor(private readonly url: string, private readonly fetchFn: FetchLike, private readonly stalledMs = STALLED_MS) {}

  /**
   * Reads are repeated while the server is busy or the connection drops, and once when an answer stalls. A transaction is repeated only when the
   * server said it was busy: the same signed bytes have the same hash, so they can never count twice.
   */
  async call<T>(method: string, params?: unknown): Promise<T> {
    for (let tries = 0; ; tries++) {
      try {
        return await this.once<T>(method, params, method === "sendTransaction" || tries > 0 ? undefined : this.stalledMs);
      } catch (e) {
        const busy = e instanceof RpcFault && BUSY.test(e.message);
        const stalled = e instanceof TimedOut && tries === 0;
        const pause = busy ? RETRY_PAUSES_MS[tries] : stalled ? 0 : dropped(e) ? DROPPED_PAUSES_MS[tries] : undefined;
        if (pause === undefined || (method === "sendTransaction" && !busy)) throw e;
        await pauseFor(pause);
      }
    }
  }

  private async once<T>(method: string, params?: unknown, timeoutMs?: number): Promise<T> {
    const { status, body } = await fetchJson(this.fetchFn, this.url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, ...(params ? { params } : {}) }),
    }, timeoutMs);
    const parsed = body as { result?: T; error?: { message?: string } } | null;
    if (!parsed || parsed.result === undefined) {
      throw new RpcFault(parsed?.error?.message ?? `network answered ${status}`);
    }
    return parsed.result;
  }

  latestLedger(): Promise<number> {
    return this.call<{ sequence: number }>("getLatestLedger").then((r) => r.sequence);
  }

  /** `error` always starts with the vault's or token's own error when the events name one. */
  async simulate(transaction: Uint8Array): Promise<Simulation> {
    const sim = await this.call<Simulation>("simulateTransaction", { transaction: toBase64(transaction) });
    if (sim.error && !/^HostError: Error\(Contract,/.test(sim.error)) {
      const code = diagnosticContractError((sim.events ?? []).map(fromBase64));
      if (code !== null) sim.error = `Error(Contract, #${code}) ${sim.error}`;
    }
    return sim;
  }

  async send(transaction: Uint8Array): Promise<SendResult> {
    const sent = await this.call<SendResult>("sendTransaction", { transaction: toBase64(transaction) });
    // A busy answer may have hidden that it was accepted; the second offer is then a duplicate, which is waiting too.
    return sent.status === "DUPLICATE" ? { ...sent, status: "PENDING" } : sent;
  }

  getTransaction(hash: string): Promise<TxStatus> {
    return this.call<TxStatus>("getTransaction", { hash });
  }

  private async entry(key: Uint8Array): Promise<{ xdr: Uint8Array; latestLedger: number } | { xdr: null; latestLedger: number }> {
    const r = await this.call<{ entries?: Array<{ xdr: string }>; latestLedger: number }>("getLedgerEntries", { keys: [toBase64(key)] });
    const first = r.entries?.[0];
    return { xdr: first ? fromBase64(first.xdr) : null, latestLedger: r.latestLedger };
  }

  /** Whether an entry is there and still within its paid-for life. */
  async alive(key: Uint8Array): Promise<boolean> {
    const r = await this.call<{ entries?: Array<{ liveUntilLedgerSeq?: number }>; latestLedger: number }>("getLedgerEntries", { keys: [toBase64(key)] });
    const first = r.entries?.[0];
    return !!first && (first.liveUntilLedgerSeq === undefined || first.liveUntilLedgerSeq >= r.latestLedger);
  }

  /** Whether a contract and the code it runs are both live, so that it can be used. */
  async contractAlive(contract: string, wasmHash: Uint8Array): Promise<boolean> {
    const code = new XdrWriter().u32(7).opaque(wasmHash).bytes();
    const [instance, wasm] = await Promise.all([this.alive(this.contractDataKey(contract, { t: "instanceKey" }, 1)), this.alive(code)]);
    return instance && wasm;
  }

  /** null when the account does not exist yet. */
  async account(address: string): Promise<{ sequence: bigint; balance: bigint } | null> {
    // LedgerKey ACCOUNT = 0; an account ScAddress is (0, keyType 0, key).
    const w = new XdrWriter().u32(0);
    const raw = writeAddress(new XdrWriter(), address).bytes().slice(4);
    const { xdr } = await this.entry(w.raw(raw).bytes());
    if (!xdr) return null;
    const r = new XdrReader(xdr);
    r.u32(); // entry type
    r.u32(); // public key type
    r.opaque(32);
    const balance = r.i64();
    return { balance, sequence: r.i64() };
  }

  /** null when the account has no line for this asset. */
  async trustline(address: string, asset: { code: string; issuer: string }): Promise<TrustLine | null> {
    // LedgerKey TRUSTLINE = 1: the account, then the asset.
    const w = new XdrWriter().u32(1).u32(0).opaque(decodeStrKey(address).payload);
    const { xdr } = await this.entry(writeAsset(w, asset).bytes());
    if (!xdr) return null;
    const r = new XdrReader(xdr);
    r.u32(); // entry type
    r.u32(); // public key type
    r.opaque(32);
    r.u32(); // asset type
    r.opaque(4);
    r.u32(); // issuer key type
    r.opaque(32);
    const balance = r.i64();
    const limit = r.i64();
    const authorized = (r.u32() & 1) === 1;
    // Version 1 adds what open offers have already claimed.
    const buying = r.u32() === 1 ? r.i64() : 0n;
    return { balance, room: limit - balance - buying, authorized };
  }

  private contractDataKey(contract: string, key: ScVal, durability: 0 | 1): Uint8Array {
    const w = new XdrWriter().u32(6);
    writeAddress(w, contract);
    writeScVal(w, key);
    return w.u32(durability).bytes();
  }

  async contractExists(contract: string): Promise<boolean> {
    const { xdr } = await this.entry(this.contractDataKey(contract, { t: "instanceKey" }, 1));
    return xdr !== null;
  }

  /** Hex hash of the code a contract runs, or null where there is no such contract. */
  async contractCode(contract: string): Promise<string | null> {
    const { xdr } = await this.entry(this.contractDataKey(contract, { t: "instanceKey" }, 1));
    if (!xdr) return null;
    // LedgerEntryData (type, ext, contract, key, durability), then the instance: its code hash.
    const at = 4 + 4 + 36 + 4 + 4 + 4 + 4;
    return xdr.length >= at + 32 ? toHex(xdr.subarray(at, at + 32)) : null;
  }

  /** Whether an authorization nonce has been consumed. Only meaningful before its expiry ledger. */
  async nonceUsed(contract: string, nonce: bigint): Promise<{ used: boolean; latestLedger: number }> {
    const { xdr, latestLedger } = await this.entry(this.contractDataKey(contract, { t: "nonceKey", v: nonce }, 0));
    return { used: xdr !== null, latestLedger };
  }

  /** Oldest first. `endLedger` is not included. The server looks through about 10,000 ledgers at most. */
  async events(input: { startLedger: number; endLedger?: number; contract: string }): Promise<{ events: ContractEvent[]; latestLedger: number; oldestLedger: number }> {
    const r = await this.call<{ events?: Array<{ ledger: number; ledgerClosedAt: string; txHash: string; id: string; topic: string[]; value: string }>; latestLedger: number; oldestLedger?: number }>(
      "getEvents",
      { startLedger: input.startLedger, ...(input.endLedger ? { endLedger: input.endLedger } : {}), filters: [{ type: "contract", contractIds: [input.contract] }], pagination: { limit: 1000 } },
    );
    return {
      latestLedger: r.latestLedger,
      oldestLedger: r.oldestLedger ?? input.startLedger,
      events: (r.events ?? []).map((e) => ({
        ledger: e.ledger,
        ledgerClosedAt: e.ledgerClosedAt,
        txHash: e.txHash,
        id: e.id,
        topics: e.topic.map((t) => readScVal(new XdrReader(fromBase64(t)))),
        value: readScVal(new XdrReader(fromBase64(e.value))),
      })),
    };
  }
}

