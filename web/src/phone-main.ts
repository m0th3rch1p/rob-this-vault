// The way to a wallet app on a phone is a file of its own (phone.js): phone-app.ts loads it when somebody chooses that.
import { encode } from "uqr";
import { createWalletConnect, type Line, type WalletConnect } from "@rob-this-vault/sdk/wallet-connect";

export type { Invitation, WalletApp, WalletConnect } from "@rob-this-vault/sdk/wallet-connect";

/** Storage that forgets when the page closes, for a browser that keeps nothing. */
function storage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  try {
    localStorage.getItem("");
    return localStorage;
  } catch {
    const kept = new Map<string, string>();
    return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) };
  }
}

export const open = (projectId: string): WalletConnect => createWalletConnect({
  projectId,
  site: { name: "Rob This Vault", description: "Pay from the wallet you have. One of two PINs calls for help.", url: location.origin, icons: [`${location.origin}/icon-192.png`] },
  storage: storage(),
  random: (n) => crypto.getRandomValues(new Uint8Array(n)),
  now: () => Date.now(),
  line: (url) => new WebSocket(url) as Line,
  back(listener) {
    const look = () => { if (!document.hidden) listener(); };
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  },
});

/** The code as a picture: the side of the square, and one path that draws the dark fields. */
export function picture(code: string): { side: number; path: string } {
  const { data, size } = encode(code, { ecc: "L", border: 3 });
  return { side: size, path: data.map((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : "")).join("")).join("") };
}
