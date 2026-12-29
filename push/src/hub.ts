/**
 * The service itself: subscriptions, the last state of each watched vault, and the messages still to
 * be delivered. A vault's state and its outboxes are one record, so an alert is queued in the same
 * write that remembers the state it came from: none is lost, none is queued twice.
 */
import type { VaultNetwork } from "../../sdk/src/network";
import { Rpc, type FetchLike } from "../../sdk/src/rpc";
import { fromHex } from "../../sdk/src/bytes";
import { frozenBy } from "../../sdk/src/who-froze";
import { readVaults } from "./chain";
import { alertsBetween, changed, queuedTransfers, type Alert, type VaultState } from "./diff";
import { MAILBOX, Mailbox, isBox } from "./mailbox";
import { allowedEndpoint, allowedOrigin, hashed, isVaultAddress, parseSubscription, rateBucket, type Subscription } from "./validate";
import { acknowledge, chatOf, endpointOfChat, say, send, understand, webhookSecret, WORDS } from "./telegram";
import { deliver, loadVapid, type Delivery, type PushFetch, type Vapid } from "./webpush";

export const LIMITS = {
  perVault: 20,
  total: 500,
  bodyBytes: 4096,
  updateBytes: 16_384,
  lifetimeMs: 7 * 24 * 3600_000,
  pollMs: 20_000,
  requestsPerMinute: 30,
  /** Keeps one alarm inside the subrequest limit of the smallest plan; the rest go next time. */
  sendsPerAlarm: 40,
  /** Vaults per alarm that are asked who froze them: each costs a few requests of the same limit. */
  looksPerAlarm: 3,
  /** An undelivered alert older than this is no longer news. */
  messageMs: 24 * 3600_000,
  outbox: 30,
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
export type Subscriber = Address & { expiresAt: number; outbox: Message[] };
export interface VaultRecord { state: VaultState; subscribers: Subscriber[] }

export interface HubDeps {
  store: Store;
  net: VaultNetwork;
  rpcFetch: FetchLike;
  pushFetch: PushFetch;
  now(): number;
  secrets: { privateKey?: string; subject?: string; telegram?: string };
}

const PREFIX = "vault:";
const LOOK_MS = 6_000;
/**
 * An alert, and when to say it again. Chrome on Android holds an alert back while the phone sleeps, keeps only the
 * latest one it held, and on some phones shows that only when something else wakes it. So what still matters is
 * repeated: a payment that waits a day after 1, 6, 12 and 20 hours, one that waits 10 minutes after 5 and 8, a forced owner after 2, 10 and 30.
 * A Telegram chat can do better: there the first one rings until it is answered, and only what comes after that is repeated.
 */
function messages({ left, ...alert }: Alert, now: number, ledgerSeconds: number, chat: boolean): Message[] {
  const wait = left === undefined ? null : left * ledgerSeconds * 1000;
  const rings = chat && (alert.kind === "forced" || alert.kind === "transfer-queued");
  const again = alert.kind === "forced" ? [2, 10, 30].map((m) => m * 60_000)
    : alert.kind === "transfer-queued" && wait !== null ? [1 / 24, 1 / 4, 1 / 2, 5 / 6].map((part) => wait * part).filter((ms) => ms >= 4 * 60_000) : [];
  return [0, ...again.filter((ms) => !rings || ms > LIMITS.rings * LIMITS.pollMs)].map((later) => ({
    ...alert, ...(wait === null ? {} : { at: now + wait }), ...(later ? { again: true } : rings ? { rings: LIMITS.rings } : {}),
    id: crypto.randomUUID(), createdAt: now + later, attempts: 0, notBefore: now + later,
  }));
}
const stillTrue = (m: Message, state: VaultState): boolean =>
  !m.again || (m.kind === "forced" ? state.forced : state.transfers.some((t) => t.id === m.item));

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

  constructor(private readonly deps: HubDeps) {
    this.mailbox = new Mailbox(deps.store, deps.now);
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
    if (record.subscribers.length) await this.deps.store.put(key, record);
    else await this.deps.store.delete(key);
  }

  private live(record: VaultRecord): Subscriber[] {
    return record.subscribers.filter((s) => s.expiresAt > this.deps.now());
  }

  /** Moves a record to a newer state and queues what that means for everyone already on it. */
  private advance(record: VaultRecord, next: VaultState): boolean {
    const before = record.state;
    // Who froze it is only looked up now and then; what is known holds until the vault is open again.
    if (next.freeze === "panic" && before.freeze === "panic" && before.forced) next = { ...next, forced: true };
    if (next.ledger < before.ledger || !changed(before, next)) return false;
    const alerts = alertsBetween(before, next);
    const now = this.deps.now();
    for (const subscriber of record.subscribers) {
      const waiting = subscriber.outbox.filter((m) => stillTrue(m, next));
      subscriber.outbox = [...waiting, ...alerts.flatMap((a) => messages(a, now, this.deps.net.ledgerSeconds, chatOf(subscriber.endpoint) !== null))].slice(-LIMITS.outbox);
    }
    record.state = next;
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
    if (path !== "/subscribe" && path !== "/unsubscribe") return fail(404, "not-found");
    if (request.method !== "POST") return fail(405, "method");
    // The page is the only caller, and a browser always names it.
    if (!allowedOrigin(origin)) return fail(403, "origin");
    if (await this.limited(ip)) return fail(429, "rate");
    const text = await readLimited(request, LIMITS.bodyBytes);
    if (text === null) return fail(413, "too-large");
    let body: { vault?: unknown; subscription?: unknown; endpoint?: unknown; hello?: unknown };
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
    const subscription = await parseSubscription(body.subscription);
    if (!subscription) return fail(400, "bad-subscription");
    const vapid = await this.keys();
    if (!vapid) return fail(503, "not-configured");

    const state = (await readVaults(this.deps.net, this.deps.rpcFetch, [{ vault, balance: true }])).get(vault);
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
    const added = await this.add(vault, subscription, state);
    return typeof added === "string" ? fail(409, added) : reply(200, { ok: true, expiresAt: added });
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
    const state = (await readVaults(this.deps.net, this.deps.rpcFetch, [{ vault: said.vault, balance: true }])).get(said.vault);
    if (!state) return reply(200, say(said.chat, state === null ? WORDS.unknown : WORDS.later));
    const added = await this.add(said.vault, { endpoint }, state);
    return reply(200, say(said.chat, typeof added === "string" ? WORDS.full : WORDS.watching));
  }

  private add(vault: string, subscription: Address, state: VaultState): Promise<number | "vault-full" | "full"> {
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
        Object.assign(known, subscription, { expiresAt });
      } else {
        if (record.subscribers.length >= LIMITS.perVault) return "vault-full";
        let total = 0;
        for (const other of (await this.records()).values()) total += this.live(other).length;
        if (total >= LIMITS.total) return "full";
        // The one thing from before that is still worth an alert: money already waiting to leave.
        record.subscribers.push({ ...subscription, expiresAt, outbox: queuedTransfers(record.state).flatMap((a) => messages(a, now, this.deps.net.ledgerSeconds, chatOf(subscription.endpoint) !== null)) });
      }
      await this.save(key, record);
      await this.wake(record.subscribers.some((s) => s.outbox.length) ? now : now + LIMITS.pollMs);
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

  /** One round: forget the expired, look at every watched vault, send what is waiting. */
  async alarm(): Promise<void> {
    // First, so that nothing that goes wrong below can end the chain.
    await this.deps.store.setAlarm(this.deps.now() + LIMITS.pollMs);
    try {
      await this.poll();
    } catch {
      /* the next round looks again, from the same remembered state */
    }
    try {
      await this.flush();
    } catch {
      /* what was not marked as sent stays in the outbox */
    }
    await this.locked(async () => {
      if (!(await this.records()).size) await this.deps.store.deleteAlarm();
    });
  }

  private async poll(): Promise<void> {
    const wanted = await this.locked(async () => {
      const list: Array<{ vault: string; balance: boolean }> = [];
      for (const [key, record] of await this.records()) {
        const live = this.live(record);
        if (live.length !== record.subscribers.length) await this.save(key, { ...record, subscribers: live });
        if (live.length) list.push({ vault: key.slice(PREFIX.length), balance: record.state.transfers.length > 0 });
      }
      return list;
    });
    if (!wanted.length) return;
    const found = await readVaults(this.deps.net, this.deps.rpcFetch, wanted);
    if (found.size) this.lastCheck = this.deps.now();
    await this.lookForAlarms(found);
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
  }

  /** Requests this round has already used for looking. */
  private spent = 0;

  /**
   * A freeze by the alarm PIN means that somebody may be forcing the owner. The vault does not say which
   * key froze it, but the transaction does. It is asked every round, because the alarm PIN may also be
   * used on a vault that is already frozen.
   */
  private async lookForAlarms(found: Map<string, VaultState | null>): Promise<void> {
    const frozen: Array<{ vault: string; state: VaultState; alarmKey: string }> = [];
    for (const [vault, state] of found) {
      if (state?.freeze !== "panic" || !state.alarmKey) {
        this.asked.delete(vault);
        continue;
      }
      if (!(await this.deps.store.get<VaultRecord>(PREFIX + vault))?.state.forced) frozen.push({ vault, state, alarmKey: state.alarmKey });
    }
    this.spent = 0;
    frozen.sort((a, b) => (this.asked.get(a.vault) ?? 0) - (this.asked.get(b.vault) ?? 0));
    const rpc = new Rpc(this.deps.net.rpcUrl, (url, init) => {
      this.spent += 1;
      return this.deps.rpcFetch(url, init);
    });
    await Promise.all(frozen.slice(0, LIMITS.looksPerAlarm).map(async ({ vault, state, alarmKey }) => {
      this.asked.set(vault, this.deps.now());
      // No answer: the plain news goes out now, and the next round asks again.
      if (await within(LOOK_MS, frozenBy(rpc, vault, fromHex(alarmKey), state.ledger))) state.forced = true;
    }));
  }

  private async flush(): Promise<void> {
    const vapid = await this.keys();
    const now = this.deps.now();
    const due: Array<{ vault: string; subscriber: Subscriber }> = [];
    for (const [key, record] of await this.records()) {
      for (const subscriber of this.live(record)) {
        const reachable = chatOf(subscriber.endpoint) !== null ? !!this.deps.secrets.telegram : vapid !== null;
        if (reachable && subscriber.outbox.some((m) => m.notBefore <= now)) due.push({ vault: key.slice(PREFIX.length), subscriber });
      }
    }
    const since = (s: Subscriber) => Math.min(...s.outbox.map((m) => m.notBefore));
    // Longest waiting first, so a failing service cannot keep the others out.
    due.sort((a, b) => since(a.subscriber) - since(b.subscriber));
    let budget: number = Math.max(LIMITS.sendsPerAlarm - this.spent, 10);
    while (due.length && budget > 0) {
      // Six at a time is what a worker may hold open.
      const batch = due.splice(0, Math.min(6, budget));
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

  private async sendBatch(vapid: Vapid | null, batch: Array<{ vault: string; subscriber: Subscriber }>, budget: number): Promise<number> {
    let used = 0;
    await Promise.all(batch.map(async ({ vault, subscriber }) => {
      for (const item of subscriber.outbox) {
        const now = this.deps.now();
        // News keeps its order behind one that has to be tried again. A reminder for later holds nothing up.
        if (item.notBefore > now) {
          if (item.again) continue;
          return;
        }
        const stale = now - item.createdAt > LIMITS.messageMs;
        if (!stale && used >= budget) return;
        if (!stale) used += 1;
        const result = stale ? "drop" : await this.hand(vapid, subscriber, item, vault, now);
        await this.settle(vault, subscriber.endpoint, item.id, result);
        if (result === "gone" || result === "retry") return;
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
