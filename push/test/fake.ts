/** A stand-in for testnet, a push service, a browser's keys and Durable Object storage. */
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { authDigest, boundPayload, signaturePayload } from "../../sdk/src/auth";
import { BACKUP_CONTEXT, backupKey } from "../../sdk/src/backup";
import { concat, fromBase64Url, toBase64, toBase64Url, toHex, utf8 } from "../../sdk/src/bytes";
import type { ChainPort } from "../../sdk/src/chain";
import { vaultCalls } from "../../sdk/src/contract";
import { signFreeze } from "../../sdk/src/freeze";
import { alarmNumber, alarmSight } from "../../sdk/src/hidden-alarm";
import { balanceLedgerKey, instanceLedgerKey } from "../../sdk/src/instance";
import { TESTNET, type VaultNetwork } from "../../sdk/src/network";
import { XdrWriter, encodeAuthEntry, encodeInvocation, sc, writeAddress, writeScVal, type AuthEntry, type ScVal } from "../../sdk/src/xdr";
import { encodeStrKey } from "../../sdk/src/bytes";
import type { Store } from "../src/front";
import { Hub } from "../src/hub";
import { webhookSecret } from "../src/telegram";
import { loadVapid } from "../src/webpush";

export const HASH = "ab".repeat(32);
export const NET: VaultNetwork = { ...TESTNET, contracts: { ...TESTNET.contracts, vaultWasmHash: HASH } };
export const DOLLAR = NET.dollar.contract;
export const ORIGIN = "https://rob-this-vault.blackcat.co.ke";
export const vaultAddress = (n: number): string => {
  const payload = new Uint8Array(32);
  new DataView(payload.buffer).setUint32(0, n + 1);
  return encodeStrKey("contract", payload);
};

export interface FakeVault {
  owner: number;
  freeze: 0 | 1 | 2;
  transfers: Array<{ id: number; cents: number; at: number; token?: string }>;
  changes: number[];
  recovery: number | null;
  cents: number;
  hash?: string;
  liveUntil?: number;
  /** The vault has a second freeze key: the alarm PIN's. */
  alarmPin?: boolean;
  /** Who froze it and in what order, or "unknown" when the network does not answer that. */
  frozenBy?: Array<"card" | "alarm" | "opened"> | "unknown";
  /** The secret behind the alarm PIN's key, where a test needs the real one. */
  alarmSeed?: Uint8Array;
  /** Goes up whenever the vault leaves a freeze. */
  epoch?: number;
  /** What the owner signed, and when. */
  signed?: Array<{ ledger: number; event: "transfer_queued" | "owner_spend"; envelope: Uint8Array }>;
}
export const calm = (patch: Partial<FakeVault> = {}): FakeVault =>
  ({ owner: 1, freeze: 0, transfers: [], changes: [], recovery: null, cents: 10_000, ...patch });

const stroops = (cents: number) => sc.i128(BigInt(cents) * 100_000n);
const key = (n: number) => sc.struct({ kind: sc.u32(0), public_key: sc.bytes(Uint8Array.from({ length: 65 }, (_, i) => (i ? n : 4))) });
const CARD = 21;
const ALARM = 22;
const known = new Map<string, Uint8Array>();
function publicKey(seed: Uint8Array): Uint8Array {
  if (!known.has(toHex(seed))) known.set(toHex(seed), backupKey(seed));
  return known.get(toHex(seed))!;
}
const epochOf = (vault: FakeVault) => new Uint8Array(32).fill(vault.epoch ?? 1);
/** The rule that the vault made for its alarm PIN. */
const ALARM_RULE = 8;
/** What the vault says to a signature, for real: by its alarm key, over its present epoch. */
function takes(address: string, vault: FakeVault, { credentials, invocation }: AuthEntry): boolean {
  const [, signers] = (credentials!.signature as { v: Array<[ScVal, { v: Array<[{ v: ScVal[] }, { v: Uint8Array }]> }]> }).v;
  const [[key, bytes]] = signers![1].v as [[{ v: ScVal[] }, { v: Uint8Array }]];
  const digest = authDigest(address, boundPayload(epochOf(vault), signaturePayload(NET.passphrase, credentials!, invocation)), [ALARM_RULE]);
  return toHex((key.v[2] as { v: Uint8Array }).v) === toHex(publicKey(vault.alarmSeed!))
    && ml_dsa65.verify(bytes.v.slice(1952), digest, bytes.v.slice(0, 1952), { context: BACKUP_CONTEXT });
}
const alarmKey = (vault: FakeVault) => (vault.alarmSeed ? sc.struct({ kind: sc.u32(0), public_key: sc.bytes(publicKey(vault.alarmSeed)) }) : key(ALARM));
const map = (entries: Array<[number, ScVal]>): ScVal => ({ t: "map", v: entries.map(([id, v]) => [sc.u32(id), v]) });

function entry(contract: string, value: (w: XdrWriter) => void, at: ScVal): Uint8Array {
  const w = new XdrWriter().u32(6).u32(0);
  writeAddress(w, contract);
  writeScVal(w, at).u32(1);
  value(w);
  return w.bytes();
}

export function instanceEntry(address: string, vault: FakeVault): Uint8Array {
  const storage: Array<[string, ScVal]> = [
    ["Owner", sc.struct({ key: key(vault.owner), rule_id: sc.u32(0) })],
    ["Policy", sc.struct({ token: sc.address(DOLLAR) })],
    ["AuthEpoch", sc.bytes(epochOf(vault))],
  ];
  storage.push(["FreezeKeys", sc.vec([key(CARD), ...(vault.alarmPin || vault.alarmSeed ? [alarmKey(vault)] : [])].map((k, i) => sc.struct({ key: k, rule_id: sc.u32(7 + i) })))]);
  if (vault.freeze) storage.push(["Freeze", sc.u32(vault.freeze)]);
  if (vault.transfers.length || vault.changes.length) {
    storage.push(["Queue", sc.struct({
      transfers: map(vault.transfers.map((t) => [t.id, sc.struct({
        token: sc.address(t.token ?? DOLLAR), to: sc.address(vaultAddress(999)), amount: stroops(t.cents),
        executable_at_ledger: sc.u32(t.at), expires_at_ledger: sc.u32(t.at + 120_960),
      })])),
      changes: map(vault.changes.map((id) => [id, sc.struct({
        change: sc.vec([sc.symbol("RaiseDailyCap"), stroops(10_000)]), executable_at_ledger: sc.u32(5000), expires_at_ledger: sc.u32(9000),
      })])),
    })]);
  }
  if (vault.recovery !== null) {
    storage.push(["Pending", sc.struct({ new_owner: key(7), initiator: sc.vec([sc.symbol("RecoveryKey")]), executable_at_ledger: sc.u32(vault.recovery) })]);
  }
  return entry(address, (w) => {
    w.u32(19).u32(0).opaque(Uint8Array.from((vault.hash ?? HASH).match(/../g)!, (h) => parseInt(h, 16)));
    w.u32(1).u32(storage.length);
    for (const [name, value] of storage) writeScVal(writeScVal(w, sc.vec([sc.symbol(name)])), value);
  }, { t: "instanceKey" });
}

export const balanceEntry = (address: string, cents: number): Uint8Array =>
  entry(DOLLAR, (w) => writeScVal(w, sc.struct({ amount: stroops(cents), authorized: sc.bool(true), clawback: sc.bool(false) })),
    sc.vec([sc.symbol("Balance"), sc.address(address)]));

export class FakeRpc {
  vaults = new Map<string, FakeVault>();
  ledger = 1000;
  /** How many keys each call asked for. */
  calls: number[] = [];
  /** Requests that asked who froze a vault, or what its owner signed. */
  looks = 0;
  /** So many times the network does not know a payment yet, although the vault shows it. */
  behind = 0;
  private readonly places = new Map<string, string[]>();

  /** The owner pays, in the next ledger: at once, or into the queue until ledger `at`. With `alarm`, the way the alarm PIN does it. */
  pay(address: string, { cents = 8500, at, alarm = false }: { cents?: number; at?: number; alarm?: boolean } = {}): void {
    const vault = this.vaults.get(address)!;
    const invocation = encodeInvocation(vaultCalls(address).queueTransfer(DOLLAR, vaultAddress(999), BigInt(cents) * 100_000n));
    const signed = { address, expirationLedger: this.ledger + 100, invocation };
    const nonce = alarm ? alarmNumber(vault.alarmSeed!, NET.passphrase, signed, { lat: -1.2894, lon: 36.8172, within: 20 }) : crypto.getRandomValues(new BigInt64Array(1))[0]!;
    const auth = encodeAuthEntry({ credentials: { version: 1, address, nonce, signatureExpirationLedger: signed.expirationLedger, signature: sc.void() }, invocation });
    vault.signed ??= [];
    vault.signed.push({ ledger: this.ledger + 1, event: at ? "transfer_queued" : "owner_spend", envelope: concat(new Uint8Array(40), auth, new Uint8Array(12)) });
    if (at) vault.transfers = [...vault.transfers, { id: vault.signed.length, cents, at }];
    else vault.cents -= cents;
  }

  private origin(method: string, params: { startLedger?: number; endLedger?: number; filters?: Array<{ contractIds: string[] }>; hash?: string }) {
    const reply = (result: object) => ({ ok: true, status: 200, json: async () => ({ result: { latestLedger: this.ledger, ...result } }) });
    const xdr = (v: ScVal) => toBase64(writeScVal(new XdrWriter(), v).bytes());
    if (method === "getEvents") {
      const address = params.filters![0]!.contractIds[0]!;
      // Like the real server: it looks through 10,000 ledgers from the start and says nothing about the rest.
      const reached = Math.min(params.endLedger ?? Infinity, params.startLedger! + 10_000);
      if (reached <= this.ledger || params.startLedger! > this.ledger) return reply({ events: [] });
      const { frozenBy: by = [], signed = [] } = this.vaults.get(address)!;
      if (by === "unknown") return { ok: false, status: 400, json: async () => ({ error: { message: "no history here" } }) };
      const paid = signed.map((s, i) => ({ ...s, i })).filter((s) => s.ledger >= params.startLedger! && s.ledger < reached);
      return reply({ events: [...paid.map(({ ledger, event, i }) => ({
        ledger, ledgerClosedAt: "", id: `paid-${i}`, txHash: `${address}:paid:${i}`, topic: [xdr(sc.symbol(event))], value: xdr(sc.void()),
      })), ...by.map((who, i) => ({
        ledger: this.ledger, ledgerClosedAt: "", id: String(i), txHash: `${address}:${who}:${i}`,
        topic: [xdr(sc.symbol("frozen_changed"))], value: xdr(sc.struct({ frozen: sc.bool(who !== "opened") })),
      }))] });
    }
    const [where, what, nth] = params.hash!.split(":");
    if (what === "paid" && this.behind > 0) {
      this.behind -= 1;
      return reply({ status: "NOT_FOUND" });
    }
    if (what === "paid") return reply({ status: "SUCCESS", envelopeXdr: toBase64(this.vaults.get(where!)!.signed![Number(nth)]!.envelope) });
    // The signer's key sits in the signature, somewhere inside the transaction.
    const signature = what === "alarm" ? alarmKey(this.vaults.get(where!)!) : key(CARD);
    const freeze = encodeAuthEntry({ credentials: { version: 1, address: where!, nonce: 7n, signatureExpirationLedger: 9, signature }, invocation: encodeInvocation(vaultCalls(where!).setFrozen(true)) });
    return reply({ status: "SUCCESS", envelopeXdr: toBase64(concat(new Uint8Array(40), freeze, new Uint8Array(12))) });
  }

  /** Overrides the next answers: "down", or a body of the test's choosing. */
  broken: "down" | { body: unknown } | null = null;

  fetch = async (_url: string, init?: { body?: string }) => {
    const { method, params } = JSON.parse(init!.body!) as { method: string; params: { keys: string[]; startLedger?: number; endLedger?: number; filters?: Array<{ contractIds: string[] }>; hash?: string } };
    if (method !== "getLedgerEntries") {
      this.looks += 1;
      return this.origin(method, params);
    }
    this.calls.push(params.keys.length);
    if (this.broken === "down") return { ok: false, status: 500, json: async () => ({ error: { message: "out of order" } }) };
    if (this.broken) {
      const { body } = this.broken;
      return { ok: true, status: 200, json: async () => body };
    }
    const asked = new Set(params.keys);
    const all = new Map<string, { xdr: string; liveUntilLedgerSeq: number; lastModifiedLedgerSeq?: number }>();
    for (const [address, vault] of this.vaults) {
      if (!this.places.has(address)) this.places.set(address, [instanceLedgerKey(address), balanceLedgerKey(DOLLAR, address)].map(toBase64));
      const [instance, balance] = this.places.get(address) as [string, string];
      if (!asked.has(instance) && !asked.has(balance)) continue;
      const liveUntilLedgerSeq = vault.liveUntil ?? this.ledger + 1000;
      all.set(instance, { xdr: toBase64(instanceEntry(address, vault)), liveUntilLedgerSeq, lastModifiedLedgerSeq: vault.signed?.at(-1)?.ledger ?? 1 });
      all.set(balance, { xdr: toBase64(balanceEntry(address, vault.cents)), liveUntilLedgerSeq });
    }
    const entries = params.keys.filter((k) => all.has(k)).map((k) => ({ key: k, ...all.get(k)! }));
    return { ok: true, status: 200, json: async () => ({ result: { entries, latestLedger: this.ledger } }) };
  };
}

export class FakeStore implements Store {
  data = new Map<string, unknown>();
  alarmAt: number | null = null;
  async get<T>(k: string) { return structuredClone(this.data.get(k)) as T | undefined; }
  async put<T>(k: string, v: T) { this.data.set(k, structuredClone(v)); }
  async delete(k: string) { this.data.delete(k); }
  async list<T>({ prefix }: { prefix: string }) {
    return new Map([...this.data].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v) as T]));
  }
  async getAlarm() { return this.alarmAt; }
  async setAlarm(at: number) { this.alarmAt = at; }
  async deleteAlarm() { this.alarmAt = null; }
}

/** A browser's side of one subscription: its keys, and how it opens what it is sent. */
export async function device(endpoint: string) {
  const keys = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey) as ArrayBuffer);
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    subscription: { endpoint, p256dh: toBase64Url(publicKey), auth: toBase64Url(auth) },
    json: { endpoint, expirationTime: null, keys: { p256dh: toBase64Url(publicKey), auth: toBase64Url(auth) } },
    open: (body: Uint8Array) => decrypt(body, keys.privateKey, publicKey, auth),
  };
}

export async function decrypt(body: Uint8Array, privateKey: CryptoKey, publicKey: Uint8Array, auth: Uint8Array): Promise<string> {
  const salt = body.slice(0, 16);
  const sender = body.slice(21, 21 + body[20]!);
  const hkdf = async (s: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: s as BufferSource, info: info as BufferSource },
    await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]), n * 8));
  const theirs = await crypto.subtle.importKey("raw", sender, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(utf8("WebPush: info\0"), publicKey, sender), 32);
  const cek = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16) as BufferSource, "AES-GCM", false, ["decrypt"]);
  const iv = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, cek, body.slice(21 + body[20]!)));
  if (plain.at(-1) !== 2) throw new Error("no last-record delimiter");
  return new TextDecoder().decode(plain.slice(0, -1));
}

export async function vapidSecret(): Promise<string> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]) as CryptoKeyPair;
  return toBase64Url(new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey) as ArrayBuffer));
}
export { loadVapid, fromBase64Url };

export const endpointOf = (n: number | string) => `https://fcm.googleapis.com/fcm/send/device-${n}`;

export const BOT = "123456:not-a-real-bot";
export const sightOf = (seed: Uint8Array): string => toBase64Url(alarmSight(seed));

export async function world() {
  const rpc = new FakeRpc();
  const store = new FakeStore();
  const secret = await vapidSecret();
  const clock = { now: 1_800_000_000_000 };
  const pushes: Array<{ url: string; init: RequestInit }> = [];
  /** What the Telegram bot sent, in order. */
  const chats: Array<{ chat: number; text: string; buttons: string[] }> = [];
  /** Endpoint to the status its push service answers with; "down" throws. */
  const answers = new Map<string, number | "down">();
  const devices = new Map<string, Awaited<ReturnType<typeof device>>>();
  /** Freezes the service sent, or tried to while `stuck`, and how many it tried out without sending. */
  const freezes: Array<{ vault: string; ledger: number }> = [];
  const freezing = { stuck: false, tried: 0 };
  const deps = {
    store, net: NET, rpcFetch: rpc.fetch,
    pushFetch: async (url: string, init: RequestInit) => {
      if (url === `https://api.telegram.org/bot${BOT}/sendMessage`) {
        const { chat_id, text, reply_markup } = JSON.parse(init.body as string);
        chats.push({ chat: chat_id, text, buttons: reply_markup.inline_keyboard.flat().map((b: { text: string }) => b.text) });
        const status = answers.get(`chat ${chat_id}`) ?? 200;
        if (status === "down") throw new Error("connection refused");
        return { status };
      }
      pushes.push({ url, init });
      const status = answers.get(url) ?? 201;
      if (status === "down") throw new Error("connection refused");
      return { status };
    },
    freeze: {
      works: async (address: string, signed: AuthEntry) => {
        freezing.tried += 1;
        if (rpc.broken) throw new Error("no answer");
        return takes(address, rpc.vaults.get(address)!, signed);
      },
      send: async (address: string, signed: AuthEntry) => {
        freezes.push({ vault: address, ledger: rpc.ledger });
        const vault = rpc.vaults.get(address)!;
        if (freezing.stuck || !takes(address, vault, signed)) throw new Error("not frozen");
        Object.assign(vault, { freeze: 2, transfers: [], frozenBy: [...(vault.frozenBy ?? []), "alarm"] });
      },
    },
    now: () => clock.now,
    secrets: { privateKey: secret, subject: "https://example.org", telegram: BOT } as { privateKey?: string; subject?: string; telegram?: string },
  };
  const hub = new Hub(deps);
  let caller = 0;
  const post = async (path: string, body: unknown, options: { ip?: string; origin?: string | null; to?: Hub } = {}) => {
    const origin = options.origin === undefined ? ORIGIN : options.origin;
    const response = await (options.to ?? hub).handle(new Request(`https://push.example${path}`, {
      method: "POST", headers: origin ? { Origin: origin } : {}, body: typeof body === "string" ? body : JSON.stringify(body),
    }), options.ip ?? `10.0.${caller >> 8}.${caller++ & 255}`);
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) as { ok: boolean; error?: string; expiresAt?: number; code?: string } : null };
  };
  const subscribe = async (vault: string, n: number | string = 1, seed?: Uint8Array) => {
    const endpoint = endpointOf(n);
    const dev = devices.get(endpoint) ?? await device(endpoint);
    devices.set(endpoint, dev);
    return post("/subscribe", { vault, subscription: dev.json, ...(seed ? { sight: sightOf(seed) } : {}) });
  };
  /** What a phone or a helper's page hands over, made the way they make it. */
  const pass = async (address: string, seed: Uint8Array) => {
    const vault = rpc.vaults.get(address);
    const chain = {
      readConfig: async () => ({ freezeKeys: [CARD, 0].map((n) => ({ publicKey: n ? new Uint8Array(65).fill(n) : publicKey(seed) })) }),
      readRules: async () => [{ id: 7, role: "Freeze", args: [] }, { id: ALARM_RULE, role: "Freeze", args: [] }],
      readEpoch: async () => epochOf(vault ?? calm()), latestLedger: async () => rpc.ledger,
    } as unknown as ChainPort;
    return { vault: address, sight: sightOf(seed), freeze: toBase64Url(encodeAuthEntry((await signFreeze(chain, NET, address, seed))!)) };
  };
  const give = async (address: string, seed: Uint8Array) => post("/guard", await pass(address, seed));
  /** What a phone asks before it pays. */
  const guarded = async (vault: string) => {
    const response = await hub.handle(new Request(`https://push.example/guard?vault=${vault}`, { headers: { Origin: ORIGIN } }), `10.1.${caller >> 8}.${caller++ & 255}`);
    return response.text();
  };
  /** One alarm, one ledger later; returns what reached each device. */
  const tick = async (ms = 20_000) => {
    clock.now += ms;
    rpc.ledger += 4;
    const from = pushes.length;
    await hub.alarm();
    return opened(from);
  };
  const opened = (from = 0) => Promise.all(pushes.slice(from).map(async (p) => ({
    to: p.url, ...JSON.parse(await devices.get(p.url)!.open(p.init.body as Uint8Array)) as { kind: string; amount: number | null; vault: string },
  })));
  const kinds = async (ms?: number) => (await tick(ms)).map((m) => m.kind);
  /** Telegram's side: something a person did in the bot's chat. Returns what the bot answers. */
  const telegram = async (update: object, secret?: string) => {
    const response = await hub.handle(new Request("https://push.example/telegram", {
      method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": secret ?? await webhookSecret(BOT) }, body: JSON.stringify(update),
    }), "149.154.160.1");
    return { status: response.status, body: await response.json() as { method?: string; text?: string; chat_id?: number } };
  };
  const type = (chat: number, text: string) => telegram({ message: { chat: { id: chat, type: "private" }, text } });
  const tap = (chat: number, vault: string, button = "seen") => telegram({ callback_query: { id: "q1", data: `${button}:${vault}`, message: { chat: { id: chat, type: "private" } } } });
  return { rpc, store, clock, devices, pushes, chats, telegram, type, tap, answers, deps, hub, freezes, freezing, post, pass, give, guarded, subscribe, tick, kinds, opened };
}
