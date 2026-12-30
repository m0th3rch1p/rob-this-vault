// The two payments that `npx rob-this-vault` starts with: what is written there is what the record says, and what it shows is read, not assumed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fromHex, toBase64 } from "../src/bytes";
import { alarmNumber } from "../src/hidden-alarm";
import { MAINNET_READ } from "../src/network";
import { hostInvoke, unsignedEnvelope } from "../src/tx";
import { TWO_PAYMENTS, readPair } from "../src/two-payments";
import { encodeAuthEntry, encodeInvocation, sc, type InvokeContract } from "../src/xdr";

const { wallet, robber, amount, alarmKey, transactions } = TWO_PAYMENTS;
const PARK = { lat: -1.2892, lon: 36.8169, within: 20 };

test("the two payments are those of the record", () => {
  const record = JSON.parse(readFileSync(new URL("../../mainnet-alarm.json", import.meta.url), "utf8"));
  assert.deepEqual([wallet, robber, alarmKey, transactions], [record.wallet, record.robber, record.alarmKey, [record.payments.pin, record.payments.alarm]]);
  assert.equal(amount, `${Number(record.amount) / 1e7} KALE`);
});

/** A server that has two payments by that wallet. The second carries `second` as its number and asks for `sum`. */
function server(second: (invocation: Uint8Array) => bigint, sum = 298_261n) {
  const pay = (units: bigint): InvokeContract => ({ contract: wallet, fn: "transfer", args: [sc.address(robber), sc.i128(units)] });
  const envelope = (units: bigint, number: (invocation: Uint8Array) => bigint) => {
    const invocation = encodeInvocation(pay(units));
    const auth = [encodeAuthEntry({ credentials: { version: 1, address: wallet, nonce: number(invocation), signatureExpirationLedger: 60_000_000, signature: sc.void() }, invocation })];
    return toBase64(unsignedEnvelope({ source: MAINNET_READ.dollar.issuer, sequence: 7n, fee: 100, validUntil: 0, operation: { type: "invoke", host: hostInvoke(pay(units)), auth } }));
  };
  const held: Record<string, string> = { [transactions[0]!]: envelope(298_261n, () => 5n), [transactions[1]!]: envelope(sum, second) };
  return async (url: string) => {
    const found = held[url.split("/").at(-1)!];
    return { ok: !!found, status: found ? 200 : 404, json: async () => ({ envelope_xdr: found }) };
  };
}
const calling = (invocation: Uint8Array) => alarmNumber(fromHex(alarmKey), MAINNET_READ.passphrase, { address: wallet, expirationLedger: 60_000_000, invocation }, PARK);

test("of two equal payments, the one with the alarm says where the phone is", async () => {
  const { same, payments } = await readPair(server(calling));
  assert.equal(same, true);
  assert.deepEqual(payments.map((p) => [p.alarm, p.place?.lat.toFixed(3) ?? null]), [[false, null], [true, "-1.289"]]);
  assert.equal(payments[0]!.number, 5n);
  assert.deepEqual(payments.map((p) => p.url), transactions.map((hash) => `https://stellar.expert/explorer/public/tx/${hash}`));
});

test("a payment without an alarm, one that asks for more, and a server without an answer are told as they are", async () => {
  assert.deepEqual((await readPair(server(() => 6n))).payments.map((p) => p.alarm), [false, false]);
  const more = await readPair(server(calling, 298_262n));
  assert.deepEqual([more.same, more.payments[1]!.alarm], [false, true]);
  await assert.rejects(readPair(async () => ({ ok: false, status: 503, json: async () => ({}) })), /answered 503/);
  await assert.rejects(readPair(async () => ({ ok: true, status: 200, json: async () => ({ envelope_xdr: "" }) })), /answered 200/);
});
