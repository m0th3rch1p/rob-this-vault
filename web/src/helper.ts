/**
 * A vault's alarm key, outside the owner's phone: with a person they trust, and with our alert service. It shows the
 * alarms that nobody else can see, and it can freeze the vault. It can never move money, and never open a frozen vault.
 */
import { needsHomeScreen, type Push } from "./push";
import { WATCH } from "./watch-link";

const PREFIX = "orbit-helper:";
/** The phone waits for this answer before it pays, so a slow one counts as a no. */
const ASK_MS = 3_000;
const GIVE_MS = 10_000;

export const keyText = (seed: Uint8Array): string => btoa(String.fromCharCode(...seed)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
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
  /** Hands the alarm key to the service, which then watches the vault with it. Renews that too. */
  give(vault: string, seed: Uint8Array): Promise<boolean>;
  /** Whether it is watching now. The phone asks before every payment, with either PIN. */
  stands(vault: string): Promise<boolean>;
}

export const guardAt = ({ url }: Push): Guard => ({
  async give(vault, seed) {
    try {
      return (await fetch(`${url}/guard`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vault, seed: keyText(seed) }), signal: AbortSignal.timeout(GIVE_MS), redirect: "error",
      })).status === 200;
    } catch {
      return false;
    }
  },
  async stands(vault) {
    const response = await fetch(`${url}/guard?vault=${vault}`, { signal: AbortSignal.timeout(ASK_MS), redirect: "error" });
    return (await response.json() as { guarded?: unknown }).guarded === true;
  },
});

/** A one-time code that makes a Telegram chat a helper's: the key itself is too long for such a link. */
export async function chatCode({ url }: Push, vault: string, seed: Uint8Array): Promise<string | null> {
  try {
    const response = await fetch(`${url}/chat-code`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ vault, seed: keyText(seed) }), signal: AbortSignal.timeout(GIVE_MS), redirect: "error",
    });
    const { code } = await response.json() as { code?: unknown };
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}
