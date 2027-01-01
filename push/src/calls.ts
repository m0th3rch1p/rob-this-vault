/**
 * Calls for help from wallets that are no vaults of ours: the same alarm, hidden the same way, in whatever they send, on
 * Stellar's main network or on testnet. There is nothing to freeze there. This listens, and tells each helper what the
 * sight that they gave shows. Such a wallet does not say which key its alarm has, so nobody can tell a wrong sight from
 * the right one here. With a wrong one, nothing is ever heard.
 *
 * Who asks for it is also told when an ordinary account signs something and no PIN was typed for it. That is no call for
 * help, so it is said once and not again and again.
 *
 * It has its own storage, its own rounds and its own share of requests, so that nothing here can hold up the guard of a vault.
 */
import { decodeStrKey, fromBase64Url } from "../../sdk/src/bytes";
import { callsForHelp, fromNowOn, isAccount, lookAt, whereIs, type Looked, type Where } from "../../sdk/src/calls";
import type { FetchLike } from "../../sdk/src/rpc";
import { Rates, inTurn, readLimited, replyTo, within, type Store } from "./front";
import { parseSight } from "./guard";
import { LIMITS } from "./hub";
import { allowedEndpoint, allowedOrigin, parseSubscription, type Subscription } from "./validate";
import { deliver, loadVapid, type Delivery, type PushFetch, type Vapid } from "./webpush";

export const CALL_LIMITS = {
  wallets: 60,
  /** So many of them for one browser, or one could take every place. */
  perBrowser: 10,
  /** What one round may ask the network. A worker of the smallest plan may ask 50 times in all, and the alerts need their share. */
  requestsPerRound: 30,
  /** So many of them may go to Horizon, which takes 3,600 an hour. */
  horizonPerRound: 15,
  /** A smart wallet's payments are read one by one. What does not fit goes next time. */
  paymentsPerLook: 4,
  /** How far a wallet has been read is only written down now and then, as long as nothing was found: writing is what costs. */
  writeMs: 10 * 60_000,
  /** A call is said again after so many minutes, because a sleeping phone can miss the first alert. */
  againMinutes: [2, 10, 30],
  /** Whoever signs ten things without a PIN is told of once. */
  quietMs: 10 * 60_000,
} as const;

/** `every`: this browser also wants to hear of what was signed without a PIN, and last did at `usedAt`. `call`: what it has to hear of now, and when to say it next. */
interface Listener extends Subscription { sight: string; every: boolean; expiresAt: number; usedAt?: number; call?: { kind: "call" | "no-pin"; heardAt: number; nextAt: number; failed: number } }
export interface WalletRecord { where: Where; position: string; writtenAt: number; listeners: Listener[] }

interface Turn { wallet: string; where: Where; position: string }

export interface CallsDeps {
  store: Store;
  fetch: FetchLike;
  pushFetch: PushFetch;
  now(): number;
  secrets: { privateKey?: string; subject?: string };
}

const PREFIX = "wallet:";
const LOOK_MS = 8_000;
/** After this no new look begins in a round. */
const LOOKING_MS = 8_000;
const isWallet = (value: unknown): value is string => {
  try {
    return typeof value === "string" && ["contract", "account"].includes(decodeStrKey(value).kind);
  } catch {
    return false;
  }
};

export class Calls {
  private vapid: Promise<Vapid | null> | null = null;
  private readonly rates: Rates;
  private readonly locked = inTurn();
  private lastCheck: number | null = null;
  /** How far each wallet has been read, and when that was. */
  private readonly read = new Map<string, { position: string; at: number }>();

  constructor(private readonly deps: CallsDeps) {
    this.rates = new Rates(deps.now);
  }

  private keys(): Promise<Vapid | null> {
    const { privateKey, subject } = this.deps.secrets;
    this.vapid ??= privateKey && subject ? loadVapid(privateKey, subject).catch(() => null) : Promise.resolve(null);
    return this.vapid;
  }

  private records(): Promise<Map<string, WalletRecord>> {
    return this.deps.store.list<WalletRecord>({ prefix: PREFIX });
  }

  private live({ listeners }: WalletRecord): Listener[] {
    return listeners.filter((l) => l.expiresAt > this.deps.now());
  }

  private async save(wallet: string, record: WalletRecord): Promise<void> {
    if (record.listeners.length) return this.deps.store.put(PREFIX + wallet, record);
    this.read.delete(wallet);
    await this.deps.store.delete(PREFIX + wallet);
  }

  private async wake(at: number): Promise<void> {
    const set = await this.deps.store.getAlarm();
    if (set === null || set > at) await this.deps.store.setAlarm(at);
  }

  async handle(request: Request, ip: string): Promise<Response> {
    const origin = request.headers.get("Origin");
    const path = new URL(request.url).pathname;
    const reply = replyTo(origin);
    const fail = (status: number, error: string) => reply(status, { ok: false, error });

    if (request.method === "OPTIONS") return reply(allowedOrigin(origin) ? 204 : 403, null);
    if (path === "/calls/health" && request.method === "GET") {
      if (await this.rates.limited(ip)) return fail(429, "rate");
      if ((await this.records()).size) await this.wake(this.deps.now() + LIMITS.pollMs);
      return reply(200, { ok: true, configured: (await this.keys()) !== null, lastCheck: this.lastCheck });
    }
    if (path !== "/calls/subscribe" && path !== "/calls/unsubscribe") return fail(404, "not-found");
    if (request.method !== "POST") return fail(405, "method");
    if (!allowedOrigin(origin)) return fail(403, "origin");
    if (await this.rates.limited(ip)) return fail(429, "rate");
    const text = await readLimited(request, LIMITS.bodyBytes);
    if (text === null) return fail(413, "too-large");
    let body: { vault?: unknown; subscription?: unknown; endpoint?: unknown; hello?: unknown; sight?: unknown; every?: unknown };
    try {
      body = JSON.parse(text) ?? {};
    } catch {
      return fail(400, "bad-request");
    }
    // The page speaks to both services in the same way, so the address has the same name here.
    const wallet = body.vault;
    if (!isWallet(wallet)) return fail(400, "bad-wallet");
    if (path === "/calls/unsubscribe") {
      const endpoint = allowedEndpoint(body.endpoint);
      if (!endpoint) return fail(400, "bad-endpoint");
      await this.remove(wallet, endpoint);
      return reply(200, { ok: true });
    }
    const sight = parseSight(body.sight);
    if (!sight) return fail(400, "bad-sight");
    const subscription = await parseSubscription(body.subscription);
    if (!subscription) return fail(400, "bad-subscription");
    const vapid = await this.keys();
    if (!vapid) return fail(503, "not-configured");

    const record = await this.deps.store.get<WalletRecord>(PREFIX + wallet);
    const start = record ?? await this.begin(wallet);
    if (start === undefined) return fail(503, "unavailable");
    if (start === null) return fail(404, "no-wallet");
    // A place is only for a browser that can really be reached. The first message also shows its owner that alerts arrive.
    const known = record && this.live(record).some((l) => l.endpoint === subscription.endpoint);
    if (!known || body.hello === true) {
      const hello = await deliver(this.deps.pushFetch, vapid, subscription, { kind: "listening", amount: null, vault: wallet }, this.deps.now());
      if (hello !== "sent") return fail(502, "undeliverable");
    }
    const expiresAt = await this.add(wallet, start, { ...subscription, sight, every: body.every === true });
    return expiresAt === null ? fail(409, "full") : reply(200, { ok: true, expiresAt });
  }

  /** A wallet that nobody here has listened to yet: from now on. null: nobody has ever used the address. undefined: no answer. */
  private async begin(wallet: string): Promise<WalletRecord | null | undefined> {
    try {
      const where = await whereIs(this.deps.fetch, wallet);
      return where && { where, position: await fromNowOn(this.deps.fetch, where, wallet), writtenAt: this.deps.now(), listeners: [] };
    } catch {
      return undefined;
    }
  }

  private add(wallet: string, start: WalletRecord, listener: Subscription & Pick<Listener, "sight" | "every">): Promise<number | null> {
    return this.locked(async () => {
      const now = this.deps.now();
      const all = await this.records();
      const record = all.get(PREFIX + wallet) ?? start;
      record.listeners = this.live(record);
      const expiresAt = now + LIMITS.lifetimeMs;
      const known = record.listeners.find((l) => l.endpoint === listener.endpoint);
      if (known) {
        Object.assign(known, listener, { expiresAt });
      } else {
        const listening = [...all.values()].map((other) => this.live(other));
        const total = listening.reduce((sum, others) => sum + others.length, 0);
        const same = listening.filter((others) => others.some((l) => l.endpoint === listener.endpoint)).length;
        if (record.listeners.length >= LIMITS.perVault || total >= LIMITS.total || same >= CALL_LIMITS.perBrowser || (!all.has(PREFIX + wallet) && all.size >= CALL_LIMITS.wallets)) return null;
        record.listeners.push({ ...listener, expiresAt });
      }
      await this.save(wallet, record);
      await this.wake(now + LIMITS.pollMs);
      return expiresAt;
    });
  }

  private remove(wallet: string, endpoint: string): Promise<void> {
    return this.locked(async () => {
      const record = await this.deps.store.get<WalletRecord>(PREFIX + wallet);
      if (record) await this.save(wallet, { ...record, listeners: this.live(record).filter((l) => l.endpoint !== endpoint) });
    });
  }

  /** One round: listen to the wallets whose turn it is, and send what is waiting. */
  async alarm(): Promise<void> {
    // First, so that nothing that goes wrong below can end the chain.
    await this.deps.store.setAlarm(this.deps.now() + LIMITS.pollMs);
    const asked = await this.listen().catch(() => CALL_LIMITS.requestsPerRound);
    await this.flush(LIMITS.requestsPerRound - asked).catch(() => {});
    await this.locked(async () => {
      if (!(await this.records()).size) await this.deps.store.deleteAlarm();
    });
  }

  /** Says how many requests it took. */
  private async listen(): Promise<number> {
    const waiting = await this.locked(async () => {
      const list: Turn[] = [];
      for (const [key, record] of await this.records()) {
        const wallet = key.slice(PREFIX.length);
        const listeners = this.live(record);
        if (listeners.length !== record.listeners.length) await this.save(wallet, { ...record, listeners });
        if (listeners.length) list.push({ wallet, where: record.where, position: this.read.get(wallet)?.position ?? record.position });
      }
      return list;
    });
    const last = ({ wallet }: Turn) => this.read.get(wallet)?.at ?? 0;
    waiting.sort((a, b) => last(a) - last(b));
    const most = ({ wallet }: Turn) => (isAccount(wallet) ? 1 : 1 + CALL_LIMITS.paymentsPerLook);
    let left: number = CALL_LIMITS.requestsPerRound;
    let horizon: number = CALL_LIMITS.horizonPerRound;
    const unfinished = new Set<string>();
    const end = this.deps.now() + LOOKING_MS;
    // One wallet after the other, several at a time. What a look did not need is there for the next one: a wallet that has sent nothing takes one request.
    const lane = async () => {
      while (this.deps.now() < end) {
        const i = waiting.findIndex((turn) => most(turn) <= left && (horizon > 0 || !isAccount(turn.wallet)));
        if (i < 0) return;
        const turn = waiting.splice(i, 1)[0]!;
        left -= most(turn);
        if (isAccount(turn.wallet)) horizon -= 1;
        let asked = 0;
        const looked = await this.look(turn, (...request) => {
          asked += 1;
          return this.deps.fetch(...request);
        });
        // Without an answer it may still be asking.
        if (looked) left += most(turn) - asked;
        unfinished.delete(turn.wallet);
        if (!looked?.more) continue;
        // It has sent more than one look reads, or somebody floods it. It goes on in this round, after everybody else.
        unfinished.add(turn.wallet);
        waiting.push({ ...turn, position: looked.position });
      }
    };
    await Promise.all(Array.from({ length: CALL_LIMITS.horizonPerRound }, lane));
    if (unfinished.size) await this.wake(this.deps.now() + LIMITS.apartMs);
    return CALL_LIMITS.requestsPerRound - left;
  }

  /** What one wallet has sent since the last time, and whom to tell. null: the network did not answer. */
  private async look({ wallet, where, position }: Turn, fetch: FetchLike): Promise<Looked | null> {
    const looked = await within(LOOK_MS, lookAt(fetch, where, wallet, position, isAccount(wallet) ? undefined : CALL_LIMITS.paymentsPerLook));
    // Without an answer its turn is over all the same, or it would keep the others out.
    this.read.set(wallet, { position: looked?.position ?? position, at: this.deps.now() });
    if (!looked) return null;
    this.lastCheck = this.deps.now();
    await this.locked(async () => {
      const record = await this.deps.store.get<WalletRecord>(PREFIX + wallet);
      if (!record) return void this.read.delete(wallet);
      const now = this.deps.now();
      const used = looked.paid.some((paid) => paid.withoutPin);
      let news = false;
      for (const listener of record.listeners) {
        const sight = fromBase64Url(listener.sight);
        const called = looked.paid.some((paid) => callsForHelp(where, sight, paid));
        // A call for help that is still being said matters more.
        if (!called && !(used && listener.every && !listener.call && now - (listener.usedAt ?? 0) > CALL_LIMITS.quietMs)) continue;
        news = true;
        listener.call = { kind: called ? "call" : "no-pin", heardAt: now, nextAt: now, failed: 0 };
      }
      // The news and how far this has read are one write: none is lost, none is told twice.
      if (news || now - record.writtenAt > CALL_LIMITS.writeMs) await this.save(wallet, { ...record, position: looked.position, writtenAt: now });
    });
    return looked;
  }

  /** A browser gets one message a round, whichever wallet it is about: a phone that wakes up for two may show only one of them. */
  private async flush(most: number): Promise<void> {
    const vapid = await this.keys();
    if (!vapid) return;
    const now = this.deps.now();
    const due: Array<{ wallet: string; to: Listener; nextAt: number }> = [];
    for (const [key, record] of await this.records()) {
      for (const to of this.live(record)) if (to.call && to.call.nextAt <= now) due.push({ wallet: key.slice(PREFIX.length), to, nextAt: to.call.nextAt });
    }
    const told = new Set<string>();
    const turns = due.sort((a, b) => a.nextAt - b.nextAt).filter(({ to }) => !told.has(to.endpoint) && told.add(to.endpoint));
    await Promise.all(turns.slice(0, most).map(async ({ wallet, to }) =>
      this.settle(wallet, to.endpoint, await deliver(this.deps.pushFetch, vapid, to, { kind: to.call!.kind, amount: null, vault: wallet }, now, to.expiresAt - LIMITS.lifetimeMs))));
  }

  private settle(wallet: string, endpoint: string, result: Delivery): Promise<void> {
    return this.locked(async () => {
      const record = await this.deps.store.get<WalletRecord>(PREFIX + wallet);
      const listener = record?.listeners.find((l) => l.endpoint === endpoint);
      if (!record || !listener?.call) return;
      const now = this.deps.now();
      const { kind, heardAt, failed } = listener.call;
      const once = kind === "no-pin";
      if (once && result === "sent") listener.usedAt = now;
      // One that came late also stands for those that were due meanwhile.
      const nextAt = result === "retry" ? now + Math.min(LIMITS.pollMs * 2 ** failed, 15 * 60_000)
        : once ? undefined : CALL_LIMITS.againMinutes.map((m) => heardAt + m * 60_000).find((at) => at > now);
      if (nextAt && nextAt - heardAt < LIMITS.messageMs) listener.call = { kind, heardAt, nextAt, failed: result === "retry" ? failed + 1 : 0 };
      else delete listener.call;
      if (result === "gone") record.listeners = record.listeners.filter((l) => l !== listener);
      await this.save(wallet, record);
    });
  }
}
