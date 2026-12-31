/**
 * Two payments on Stellar's main network, made by one ordinary smart wallet. They ask for the same, and one of them calls
 * for help. That wallet's alarm key is published on purpose, for these two: so anybody can look at them as a stranger does,
 * and then as the helper does.
 */
import { fromBase64, fromHex, toHex } from "./bytes";
import { alarmSight, carriesAlarm, placeIn } from "./hidden-alarm";
import { signedBy } from "./signed";
import { MAINNET_READ } from "./network";
import type { Place } from "./place";
import { Unreachable, getJson, type FetchLike } from "./rpc";

/** From mainnet-alarm.json, which has every step of how they came about. */
export const TWO_PAYMENTS = {
  wallet: "CCPX3JZ5CMNCROK3YXHH2SRYRRQG7IIEF2TFWZL2CS7P2GG7VL3MKL3S",
  robber: "CDMREBXH5DOSWK4LOBZJB4TGL57A2KSMZTBNY3XF6VENYOJYIJUJ4S6Z",
  amount: "0.0298261 KALE",
  alarmKey: "240600e203fc5077866593ce186181b6630d5e516590349893089cabacd4702d",
  transactions: ["80cc8f58fe891a6d6a1a8acdda280a706968c16dd246107c77bf897d75036583", "bfda2ae9d48f3a3d7954dc077ab66caa60ab89688276b5d3576e35d4a179b819"],
};

export interface PaymentPair {
  /** Both ask the network for exactly the same: the same amount, to the same address. */
  same: boolean;
  /** Everything that only whoever has the key can tell. `place`: where the phone was, if it knew. */
  payments: Array<{ url: string; number: bigint; alarm: boolean; place: Place | null }>;
}

export async function readPair(fetchFn: FetchLike, { wallet, alarmKey, transactions } = TWO_PAYMENTS, net: { passphrase: string; horizonUrl: string; explorer: string } = MAINNET_READ): Promise<PaymentPair> {
  const key = fromHex(alarmKey);
  const signed = await Promise.all(transactions.map(async (hash) => {
    const { status, body } = await getJson(fetchFn, `${net.horizonUrl}/transactions/${hash}`);
    const envelope = (body as { envelope_xdr?: string } | null)?.envelope_xdr;
    const entry = status === 200 && envelope ? signedBy(fromBase64(envelope), wallet)[0] : undefined;
    if (!entry) throw new Unreachable(`network answered ${status}`);
    return entry;
  }));
  return {
    same: new Set(signed.map((entry) => toHex(entry.invocation))).size === 1,
    payments: signed.map((entry, i) => ({
      url: `${net.explorer}/tx/${transactions[i]}`, number: entry.credentials!.nonce,
      alarm: carriesAlarm(alarmSight(key), net.passphrase, entry), place: placeIn(key, net.passphrase, entry),
    })),
  };
}
