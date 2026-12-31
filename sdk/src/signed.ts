/** What a wallet has signed, read back from the public ledger: the entries inside a transaction, and all that a vault's owner signed since a ledger. */
import { decodeStrKey, fromBase64, toHex } from "./bytes";
import { fromAccount } from "./hidden-alarm";
import type { Rpc } from "./rpc";
import { XdrReader, XdrWriter, decodeAuthEntry, sc, toNative, writeAddress, type AuthEntry } from "./xdr";

/** One question may cover about 10,000 ledgers: a longer one is cut short without a word. */
const WINDOW = 9_000;
/** The vault's own news that something its owner signed has happened. */
const SIGNED = new Set(["owner_spend", "transfer_queued", "change_queued"]);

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
