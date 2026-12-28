/** Everything a stranger can send is checked here. */
import { decodeStrKey, fromBase64, toHex } from "../../sdk/src/bytes";

export interface Subscription {
  endpoint: string;
  /** base64url, as the browser gives them. */
  p256dh: string;
  auth: string;
}

const MAX_ENDPOINT = 2048;
const HOSTS = ["fcm.googleapis.com", "updates.push.services.mozilla.com"];
const SUFFIXES = [".push.apple.com", ".notify.windows.com"];

export function isVaultAddress(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    return decodeStrKey(value).kind === "contract";
  } catch {
    return false;
  }
}

/** Only the browser vendors' push services, so this worker cannot be pointed at anything else. */
export function allowedEndpoint(value: unknown): string | null {
  if (typeof value !== "string" || value.length > MAX_ENDPOINT) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname;
  return HOSTS.includes(host) || SUFFIXES.some((s) => host.endsWith(s) && host.length > s.length) ? url.href : null;
}

export function fromBase64Url(value: string): Uint8Array {
  return fromBase64(value.replaceAll("-", "+").replaceAll("_", "/"));
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function parseSubscription(value: unknown): Promise<Subscription | null> {
  const input = value as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = allowedEndpoint(input?.endpoint);
  const p256dh = input?.keys?.p256dh;
  const auth = input?.keys?.auth;
  if (!endpoint || typeof p256dh !== "string" || typeof auth !== "string") return null;
  try {
    const point = fromBase64Url(p256dh);
    if (point.length !== 65 || point[0] !== 4 || fromBase64Url(auth).length !== 16) return null;
    // Throws unless the point is on the curve.
    await crypto.subtle.importKey("raw", point as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

export const ALLOWED_ORIGIN = "https://maweng-orbit.binasta.workers.dev";
export const allowedOrigin = (origin: string | null): boolean =>
  origin === ALLOWED_ORIGIN || /^http:\/\/localhost(:\d{1,5})?$/.test(origin ?? "");

/** An IPv6 client usually has a whole /64 to itself, so that is what gets counted. */
export function rateBucket(ip: string): string {
  if (!ip.includes(":")) return ip;
  const [head = "", tail] = ip.split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(":") : [];
    groups.push(...Array<string>(Math.max(0, 8 - groups.length - rest.length)).fill("0"), ...rest);
  }
  return groups.slice(0, 4).map((g) => parseInt(g || "0", 16).toString(16)).join(":");
}

export async function hashed(salt: Uint8Array, value: string): Promise<string> {
  const data = new Uint8Array([...salt, ...new TextEncoder().encode(value)]);
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
}
