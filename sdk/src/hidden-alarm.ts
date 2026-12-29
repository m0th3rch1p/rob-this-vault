/**
 * An alarm that travels inside the payment itself.
 *
 * Every signed authorization on Stellar carries a 64-bit number that its signer picks, only so that it cannot be
 * used twice. Wallets pick it at random. After the alarm PIN the phone works it out instead, from a secret and from
 * the payment. Without the secret that number is like any other random one (HMAC-SHA256), so the payment on the
 * public ledger says nothing, to anybody, for ever. Whoever has the secret works out the same number, and knows.
 *
 * The alarm needs no message of its own: who stops the alarm stops the payment too.
 */
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { networkId } from "./auth";
import { fromBase64, utf8 } from "./bytes";
import type { Rpc } from "./rpc";
import { XdrWriter, decodeAuthEntry, encodeAuthEntry, toNative, writeAddress, type AuthEntry } from "./xdr";

const LABEL = utf8("rob-this-vault:hidden-alarm:v1");
/**
 * The same payment signed again within one ledger needs another number: the network takes each only once. Nobody approves
 * eight payments by hand in the five seconds of a ledger.
 */
const SPARES = 8;
/** One question may cover about 10,000 ledgers: a longer one is cut short without a word. */
const WINDOW = 9_000;
const DAY = 17_280;
const HOUR = 720;
/** The vault's own news that something its owner signed has happened. */
const SIGNED = new Set(["owner_spend", "transfer_queued", "change_queued"]);

/** What it takes to see an alarm, made one way from the alarm key's seed: it cannot freeze anything. */
export const alarmSight = (seed: Uint8Array): Uint8Array => hmac(sha256, seed, LABEL);

/** What a signature covers besides its number. */
export interface ToSign { address: string; expirationLedger: number; invocation: Uint8Array }

export function hiddenNonce(sight: Uint8Array, passphrase: string, { address, expirationLedger, invocation }: ToSign, spare = 0): bigint {
  const w = new XdrWriter().u32(spare).opaque(networkId(passphrase));
  const mac = hmac(sha256, sight, writeAddress(w, address).u32(expirationLedger).raw(invocation).bytes());
  return new DataView(mac.buffer, mac.byteOffset).getBigInt64(0);
}

/**
 * For a wallet whose authorization entries another library makes: the same entry, as XDR, with an alarm inside.
 * Sign it afterwards, and only up to that ledger, because a signature covers both. `spare`: 1 to 7 for the same payment again.
 */
export function hideAlarm(entry: Uint8Array, sight: Uint8Array, passphrase: string, expirationLedger: number, spare = 0): Uint8Array {
  const { credentials, invocation } = decodeAuthEntry(entry);
  if (!credentials) throw new Error("The account that sends a transaction signs no entry of its own, so there is no number to use.");
  const nonce = hiddenNonce(sight, passphrase, { address: credentials.address, expirationLedger, invocation }, spare);
  return encodeAuthEntry({ credentials: { ...credentials, nonce, signatureExpirationLedger: expirationLedger }, invocation });
}

/**
 * Picks the numbers of one phone. What it has used is kept in memory only: on the phone it would be a trace. Should all be
 * used, the next is random: stopping there would make the phone look different.
 */
export function alarmNumbers(sight: Uint8Array, passphrase: string, used: Set<bigint>): (signed: ToSign) => bigint {
  return (signed) => {
    for (let spare = 0; spare < SPARES; spare++) {
      const nonce = hiddenNonce(sight, passphrase, signed, spare);
      if (used.has(nonce)) continue;
      used.add(nonce);
      return nonce;
    }
    return new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getBigInt64(0);
  };
}

export function carriesAlarm(sight: Uint8Array, passphrase: string, { credentials, invocation }: AuthEntry): boolean {
  if (!credentials) return false;
  const signed = { address: credentials.address, expirationLedger: credentials.signatureExpirationLedger, invocation };
  for (let spare = 0; spare < SPARES; spare++) if (hiddenNonce(sight, passphrase, signed, spare) === credentials.nonce) return true;
  return false;
}

/** What one address signed inside a transaction, whatever envelope is around it. */
export function signedBy(envelope: Uint8Array, address: string): AuthEntry[] {
  const starts = [1, 2].map((version) => writeAddress(new XdrWriter().u32(version), address).bytes());
  const found: AuthEntry[] = [];
  // XDR is made of whole four-byte words.
  for (let at = 0; at + starts[0]!.length <= envelope.length; at += 4) {
    if (!starts.some((start) => start.every((byte, i) => envelope[at + i] === byte))) continue;
    try {
      found.push(decodeAuthEntry(envelope.subarray(at)));
    } catch {
      // The same bytes in another place.
    }
  }
  return found;
}

/** Something the owner signed, as the public ledger shows it. */
export interface SignedPayment { txHash: string; ledger: number; entry: AuthEntry }
export interface Signed {
  payments: SignedPayment[];
  /** The vault left a freeze meanwhile. An alarm from before that is over, and only later payments are listed. */
  opened: boolean;
  /** Everything up to this ledger has been looked at. */
  lookedTo: number;
}

/** What the owner of a vault signed in these ledgers, oldest first. Stops after the ledger in which it has read `limit` transactions. */
export async function signedSince(rpc: Rpc, vault: string, from: number, to: number, limit = 60): Promise<Signed> {
  const out: Signed = { payments: [], opened: false, lookedTo: from - 1 };
  const read = new Set<string>();
  let ledger = 0;
  for (let start = from; start <= to; start += WINDOW) {
    const last = start + WINDOW > to;
    const { events, latestLedger } = await rpc.events({ contract: vault, startLedger: start, ...(last ? {} : { endLedger: start + WINDOW }) });
    for (const event of events) {
      const name = event.topics[0]?.t === "symbol" ? event.topics[0].v : "";
      if (name === "frozen_changed" && (toNative(event.value) as { frozen?: unknown } | null)?.frozen === false) {
        out.payments = [];
        out.opened = true;
      }
      if (!SIGNED.has(name) || read.has(event.txHash)) continue;
      const { envelopeXdr } = read.size < limit || event.ledger === ledger ? await rpc.getTransaction(event.txHash) : {};
      // Not there yet, or enough for now: the next look starts here again.
      if (!envelopeXdr) return { ...out, lookedTo: event.ledger - 1 };
      ledger = event.ledger;
      read.add(event.txHash);
      out.payments.push(...signedBy(fromBase64(envelopeXdr), vault).map((entry) => ({ txHash: event.txHash, ledger: event.ledger, entry })));
    }
    out.lookedTo = last ? latestLedger : start + WINDOW - 1;
  }
  return out;
}

/**
 * When to freeze after a hidden alarm, as a ledger number. Late, because everybody can see a freeze; but before
 * anything that waits can leave, and before the day's limit starts again. The last quarter of the wait, an hour at
 * most, is kept for trouble on the way.
 */
export const freezeAt = (alarm: number, leaves: number[]): number =>
  Math.min(...[alarm + DAY, ...leaves].map((end) => end - Math.min(HOUR, Math.ceil(Math.max(0, end - alarm) / 4))));
