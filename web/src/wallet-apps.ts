/**
 * The wallets that this page can ask to sign: the one installed in this browser, the app on somebody's phone, and one that
 * the page plays itself for whoever has none. All get the same question, which is the bytes of an authorization, and answer it in a window of
 * their own. Neither is told which PIN was typed.
 */
import * as varial from "@stellar/varial-sdk";
import { LEDGERS, SignerDeclined, TESTNET, XdrWriter, decodeStrKey, ed25519Sign, feeKeyFromSeed, fromBase64, fromHex, paymentBody, paymentHash, randomBytes, readPayment, softwareAccount, toBase64, toHex, type AccountKey, type LedgerName } from "@rob-this-vault/sdk";
import { openPhoneApp, type PhoneApp } from "./phone-app";

export type AppId = "installed" | "phone" | "practice";
export interface WalletApps {
  /** Whether a wallet in this browser answers. */
  installed(): Promise<boolean>;
  /** The account that the person picks. Fails with words for them. */
  connect(app: AppId): Promise<string>;
  keyIn(app: string, owner: string): AccountKey;
  /** For real payments: the account, and the network that the wallet is set to. */
  open(app: AppId): Promise<{ owner: string; where: LedgerName }>;
  /** A whole transaction. The wallet shows its recipient and its sum. */
  signPayment(app: string, owner: string, where: LedgerName, xdr: string): Promise<string>;
  /** Somebody is about to pay: an app that is far away can be called already. The same before either PIN. */
  prepare(app: string | null, owner: string, where: LedgerName): void;
  practice: PracticeWallet;
  phone: PhoneApp;
}

/** What is on the practice wallet's window. `code`: all that a wallet can show of what it signs. */
export interface Asked { what: "connect" | "sign" | "pay"; owner: string; code: string | null; pays?: { to: string; sum: string }; answer(yes: boolean): void }
export interface PracticeWallet {
  asked(): Asked | null;
  subscribe(listener: () => void): () => void;
  /** Pays 1 XLM of test money to its own account, as every wallet can do without this page: nobody types a PIN. Where to see it. */
  payByItself(): Promise<string>;
}

const NO = "You said no in your wallet. Nothing was sent.";
const wrong = (error: { code: number; message: string } | undefined): SignerDeclined | null =>
  error ? new SignerDeclined(error.code === -4 ? NO : /^[A-Z][^{}<>\n]{4,160}\.$/.test(error.message) ? `Your wallet says: ${error.message}` : "Your wallet did not answer. Unlock it and try again.") : null;

/** Varial, formerly Freighter, as it is. `signAuthEntry` is what every website may ask of it. */
const installed = {
  async there(): Promise<boolean> {
    return !!(await varial.isConnected()).isConnected;
  },
  async open(): Promise<{ owner: string; passphrase: string }> {
    const { address, error } = await varial.requestAccess();
    const no = wrong(error);
    if (no || !address) throw no ?? new SignerDeclined(NO);
    return { owner: address, passphrase: (await varial.getNetwork()).networkPassphrase };
  },
  async connect(): Promise<string> {
    const { owner, passphrase } = await installed.open();
    if (passphrase !== TESTNET.passphrase) throw new SignerDeclined("Your wallet is set to another network. Choose Test Net in its settings, then try again. This page uses play money only.");
    return owner;
  },
  async sign(address: string, preimage: Uint8Array): Promise<Uint8Array> {
    const { signedAuthEntry, error } = await varial.signAuthEntry(toBase64(preimage), { networkPassphrase: TESTNET.passphrase, address });
    const no = wrong(error);
    if (no || !signedAuthEntry) throw no ?? new SignerDeclined(NO);
    return fromBase64(signedAuthEntry);
  },
  async signPayment(address: string, networkPassphrase: string, xdr: string): Promise<string> {
    const { signedTxXdr, error } = await varial.signTransaction(xdr, { networkPassphrase, address });
    const no = wrong(error);
    if (no || !signedTxXdr) throw no ?? new SignerDeclined(NO);
    return signedTxXdr;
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
  const ask = (what: Asked["what"], owner: string, code: string | null, pays?: Asked["pays"]) => new Promise<void>((done, fail) => {
    show({ what, owner, code, ...(pays && { pays }), answer: (yes) => { show(null); if (yes) done(); else fail(new SignerDeclined(NO)); } });
  });
  const phone = openPhoneApp(__WALLETCONNECT__);
  let own: ReturnType<typeof feeKeyFromSeed> | null = null;
  const practice = () => (own ??= feeKeyFromSeed(practiceSeed()));
  const signed = async (where: LedgerName, body: Uint8Array): Promise<string> => {
    const { seed, address } = await practice();
    return toBase64(new XdrWriter().u32(2).raw(body).u32(1).opaque(decodeStrKey(address).payload.slice(28)).varOpaque(await ed25519Sign(paymentHash(where, body), seed)).bytes());
  };
  async function payByItself(): Promise<string> {
    const { address } = await practice();
    const ask = async (path: string, body?: URLSearchParams) =>
      (await fetch(TESTNET.horizonUrl + path, { ...(body && { method: "POST", body }), signal: AbortSignal.timeout(40_000) })).json() as Promise<{ sequence?: string; hash?: string }>;
    const { sequence } = await ask(`/accounts/${address}`);
    const body = paymentBody("testnet", { from: address, number: null, to: address, coin: "XLM", units: 10_000_000n, fee: 10_000, sequence: BigInt(sequence ?? 0) + 1n, validUntil: Math.floor(Date.now() / 1000) + 60 });
    const { hash } = await ask("/transactions", new URLSearchParams({ tx: await signed("testnet", body) }));
    if (!hash) throw new Error("The network did not take it.");
    return `${TESTNET.explorer}/tx/${hash}`;
  }
  return {
    installed: () => installed.there().catch(() => false),
    async connect(app) {
      if (app === "installed") return installed.connect();
      if (app === "phone") return (await phone.open()).owner;
      const { address } = await practice();
      await ask("connect", address, null);
      return address;
    },
    keyIn: (app, address) => ({
      kind: "account", address,
      async sign(preimage) {
        if (app === "installed") return installed.sign(address, preimage);
        await ask("sign", address, toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(preimage)))));
        return softwareAccount(await practice()).sign(preimage);
      },
    }),
    async open(app) {
      if (app === "practice") return { owner: await this.connect(app), where: "testnet" };
      if (app === "phone") return phone.open();
      const { owner, passphrase } = await installed.open();
      const where = (["mainnet", "testnet"] as const).find((one) => LEDGERS[one].passphrase === passphrase);
      if (!where) throw new SignerDeclined("Your wallet is set to a network that this page does not know. Choose Main Net or Test Net in its settings, then try again.");
      return { owner, where };
    },
    async signPayment(app, owner, where, xdr) {
      if (app === "installed") return installed.signPayment(owner, LEDGERS[where].passphrase, xdr);
      if (app === "phone") return phone.sign(owner, where, xdr);
      const it = readPayment(xdr);
      if (!it) throw new SignerDeclined("The practice wallet cannot read this payment. Nothing was sent.");
      await ask("pay", owner, null, { to: it.to, sum: `${it.amount} ${it.coin}` });
      return signed(where, fromBase64(xdr).slice(4, -4));
    },
    prepare: (app, owner, where) => { if (app === "phone") phone.prepare(owner, where); },
    phone,
    practice: { asked: () => asked, subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); }, payByItself },
  };
}
