/**
 * An alarm that travels inside the payment itself, and says where the phone is.
 *
 * Every signed authorization on Stellar carries a 64-bit number that its signer picks, only so that it cannot be
 * used twice. Wallets pick it at random. After the alarm PIN the phone works it out instead, from a secret, the payment
 * and the place where it is. Without the secret that number is like any other random one (HMAC-SHA256), so the payment
 * on the public ledger says nothing, to anybody, for ever. Whoever has the secret sees the alarm, and reads the place.
 *
 * The alarm needs no message of its own: who stops the alarm stops the payment too.
 *
 *   number  the mark, 25 bits        what the sight and the payment give, and nothing else
 *           the place, 39 bits       place.ts, under a mask that only the alarm key gives
 *
 * docs/HIDDEN-ALARM.md says the same for anybody who builds it into another wallet. Nothing here talks to the network:
 * signed.ts reads from the ledger what a wallet has signed.
 */
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { networkId } from "./auth";
import { fromBase64Url, fromHex, toHex, utf8 } from "./bytes";
import { PLACE_BITS, packPlace, unpackPlace, type Place } from "./place";
import { XdrWriter, decodeAuthEntry, encodeAuthEntry, writeAddress, type AuthEntry } from "./xdr";

const LABEL = "rob-this-vault:hidden-alarm:v2";
const MARK_BITS = 64n - PLACE_BITS;
/**
 * The same payment signed again within one ledger needs another number: the network takes each only once. Nobody approves
 * four payments by hand in the five seconds of a ledger. More would cost something: with four, a random number looks
 * like an alarm once in 8 million payments.
 */
const SPARES = 4;

function from(alarmKey: Uint8Array, what: "sight" | "place"): Uint8Array {
  // A short key can be guessed, and then everybody can see the alarms.
  if (alarmKey.length !== 32) throw new Error("An alarm key is 32 random bytes.");
  return hmac(sha256, alarmKey, utf8(`${LABEL}:${what}`));
}
/** An alarm key that somebody copied or typed: 43 characters as our app writes it, or 64 in hex as other wallets do. */
export function readKey(text: string): Uint8Array | null {
  const key = text.trim();
  return /^[0-9a-f]{64}$/i.test(key) ? fromHex(key.toLowerCase()) : /^[A-Za-z0-9_-]{43}$/.test(key) ? fromBase64Url(key) : null;
}
/** What it takes to see an alarm, but not where it comes from. Made one way from the alarm key: it cannot freeze anything. */
export const alarmSight = (alarmKey: Uint8Array): Uint8Array => from(alarmKey, "sight");
const placeKey = (alarmKey: Uint8Array): Uint8Array => from(alarmKey, "place");

const NO_NUMBER = "The account that sends a transaction signs no entry of its own, so there is no number to use.";

/** What a signature covers besides its number. */
export interface ToSign { address: string; expirationLedger: number; invocation: Uint8Array }

/**
 * The same for an ordinary account, which has no contract and no such number. The address that it sends from may carry
 * one: it begins with M then instead of G, and the network leaves the number alone. `sequence`: the transaction's own.
 * An account never uses one twice.
 */
export const fromAccount = (address: string, sequence: bigint): ToSign => ({ address, expirationLedger: 0, invocation: new XdrWriter().u64(sequence).bytes() });

/** Wrong here, the alarm would be made and nobody could hear it, or the payment would fail after the alarm PIN only. */
function covered(passphrase: string, { address, expirationLedger, invocation }: ToSign): Uint8Array {
  if (/^\w*$/.test(passphrase)) throw new Error(`"${passphrase}" is not the passphrase of a network. One is "Test SDF Network ; September 2015".`);
  if (!Number.isInteger(expirationLedger) || expirationLedger < 0 || expirationLedger > 0xffff_ffff) throw new Error(`${expirationLedger} is not the number of a ledger.`);
  return writeAddress(new XdrWriter().opaque(networkId(passphrase)), address).u32(expirationLedger).raw(invocation).bytes();
}

/** The first `bits` of HMAC(key, parts). */
function first(bits: bigint, key: Uint8Array, write: (w: XdrWriter) => XdrWriter): bigint {
  const mac = hmac(sha256, key, write(new XdrWriter()).bytes());
  return new DataView(mac.buffer, mac.byteOffset).getBigUint64(0) >> (64n - bits);
}
const mark = (sight: Uint8Array, payment: Uint8Array, spare: number, hidden: bigint): bigint =>
  first(MARK_BITS, sight, (w) => w.u32(spare).raw(payment).u64(hidden));
const mask = (alarmKey: Uint8Array, payment: Uint8Array, spare: number): bigint =>
  first(PLACE_BITS, placeKey(alarmKey), (w) => w.u32(spare).raw(payment));

/** The number for a payment that calls for help. Never the same `spare` twice for one payment: see `alarmNumbers`. */
export function alarmNumber(alarmKey: Uint8Array, passphrase: string, signed: ToSign, place: Place | null = null, spare = 0): bigint {
  if (!Number.isInteger(spare) || spare < 0 || spare >= SPARES) throw new Error(`A payment has ${SPARES} numbers, 0 to ${SPARES - 1}. Nobody would look for number ${spare}.`);
  const payment = covered(passphrase, signed);
  const hidden = packPlace(place) ^ mask(alarmKey, payment, spare);
  return BigInt.asIntN(64, (mark(alarmSight(alarmKey), payment, spare, hidden) << PLACE_BITS) | hidden);
}

/** Which spares `hideAlarm` has used, for as long as this program runs. */
const given = new Map<string, number>();

/**
 * For a wallet whose authorization entries another library makes: the same entry with an alarm inside, as XDR.
 * Sign it afterwards, and only up to that ledger, because a signature covers both. The same payment again, up to the same
 * ledger, gets another number by itself, up to four times. After that it is random and calls nobody, so call this once
 * for each payment that you send. `spare` picks one of the four, for a program that keeps count on its own.
 */
export function hideAlarm(entry: AnyEntry, alarmKey: Uint8Array, passphrase: string, expirationLedger: number, place: Place | null = null, spare?: number): Uint8Array {
  const { credentials, invocation } = read(entry);
  if (!credentials) throw new Error(NO_NUMBER);
  const signed = { address: credentials.address, expirationLedger, invocation };
  const nonce = spare === undefined ? alarmNumbers(alarmKey, passphrase, given, place)(signed) : alarmNumber(alarmKey, passphrase, signed, place, spare);
  return encodeAuthEntry({ credentials: { ...credentials, nonce, signatureExpirationLedger: expirationLedger }, invocation });
}

/**
 * Picks the numbers of one phone. What it has used is kept in memory only: on the phone it would be a trace. Two numbers
 * under one mask would show how far apart their places are, so each payment gets a spare only once. Should all four be
 * used, the next number is random and calls nobody: stopping there would make the phone look different. The next ledger
 * begins anew, because the signature is then good for one ledger more.
 */
export function alarmNumbers(alarmKey: Uint8Array, passphrase: string, used: Map<string, number>, place: Place | null = null): (signed: ToSign) => bigint {
  return (signed) => {
    const payment = toHex(hmac(sha256, alarmKey, covered(passphrase, signed)));
    const spare = used.get(payment) ?? 0;
    used.set(payment, spare + 1);
    if (spare < SPARES) return alarmNumber(alarmKey, passphrase, signed, place, spare);
    return new DataView(crypto.getRandomValues(new Uint8Array(8)).buffer).getBigInt64(0);
  };
}

/** As this library reads an entry, as XDR, or as an object of Stellar's SDK. Before its version 17 the method had another name. */
export type AnyEntry = AuthEntry | Uint8Array | { toXdr(): Uint8Array } | { toXDR(): Uint8Array };
const read = (entry: AnyEntry): AuthEntry => {
  if (entry instanceof Uint8Array) return decodeAuthEntry(entry);
  if ("toXdr" in entry) return decodeAuthEntry(entry.toXdr());
  return "toXDR" in entry ? decodeAuthEntry(entry.toXDR()) : entry;
};

/**
 * The same for a wallet library that asks for the number, once for each entry that it signs. The entry has to say already until when the signature is good. Keep `used` for as long as the app runs.
 */
export function alarmNonce(alarmKey: Uint8Array, passphrase: string, place: Place | null = null, used = new Map<string, number>()): (entry: AnyEntry) => bigint {
  const next = alarmNumbers(alarmKey, passphrase, used, place);
  return (entry) => {
    const { credentials, invocation } = read(entry);
    if (!credentials) throw new Error(NO_NUMBER);
    return next({ address: credentials.address, expirationLedger: credentials.signatureExpirationLedger, invocation });
  };
}

const signedIn = ({ credentials, invocation }: AuthEntry): (ToSign & { number: bigint }) | null =>
  credentials && { address: credentials.address, expirationLedger: credentials.signatureExpirationLedger, invocation, number: BigInt.asUintN(64, credentials.nonce) };

function spareIn(sight: Uint8Array, payment: Uint8Array, number: bigint): number | null {
  const hidden = BigInt.asUintN(Number(PLACE_BITS), number);
  for (let spare = 0; spare < SPARES; spare++) if (mark(sight, payment, spare, hidden) === number >> PLACE_BITS) return spare;
  return null;
}

export function carriesAlarm(sight: Uint8Array, passphrase: string, entry: AnyEntry): boolean {
  const signed = signedIn(read(entry));
  return !!signed && spareIn(sight, covered(passphrase, signed), signed.number) !== null;
}

/** Where the phone was. null: this is no alarm, or the phone did not know. */
export function placeIn(alarmKey: Uint8Array, passphrase: string, entry: AnyEntry): Place | null {
  const signed = signedIn(read(entry));
  if (!signed) return null;
  const payment = covered(passphrase, signed);
  const spare = spareIn(alarmSight(alarmKey), payment, signed.number);
  return spare === null ? null : unpackPlace(BigInt.asUintN(Number(PLACE_BITS), signed.number) ^ mask(alarmKey, payment, spare));
}

/**
 * The number of a freeze that is signed in advance. All of its 64 bits come from the sight, so whoever is given both can
 * be sure that they belong together, before there is any alarm.
 */
export const freezeNumber = (sight: Uint8Array, passphrase: string, signed: ToSign): bigint =>
  BigInt.asIntN(64, first(64n, sight, (w) => w.raw(utf8("freeze")).raw(covered(passphrase, signed))));
