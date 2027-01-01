/**
 * An alarm PIN for any app that asks other people's wallets to sign. Most apps on Stellar do that through one library,
 * Stellar Wallets Kit, where every wallet is a module with the same `signTransaction`. `withAlarm` takes such a module and
 * gives it back with a PIN in front of it. The wallet behind it stays as it is, and is not told which PIN was typed.
 *
 *     pin   ->  a random number in the sender's address   ->  the wallet signs
 *     alarm ->  the call for help in the same place       ->  the wallet signs
 *
 * It needs no library of theirs: whatever has this one method will do. docs/HIDDEN-ALARM.md says what the number is.
 */
import { openPin, pinTrouble, sealPins, type PinBox } from "./alarm-pin";
import { encodeStrKey, fromBase64, toBase64, toBase64Url } from "./bytes";
import { alarmNumbers, fromAccount } from "./hidden-alarm";
import type { Place } from "./place";
import type { KeyValue } from "./store";
import { XdrReader, XdrWriter } from "./xdr";

/** As SEP-43 writes it, and so every module of the kit. */
export interface SignOptions { networkPassphrase?: string; address?: string; path?: string }
export interface SigningWallet {
  signTransaction(xdr: string, options?: SignOptions): Promise<{ signedTxXdr: string; signerAddress?: string }>;
  /** Some wallets on a phone send it themselves. */
  signAndSubmitTransaction?(xdr: string, options?: SignOptions): Promise<{ status: "success" | "pending" }>;
}

/** What a wallet or the kit throws: an error with the code that SEP-43 gives it. */
class Refused extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}
const HELPER = "https://rob-this-vault.blackcat.co.ke";
const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

export interface AlarmPins {
  chosen(): boolean;
  /**
   * Once, on a normal day. Gives the alarm key, once: it belongs to the helper, and this device cannot show it again. An
   * error says in words why two PINs would let somebody down.
   */
  choose(pin: string, alarm: string): Promise<Uint8Array>;
  forget(): void;
  /** null: a wrong PIN. */
  open(pin: string): Promise<{ alarm: Uint8Array | null } | null>;
}

/** Two PINs of four digits, kept so that nobody can tell from the storage which of them is the alarm. `rounds` is for tests. */
export function alarmPins(storage: KeyValue, name = "rob-this-vault.pins", rounds?: number): AlarmPins {
  const read = (): PinBox | null => {
    try {
      const box = JSON.parse(storage.getItem(name) ?? "null") as PinBox | null;
      return box?.version === 1 ? box : null;
    } catch {
      return null;
    }
  };
  return {
    chosen: () => read() !== null,
    async choose(pin, alarm) {
      const trouble = pinTrouble(pin, alarm);
      if (trouble) throw new Error(trouble);
      const key = random(32);
      storage.setItem(name, JSON.stringify(await sealPins(pin, alarm, { alarm: key, pocket: random(32) }, random, rounds)));
      return key;
    },
    forget: () => storage.removeItem(name),
    async open(pin) {
      const box = read();
      const opened = box && await openPin(box, pin);
      return opened && { alarm: opened.alarm };
    },
  };
}

/** The helper's page for one account. It shows the calls for help, says where they come from, and can send alerts. */
export const helperLink = (account: string, alarmKey: Uint8Array, page = HELPER): string => `${page}/#watch/${account}/${toBase64Url(alarmKey)}`;

const SOROBAN = new Set([24, 25, 26]);
const NOBODY_SIGNED_YET = 8;

/** Reads past the time limits, and everything else that a transaction can demand. */
function skipConditions(r: XdrReader): void {
  const kind = r.u32();
  if (kind === 1) r.take(16);
  if (kind !== 2) return;
  if (r.u32()) r.take(16);
  if (r.u32()) r.take(8);
  if (r.u32()) r.take(8);
  r.take(8 + 4);
  for (let signers = r.u32(); signers > 0; signers--) {
    const payload = r.u32() === 3;
    r.take(32);
    if (payload) r.varOpaque();
  }
}
function skipMemo(r: XdrReader): void {
  const kind = r.u32();
  if (kind === 1) r.varOpaque();
  else if (kind) r.take(kind === 2 ? 8 : 32);
}

/**
 * A transaction that can carry the number: who sends it, its place in the sender's row, and the same transaction with a
 * number in it. null for everything that has to stay as it is:
 * - a contract call, because there the network refuses such an address;
 * - one that somebody has signed already, because another number would undo the signature;
 * - one from an address that has a number in it, because that number may say who is to be credited.
 */
export function canCarry(xdr: string): { from: string; sequence: bigint; with(number: bigint): string } | null {
  try {
    const envelope = fromBase64(xdr);
    const r = new XdrReader(envelope);
    if (r.u32() !== 2 || r.u32() !== 0) return null;
    const key = r.take(32);
    const rest = r.position();
    r.take(4);
    const sequence = r.i64();
    skipConditions(r);
    skipMemo(r);
    if (r.u32() === 0) return null;
    if (r.u32()) r.take(r.u32() === 0x100 ? 40 : 32);
    if (SOROBAN.has(r.u32())) return null;
    if (envelope.slice(-NOBODY_SIGNED_YET).some((byte) => byte !== 0)) return null;
    return {
      from: encodeStrKey("account", key), sequence,
      with: (number) => toBase64(new XdrWriter().u32(2).u32(0x100).u64(number).raw(key).raw(envelope.slice(rest)).bytes()),
    };
  } catch {
    return null;
  }
}

/** Whether the wallet gave back this very transaction, with signatures at its end. */
function sameTransaction(asked: string, signed: string): boolean {
  const [one, other] = [fromBase64(asked), fromBase64(signed)];
  const body = one.length - 4;
  return other.length > one.length && one.subarray(0, body).every((byte, i) => other[i] === byte);
}

export interface AlarmOptions {
  pins: AlarmPins;
  /**
   * Your app's own PIN window. `again`: the last one was wrong. null: the person closed it. It opens before every
   * transaction that can carry the call, so that nothing looks different on the day it matters.
   */
  askPin(again: boolean): Promise<string | null>;
  /** Where the device is, or null. Asked after either PIN, and thrown away after the everyday one. It must not keep a payment waiting for long. */
  place?(): Promise<Place | null>;
}

/** Changes this wallet module, and gives it back. Until two PINs are chosen it signs as before. */
export function withAlarm<T extends SigningWallet>(wallet: T, { pins, askPin, place }: AlarmOptions): T {
  const used = new Map<string, number>();
  const sign = wallet.signTransaction.bind(wallet);
  const submit = wallet.signAndSubmitTransaction?.bind(wallet);

  /** null: this one goes to the wallet untouched. */
  async function prepared(xdr: string, { networkPassphrase, address }: SignOptions = {}): Promise<string | null> {
    const carrier = pins.chosen() ? canCarry(xdr) : null;
    // Somebody else's account pays for this one. The helper listens to the person's own, and would not hear it.
    if (!carrier || (address && address !== carrier.from)) return null;
    if (!networkPassphrase) throw new Refused(-3, "Say which network this is for: the alarm is made for one network.");
    for (let again = false; ; again = true) {
      const pin = await askPin(again);
      if (pin === null) throw new Refused(-4, "No PIN was typed. Nothing was signed.");
      const opened = await pins.open(pin);
      if (!opened) continue;
      const where = await place?.().catch(() => null) ?? null;
      // Both are worked out after either PIN, so that one takes as long as the other.
      const call = alarmNumbers(opened.alarm ?? random(32), networkPassphrase, opened.alarm ? used : new Map(), where)(fromAccount(carrier.from, carrier.sequence));
      const number = new DataView(random(8).buffer).getBigInt64(0);
      return carrier.with(opened.alarm ? call : number);
    }
  }

  wallet.signTransaction = async (xdr, options) => {
    const asked = await prepared(xdr, options);
    const answer = await sign(asked ?? xdr, options);
    if (asked && !sameTransaction(asked, answer.signedTxXdr)) throw new Refused(-2, "The wallet gave back something else than this transaction. Nothing was sent.");
    return answer;
  };
  if (submit) wallet.signAndSubmitTransaction = async (xdr, options) => submit(await prepared(xdr, options) ?? xdr, options);
  return wallet;
}
