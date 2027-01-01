/** A made-up ledger with wallets that are no vaults of ours, behind the answers of Horizon and of the RPC servers. */
import { createHash } from "node:crypto";
import { concat, decodeStrKey, encodeStrKey, fromBase64, toBase64, toHex } from "../src/bytes";
import { LEDGERS, type Where } from "../src/calls";
import { alarmNumber, fromAccount, hideAlarm } from "../src/hidden-alarm";
import type { Place } from "../src/place";
import type { FetchLike } from "../src/rpc";
import { hostInvoke, unsignedEnvelope } from "../src/tx";
import { XdrWriter, encodeAuthEntry, encodeInvocation, sc, writeAddress, writeScVal, type InvokeContract, type ScVal } from "../src/xdr";

export const KEY = new Uint8Array(32).fill(4);
export const PARK: Place = { lat: -1.2892, lon: 36.8169, within: 20 };
export const ACCOUNT = encodeStrKey("account", new Uint8Array(32).fill(5));
export const WALLET = encodeStrKey("contract", new Uint8Array(32).fill(5));
const [TOKEN, ROBBER, LATCH] = [encodeStrKey("contract", new Uint8Array(32).fill(6)), encodeStrKey("account", new Uint8Array(32).fill(7)), encodeStrKey("contract", new Uint8Array(32).fill(8))];
/** What the server looks through for one question. */
const SPAN = 10_000;
const xdr = (value: ScVal): string => toBase64(writeScVal(new XdrWriter(), value).bytes());

/** The same transaction with one signature at its end. Nothing here checks it: what counts is whose key stands in front of it. */
const signedAs = (address: string, envelope: Uint8Array): Uint8Array =>
  concat(envelope.slice(0, -4), new XdrWriter().u32(1).raw(decodeStrKey(address).payload.slice(28)).u32(64).bytes(), new Uint8Array(64).fill(1));

const DUST = toBase64(signedAs(ROBBER, unsignedEnvelope({ source: ROBBER, sequence: 1n, fee: 100, validUntil: 0, operation: { type: "merge", into: ACCOUNT } })));

interface Asked { keys?: string[]; hash?: string; filters?: Array<{ topics: string[][] }>; pagination?: { cursor: string; limit: number } }
interface Sent { hash: string; from: string; /** Who else has it in the list of their transactions. */ to?: string; ledger: number; at: string; envelope: string; /** What the network says of it, if a smart wallet sent it. */ topics?: string[] }

export class FakeWallets {
  ledger = 6_500_000;
  oldest = this.ledger - 120_960;
  now = Date.parse("2026-12-31T00:00:00Z");
  /** So many questions get no answer, and so many get one before that. */
  silent = 0;
  answers = Infinity;
  /** These transactions are not on the server yet. */
  readonly late = new Set<string>();
  readonly asked: string[] = [];
  private readonly sent: Sent[] = [];
  constructor(readonly where: Where = "testnet") {}

  /** One ledger later there is a payment more. `alarm`: null calls for help without a place; without it the payment is an ordinary one. `waits`: a smart wallet with the latch only announces it, and no money moves yet. `pin`: false when an ordinary account pays in the wallet itself. */
  send(from: string, { alarm, key = KEY, where = this.where, ago = 0, waits = false, pin = true }: { alarm?: Place | null; key?: Uint8Array; where?: Where; /** ledgers */ ago?: number; waits?: boolean; pin?: boolean } = {}): string {
    this.pass(1);
    const n = this.sent.length + 1;
    const random = createHash("sha256").update(`${n}`).digest().readBigInt64BE();
    const { passphrase } = LEDGERS[where];
    const payment: InvokeContract = { contract: TOKEN, fn: "transfer", args: [sc.address(from), sc.address(ROBBER), sc.i128(85n)] };
    const call: InvokeContract = waits ? { contract: from, fn: "execute", args: [sc.address(LATCH), sc.symbol("announce"), sc.vec(payment.args)] } : payment;
    let envelope: Uint8Array;
    if (from === ACCOUNT) {
      const sequence = BigInt(n);
      const plain = unsignedEnvelope({ source: from, sequence, fee: 100, validUntil: 0, operation: { type: "merge", into: ROBBER } });
      const number = alarm === undefined ? random : alarmNumber(key, passphrase, fromAccount(from, sequence), alarm);
      envelope = signedAs(from, pin ? concat(plain.slice(0, 4), new XdrWriter().u32(0x100).u64(number).bytes(), plain.slice(8)) : plain);
    } else {
      const until = this.ledger + 100;
      const entry = encodeAuthEntry({ credentials: { version: 1, address: from, nonce: random, signatureExpirationLedger: until, signature: sc.void() }, invocation: encodeInvocation(call) });
      const auth = [alarm === undefined ? entry : hideAlarm(entry, key, passphrase, until, alarm)];
      envelope = unsignedEnvelope({ source: encodeStrKey("account", new Uint8Array(32).fill(1)), sequence: BigInt(n), fee: 100, validUntil: 0, operation: { type: "invoke", host: hostInvoke(call), auth } });
    }
    const hash = toHex(new Uint8Array(createHash("sha256").update(envelope).digest()));
    this.sent.push({ hash, from, ledger: this.ledger - ago, at: new Date(this.now - ago * 5_000).toISOString(), envelope: toBase64(envelope),
      topics: (waits ? [sc.symbol("announced"), sc.address(from)] : [sc.symbol("transfer"), sc.address(from), sc.address(ROBBER)]).map(xdr) });
    return hash;
  }

  /** So many tiny payments from somebody else, all in one ledger. */
  dust(to: string, payments: number): void {
    this.pass(1);
    for (let i = 0; i < payments; i++) this.sent.push({ hash: `dust ${this.ledger} ${i}`, from: ROBBER, to, ledger: this.ledger, at: new Date(this.now).toISOString(), envelope: DUST });
  }

  /** The same ledger, with a first payment by this wallet. */
  with(from: string): this {
    this.send(from);
    return this;
  }

  pass(ledgers: number): void {
    this.ledger += ledgers;
    this.oldest += ledgers;
    this.now += ledgers * 5_000;
  }

  readonly fetch: FetchLike = async (url, init) => {
    this.asked.push(url);
    if (this.silent > 0 || this.answers <= 0) {
      this.silent -= 1;
      throw new TypeError("Failed to fetch");
    }
    this.answers -= 1;
    const net = LEDGERS[this.where];
    if (url.startsWith("https://horizon")) return this.horizon(url.startsWith(net.horizonUrl) ? new URL(url) : null);
    const { method, params } = JSON.parse(init!.body!) as { method: string; params?: Asked };
    // A browser writes the address with a slash at its end.
    const result = [net.rpcUrl, net.spareRpcUrl].includes(url.replace(/\/$/, "")) ? this.rpc(method, params) : method === "getLedgerEntries" ? { latestLedger: 1 } : { fault: "not asked here" };
    return answer(200, "fault" in result ? { error: { code: -32_600, message: result.fault } } : { result });
  };

  private horizon(url: URL | null): ReturnType<FetchLike> {
    const [, , address, transactions] = url?.pathname.split("/") ?? [];
    if (url?.pathname === "/") return answer(200, { history_latest_ledger: this.ledger, history_elder_ledger: this.oldest });
    if (address !== ACCOUNT) return answer(404, {});
    if (!transactions) return answer(200, { id: address });
    const ask = url!.searchParams;
    const cursor = BigInt(ask.get("cursor")!);
    if (ask.get("order") !== "asc" || Number(ask.get("limit")) > 200) return answer(400, {});
    if (cursor >> 32n < BigInt(this.oldest) - 1n) return answer(410, {});
    const records = this.sent.map((tx, i) => ({ ...tx, id: (BigInt(tx.ledger) << 32n) + (BigInt(i) << 12n) })).filter((tx) => [tx.from, tx.to].includes(address) && tx.id > cursor).sort((a, b) => Number(a.id - b.id))
      .map((tx) => ({ hash: tx.hash, created_at: tx.at, paging_token: String(tx.id), envelope_xdr: tx.envelope, source_account: tx.from }));
    return answer(200, { _embedded: { records: records.slice(0, Number(ask.get("limit"))) } });
  }

  private rpc(method: string, { keys: [key] = [], hash = "", filters = [], pagination: { cursor, limit } = { cursor: "0", limit: 0 } }: Asked = {}): object {
    if (method === "getLatestLedger") return { sequence: this.ledger };
    if (method === "getLedgerEntries") {
      const known = toHex(fromBase64(key!)).includes(toHex(writeAddress(new XdrWriter(), WALLET).bytes()));
      return { latestLedger: this.ledger, entries: known ? [{ key, xdr: "AAAA" }] : [] };
    }
    if (method === "getTransaction") {
      const tx = this.late.has(hash) ? undefined : this.sent.find((sent) => sent.hash === hash);
      return tx ? { status: "SUCCESS", envelopeXdr: tx.envelope } : { status: "NOT_FOUND" };
    }
    const from = Number(BigInt(cursor.split("-")[0]!) >> 32n);
    if (from < this.oldest || from > this.ledger) return { fault: `startLedger must be within the ledger range: ${this.oldest} - ${this.ledger}` };
    const to = Math.min(this.ledger, from + SPAN);
    const events = this.sent.filter((tx) => tx.from === WALLET && filters.some(({ topics }) => topics.some((t) => t.length === tx.topics!.length && t.every((part, i) => part === "*" || part === tx.topics![i]))))
      // Each payment has two events, as with a fee in the same token.
      .flatMap((tx) => [0, 1].map((i) => ({ id: `${String((BigInt(tx.ledger) << 32n) + BigInt(4096 + i)).padStart(19, "0")}-0000000000`, ledger: tx.ledger, ledgerClosedAt: tx.at, txHash: tx.hash })))
      .filter(({ id, ledger }) => id > cursor && ledger <= to).slice(0, limit);
    return { latestLedger: this.ledger, oldestLedger: this.oldest, events, cursor: events.length === limit ? events.at(-1)!.id : `${String((BigInt(to) << 32n) + 4_294_967_295n).padStart(19, "0")}-4294967295` };
  }
}

const answer = async (status: number, body: object) => ({ ok: status === 200, status, json: async () => body as unknown });
