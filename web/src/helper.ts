/**
 * A vault's alarm key, outside the owner's phone: with a person they trust. It shows the alarms that nobody else can
 * see, and it can freeze the vault. It can never move money, and never open a frozen vault. Our alert service does not
 * get it, only what follows from it: what shows an alarm, and one freeze that is already signed.
 */
import { alarmSight, type GuardPass } from "@maweng/orbit-sdk";
import { needsHomeScreen, type Push } from "./push";
import { WATCH } from "./watch-link";

const PREFIX = "orbit-helper:";
/** The phone waits for this answer before it pays, so a slow one counts as a no. */
const ASK_MS = 3_000;
const GIVE_MS = 10_000;

const base64url = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
export const keyText = base64url;
export const sightText = (seed: Uint8Array): string => base64url(alarmSight(seed));
export function keyFrom(text: string | null | undefined): Uint8Array | null {
  if (!text || !/^[A-Za-z0-9_-]{43}$/.test(text)) return null;
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
}

/** The link for the one person who should see hidden alarms. The key is after the #, so it is never sent to a server. */
export const helperLink = (address: string, seed: Uint8Array): string => `${location.origin}${location.pathname}${WATCH}${address}/${keyText(seed)}`;

/** Reads a watch link. A key in it is kept on this device and taken out of the address bar, where others could read or copy it. */
export function openWatchLink(rest: string): { address: string; helper: Uint8Array | null } {
  const [address = "", text] = rest.split("/");
  const given = keyFrom(text);
  try {
    if (given) localStorage.setItem(PREFIX + address, keyText(given));
    // An app on an iPhone's Home Screen starts from this address with a memory of its own, so there it has to stay.
    if (given && !needsHomeScreen()) history.replaceState(null, "", `${WATCH}${address}`);
    return { address, helper: given ?? keyFrom(localStorage.getItem(PREFIX + address)) };
  } catch {
    return { address, helper: given };
  }
}

export interface Guard {
  /** Hands the service what it needs to watch the vault, or a newer one of the same. The key itself stays here. */
  give(vault: string, seed: Uint8Array): Promise<boolean>;
  /** Whether it is watching now. The phone asks before every payment, with either PIN. Rejects when there is no clear answer. */
  stands(vault: string): Promise<boolean>;
}

const post = (url: string, body: object): Promise<Response> =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(GIVE_MS), redirect: "error" });

export const guardAt = ({ url }: Push, passFor: (vault: string, seed: Uint8Array) => Promise<GuardPass | null>): Guard => ({
  async give(vault, seed) {
    try {
      const pass = await passFor(vault, seed);
      return !!pass && (await post(`${url}/guard`, { vault, sight: base64url(pass.sight), freeze: base64url(pass.freeze) })).status === 200;
    } catch {
      return false;
    }
  },
  async stands(vault) {
    const response = await fetch(`${url}/guard?vault=${vault}`, { signal: AbortSignal.timeout(ASK_MS), redirect: "error" });
    const { guarded } = await response.json() as { guarded?: unknown };
    if (typeof guarded !== "boolean") throw new Error(`no answer: ${response.status}`);
    return guarded;
  },
});

/** A one-time code that makes a Telegram chat a helper's: such a link has no room for more. The vault has to be guarded already. */
export async function chatCode({ url }: Push, vault: string, seed: Uint8Array): Promise<string | null> {
  try {
    const { code } = await (await post(`${url}/chat-code`, { vault, sight: sightText(seed) })).json() as { code?: unknown };
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}
