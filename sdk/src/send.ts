/**
 * A payment by the ordinary account in the wallet app that somebody already has, after one of two PINs. On Stellar's
 * main network or on testnet, wherever that app is set to.
 *
 * Nothing of ours stands in between: no contract, no money and no key. This makes the payment and puts a number into the
 * address that it comes from. After the PIN that number is random. After the alarm PIN it calls for help and says where
 * the phone is (hidden-alarm.ts). The wallet app shows the recipient and the sum, and signs. What it gives back is sent
 * only if it is what was asked, byte for byte.
 *
 * The money leaves at once with either PIN, as with every ordinary account. What the alarm brings is help.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { openPin, pinTrouble, sealPins, type PinBox } from "./alarm-pin";
import { SignerDeclined, networkId } from "./auth";
import { concat, decodeStrKey, encodeStrKey, fromBase64, toBase64, toHex } from "./bytes";
import { LEDGERS, type Where } from "./calls";
import { ed25519Verify } from "./ed25519";
import type { Outcome } from "./engine-types";
import { judge, type HorizonAccount } from "./exposure";
import { alarmNumber, fromAccount } from "./hidden-alarm";
import { MAINNET_READ, TESTNET } from "./network";
import type { Place } from "./place";
import { Unreachable, fetchJson, getJson, type FetchLike } from "./rpc";
import type { KeyValue } from "./store";
import { problem, problemFrom } from "./submit";
import { writeAsset } from "./tx";
import { XdrReader, XdrWriter } from "./xdr";

export const SEND_KEY = "orbit.send.v1";
export type Coin = "XLM" | "USDC";
/** What the person typed. */
export interface Order { to: string; amount: string; coin: Coin }
export interface Payment { from: string; /** null: a plain address, as a wallet pays by itself. */ number: bigint | null; to: string; coin: Coin; /** In the smallest unit, 7 digits. */ units: bigint; fee: number; sequence: bigint; /** Unix seconds. */ validUntil: number }
export interface Sent extends Order { hash: string; url: string }
export type SendAnswer = { status: "done"; sent: Sent } | { status: "wrong-pin" } | Extract<Outcome, { status: "problem" }>;

const DOLLAR = { mainnet: MAINNET_READ.dollar, testnet: TESTNET.dollar } as const;
/** The most that a payment offers for its fee: 0.0001, 0.001 or 0.01 XLM. In steps, so that a wallet shows the same for one payment as for the next. The network takes less when it is not busy. */
const FEES = [1_000, 10_000, 100_000] as const;
/** How long the person has to confirm in the wallet app. */
const SECONDS_TO_SIGN = 300;
const LOOKS = 12;
const PAUSE_MS = 2_500;

/** A comma is refused: some people write thousands with it, and others cents. */
const unitsOf = (text: string): bigint | null => {
  const found = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(text.trim());
  return found ? BigInt(found[1]!) * 10_000_000n + BigInt((found[2] ?? "").padEnd(7, "0")) : null;
};

/** The transaction without its signatures. */
export function paymentBody(where: Where, p: Payment): Uint8Array {
  const w = (p.number === null ? new XdrWriter().u32(0) : new XdrWriter().u32(0x100).u64(p.number)).opaque(decodeStrKey(p.from).payload).u32(p.fee).u64(p.sequence);
  w.u32(1).u64(0n).u64(BigInt(p.validUntil)).u32(0); // a time limit, and no memo
  w.u32(1).u32(0).u32(1).u32(0).opaque(decodeStrKey(p.to).payload); // one operation, by the same account: a payment
  return writeAsset(w, p.coin === "XLM" ? null : DOLLAR[where]).u64(p.units).u32(0).bytes();
}
export const paymentHash = (where: Where, body: Uint8Array): Uint8Array => sha256(concat(networkId(LEDGERS[where].passphrase), Uint8Array.of(0, 0, 0, 2), body));

/** What a wallet can read in such a transaction, for the practice wallet's window. null: it is something else. */
export function readPayment(xdr: string): { from: string; to: string; amount: string; coin: Coin } | null {
  try {
    const r = new XdrReader(fromBase64(xdr));
    if (r.u32() !== 2 || r.u32() !== 0x100) return null;
    r.u64();
    const from = encodeStrKey("account", r.take(32));
    r.take(4 + 8 + 4 + 16 + 4);
    if (r.u32() !== 1 || r.u32() !== 0 || r.u32() !== 1 || r.u32() !== 0) return null;
    const to = encodeStrKey("account", r.take(32));
    const coin = r.u32() === 0 ? "XLM" : "USDC";
    if (coin === "USDC") r.take(4 + 4 + 32);
    const units = String(r.u64()).padStart(8, "0");
    return { from, to, coin, amount: `${units.slice(0, -7)}.${units.slice(-7)}`.replace(/\.?0+$/, "") };
  } catch {
    return null;
  }
}

export interface SendDeps {
  fetch: FetchLike;
  storage: KeyValue;
  random(n: number): Uint8Array;
  now(): number;
  /** `signTransaction` of one of the wallet apps that this page can ask: an envelope in, the signed one out, both in base64. */
  sign(app: string, owner: string, where: Where, xdr: string): Promise<string>;
  /** Where the device is, with nothing new on the screen. null: it does not say. */
  place?(): Promise<Place | null>;
  /** Only for tests. */
  pinRounds?: number;
  pause?(ms: number): Promise<void>;
}
interface Saved { app: string; owner: string; where: Where; box: PinBox }
export interface SendState { owner: string | null; where: Where | null; app: string | null }
export interface SendPhone {
  getState(): SendState;
  /** Once, on a normal day. The alarm key is new; `alarmSeed` gives it until the page is closed. */
  create(first: { app: string; owner: string; where: Where; pin: string; alarm: string }): Promise<Outcome | null>;
  alarmSeed(): Uint8Array | null;
  /** The helper has it: nothing on this device shows it any more. */
  forgetSeed(): void;
  /** Looks whether the payment can work, before anybody types a PIN. null: it can. */
  check(order: Order): Promise<Outcome | null>;
  pay(order: Order, pin: string): Promise<SendAnswer>;
  reset(): void;
}

const REFUSED: Record<string, string> = {
  tx_bad_seq: "Another payment went out at the same moment. Nothing was sent. Try again.",
  tx_too_late: "That took more than five minutes, or this device’s clock is wrong. Nothing was sent. Try again.",
  tx_insufficient_fee: "The network is very busy. Nothing was sent. Try again in a minute.",
  tx_insufficient_balance: "Your account does not hold enough XLM. Nothing was sent.",
  op_underfunded: "Your account does not hold that much. Nothing was sent.",
  tx_bad_auth: "Your account asks for another signature than this wallet gave. Nothing was sent.",
};

export function createSend(deps: SendDeps): SendPhone {
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const read = (): Saved | null => {
    try {
      return JSON.parse(deps.storage.getItem(SEND_KEY) ?? "null") as Saved | null;
    } catch {
      return null;
    }
  };
  let saved = read();
  let handOver: Uint8Array | null = null;
  let busy = false;

  /** null: nobody has used this address there. */
  async function account(where: Where, address: string): Promise<(HorizonAccount & { sequence: string; data?: Record<string, string> }) | null> {
    const { status, body } = await getJson(deps.fetch, `${LEDGERS[where].horizonUrl}/accounts/${address}`);
    if (status === 404) return null;
    if (status !== 200) throw new Unreachable(`network answered ${status}`);
    return body as HorizonAccount & { sequence: string; data?: Record<string, string> };
  }
  const no = (text: string) => problem("not-ready", text, false);

  async function trouble({ to, amount, coin }: Order): Promise<Outcome | null> {
    const { owner, where } = saved!;
    try {
      if (decodeStrKey(to).kind !== "account") throw new Error();
    } catch {
      return no("That is not the address of an account. It begins with G and has 56 letters and digits.");
    }
    const units = unitsOf(amount);
    if (!units) return no("Type the sum as a number, like 12 or 12.50.");
    const [mine, theirs] = await Promise.all([account(where, owner), account(where, to)]);
    if (!mine) return no("Your account is empty on this network.");
    if (!theirs) return no("Nobody uses that address on this network yet. Check it, letter by letter.");
    // Exchanges keep everybody's money in one account, and without a memo nobody there knows whose it is.
    if (theirs.data?.["config.memo_required"]) return no("That address asks for a memo, as exchanges do, and this page cannot add one. Pay it in your wallet.");
    const { verdict, holdings } = judge(mine, DOLLAR[where]);
    if (verdict.kind !== "one-key") return no("Your account needs more than one signature. This page can only ask for one.");
    const mineOf = holdings.find((h) => h.code === coin && h.issuer === (coin === "XLM" ? null : DOLLAR[where].issuer))?.units ?? 0n;
    if (units + (coin === "XLM" ? BigInt(FEES[2]) : 0n) > mineOf) return no(`Your account does not hold that much. It can send ${coin === "XLM" ? "" : "at most "}${shown(mineOf)} ${coin}${coin === "XLM" ? ", less a little for the fee" : ""}.`);
    if (coin === "USDC" && !theirs.balances.some((b) => b.asset_code === "USDC" && b.asset_issuer === DOLLAR[where].issuer && b.is_authorized !== false)) return no("That address does not take USDC.");
    return null;
  }
  const guarded = async <T>(where: Where, work: () => Promise<T>): Promise<T | Extract<Outcome, { status: "problem" }>> => {
    try {
      return await work();
    } catch (e) {
      const found = problemFrom(e) as Extract<Outcome, { status: "problem" }>;
      return where === "mainnet" ? { ...found, detail: found.detail.replace(/the Stellar test network/i, "Stellar’s main network") } : found;
    }
  };

  async function usualFee(where: Where): Promise<number> {
    const { status, body } = await getJson(deps.fetch, `${LEDGERS[where].horizonUrl}/fee_stats`);
    const asked = status === 200 ? Number((body as { fee_charged?: { p80?: string } }).fee_charged?.p80) : Number.NaN;
    // Without an answer it offers the most: a payment under pressure must not get stuck for a fraction of a cent.
    return FEES.find((fee) => asked <= fee) ?? FEES[2];
  }

  /** Sends it once. If no answer comes back, it looks whether it arrived, and does not send it again. */
  async function submit(where: Where, xdr: string, hash: string): Promise<Outcome | null> {
    const { horizonUrl } = LEDGERS[where];
    let answer: { status: number; body: unknown } | null = null;
    try {
      answer = await fetchJson(deps.fetch, `${horizonUrl}/transactions`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `tx=${encodeURIComponent(xdr)}` }, 40_000);
    } catch {
      // It may be on its way all the same.
    }
    if (answer?.status === 200) return null;
    const codes = (answer?.body as { extras?: { result_codes?: { transaction?: string; operations?: string[] } } } | null)?.extras?.result_codes;
    if (codes) {
      const code = codes.operations?.find((one) => one !== "op_success") ?? codes.transaction ?? "";
      return no(REFUSED[code] ?? `The network refused it (${code}). Nothing was sent.`);
    }
    for (let looks = 0; looks < LOOKS; looks++) {
      await pause(PAUSE_MS);
      const { status, body } = await getJson(deps.fetch, `${horizonUrl}/transactions/${hash}`).catch(() => ({ status: 0, body: null }));
      if (status === 200) return (body as { successful?: boolean }).successful ? null : no("The network refused it. Nothing was sent.");
    }
    return problem("timeout", "No answer yet. Look in your wallet whether it went through before you try again.", false);
  }

  return {
    getState: () => ({ owner: saved?.owner ?? null, where: saved?.where ?? null, app: saved?.app ?? null }),
    async create({ pin, alarm, app, owner, where }) {
      const wrong = pinTrouble(pin, alarm);
      if (wrong) return no(wrong);
      return guarded(where, async () => {
        if (!await account(where, owner)) {
          if (where === "mainnet") return no("Your account is empty on the main network. Put a little XLM in it first, or set your wallet to Test Net.");
          // Test money. The answer does not matter: the next look says whether it came.
          await getJson(deps.fetch, `${TESTNET.friendbotUrl}/?addr=${owner}`, 40_000).catch(() => null);
          if (!await account(where, owner)) return problem("rpc", "The test network gave no test money. Try again.");
        }
        const key = deps.random(32);
        // There is no pocket money here, so that part of the box is noise.
        const box = await sealPins(pin, alarm, { alarm: key, pocket: deps.random(32) }, deps.random, deps.pinRounds);
        saved = { app, owner, where, box };
        deps.storage.setItem(SEND_KEY, JSON.stringify(saved));
        handOver = key;
        return null;
      });
    },
    alarmSeed: () => handOver,
    forgetSeed: () => { handOver = null; },
    check: (order) => (saved ? guarded(saved.where, () => trouble({ ...order, to: order.to.trim() })) : Promise.resolve(no("Choose your two PINs first."))),
    async pay(typed, pin) {
      if (!saved) return no("Choose your two PINs first.") as SendAnswer;
      if (busy) return no("Wait for the payment before this one.") as SendAnswer;
      busy = true;
      const { app, owner, where, box } = saved;
      const order = { ...typed, to: typed.to.trim(), amount: typed.amount.trim() };
      try {
        const opened = await openPin(box, pin);
        if (!opened) return { status: "wrong-pin" };
        return await guarded<SendAnswer>(where, async () => {
          // All of this is asked with either PIN. After the everyday one the place is thrown away.
          const [bad, mine, fee, place] = await Promise.all([trouble(order), account(where, owner), usualFee(where), deps.place?.().catch(() => null) ?? null]);
          if (bad) return bad as SendAnswer;
          const { passphrase, explorer } = LEDGERS[where];
          const sequence = BigInt(mine!.sequence) + 1n;
          const random = new DataView(deps.random(8).slice().buffer).getBigInt64(0);
          const hidden = alarmNumber(opened.alarm ?? deps.random(32), passphrase, fromAccount(owner, sequence), place);
          const number = BigInt.asUintN(64, opened.alarm ? hidden : random);
          const body = paymentBody(where, { from: owner, number, to: order.to, coin: order.coin, units: unitsOf(order.amount)!, fee, sequence, validUntil: Math.floor(deps.now() / 1000) + SECONDS_TO_SIGN });
          const hash = paymentHash(where, body);
          const signed = fromBase64(await deps.sign(app, owner, where, toBase64(new XdrWriter().u32(2).raw(body).u32(0).bytes())));
          if (!await mineAlone(signed, body, hash, owner)) throw new SignerDeclined("Your wallet gave back something else than this payment. Nothing was sent.");
          const failed = await submit(where, toBase64(signed), toHex(hash));
          return (failed as SendAnswer | null) ?? { status: "done", sent: { ...order, hash: toHex(hash), url: `${explorer}/tx/${toHex(hash)}` } };
        });
      } finally {
        busy = false;
      }
    },
    reset() {
      saved = null;
      handOver = null;
      deps.storage.removeItem(SEND_KEY);
    },
  };
}

const shown = (units: bigint): string => {
  const text = String(units < 0n ? 0n : units).padStart(8, "0");
  return `${text.slice(0, -7)}.${text.slice(-7)}`.replace(/\.?0+$/, "");
};

/** Whether this is the same transaction, with the account's own signature and no other. */
async function mineAlone(signed: Uint8Array, body: Uint8Array, hash: Uint8Array, owner: string): Promise<boolean> {
  const start = concat(Uint8Array.of(0, 0, 0, 2), body);
  if (signed.length < start.length || !start.every((byte, i) => signed[i] === byte)) return false;
  try {
    const r = new XdrReader(signed.slice(start.length));
    const key = decodeStrKey(owner).payload;
    // One signature. The network wants the last four bytes of the key in front of it.
    if (r.u32() !== 1 || toHex(r.take(4)) !== toHex(key.slice(28))) return false;
    return r.u32() === 64 && await ed25519Verify(r.take(64), hash, key);
  } catch {
    return false;
  }
}
