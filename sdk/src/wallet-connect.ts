/**
 * Asks the wallet app on somebody's phone to sign a payment, over WalletConnect 2 (https://specs.walletconnect.com/2.0).
 *
 * Only the part that a website needs: invite one wallet, and ask it to sign. The usual library brings about a hundred
 * packages into a page that makes payments; this is one file on the same audited cryptography as the rest. The tests hold
 * it against values made with that library, and test/live-phone.ts in web/ runs it against the library itself.
 *
 * The two sides talk through a relay, which passes on sealed messages and cannot read them. Whoever holds the code of an
 * invitation can answer it, so it is only shown on the screen. What comes back is checked in send.ts like any answer of
 * a wallet: a relay or a wallet that gives back another payment gets nothing sent.
 */
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concat, decodeStrKey, fromBase64, fromHex, toBase64, toBase64Url, toHex, utf8 } from "./bytes";
import type { Where } from "./calls";
import { ed25519PublicKey, ed25519Sign } from "./ed25519";
import type { KeyValue } from "./store";

export const RELAY = "wss://relay.walletconnect.org";
export const WALLET_APP_KEY = "orbit.wallet-app.v1";
export const CHAINS: Record<Where, string> = { mainnet: "stellar:pubnet", testnet: "stellar:testnet" };
const SIGN = "stellar_signXDR";
/** How long an invitation and a question stay open, in seconds. A payment is good for as long: SECONDS_TO_SIGN in send.ts. */
const OPEN = 300;
const ANSWER_MS = 10_000;
/** Kept by the relay for an answer that this side gives. */
const DAY = 86_400;

/** A wallet that said yes. `key` only opens messages between this page and that wallet. `visitor` is who we are to the relay: it lets nobody else back in. */
export interface WalletApp { topic: string; key: string; visitor: string; owner: string; where: Where; /** What the app calls itself. */ name: string; /** Opens it on the same phone. */ link: string | null; /** Unix seconds. */ until: number }
export interface Invitation {
  /** For the wallet app: as a link on the same phone, or as a picture for its camera. */
  code: string;
  agreed: Promise<WalletApp>;
  cancel(): void;
}
/** The part of a browser's WebSocket that is used here. */
export interface Line { readyState: number; send(data: string): void; close(): void; onopen: (() => void) | null; onmessage: ((event: { data: unknown }) => void) | null; onclose: (() => void) | null; onerror: (() => void) | null }
export interface WalletConnectDeps {
  /** From dashboard.reown.com. Not a secret: it is part of every page that uses it. */
  projectId: string;
  site: { name: string; description: string; url: string; icons: string[] };
  storage: KeyValue;
  random(n: number): Uint8Array;
  now(): number;
  line(url: string): Line;
  /** Calls back when the person is back on this page. A phone cuts the line of a page that it does not show. */
  back?(listener: () => void): () => void;
  pause?(ms: number): Promise<void>;
}
export interface WalletConnect {
  /** The wallet from last time, if it is still there. */
  known(): WalletApp | null;
  invite(): Promise<Invitation>;
  /** Takes up the line before there is anything to ask. A phone goes to another app by itself only within some seconds after a tap. */
  prepare(app: WalletApp): void;
  /** The signed envelope. `asked`: the question is on its way. `stop`: gives up on it. */
  sign(app: WalletApp, xdr: string): { signed: Promise<string>; asked: Promise<void>; stop(): void };
  forget(): void;
}

/** Words for the person. The page tells them from an error of ours by the name, because this file is loaded apart from the rest. */
export class WalletAppSaid extends Error {
  override readonly name = "WalletAppSaid";
}

const NO = "You said no in your wallet. Nothing was sent.";
const text = new TextDecoder("utf-8", { fatal: true });

export const topicOf = (key: Uint8Array): string => toHex(sha256(key));
/** Both sides come to the same key, each from its own secret and the other's public half. */
export const sharedKey = (secret: Uint8Array, theirs: Uint8Array): Uint8Array => hkdf(sha256, x25519.getSharedSecret(secret, theirs), undefined, undefined, 32);
export const seal = (key: Uint8Array, message: unknown, iv: Uint8Array): string => toBase64(concat(Uint8Array.of(0), iv, chacha20poly1305(key, iv).encrypt(utf8(JSON.stringify(message)))));
/** What the other side said, or anything else that somebody put into an envelope: nothing here is certain. */
export interface Said { id?: number; method?: string; params?: Loose; result?: Loose; error?: Loose }
interface Loose { [name: string]: Loose | undefined }
/** Fails if anybody changed a byte. */
export function unseal(key: Uint8Array, sealed: string): Said {
  const bytes = fromBase64(sealed);
  if (bytes[0] !== 0) throw new Error("another kind of envelope");
  return (JSON.parse(text.decode(chacha20poly1305(key, bytes.slice(1, 13)).decrypt(bytes.slice(13)))) ?? {}) as Said;
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function toBase58(bytes: Uint8Array): string {
  let out = "";
  for (let n = BigInt(`0x${toHex(bytes)}`); n > 0n; n /= 58n) out = BASE58[Number(n % 58n)] + out;
  return out;
}
/** What the relay asks for at the door: a key made up for one wallet app, and its signature. */
export async function relayPass(seed: Uint8Array, visit: string, seconds: number): Promise<string> {
  const iss = `did:key:z${toBase58(concat(Uint8Array.of(0xed, 0x01), await ed25519PublicKey(seed)))}`;
  const part = (value: object) => toBase64Url(utf8(JSON.stringify(value)));
  const said = `${part({ alg: "EdDSA", typ: "JWT" })}.${part({ iss, sub: visit, aud: RELAY, iat: seconds, exp: seconds + DAY })}`;
  return `${said}.${toBase64Url(await ed25519Sign(utf8(said), seed))}`;
}

export const invitationCode = (key: Uint8Array, until: number): string => `wc:${topicOf(key)}@2?relay-protocol=irn&symKey=${toHex(key)}&expiryTimestamp=${until}`;

/** Which account, and on which network. null: not a wallet that can do this. */
export function agreement(params: unknown): { owner: string; where: Where } | null {
  const stellar = (params as { namespaces?: { stellar?: { accounts?: unknown; methods?: unknown } } } | undefined)?.namespaces?.stellar;
  if (!Array.isArray(stellar?.accounts) || !Array.isArray(stellar?.methods) || !stellar.methods.includes(SIGN)) return null;
  for (const account of stellar.accounts as unknown[]) {
    const [, chain, owner] = /^(stellar:[a-z]+):(G[A-Z2-7]{55})$/.exec(String(account)) ?? [];
    const where = (["mainnet", "testnet"] as const).find((one) => CHAINS[one] === chain);
    try {
      if (where && decodeStrKey(owner!).kind === "account") return { owner: owner!, where };
    } catch {
      // Not an address.
    }
  }
  return null;
}

/** A link that opens the app. Only of its own kind: never a script, and never a website that is not encrypted. */
const safeLink = (link: unknown): string | null => (typeof link === "string" && link.length < 200 && /^(?!javascript|data|vbscript|blob|file|http:)[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]*$/i.test(link) ? link : null);
const readable = (said: unknown, most: number): string => (typeof said === "string" ? said.replace(/[^\p{L}\p{N} .,:;!?'’()/-]/gu, "").trim().slice(0, most) : "");

export function createWalletConnect(deps: WalletConnectDeps): WalletConnect {
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const seconds = () => Math.floor(deps.now() / 1000);
  let last = 0;
  /** As the others make them: the time in milliseconds, and three more digits. Never the same twice. */
  const newId = () => (last = Math.max(last + 1, deps.now() * 1000 + (new DataView(deps.random(2).slice().buffer).getUint16(0) % 1000)));

  /** The line to the relay. It is taken up again whenever it breaks, and what was missed in between is asked for. */
  function openLine(seed: Uint8Array, hear: (topic: string, sealed: string) => void) {
    const visit = toHex(deps.random(32));
    const topics = new Set<string>();
    const heard = new Set<string>();
    const waiting = new Map<number, (answer: { result?: unknown; error?: unknown } | null) => void>();
    let line: Line | null = null;
    let opening: Promise<Line> | null = null;
    /** Counts the lines that were given up, so that one which is still being opened then is not taken. */
    let given = 0;
    let over = false;

    const take = (topic: unknown, sealed: unknown) => {
      if (typeof topic !== "string" || typeof sealed !== "string" || heard.has(sealed)) return;
      heard.add(sealed);
      hear(topic, sealed);
    };
    const hangUp = () => {
      const old = line;
      line = null;
      opening = null;
      given++;
      if (old) {
        old.onopen = old.onmessage = old.onclose = old.onerror = null;
        old.close();
      }
      for (const answer of [...waiting.values()]) answer(null);
    };
    const dial = async (): Promise<Line> => {
      const before = given;
      const query = new URLSearchParams({ auth: await relayPass(seed, visit, seconds()), projectId: deps.projectId, ua: "wc-2/rob-this-vault-1/browser", useOnCloseEvent: "true" });
      const next = deps.line(`${RELAY}/?${query}`);
      await new Promise<void>((done, fail) => {
        const late = setTimeout(() => fail(new Error("no line")), ANSWER_MS);
        const end = (how: () => void) => () => { clearTimeout(late); how(); };
        next.onopen = end(done);
        next.onclose = next.onerror = end(() => fail(new Error("no line")));
      }).catch((e) => { next.onopen = next.onclose = next.onerror = null; next.close(); throw e; });
      if (over || before !== given) {
        next.onopen = next.onclose = next.onerror = null;
        next.close();
        throw new Error("not wanted any more");
      }
      next.onmessage = ({ data }) => {
        let said: Said;
        try {
          said = (JSON.parse(String(data)) ?? {}) as Said;
        } catch {
          return;
        }
        if (said.method === "irn_subscription") {
          next.send(JSON.stringify({ id: said.id, jsonrpc: "2.0", result: true }));
          take(said.params?.data?.topic, said.params?.data?.message);
        } else waiting.get(Number(said.id))?.(said);
      };
      next.onclose = next.onerror = () => { if (line === next) { hangUp(); void again(); } };
      line = next;
      return next;
    };
    /** One question on this line, without another try. null: no answer. */
    const ask = (on: Line, method: string, params: object) => new Promise<{ result?: unknown; error?: unknown } | null>((done) => {
      if (on.readyState !== 1) return done(null);
      const id = newId();
      const late = setTimeout(() => waiting.get(id)?.(null), ANSWER_MS);
      waiting.set(id, (answer) => { clearTimeout(late); waiting.delete(id); done(answer); });
      on.send(JSON.stringify({ id, jsonrpc: "2.0", method, params }));
    });
    const listen = async (on: Line, topic: string) => {
      if (!(await ask(on, "irn_subscribe", { topic }))?.result) return false;
      const missed = (await ask(on, "irn_batchFetchMessages", { topics: [topic] }))?.result as { messages?: Array<{ topic: unknown; message: unknown }> } | undefined;
      if (Array.isArray(missed?.messages)) for (const one of missed.messages) take(one?.topic, one?.message);
      return true;
    };
    const ready = (): Promise<Line> => {
      if (line?.readyState === 1) return Promise.resolve(line);
      if (opening) return opening;
      const mine = dial().then(async (next) => {
        for (const topic of topics) await listen(next, topic);
        return next;
      }).finally(() => { if (opening === mine) opening = null; });
      opening = mine;
      return mine;
    };
    async function again() {
      for (let wait = 500; !over && topics.size && line?.readyState !== 1; wait = Math.min(wait * 2, 8_000)) {
        if (await ready().then(() => true, () => false)) return;
        await pause(wait);
      }
    }
    /** Says it until the relay has it. It drops what it has already, so saying it twice does no harm. */
    const say = async (method: string, params: object) => {
      for (let tries = 0, wait = 500; tries < 5 && !over; tries++, wait *= 2) {
        const answer = await ready().then((on) => ask(on, method, params), () => null);
        if (answer?.result) return;
        if (answer?.error) throw new Error(`relay: ${readable((answer.error as { message?: unknown }).message, 120)}`);
        await pause(wait);
      }
      throw new WalletAppSaid("The way to your wallet app does not answer. Look at your connection and try again.");
    };
    // The line can look open although the phone has cut it, so back on the page a new one is taken.
    const stopBack = deps.back?.(() => { if (!over && topics.size) { hangUp(); void again(); } });
    return {
      async follow(topic: string) {
        topics.add(topic);
        for (let tries = 0, wait = 500; tries < 5 && !over; tries++, wait *= 2) {
          if (await ready().then((on) => listen(on, topic), () => false)) return;
          await pause(wait);
        }
        throw new WalletAppSaid("The way to your wallet app does not answer. Look at your connection and try again.");
      },
      publish: (topic: string, key: Uint8Array, message: object, tag: number, ttl: number) => say("irn_publish", { topic, message: seal(key, message, deps.random(12)), ttl, tag, prompt: tag === 1100 || tag === 1108 }),
      close() {
        over = true;
        stopBack?.();
        hangUp();
      },
    };
  }

  const read = (): WalletApp | null => {
    try {
      const app = JSON.parse(deps.storage.getItem(WALLET_APP_KEY) ?? "null") as WalletApp | null;
      return app && app.until > seconds() + OPEN ? app : null;
    } catch {
      return null;
    }
  };
  const forget = () => deps.storage.removeItem(WALLET_APP_KEY);

  /** The answers that every wallet may expect. Returns true when the wallet has ended the connection. */
  const courtesy = (line: ReturnType<typeof openLine>, topic: string, key: Uint8Array, said: Said): boolean => {
    const tag = ({ wc_sessionPing: 1115, wc_sessionUpdate: 1105, wc_sessionExtend: 1107, wc_sessionEvent: 1111, wc_sessionDelete: 1113, wc_pairingPing: 1003 } as Record<string, number>)[said.method ?? ""];
    if (tag) void line.publish(topic, key, { id: said.id, jsonrpc: "2.0", result: true }, tag, OPEN).catch(() => {});
    return said.method === "wc_sessionDelete";
  };

  /** The line to a wallet app that is connected. `hears` is filled in once there is a question. */
  function reach(app: WalletApp) {
    const key = fromHex(app.key);
    const hears = { answer: (_: Said) => {}, end: () => {} };
    const line = openLine(fromHex(app.visitor), (topic, sealed) => {
      if (topic !== app.topic) return;
      let said: Said;
      try {
        said = unseal(key, sealed);
      } catch {
        return;
      }
      if (!courtesy(line, app.topic, key, said)) return hears.answer(said);
      forget();
      hears.end();
    });
    const ready = line.follow(app.topic);
    ready.catch(() => {});
    return { app, key, line, hears, ready };
  }
  let early: (ReturnType<typeof reach> & { late: ReturnType<typeof setTimeout> }) | null = null;
  const letGo = () => {
    clearTimeout(early?.late);
    early?.line.close();
    early = null;
  };

  return {
    known: read,
    forget,
    async invite() {
      const key = deps.random(32);
      const pairing = topicOf(key);
      const secret = deps.random(32);
      const visitor = deps.random(32);
      const until = seconds() + OPEN;
      const id = newId();
      let agree!: (app: WalletApp) => void;
      let refuse!: (why: Error) => void;
      const agreed = new Promise<WalletApp>((done, fail) => { agree = done; refuse = fail; });
      agreed.catch(() => {});
      let shared: { topic: string; key: Uint8Array; peer: string } | null = null;

      const line = openLine(visitor, (topic, sealed) => {
        try {
          if (topic === pairing) return onPairing(unseal(key, sealed));
          if (topic === shared?.topic) return onSession(unseal(shared.key, sealed));
        } catch {
          // Not for us, or not whole.
        }
      });
      const end = (how: () => void) => { clearTimeout(late); how(); };
      const fail = (why: string) => end(() => { refuse(new WalletAppSaid(why)); line.close(); });
      const late = setTimeout(() => fail("No wallet app answered in five minutes. Nothing was sent."), OPEN * 1000);

      function onPairing(said: Said) {
        if (said.id !== id) return void courtesy(line, pairing, key, said);
        if (said.error) return fail(NO);
        const peer: unknown = said.result?.responderPublicKey;
        if (shared || typeof peer !== "string" || !/^[0-9a-f]{64}$/.test(peer)) return;
        const both = sharedKey(secret, fromHex(peer));
        shared = { topic: topicOf(both), key: both, peer };
        void line.follow(shared.topic).catch((e: Error) => fail(e.message));
      }
      function onSession(said: Said) {
        if (said.method !== "wc_sessionSettle") return void courtesy(line, shared!.topic, shared!.key, said);
        const { controller } = said.params ?? {};
        const until = Number(said.params?.expiry);
        const found = (controller?.publicKey as unknown) === shared!.peer && Number.isSafeInteger(until) ? agreement(said.params) : null;
        const { topic, key: both } = shared!;
        if (!found) {
          void line.publish(topic, both, { id: said.id, jsonrpc: "2.0", error: { code: 5000, message: "No Stellar account that can sign" } }, 1103, OPEN).catch(() => {}).finally(() => fail("That wallet app gave no Stellar account that can sign here. Try another one."));
          return;
        }
        const { name, redirect } = controller?.metadata ?? {};
        const app: WalletApp = { topic, key: toHex(both), visitor: toHex(visitor), ...found, name: readable(name, 30) || "Your wallet app", link: safeLink(redirect?.native) ?? safeLink(redirect?.universal), until };
        // It counts once the wallet knows that we have it.
        void line.publish(topic, both, { id: said.id, jsonrpc: "2.0", result: true }, 1103, OPEN).then(() => end(() => {
          deps.storage.setItem(WALLET_APP_KEY, JSON.stringify(app));
          agree(app);
          line.close();
        }), (e: Error) => fail(e.message));
      }

      try {
        await line.follow(pairing);
        const wants = { stellar: { chains: [CHAINS.mainnet, CHAINS.testnet], methods: [SIGN], events: [] } };
        await line.publish(pairing, key, { id, jsonrpc: "2.0", method: "wc_sessionPropose", params: {
          requiredNamespaces: {}, optionalNamespaces: wants, relays: [{ protocol: "irn" }], proposer: { publicKey: toHex(x25519.getPublicKey(secret)), metadata: deps.site }, expiryTimestamp: until, pairingTopic: pairing,
        } }, 1100, OPEN);
      } catch (e) {
        end(() => line.close());
        throw e;
      }
      return { code: invitationCode(key, until), agreed, cancel: () => fail(NO) };
    },
    prepare(app) {
      if (early?.app.topic === app.topic) return;
      letGo();
      const one = reach(app);
      one.hears.end = letGo;
      early = { ...one, late: setTimeout(letGo, OPEN * 1000) };
    },
    sign(app, xdr) {
      const { key, line, hears, ready } = early?.app.topic === app.topic ? early : reach(app);
      if (early?.line === line) {
        clearTimeout(early.late);
        early = null;
      } else letGo();
      const id = newId();
      let give!: (signed: string) => void;
      let refuse!: (why: Error) => void;
      const signed = new Promise<string>((done, fail) => { give = done; refuse = fail; });
      const end = (how: () => void) => { clearTimeout(late); how(); line.close(); };
      const fail = (why: Error) => end(() => refuse(why));
      hears.answer = (said) => {
        if (said.id !== id || said.method !== undefined) return;
        const answer: unknown = said.result?.signedXDR ?? said.result;
        if (typeof answer === "string") return end(() => give(answer));
        const why = readable(said.error?.message, 160);
        fail(new WalletAppSaid(/switch|network|chain|origin/i.test(why) ? `Your wallet says: ${why}. Nothing was sent.`.replace("..", ".") : NO));
      };
      hears.end = () => fail(new WalletAppSaid("Your wallet app has ended the connection to this page. Nothing was sent. Try again, and it asks to connect first."));
      const late = setTimeout(() => fail(new WalletAppSaid("Your wallet did not answer in five minutes. Nothing was sent.")), OPEN * 1000);
      const asked = (async () => {
        // What could not be reached beforehand is tried once more.
        await ready.catch(() => line.follow(app.topic));
        await line.publish(app.topic, key, { id, jsonrpc: "2.0", method: "wc_sessionRequest", params: { request: { method: SIGN, params: { xdr }, expiryTimestamp: seconds() + OPEN }, chainId: CHAINS[app.where] } }, 1108, OPEN);
      })();
      asked.catch(fail);
      return { signed, asked, stop: () => fail(new WalletAppSaid(NO)) };
    },
  };
}
