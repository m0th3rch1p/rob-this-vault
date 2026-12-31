/** Web Push with WebCrypto only: RFC 8291 (aes128gcm) and RFC 8292 (VAPID, ES256). */
import { concat, fromBase64Url, toBase64Url, utf8 } from "../../sdk/src/bytes";
import type { Subscription } from "./validate";

const RECORD_SIZE = 4096;
const P256 = { name: "ECDH", namedCurve: "P-256" } as const;
const source = (b: Uint8Array) => b as BufferSource;

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", source(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: source(salt), info: source(info) }, key, length * 8);
  return new Uint8Array(bits);
}

/** The request body for one message. `fixed` pins the randomness for the RFC's example. */
export async function encrypt(
  plaintext: Uint8Array, subscription: Pick<Subscription, "p256dh" | "auth">,
  fixed?: { salt: Uint8Array; keys: CryptoKeyPair },
): Promise<Uint8Array> {
  const receiver = fromBase64Url(subscription.p256dh);
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const keys = fixed?.keys ?? await crypto.subtle.generateKey(P256, true, ["deriveBits"]) as CryptoKeyPair;
  const sender = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey) as ArrayBuffer);
  const theirs = await crypto.subtle.importKey("raw", source(receiver), P256, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, keys.privateKey, 256));
  const ikm = await hkdf(fromBase64Url(subscription.auth), shared, concat(utf8("WebPush: info\0"), receiver, sender), 32);
  const cek = await hkdf(salt, ikm, utf8("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", source(cek), "AES-GCM", false, ["encrypt"]);
  // One record, so the delimiter is 2 (last record) and there is no padding.
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: source(nonce) }, key, source(concat(plaintext, Uint8Array.of(2)))));
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, RECORD_SIZE);
  return concat(salt, size, Uint8Array.of(sender.length), sender, sealed);
}

export interface Vapid {
  privateKey: CryptoKey;
  /** base64url of the uncompressed point: what the page subscribes with. */
  publicKey: string;
  subject: string;
}

/** `secret` is the base64url PKCS#8 key that scripts/vapid.mjs writes. */
export async function loadVapid(secret: string, subject: string): Promise<Vapid> {
  const privateKey = await crypto.subtle.importKey("pkcs8", source(fromBase64Url(secret.trim())), { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const jwk = await crypto.subtle.exportKey("jwk", privateKey) as JsonWebKey;
  const publicKey = toBase64Url(concat(Uint8Array.of(4), fromBase64Url(jwk.x!), fromBase64Url(jwk.y!)));
  return { privateKey, publicKey, subject: subject.trim() };
}

export async function vapidAuthorization(vapid: Vapid, endpoint: string, now: number): Promise<string> {
  const part = (value: object) => toBase64Url(utf8(JSON.stringify(value)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: vapid.subject })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, vapid.privateKey, source(utf8(unsigned)));
  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${vapid.publicKey}`;
}

/** `gone`: forget the subscription. `drop`: forget the message. `retry`: try again later. */
export type Delivery = "sent" | "gone" | "drop" | "retry";

export type PushFetch = (url: string, init: RequestInit) => Promise<{ status: number }>;

/** For so long after a browser has shown up, "gone" is not believed: its push service may not know it yet (README, "What Google's push service says of a new browser"). */
const NEW_MS = 60_000;

/** `shownAt`: when this browser last asked for its alerts. */
export async function deliver(
  fetchFn: PushFetch, vapid: Vapid, subscription: Subscription, payload: unknown, now: number, shownAt = -Infinity,
): Promise<Delivery> {
  try {
    const body = await encrypt(utf8(JSON.stringify(payload)), subscription);
    const response = await fetchFn(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidAuthorization(vapid, subscription.endpoint, now),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "high",
      },
      body: body as BodyInit,
      // A push service has no reason to send us anywhere else.
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status >= 200 && response.status < 300) return "sent";
    if (response.status === 404 || response.status === 410) return now - shownAt < NEW_MS ? "retry" : "gone";
    return response.status === 413 ? "drop" : "retry";
  } catch {
    return "retry";
  }
}
