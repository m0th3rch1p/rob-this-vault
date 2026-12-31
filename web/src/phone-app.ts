/**
 * The wallet app on somebody's phone, which this page reaches over WalletConnect. The page can be open on the same phone,
 * where a link opens the app, or on a computer, where the app's camera reads a code. Everything here is the same after
 * either PIN: nobody tells this file which one was typed.
 */
import { SignerDeclined, type LedgerName } from "@rob-this-vault/sdk";
import type { WalletApp, WalletConnect } from "./phone-main";

/** What is on the window. `code`: for connecting, once there is one. */
export interface PhoneAsks { what: "connect" | "pay"; name: string; code: string | null; picture: { side: number; path: string } | null; /** Opens the app on this phone. */ link: string | null; cancel(): void }
export interface PhoneApp {
  /** Whether this build can do it. */
  offered: boolean;
  onThisPhone: boolean;
  asks(): PhoneAsks | null;
  subscribe(listener: () => void): () => void;
  open(): Promise<{ owner: string; where: LedgerName }>;
  /** Before the PIN: a payment is about to be made. Nothing is on the screen, and nothing goes wrong here. */
  prepare(owner: string, where: LedgerName): void;
  sign(owner: string, where: LedgerName, xdr: string): Promise<string>;
}

type Parts = typeof import("./phone-main");
/** How Varial's app wants to be opened with a code. Its own entry in WalletConnect's list says so. */
export const varialLink = (code: string): string => `freighterwallet://wc-redirect/wc?uri=${encodeURIComponent(code)}`;
const short = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
const told = (e: unknown): SignerDeclined => new SignerDeclined(e instanceof Error && e.name === "WalletAppSaid" ? e.message : "The way to your wallet app did not open. Look at your connection and try again. Nothing was sent.");

export interface PhoneAppDeps {
  agent?: Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">;
  load?: () => Promise<Parts>;
  /** Leaves for the app. The page stays where it is, because this is no address of a website. */
  go?: (link: string) => void;
}

export function openPhoneApp(projectId: string | null, { agent = navigator, load: file, go = (link) => { if (!document.hidden) location.href = link; } }: PhoneAppDeps = {}): PhoneApp {
  let now: PhoneAsks | null = null;
  let parts: Promise<{ parts: Parts; wallet: WalletConnect }> | null = null;
  const listeners = new Set<() => void>();
  const show = (next: PhoneAsks | null) => {
    now = next;
    for (const tell of listeners) tell();
  };
  const onThisPhone = /Android|iPhone|iPad|iPod/i.test(agent.userAgent) || (agent.platform === "MacIntel" && agent.maxTouchPoints > 1);
  // Built beside this file, from phone-main.ts. A plain string, so that the compiler does not look for it.
  const beside: string = "/phone.js";
  const load = () => (parts ??= (file ? file() : import(beside) as Promise<Parts>).then((all) => ({ parts: all, wallet: all.open(projectId!) })).catch((e) => { parts = null; throw e; }));

  async function invite(): Promise<WalletApp> {
    let stopped = false;
    const wait: PhoneAsks = { what: "connect", name: "", code: null, picture: null, link: null, cancel: () => { stopped = true; show(null); } };
    show(wait);
    const { parts: { picture }, wallet } = await load();
    const invitation = await wallet.invite();
    if (stopped) {
      invitation.cancel();
      return invitation.agreed;
    }
    show({ ...wait, code: invitation.code, picture: onThisPhone ? null : picture(invitation.code), link: onThisPhone ? varialLink(invitation.code) : null, cancel: invitation.cancel });
    return invitation.agreed;
  }
  const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (e) {
      throw e instanceof SignerDeclined ? e : told(e);
    } finally {
      show(null);
    }
  };
  return {
    offered: !!projectId,
    onThisPhone,
    asks: () => now,
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    open: () => guarded(async () => {
      const { owner, where } = await invite();
      return { owner, where };
    }),
    prepare(owner, where) {
      void load().then(({ wallet }) => {
        const known = wallet.known();
        if (known?.owner === owner && known.where === where) wallet.prepare(known);
      }, () => {});
    },
    sign: (owner, where, xdr) => guarded(async () => {
      const { wallet } = await load();
      const known = wallet.known();
      const app = known?.owner === owner && known.where === where ? known : await invite();
      if (app.owner !== owner || app.where !== where) {
        wallet.forget();
        throw new SignerDeclined(`Your wallet app gave another account or network. Choose ${short(owner)} on ${where === "mainnet" ? "Main Net" : "Test Net"} there, then try again. Nothing was sent.`);
      }
      const { signed, asked, stop } = wallet.sign(app, xdr);
      const link = onThisPhone ? app.link : null;
      const asks: PhoneAsks = { what: "pay", name: app.name, code: null, picture: null, link, cancel: stop };
      show(asks);
      // The last digit of the PIN was a tap, and a browser allows this for some seconds after one. If not, the link is on the
      // window. A link that is the address of a website would replace this page if the app is not there, so that one waits for a tap.
      if (link && !/^https:/i.test(link)) void asked.then(() => { if (now === asks) go(link); }, () => {});
      return signed;
    }),
  };
}
