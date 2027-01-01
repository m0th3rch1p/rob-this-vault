/** What a wallet has signed, read back from the public ledger: the entries inside a transaction, and all that a vault's owner signed since a ledger. */
import { decodeStrKey, fromBase64, toHex } from "./bytes";
import { fromAccount } from "./hidden-alarm";
import type { Rpc } from "./rpc";
import { XdrReader, XdrWriter, decodeAuthEntry, sc, toNative, writeAddress, type AuthEntry } from "./xdr";

/** One question may cover about 10,000 ledgers: a longer one is cut short without a word. */
const WINDOW = 9_000;
/** The vault's own news that something its owner signed has happened. */
const SIGNED = new Set(["owner_spend", "transfer_queued", "change_queued"]);

/** Who signed this transaction: in front of each signature stand the last four bytes of its key. They are read from the end, where the signatures are. */
function signers(envelope: Uint8Array): string[] {
  const word = (at: number) => (at < 0 ? -1 : new XdrReader(envelope.subarray(at, at + 4)).u32());
  const row = (end: number): { start: number; hints: string[] } | null => {
    for (let count = 1; count <= 20; count++) {
      const start = end - 72 * count - 4;
      const at = Array.from({ length: count }, (_, i) => start + 4 + 72 * i);
      if (word(start) === count && at.every((one) => word(one + 4) === 64)) return { start, hints: at.map((one) => toHex(envelope.subarray(one, one + 4))) };
    }
    return null;
  };
  const last = row(envelope.length);
  // Somebody else pays the fee: their signature is the last one, and the transaction's own stand before it.
  const inside = last && word(0) === 5 ? row(last.start - 4) : null;
  return [...(last?.hints ?? []), ...(inside?.hints ?? [])];
}

/**
 * Whether an ordinary account signed this, and no number stands in the address that it came from. Whoever pays with a PIN,
 * here or in an app that hides the alarm as we do, has a number there with either one. So this is what somebody did
 * without a PIN: the owner in the wallet itself, or somebody who has the phone or the account's key.
 * `source`: who sent it, as Horizon says. The key of another signer can have signed for the account.
 */
export const withoutPin = (envelope: Uint8Array, address: string, source: string | null = null): boolean =>
  !sentFrom(envelope, address).length && (source === address || signers(envelope).includes(toHex(decodeStrKey(address).payload.slice(28))));

/** The number in the address that an ordinary account sent this from, written like an entry. */
function sentFrom(envelope: Uint8Array, address: string): AuthEntry[] {
  const read = new XdrReader(envelope);
  const account = () => ({ number: read.u32() === 0x100 ? read.u64() : null, key: toHex(read.take(32)) });
  try {
    let kind = read.u32();
    // Somebody else pays the fee: the transaction is inside.
    if (kind === 5) {
      account();
      read.u64();
      kind = read.u32();
    }
    const { number, key } = account();
    if (kind !== 2 || number === null || key !== toHex(decodeStrKey(address).payload)) return [];
    read.u32(); // The fee.
    const { expirationLedger, invocation } = fromAccount(address, read.u64());
    return [{ credentials: { version: 1, address, nonce: BigInt.asIntN(64, number), signatureExpirationLedger: expirationLedger, signature: sc.void() }, invocation }];
  } catch {
    return [];
  }
}

/**
 * What one address signed inside a transaction, whatever envelope is around it. It looks for the entries themselves and
 * does not decode everything before them, on purpose: a part that a later version of Stellar's format brings must not hide
 * an alarm. Bytes that only look like an entry do no harm, because without the sight nobody can give them the mark.
 * `xdr`: the bytes, or base64 as Horizon and the RPC servers give it.
 */
export function signedBy(xdr: Uint8Array | string, address: string): AuthEntry[] {
  const envelope = typeof xdr === "string" ? fromBase64(xdr) : xdr;
  const starts = [1, 2, 3].map((version) => writeAddress(new XdrWriter().u32(version), address).bytes());
  const found = sentFrom(envelope, address);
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
