/**
 * The wallets that this page can ask to sign: the one installed in this browser, and one that the page plays itself for
 * whoever has none. Both get the same question, which is the bytes of an authorization, and answer it in a window of
 * their own. Neither is told which PIN was typed.
 */
import * as varial from "@stellar/varial-sdk";
import { SignerDeclined, TESTNET, feeKeyFromSeed, fromBase64, fromHex, randomBytes, softwareAccount, toBase64, toHex, type AccountKey } from "@rob-this-vault/sdk";

export type AppId = "installed" | "practice";
export interface WalletApps {
  /** Whether a wallet in this browser answers. */
  installed(): Promise<boolean>;
  /** The account that the person picks. Fails with words for them. */
  connect(app: AppId): Promise<string>;
  keyIn(app: string, owner: string): AccountKey;
  practice: PracticeWallet;
}

/** What is on the practice wallet's window. `code`: all that a wallet can show of what it signs. */
export interface Asked { what: "connect" | "sign"; owner: string; code: string | null; answer(yes: boolean): void }
export interface PracticeWallet {
  asked(): Asked | null;
  subscribe(listener: () => void): () => void;
}

const NO = "You said no in your wallet. Nothing was sent.";
const wrong = (error: { code: number; message: string } | undefined): SignerDeclined | null =>
  error ? new SignerDeclined(error.code === -4 ? NO : /^[A-Z][^{}<>\n]{4,160}\.$/.test(error.message) ? `Your wallet says: ${error.message}` : "Your wallet did not answer. Unlock it and try again.") : null;

/** Varial, formerly Freighter, as it is. `signAuthEntry` is what every website may ask of it. */
const installed = {
  async there(): Promise<boolean> {
    return !!(await varial.isConnected()).isConnected;
  },
  async connect(): Promise<string> {
    const { address, error } = await varial.requestAccess();
    const no = wrong(error);
    if (no || !address) throw no ?? new SignerDeclined(NO);
    const { networkPassphrase } = await varial.getNetwork();
    if (networkPassphrase !== TESTNET.passphrase) throw new SignerDeclined("Your wallet is set to another network. Choose Test Net in its settings, then try again. This page uses play money only.");
    return address;
  },
  async sign(address: string, preimage: Uint8Array): Promise<Uint8Array> {
    const { signedAuthEntry, error } = await varial.signAuthEntry(toBase64(preimage), { networkPassphrase: TESTNET.passphrase, address });
    const no = wrong(error);
    if (no || !signedAuthEntry) throw no ?? new SignerDeclined(NO);
    return fromBase64(signedAuthEntry);
  },
};

const PRACTICE = "orbit-practice-wallet";
/** Its key is kept in this browser and holds nothing. */
function practiceSeed(): Uint8Array {
  try {
    const kept = localStorage.getItem(PRACTICE);
    if (kept) return fromHex(kept);
  } catch {
    /* private mode: a new one each time */
  }
  const seed = randomBytes(32);
  try {
    localStorage.setItem(PRACTICE, toHex(seed));
  } catch {
    /* kept until the page is closed */
  }
  return seed;
}

export function openWalletApps(): WalletApps {
  let asked: Asked | null = null;
  const listeners = new Set<() => void>();
  const show = (next: Asked | null) => {
    asked = next;
    for (const tell of listeners) tell();
  };
  const ask = (what: Asked["what"], owner: string, code: string | null) => new Promise<void>((done, fail) => {
    show({ what, owner, code, answer: (yes) => { show(null); if (yes) done(); else fail(new SignerDeclined(NO)); } });
  });
  let own: Promise<AccountKey> | null = null;
  const practice = () => (own ??= feeKeyFromSeed(practiceSeed()).then(softwareAccount));
  return {
    installed: () => installed.there().catch(() => false),
    async connect(app) {
      if (app === "installed") return installed.connect();
      const { address } = await practice();
      await ask("connect", address, null);
      return address;
    },
    keyIn: (app, address) => ({
      kind: "account", address,
      async sign(preimage) {
        if (app === "installed") return installed.sign(address, preimage);
        await ask("sign", address, toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(preimage)))));
        return (await practice()).sign(preimage);
      },
    }),
    practice: { asked: () => asked, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } },
  };
}
