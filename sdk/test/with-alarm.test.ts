// An alarm PIN in front of somebody else's wallet module. sdk/compare holds the rewriting itself against Stellar's SDK.
import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeStrKey, fromBase64, toBase64, toBase64Url } from "../src/bytes";
import { alarmSight, carriesAlarm, placeIn } from "../src/hidden-alarm";
import { TESTNET } from "../src/network";
import { signedBy } from "../src/signed";
import { memoryStorage } from "../src/store";
import { feeKeyFromSeed } from "../src/tx";
import { alarmPins, canCarry, helperLink, withAlarm, type AlarmOptions, type SignOptions } from "../src/with-alarm";
import { XdrWriter } from "../src/xdr";

const [me, other] = (await Promise.all([1, 2].map((n) => feeKeyFromSeed(new Uint8Array(32).fill(n))))).map((key) => key.address) as [string, string];
const PLACE = { lat: -1.2892, lon: 36.8169, within: 20 };
const [PIN, ALARM] = ["2580", "7319"];
const passphrase = TESTNET.passphrase;

/** A payment of 1 XLM as an app builds it, from an address without a number. */
function payment(from = 1, sequence = 7n): string {
  return toBase64(new XdrWriter().u32(2).u32(0).raw(KEYS[from - 1]!).u32(100).u64(sequence).u32(0).u32(0).u32(1).u32(0).u32(1).u32(0).raw(KEYS[1]!).u32(0).u64(10_000_000n).u32(0).u32(0).bytes());
}
const KEYS = [me, other].map((address) => decodeStrKey(address).payload);
const signed = (xdr: string): string => toBase64(new XdrWriter().raw(fromBase64(xdr).slice(0, -4)).u32(1).raw(new Uint8Array(4)).varOpaque(new Uint8Array(64).fill(9)).bytes());

/** A module as the kit has them: a class, with things of its own in `this`. */
class Module {
  productId = "somebody";
  asked: Array<{ xdr: string; options: SignOptions | undefined }> = [];
  back: (xdr: string) => string = signed;
  async signTransaction(xdr: string, options?: SignOptions) {
    this.asked.push({ xdr, options });
    return { signedTxXdr: this.back(xdr), signerAddress: me };
  }
  async getAddress() {
    return { address: me };
  }
}
class OnAPhone extends Module {
  sent: string[] = [];
  async signAndSubmitTransaction(xdr: string, _options?: SignOptions) {
    this.sent.push(xdr);
    return { status: "success" as const };
  }
}

async function world<M extends Module>(module: M, more: Partial<AlarmOptions> = {}) {
  const storage = memoryStorage();
  const pins = alarmPins(storage, undefined, 1);
  const key = await pins.choose(PIN, ALARM);
  const typed: Array<string | null> = [];
  const windows: boolean[] = [];
  let places = 0;
  const wallet = withAlarm(module, { pins, askPin: async (again) => { windows.push(again); return typed.shift() ?? null; }, place: async () => { places++; return PLACE; }, ...more });
  return { wallet, pins, key, typed, windows, storage, places: () => places };
}
const callIn = (key: Uint8Array, xdr: string) => signedBy(xdr, me).find((entry) => carriesAlarm(alarmSight(key), passphrase, entry));

test("either PIN asks the wallet for the same payment, and only the alarm PIN calls for help, with the place", async () => {
  const it = await world(new Module());
  it.typed.push(PIN, ALARM);
  const answers = [];
  for (const sequence of [7n, 8n]) answers.push(await it.wallet.signTransaction(payment(1, sequence), { networkPassphrase: passphrase, address: me, path: "x" }));
  const [usual, alarm] = it.wallet.asked.map(({ xdr }) => xdr) as [string, string];
  assert.deepEqual(answers.map((a) => a.signedTxXdr), [signed(usual), signed(alarm)], "the app gets what the wallet signed");
  assert.deepEqual(it.wallet.asked[1]!.options, { networkPassphrase: passphrase, address: me, path: "x" });
  assert.deepEqual([usual.length, it.windows, it.places()], [alarm.length, [false, false], 2], "the place is asked for after either PIN");
  assert.equal(callIn(it.key, usual), undefined);
  const call = callIn(it.key, alarm);
  assert.ok(call);
  const found = placeIn(it.key, passphrase, call)!;
  assert.ok(Math.abs(found.lat - PLACE.lat) < 0.001 && Math.abs(found.lon - PLACE.lon) < 0.001);
  for (const [i, xdr] of [usual, alarm].entries()) {
    // Without the number, each is the payment that the app built.
    const bytes = fromBase64(xdr);
    assert.equal(toBase64(Uint8Array.of(...bytes.slice(0, 4), 0, 0, 0, 0, ...bytes.slice(16))), payment(1, BigInt(7 + i)));
  }
  assert.equal(it.wallet.productId, "somebody", "the rest of the module is as it was");
  assert.deepEqual(await it.wallet.getAddress(), { address: me });
});

test("the same payment asked for again gets another number, and calls again", async () => {
  const it = await world(new Module());
  it.typed.push(ALARM, ALARM);
  for (let i = 0; i < 2; i++) await it.wallet.signTransaction(payment(), { networkPassphrase: passphrase });
  const [one, two] = it.wallet.asked.map(({ xdr }) => xdr) as [string, string];
  assert.notEqual(one, two);
  assert.ok(callIn(it.key, one) && callIn(it.key, two));
});

test("a wrong PIN is asked for again, and a closed window signs nothing", async () => {
  const it = await world(new Module());
  it.typed.push("1111", "12", PIN);
  await it.wallet.signTransaction(payment(), { networkPassphrase: passphrase });
  assert.deepEqual(it.windows, [false, true, true]);
  it.typed.push("1111", null);
  await assert.rejects(it.wallet.signTransaction(payment(), { networkPassphrase: passphrase }), { code: -4, message: "No PIN was typed. Nothing was signed." });
  assert.equal(it.wallet.asked.length, 1);
});

test("what cannot carry a call goes to the wallet untouched, and nobody is asked for a PIN", async () => {
  const it = await world(new Module());
  it.wallet.back = (xdr) => xdr;
  const contractCall = toBase64(fromBase64(payment()).map((byte, i) => (i === 4 + 4 + 32 + 4 + 8 + 4 + 4 + 4 + 4 + 3 ? 24 : byte)));
  for (const [xdr, address] of [[contractCall, me], [signed(payment()), me], [payment(2), me], ["no xdr", me]] as const) {
    await it.wallet.signTransaction(xdr, { networkPassphrase: passphrase, address });
    assert.equal(it.wallet.asked.at(-1)!.xdr, xdr);
  }
  assert.deepEqual(it.windows, []);
  await assert.rejects(it.wallet.signTransaction(payment(), { address: me }), { code: -3 });
  it.pins.forget();
  await it.wallet.signTransaction(payment(), { networkPassphrase: passphrase });
  assert.deepEqual([it.windows, it.wallet.asked.at(-1)!.xdr, it.pins.chosen()], [[], payment(), false], "no PINs chosen: as before");
});

test("a wallet that gives back another transaction is not believed", async () => {
  const it = await world(new Module());
  for (const back of [() => signed(payment(1, 99n)), (xdr: string) => xdr, () => signed(payment())]) {
    it.wallet.back = back;
    it.typed.push(ALARM);
    await assert.rejects(it.wallet.signTransaction(payment(), { networkPassphrase: passphrase }), { code: -2 });
  }
  it.wallet.back = () => { throw { code: -4, message: "The user rejected this request." }; };
  it.typed.push(PIN);
  await assert.rejects(it.wallet.signTransaction(payment(), { networkPassphrase: passphrase }), { code: -4, message: "The user rejected this request." });
});

test("a wallet that sends by itself carries the call too, and one that cannot does not begin to", async () => {
  const it = await world(new OnAPhone());
  it.typed.push(ALARM);
  assert.deepEqual(await it.wallet.signAndSubmitTransaction(payment(), { networkPassphrase: passphrase }), { status: "success" });
  assert.ok(callIn(it.key, it.wallet.sent[0]!));
  assert.equal("signAndSubmitTransaction" in (await world(new Module())).wallet, false);
});

test("a phone that does not say where it is calls for help all the same", async () => {
  for (const place of [undefined, async () => null, async () => { throw new Error("denied"); }]) {
    const it = await world(new Module(), place ? { place } : { place: undefined as never });
    it.typed.push(ALARM);
    await it.wallet.signTransaction(payment(), { networkPassphrase: passphrase });
    const call = callIn(it.key, it.wallet.asked[0]!.xdr);
    assert.ok(call);
    assert.equal(placeIn(it.key, passphrase, call), null);
  }
});

test("the PINs: chosen once, never written down, and the key goes to the helper", async () => {
  const it = await world(new Module());
  const kept = it.storage.getItem("rob-this-vault.pins")!;
  for (const secret of [PIN, ALARM, toBase64(it.key), toBase64Url(it.key), Buffer.from(it.key).toString("hex")]) assert.equal(kept.includes(secret), false);
  assert.deepEqual([await it.pins.open(PIN), await it.pins.open("0000"), (await it.pins.open(ALARM))!.alarm], [{ alarm: null }, null, it.key]);
  await assert.rejects(it.pins.choose("2580", "2581"), /Too close to your PIN/);
  assert.equal(helperLink(me, it.key), `https://rob-this-vault.blackcat.co.ke/#watch/${me}/${toBase64Url(it.key)}`);
  it.storage.setItem("rob-this-vault.pins", "{broken");
  assert.deepEqual([it.pins.chosen(), await it.pins.open(PIN)], [false, null]);
  assert.equal(canCarry(payment())!.from, me);
  assert.notEqual(me, other);
});
