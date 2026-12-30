/**
 * The service itself: subscriptions, the last state of each watched vault, the messages still to be
 * delivered, and the guard of a vault (guard.ts). A vault's state and its outboxes are one record, so
 * an alert is queued in the same write that remembers the state it came from: none is lost, none is
 * queued twice.
 */
import type { VaultNetwork } from "../../sdk/src/network";
import { Rpc, type FetchLike } from "../../sdk/src/rpc";
import { fromHex } from "../../sdk/src/bytes";
import { frozenBy } from "../../sdk/src/who-froze";
import type { AuthEntry } from "../../sdk/src/xdr";
import { readVaults } from "./chain";
import { alertsBetween, changed, queuedTransfers, type Alert, type VaultState } from "./diff";
import { Codes, belongs, guardWith, guardedUntil, look, mustLook, parseFreeze, parseSight, type Guard } from "./guard";
import { MAILBOX, Mailbox, isBox } from "./mailbox";
import { allowedEndpoint, allowedOrigin, hashed, isVaultAddress, parseSubscription, rateBucket, type Subscription } from "./validate";
import { acknowledge, chatOf, endpointOfChat, say, send, understand, webhookSecret, WORDS } from "./telegram";
import { deliver, loadVapid, type Delivery, type PushFetch, type Vapid } from "./webpush";

export const LIMITS = {
  perVault: 20,
  total: 500,
  bodyBytes: 4096,
  /** A signed freeze is large: its post-quantum key and signature are 5,261 bytes. */
  guardBytes: 12_288,
  updateBytes: 16_384,
  lifetimeMs: 7 * 24 * 3600_000,
  pollMs: 20_000,
  requestsPerMinute: 30,
  guards: 200,
  /** Keeps one round inside the 50 requests of the smallest plan. What does not fit goes next time. */
  requestsPerRound: 45,
  /** Messages always get this many of them. */
  sendsPerRound: 10,
  /** Vaults per round that are asked who froze them, and that are searched for hidden alarms: a few requests each. */
  originsPerRound: 2,
  looksPerRound: 3,
  /** What one freeze may use, with a second way to pay its fee. A round that freezes a vault does no searching. */
  requestsPerFreeze: 22,
  /** An undelivered alert older than this is no longer news. */
  messageMs: 24 * 3600_000,
  outbox: 30,
  /** From a browser's first message to its next: see `flush`. A slow phone needed 4 seconds for one. */
  apartMs: 8_000,
  /** How often a chat rings again without an answer: once a round, for 10 minutes. */
  rings: 30,
} as const;

/** The parts of Durable Object storage used here. */
export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<unknown>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
  getAlarm(): Promise<number | null>;
  setAlarm(at: number): Promise<void>;
  deleteAlarm(): Promise<void>;
}

interface Message extends Omit<Alert, "left"> {
  /** When it can happen. */
  at?: number;
  /** Said before: dropped, unsent, once it is no longer true. */
  again?: true;
  /** How many more times it rings unless somebody answers. Only in a chat. */
  rings?: number;
  id: string; createdAt: number; attempts: number; notBefore: number;
}
/** A browser, or a Telegram chat, which has no keys. */
type Address = Subscription | { endpoint: string };
export type Subscriber = Address & { expiresAt: number; outbox: Message[]; /** The secret from their link, right or wrong. */ sight?: string };
export interface VaultRecord { state: VaultState; subscribers: Subscriber[]; guard?: Guard }
/** Hidden alarms are only for those who know the secret of the vault as it is guarded now. */
const helps = (record: VaultRecord, { sight }: Subscriber): boolean => sight !== undefined && sight === record.guard?.sight;

interface Due { vault: string; at: number }
/** What one browser or chat can be told about one vault now. */
interface Errand { vault: string; to: Subscriber; items: Message[] }

export interface HubDeps {
  store: Store;
  net: VaultNetwork;
  rpcFetch: FetchLike;
  pushFetch: PushFetch;
  /** What a freeze that was signed in advance is good for. `works` asks the network and sends nothing. */
  freeze: {
    works(vault: string, signed: AuthEntry, fetch: FetchLike): Promise<boolean>;
    send(vault: string, signed: AuthEntry, fetch: FetchLike): Promise<unknown>;
  };
  now(): number;
  secrets: { privateKey?: string; subject?: string; telegram?: string };
}

const PREFIX = "vault:";
const FREEZE = "freeze:";
/** A phone that cannot reach this service goes by its last yes for this long (`askWatcher` in sdk/src/forced.ts). */
const YES_MS = 24 * 3600_000;
const LOOK_MS = 6_000;
const FREEZE_MS = 50_000;
/**
 * An alert, and when to say it again. Chrome on Android holds an alert back while the phone sleeps, keeps only the
 * latest one it held, and on some phones shows that only when something else wakes it. So what still matters is
 * repeated: a payment that waits a day after 1, 6, 12 and 20 hours, one that waits 10 minutes after 5 and 8, a forced owner after 2, 10 and 30.
 * A Telegram chat can do better: there the first one rings until it is answered, and only what comes after that is repeated.
 */
function messages({ left, ...alert }: Alert, now: number, ledgerSeconds: number, chat: boolean): Message[] {
  const wait = left === undefined ? null : left * ledgerSeconds * 1000;
  const rings = chat && (alert.kind === "forced" || alert.kind === "hidden-alarm" || alert.kind === "transfer-queued");
  const again = alert.kind === "forced" || alert.kind === "hidden-alarm" ? [2, 10, 30].map((m) => m * 60_000)
    : alert.kind === "transfer-queued" && wait !== null ? [1 / 24, 1 / 4, 1 / 2, 5 / 6].map((part) => wait * part).filter((ms) => ms >= 4 * 60_000) : [];
  return [0, ...again.filter((ms) => !rings || ms > LIMITS.rings * LIMITS.pollMs)].map((later) => ({
    ...alert, ...(wait === null ? {} : { at: now + wait }), ...(later ? { again: true } : rings ? { rings: LIMITS.rings } : {}),
    id: crypto.randomUUID(), createdAt: now + later, attempts: 0, notBefore: now + later,
  }));
}
const stillTrue = (m: Message, { state, guard }: Pick<VaultRecord, "state" | "guard">): boolean =>
  !m.again || (m.kind === "forced" ? state.forced : m.kind === "hidden-alarm" ? !!guard?.alarm : state.transfers.some((t) => t.id === m.item));
/** A call for help goes before everything else. */
const urgent = ({ kind }: Message): boolean => kind === "forced" || kind === "hidden-alarm";

/** What can go out now. News keeps its order behind one that has to be tried again. A reminder for later holds nothing up, and nothing holds up a call for help. */
function ready(outbox: Message[], now: number): Message[] {
  const stuck = outbox.findIndex((m) => m.notBefore > now && !m.again && !urgent(m));
  const news = stuck < 0 ? outbox : outbox.slice(0, stuck);
  return [...outbox.filter(urgent), ...news.filter((m) => !urgent(m))].filter((m) => m.notBefore <= now);
}

export class Hub {
  private turn: Promise<unknown> = Promise.resolve();
  private vapid: Promise<Vapid | null> | null = null;
  /** Lives only in memory, with a salt that is never stored: addresses are not kept. */
  private readonly rates = new Map<string, { from: number; count: number }>();
  private readonly salt = crypto.getRandomValues(new Uint8Array(16));
  private lastCheck: number | null = null;
  /** When each frozen vault was last asked who froze it, so that they take turns. */
  private readonly asked = new Map<string, number>();

  private readonly mailbox: Mailbox;
  private readonly codes: Codes;

  constructor(private readonly deps: HubDeps) {
    this.mailbox = new Mailbox(deps.store, deps.now);
    this.codes = new Codes(deps.store, deps.now);
  }

  /** Reading a record and writing it back happens one at a time. No network call is made inside. */
  private locked<T>(work: () => Promise<T>): Promise<T> {
    const next = this.turn.then(work);
    this.turn = next.catch(() => {});
    return next;
  }

  private keys(): Promise<Vapid | null> {
    const { privateKey, subject } = this.deps.secrets;
    return (this.vapid ??= privateKey && subject ? loadVapid(privateKey, subject).catch(() => null) : Promise.resolve(null));
  }

  private records(): Promise<Map<string, VaultRecord>> {
    return this.deps.store.list<VaultRecord>({ prefix: PREFIX });
  }

  private async save(key: string, record: VaultRecord): Promise<void> {
    if (record.subscribers.length || record.guard) await this.deps.store.put(key, record);
    else await this.deps.store.delete(key);
    // Kept apart, because it is large, and every round reads all the records.
    if (!record.guard) await this.deps.store.delete(FREEZE + key.slice(PREFIX.length));
  }

  private live(record: VaultRecord): Subscriber[] {
    return record.subscribers.filter((s) => s.expiresAt > this.deps.now());
  }

  private queue(to: Subscriber, alerts: Alert[], record: VaultRecord): void {
    const now = this.deps.now();
    const chat = chatOf(to.endpoint) !== null;
    const all = [...to.outbox.filter((m) => stillTrue(m, record)), ...alerts.flatMap((a) => messages(a, now, this.deps.net.ledgerSeconds, chat))];
    // The alarm also says how much is leaving and when it is stopped, so whoever hears it does not need the plain news.
    to.outbox = (alerts.some((a) => a.kind === "hidden-alarm") ? all.filter((m) => m.kind !== "transfer-queued") : all).slice(-LIMITS.outbox);
  }

  /** Moves a record to a newer state and queues what that means for everyone already on it. A guard does not outlive its epoch. */
  private advance(record: VaultRecord, next: VaultState): boolean {
    const before = record.state;
    // Who froze it is only looked up now and then; what is known holds until the vault is open again.
    if (next.freeze === "panic" && before.freeze === "panic" && before.forced) next = { ...next, forced: true };
    if (next.ledger < before.ledger) return false;
    record.state = next;
    if (!changed(before, next)) return false;
    // Frozen: what was hidden is not any more, and that is news of its own.
    if (next.freeze !== "none" && record.guard) delete record.guard.alarm;
    // The vault has left a freeze, so the signed one is void: the phone freezes at once until there is a new one.
    // Or the owner has a new alarm PIN, and this secret would miss its alarms.
    if (next.epoch !== before.epoch || next.alarmKey !== before.alarmKey) delete record.guard;
    const alerts = alertsBetween(before, next);
    for (const subscriber of record.subscribers) this.queue(subscriber, alerts, record);
    return true;
  }

  private async wake(at: number): Promise<void> {
    const set = await this.deps.store.getAlarm();
    if (set === null || set > at) await this.deps.store.setAlarm(at);
  }

  private async limited(ip: string): Promise<boolean> {
    const now = this.deps.now();
    const bucket = await hashed(this.salt, rateBucket(ip));
    if (this.rates.size > 5_000) this.rates.clear();
    const seen = this.rates.get(bucket);
    if (!seen || now - seen.from >= 60_000) {
      this.rates.set(bucket, { from: now, count: 1 });
      return false;
    }
    seen.count += 1;
    return seen.count > LIMITS.requestsPerMinute;
  }

  async handle(request: Request, ip: string): Promise<Response> {
    const origin = request.headers.get("Origin");
    const path = new URL(request.url).pathname;
    const reply = (status: number, body: object | null) => new Response(body ? JSON.stringify(body) : null, {
      status,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        "Cache-Control": "no-store",
        Vary: "Origin",
        ...(allowedOrigin(origin) ? {
          "Access-Control-Allow-Origin": origin!,
          "Access-Control-Allow-Methods": "GET, POST",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "86400",
        } : {}),
      },
    });
    const fail = (status: number, error: string) => reply(status, { ok: false, error });

    if (request.method === "OPTIONS") return reply(allowedOrigin(origin) ? 204 : 403, null);
    if (path === "/health" && request.method === "GET") {
      if (await this.limited(ip)) return fail(429, "rate");
      await this.locked(async () => {
        if ((await this.records()).size) await this.wake(this.deps.now() + LIMITS.pollMs);
      });
      return reply(200, { ok: true, configured: (await this.keys()) !== null, telegram: !!this.deps.secrets.telegram, lastCheck: this.lastCheck });
    }
    if (path === "/telegram") return this.chat(request, reply);
    const box = path.startsWith("/mailbox/") ? path.slice("/mailbox/".length) : null;
    if (box !== null) return this.post(request, box, origin, ip, reply);
    if (!["/subscribe", "/unsubscribe", "/guard", "/chat-code"].includes(path)) return fail(404, "not-found");
    if (request.method !== "POST" && !(path === "/guard" && request.method === "GET")) return fail(405, "method");
    // The page is the only caller, and a browser always names it.
    if (!allowedOrigin(origin)) return fail(403, "origin");
    if (await this.limited(ip)) return fail(429, "rate");
    if (request.method === "GET") {
      const vault = new URL(request.url).searchParams.get("vault");
      if (!isVaultAddress(vault)) return fail(400, "bad-vault");
      const guarded = await this.guarded(vault);
      return guarded === null ? fail(503, "unavailable") : reply(200, { ok: true, guarded });
    }
    const text = await readLimited(request, path === "/guard" ? LIMITS.guardBytes : LIMITS.bodyBytes);
    if (text === null) return fail(413, "too-large");
    let body: { vault?: unknown; subscription?: unknown; endpoint?: unknown; hello?: unknown; sight?: unknown; freeze?: unknown };
    try {
      body = JSON.parse(text) ?? {};
    } catch {
      return fail(400, "bad-request");
    }
    const vault = body.vault;
    if (!isVaultAddress(vault)) return fail(400, "bad-vault");
    if (path === "/unsubscribe") {
      const endpoint = allowedEndpoint(body.endpoint);
      if (!endpoint) return fail(400, "bad-endpoint");
      await this.remove(vault, endpoint);
      return reply(200, { ok: true });
    }
    const sight = parseSight(body.sight);
    if (!sight && (body.sight !== undefined || path !== "/subscribe")) return fail(400, "bad-sight");
    if (path === "/chat-code") {
      const code = await this.locked(async () => ((await this.deps.store.get<VaultRecord>(PREFIX + vault))?.guard?.sight === sight ? this.codes.make(vault, sight!) : undefined));
      return code ? reply(200, { ok: true, code }) : code === null ? fail(409, "full") : fail(403, "not-guarded");
    }
    if (path === "/guard") {
      const answer = await this.guard(vault, sight!, body.freeze);
      return answer === "ok" ? reply(200, { ok: true }) : fail(...answer);
    }
    const subscription = await parseSubscription(body.subscription);
    if (!subscription) return fail(400, "bad-subscription");
    const vapid = await this.keys();
    if (!vapid) return fail(503, "not-configured");

    const state = await this.read(vault);
    if (state === undefined) return fail(503, "unavailable");
    if (state === null) return fail(404, "not-a-vault");
    // A place is only for a browser that can really be reached, or made-up ones would fill them all.
    // It also shows the watcher, at once, that alerts arrive.
    const record = await this.deps.store.get<VaultRecord>(PREFIX + vault);
    const known = record && this.live(record).some((s) => s.endpoint === subscription.endpoint);
    if (!known || body.hello === true) {
      if (!known && record && this.live(record).length >= LIMITS.perVault) return fail(409, "vault-full");
      const hello = await deliver(this.deps.pushFetch, vapid, subscription, { kind: "watching", amount: null, vault }, this.deps.now());
      if (hello !== "sent") return fail(502, "undeliverable");
    }
    const added = await this.add(vault, subscription, state, sight);
    return typeof added === "string" ? fail(409, added) : reply(200, { ok: true, expiresAt: added });
  }

  /** Where the vault stands now. null: no vault of this app. undefined: no answer. */
  private async read(vault: string): Promise<VaultState | null | undefined> {
    return (await readVaults(this.deps.net, this.deps.rpcFetch, [{ vault, balance: true }])).get(vault);
  }

  /** Takes on a vault, or goes on with it. Nothing is promised that the network has not just been asked about. */
  private async guard(vault: string, sight: string, freeze: unknown): Promise<"ok" | [status: number, error: string]> {
    const entry = parseFreeze(freeze);
    if (!entry) return [400, "bad-freeze"];
    const state = await this.read(vault);
    if (state === undefined) return [503, "unavailable"];
    if (state === null) return [404, "not-a-vault"];
    if (!belongs(sight, entry, vault, state, this.deps.net.passphrase)) return [403, "wrong-key"];
    const works = await this.deps.freeze.works(vault, entry, this.deps.rpcFetch).catch(() => null);
    if (works === null) return [503, "unavailable"];
    const lasts = entry.credentials!.signatureExpirationLedger;
    const until = guardedUntil(lasts, state.ledger, this.deps.now(), LIMITS.lifetimeMs, this.deps.net.ledgerSeconds);
    if (!works || until <= this.deps.now()) return [403, "void"];
    return this.locked(async () => {
      const key = PREFIX + vault;
      const record = await this.deps.store.get<VaultRecord>(key) ?? { state, subscribers: [] };
      this.advance(record, state);
      // It changed while the network was being asked. The page tries again.
      if (record.state.epoch !== state.epoch || record.state.alarmKey !== state.alarmKey) return [503, "unavailable"];
      if (!record.guard && [...(await this.records()).values()].filter((r) => r.guard).length >= LIMITS.guards) return [409, "full"];
      record.guard = guardWith(record.guard, sight, lasts, state, until);
      await this.deps.store.put(FREEZE + vault, freeze as string);
      await this.save(key, record);
      await this.wake(this.deps.now() + LIMITS.pollMs);
      return "ok";
    });
  }

  /**
   * The phone asks before every payment, with either PIN, and hides its alarm only after a yes. So yes means that this
   * service sees the network now, and has a freeze that the vault would take now. It must never mean anything about an
   * alarm: anybody can ask. null: the network cannot be read now, so the answer is not known. The phone then goes by
   * the last one it had.
   */
  private async guarded(vault: string): Promise<boolean | null> {
    const stands = async () => {
      const record = await this.deps.store.get<VaultRecord>(PREFIX + vault);
      return record?.guard && record.guard.until > this.deps.now() ? { ...record, guard: record.guard } : null;
    };
    if (!await stands()) return false;
    const now = await this.read(vault);
    if (now === undefined) return null;
    if (!now || now.freeze !== "none") return false;
    return this.locked(async () => {
      const record = await stands();
      if (!record || record.state.epoch !== now.epoch || record.state.alarmKey !== now.alarmKey) return false;
      const until = guardedUntil(record.guard.lasts, now.ledger, this.deps.now(), LIMITS.lifetimeMs, this.deps.net.ledgerSeconds);
      if (until - this.deps.now() < YES_MS) return false;
      if (until - record.guard.until > 3600_000) await this.save(PREFIX + vault, { ...record, guard: { ...record.guard, until } });
      await this.wake(this.deps.now() + LIMITS.pollMs);
      return true;
    });
  }

  /** Approvals for a recovery: see mailbox.ts. The new phone looks every few seconds while it waits. */
  private async post(request: Request, box: string, origin: string | null, ip: string, reply: (status: number, body: object) => Response): Promise<Response> {
    const fail = (status: number, error: string) => reply(status, { ok: false, error });
    if (!isBox(box)) return fail(404, "not-found");
    if (request.method !== "GET" && request.method !== "POST") return fail(405, "method");
    if (await this.limited(ip)) return fail(429, "rate");
    if (request.method === "GET") return reply(200, { ok: true, notes: await this.locked(() => this.mailbox.read(box)) });
    if (!allowedOrigin(origin)) return fail(403, "origin");
    const text = await readLimited(request, MAILBOX.noteChars + 64);
    if (text === null) return fail(413, "too-large");
    let note: unknown;
    try {
      note = (JSON.parse(text) as { note?: unknown } | null)?.note;
    } catch { /* not JSON, so not a note */ }
    const left = await this.locked(() => this.mailbox.leave(box, note));
    return left === "left" ? reply(200, { ok: true }) : fail(left === "bad-note" ? 400 : 409, left);
  }

  /** What people do in the bot's chat. Telegram repeats a call that is not answered with 200, so only a stranger gets anything else. */
  private async chat(request: Request, reply: (status: number, body: object) => Response): Promise<Response> {
    const token = this.deps.secrets.telegram;
    if (!token || request.method !== "POST" || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== await webhookSecret(token)) return reply(403, { ok: false, error: "origin" });
    let update: unknown = null;
    try {
      update = JSON.parse(await readLimited(request, LIMITS.updateBytes) ?? "");
    } catch { /* nothing we can use */ }
    const said = understand(update);
    if (!said || await this.limited(`chat ${said.chat}`)) return reply(200, {});
    const endpoint = endpointOfChat(said.chat);
    if (said.does === "help") return reply(200, say(said.chat, WORDS.help));
    if (said.does === "stop") {
      const vaults = await this.locked(async () => [...(await this.records()).keys()].map((key) => key.slice(PREFIX.length)));
      for (const vault of vaults) await this.remove(vault, endpoint);
      return reply(200, say(said.chat, WORDS.stopped));
    }
    if (said.does === "seen") {
      await this.locked(async () => {
        const record = await this.deps.store.get<VaultRecord>(PREFIX + said.vault);
        const subscriber = record?.subscribers.find((s) => s.endpoint === endpoint);
        if (!record || !subscriber) return;
        subscriber.outbox = subscriber.outbox.filter((m) => !m.again && m.rings === undefined);
        await this.save(PREFIX + said.vault, record);
      });
      return reply(200, acknowledge(said.query, WORDS.seen));
    }
    if (said.does === "freeze") {
      const freezing = await this.locked(async () => {
        const record = await this.deps.store.get<VaultRecord>(PREFIX + said.vault);
        if (!record?.guard?.alarm || !this.live(record).some((s) => s.endpoint === endpoint && helps(record, s))) return false;
        record.guard.alarm.freezeAt = 0;
        await this.save(PREFIX + said.vault, record);
        await this.wake(this.deps.now());
        return true;
      });
      return reply(200, acknowledge(said.query, freezing ? WORDS.freezing : WORDS.calm));
    }
    const code = said.does === "join" ? await this.locked(() => this.codes.take(said.code)) : { vault: said.vault, sight: null };
    if (!code) return reply(200, say(said.chat, WORDS.used));
    const { vault, sight } = code;
    const state = await this.read(vault);
    if (!state) return reply(200, say(said.chat, state === null ? WORDS.unknown : WORDS.later));
    const added = await this.add(vault, { endpoint }, state, sight);
    return reply(200, say(said.chat, typeof added === "string" ? WORDS.full : sight ? WORDS.helping : WORDS.watching));
  }

  private add(vault: string, subscription: Address, state: VaultState, sight: string | null): Promise<number | "vault-full" | "full"> {
    return this.locked(async () => {
      const now = this.deps.now();
      const key = PREFIX + vault;
      const record = await this.deps.store.get<VaultRecord>(key) ?? { state, subscribers: [] };
      record.subscribers = this.live(record);
      // Whoever was already watching hears about what this fresh look found.
      this.advance(record, state);
      const expiresAt = now + LIMITS.lifetimeMs;
      const known = record.subscribers.find((s) => s.endpoint === subscription.endpoint);
      if (known) {
        Object.assign(known, subscription, { expiresAt }, sight ? { sight } : {});
      } else {
        if (record.subscribers.length >= LIMITS.perVault) return "vault-full";
        let total = 0;
        for (const other of (await this.records()).values()) total += this.live(other).length;
        if (total >= LIMITS.total) return "full";
        const added: Subscriber = { ...subscription, expiresAt, outbox: [], ...(sight ? { sight } : {}) };
        // From before, only this is still worth an alert: money already waiting to leave, and somebody who called for help.
        this.queue(added, [...queuedTransfers(record.state), ...(helps(record, added) ? hiddenAlarm(record.guard, record.state.ledger) : [])], record);
        // A browser has just been sent its first message.
        if (chatOf(added.endpoint) === null) for (const m of added.outbox) m.notBefore = Math.max(m.notBefore, now + LIMITS.apartMs);
        record.subscribers.push(added);
      }
      await this.save(key, record);
      await this.wake(now + (record.subscribers.some((s) => s.outbox.length) ? LIMITS.apartMs : LIMITS.pollMs));
      return expiresAt;
    });
  }

  private remove(vault: string, endpoint: string): Promise<void> {
    return this.locked(async () => {
      const key = PREFIX + vault;
      const record = await this.deps.store.get<VaultRecord>(key);
      if (!record) return;
      record.subscribers = this.live(record).filter((s) => s.endpoint !== endpoint);
      await this.save(key, record);
      if (!(await this.records()).size) await this.deps.store.deleteAlarm();
    });
  }

  /** Requests this round has already used. */
  private spent = 0;
  private readonly roundFetch: FetchLike = (url, init) => {
    this.spent += 1;
    return this.deps.rpcFetch(url, init);
  };

  /** One round: forget the expired, look at every watched vault, freeze what has to be frozen, send what is waiting. */
  async alarm(): Promise<void> {
    // First, so that nothing that goes wrong below can end the chain.
    await this.deps.store.setAlarm(this.deps.now() + LIMITS.pollMs);
    this.spent = 0;
    // When this fails, the next round looks again, from the same remembered state.
    const due = await this.poll().catch(() => null);
    if (due) this.spent += LIMITS.requestsPerFreeze;
    // Neither waits for the other. A freeze that does not work is tried again every round, and what was not marked as sent stays in the outbox.
    await Promise.allSettled([due && this.freeze(due), this.flush()]);
    await this.locked(async () => {
      if (!(await this.records()).size) await this.deps.store.deleteAlarm();
    });
  }

  /** The vault whose hidden alarm has waited longest past its time, if any. */
  private async nextToFreeze(found: Map<string, VaultState | null>): Promise<Due | null> {
    const due = [...await this.records()].flatMap(([key, { guard, state }]) => {
      const vault = key.slice(PREFIX.length);
      const now = found.get(vault);
      return guard?.alarm && now?.freeze === "none" && now.epoch === state.epoch && guard.alarm.freezeAt <= now.ledger ? [{ vault, at: guard.alarm.freezeAt }] : [];
    });
    return due.sort((a, b) => a.at - b.at)[0] ?? null;
  }

  private async freeze({ vault }: Due): Promise<void> {
    const signed = parseFreeze(await this.deps.store.get<string>(FREEZE + vault));
    if (!signed) return;
    let left: number = LIMITS.requestsPerFreeze;
    await within(FREEZE_MS, this.deps.freeze.send(vault, signed, (url, init) => {
      if (left-- <= 0) throw new Error("the next round goes on");
      return this.deps.rpcFetch(url, init);
    }));
  }

  /** Returns the vault to freeze in this round, if any. Such a round searches for nothing: it needs the requests. */
  private async poll(): Promise<Due | null> {
    const wanted = await this.locked(async () => {
      const list: Array<{ vault: string; balance: boolean }> = [];
      for (const [key, record] of await this.records()) {
        const live = this.live(record);
        // One with an open alarm goes on until that is dealt with.
        const over = record.guard && !record.guard.alarm && record.guard.until <= this.deps.now();
        if (over) delete record.guard;
        if (over || live.length !== record.subscribers.length) await this.save(key, { ...record, subscribers: live });
        if (live.length || record.guard) list.push({ vault: key.slice(PREFIX.length), balance: record.state.transfers.length > 0 });
      }
      return list;
    });
    if (!wanted.length) return null;
    const found = await readVaults(this.deps.net, this.roundFetch, wanted);
    if (found.size) this.lastCheck = this.deps.now();
    const due = await this.nextToFreeze(found);
    if (!due) await this.whoFroze(found);
    for (const [vault, state] of found) {
      // Missing or archived: keep what is known and look again.
      if (!state) continue;
      await this.locked(async () => {
        const key = PREFIX + vault;
        const record = await this.deps.store.get<VaultRecord>(key);
        if (!record) return;
        if (this.advance(record, state)) await this.save(key, record);
      });
    }
    // The network can show that a vault has changed a moment before it shows the payment itself.
    if (!due && !(await this.lookForHidden(found))) await this.wake(this.deps.now() + LIMITS.apartMs);
    return due;
  }

  /**
   * Alarms hidden in what the owners of guarded vaults have signed since the last look. Only a vault that has changed is
   * searched. This comes after the public news, which goes out alone if the network does not answer here.
   * Returns whether everything that changed has been searched.
   */
  private async lookForHidden(found: Map<string, VaultState | null>): Promise<boolean> {
    const rpc = new Rpc(this.deps.net.rpcUrl, this.roundFetch);
    const guarded = [...await this.records()].flatMap(([key, { guard }]) => {
      const vault = key.slice(PREFIX.length);
      const state = found.get(vault);
      return guard && state && mustLook(guard, state) ? [{ key, vault, guard, state }] : [];
    });
    guarded.sort((a, b) => a.guard.looked - b.guard.looked);
    const done = await Promise.all(guarded.slice(0, LIMITS.looksPerRound).map(async ({ key, vault, guard, state }) => {
      const seen = await within(LOOK_MS, look(rpc, this.deps.net.passphrase, vault, guard, state));
      if (!seen) return false;
      await this.locked(async () => {
        const record = await this.deps.store.get<VaultRecord>(key);
        // Changed hands meanwhile: the next round looks again.
        if (record?.guard?.sight !== guard.sight || record.state.epoch !== state.epoch) return;
        // A helper may have asked for the freeze while this look was on its way.
        if (seen.alarm && record.guard.alarm?.freezeAt === 0) seen.alarm.freezeAt = 0;
        const alerts = guard.alarm ? [] : hiddenAlarm(seen, state.ledger);
        record.guard = { ...seen, until: record.guard.until, lasts: record.guard.lasts };
        if (state.freeze !== "none") delete record.guard.alarm;
        else for (const s of record.subscribers) if (helps(record, s)) this.queue(s, alerts, record);
        await this.save(key, record);
      });
      return !mustLook(seen, state);
    }));
    return done.length === guarded.length && done.every(Boolean);
  }

  /**
   * A freeze by the alarm PIN means that somebody may be forcing the owner. The vault does not say which
   * key froze it, but the transaction does. It is asked every round, because the alarm PIN may also be
   * used on a vault that is already frozen.
   */
  private async whoFroze(found: Map<string, VaultState | null>): Promise<void> {
    const frozen: Array<{ vault: string; state: VaultState; alarmKey: string }> = [];
    for (const [vault, state] of found) {
      if (state?.freeze !== "panic" || !state.alarmKey) {
        this.asked.delete(vault);
        continue;
      }
      if (!(await this.deps.store.get<VaultRecord>(PREFIX + vault))?.state.forced) frozen.push({ vault, state, alarmKey: state.alarmKey });
    }
    frozen.sort((a, b) => (this.asked.get(a.vault) ?? 0) - (this.asked.get(b.vault) ?? 0));
    const rpc = new Rpc(this.deps.net.rpcUrl, this.roundFetch);
    await Promise.all(frozen.slice(0, LIMITS.originsPerRound).map(async ({ vault, state, alarmKey }) => {
      this.asked.set(vault, this.deps.now());
      // No answer: the plain news goes out now, and the next round asks again.
      if (await within(LOOK_MS, frozenBy(rpc, vault, fromHex(alarmKey), state.ledger))) state.forced = true;
    }));
  }

  /**
   * A browser gets one message a round, whatever vault it is about. Chrome on Android handles every push in the same
   * job: one that comes while the phone still wakes up for another takes its place, and only one of them is ever shown.
   * On a real phone that was the alarm.
   */
  private async flush(): Promise<void> {
    const vapid = await this.keys();
    const now = this.deps.now();
    const due: Errand[] = [];
    for (const [key, record] of await this.records()) {
      for (const to of this.live(record)) {
        const reachable = chatOf(to.endpoint) !== null ? !!this.deps.secrets.telegram : vapid !== null;
        const items = reachable ? ready(to.outbox, now) : [];
        if (items.length) due.push({ vault: key.slice(PREFIX.length), to, items });
      }
    }
    const since = ({ items }: Errand) => Math.min(...items.map((m) => m.notBefore));
    // After the calls for help the longest waiting, so a failing service cannot keep the others out.
    due.sort((a, b) => Number(urgent(b.items[0]!)) - Number(urgent(a.items[0]!)) || since(a) - since(b));
    const told = new Set<string>();
    const turns = due.filter(({ to }) => chatOf(to.endpoint) !== null || (!told.has(to.endpoint) && told.add(to.endpoint)));
    let budget: number = Math.max(LIMITS.requestsPerRound - this.spent, LIMITS.sendsPerRound);
    while (turns.length && budget > 0) {
      // Six at a time is what a worker may hold open.
      const batch = turns.splice(0, Math.min(6, budget));
      budget -= await this.sendBatch(vapid, batch, budget);
    }
  }

  private hand(vapid: Vapid | null, to: Subscriber, item: Message, vault: string, now: number): Promise<Delivery> {
    const chat = chatOf(to.endpoint);
    const { kind, amount, at } = item;
    return chat !== null
      ? send(this.deps.pushFetch, this.deps.secrets.telegram!, chat, { kind, amount, at, vault, rings: item.rings !== undefined || !!item.again }, now)
      : deliver(this.deps.pushFetch, vapid!, to as Subscription, { kind, amount, at, item: item.item, vault }, now);
  }

  private async sendBatch(vapid: Vapid | null, batch: Errand[], budget: number): Promise<number> {
    let used = 0;
    await Promise.all(batch.map(async ({ vault, to, items }) => {
      for (const item of items) {
        const now = this.deps.now();
        const stale = now - item.createdAt > LIMITS.messageMs;
        if (!stale && used >= budget) return;
        if (!stale) used += 1;
        const result = stale ? "drop" : await this.hand(vapid, to, item, vault, now);
        await this.settle(vault, to.endpoint, item.id, result);
        if (result === "gone" || result === "retry" || (!stale && chatOf(to.endpoint) === null)) return;
      }
    }));
    // At least one, so that a batch of stale messages cannot loop for ever.
    return Math.max(1, used);
  }

  private settle(vault: string, endpoint: string, id: string, result: Delivery): Promise<void> {
    return this.locked(async () => {
      const key = PREFIX + vault;
      const record = await this.deps.store.get<VaultRecord>(key);
      const subscriber = record?.subscribers.find((s) => s.endpoint === endpoint);
      if (!record || !subscriber) return;
      if (result === "gone") record.subscribers = record.subscribers.filter((s) => s !== subscriber);
      else if (result === "retry") {
        for (const item of subscriber.outbox) {
          if (item.id !== id) continue;
          item.attempts += 1;
          item.notBefore = this.deps.now() + Math.min(LIMITS.pollMs * 2 ** (item.attempts - 1), 15 * 60_000);
        }
      } else {
        const item = subscriber.outbox.find((m) => m.id === id);
        // Rings again next round, as long as it is true and nobody has answered.
        if (result === "sent" && item?.rings && item.rings > 1) Object.assign(item, { again: true, rings: item.rings - 1, notBefore: this.deps.now() + LIMITS.pollMs / 2 });
        else subscriber.outbox = subscriber.outbox.filter((m) => m.id !== id);
      }
      await this.save(key, record);
    });
  }
}

/** For helpers only. */
const hiddenAlarm = (guard: Guard | undefined, ledger: number): Alert[] =>
  guard?.alarm ? [{ kind: "hidden-alarm", amount: guard.alarm.cents, left: Math.max(0, guard.alarm.freezeAt - ledger) }] : [];

/** The answer, or null when it fails or takes longer: other alerts are waiting behind it. */
async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work.catch(() => null), new Promise<null>((done) => { timer = setTimeout(() => done(null), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** The body as text, or null once it is longer than allowed, whatever its headers claimed. */
async function readLimited(request: Request, limit: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return new TextDecoder().decode(all);
}
