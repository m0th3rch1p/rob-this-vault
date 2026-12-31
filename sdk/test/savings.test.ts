// Savings that somebody's own wallet app opens: the phone's side with two PINs, and what a helper can read and do.
import assert from "node:assert/strict";
import { test } from "node:test";
import { softwareAccount, type AccountKey } from "../src/account-key";
import { SignerDeclined } from "../src/auth";
import { fromHex, toHex } from "../src/bytes";
import { alarmSight, carriesAlarm, placeIn } from "../src/hidden-alarm";
import { decodeLatch, latchCodeSigner, latchOn } from "../src/latch";
import { alarmCode, freezeHeldOn, heldOn } from "../src/latch-helper";
import { LEDGERS_PER_DAY } from "../src/maintenance";
import { TESTNET } from "../src/network";
import { decodePanicCode } from "../src/panic";
import { SAVINGS_KEY, createSavingsPhone } from "../src/savings";
import { memoryStorage } from "../src/store";
import { feeKeyFromSeed } from "../src/tx";
import { toNative } from "../src/xdr";
import { FakeLatch } from "./fake-latch";
import { PARK } from "./fake-wallets";

const [PIN, ALARM] = ["4821", "9053"];
async function phoneOn(world = new FakeLatch(), storage = memoryStorage()) {
  const app = softwareAccount(await feeKeyFromSeed(new Uint8Array(32).fill(3)));
  const asked: Array<{ bytes: Uint8Array; app: string }> = [];
  const hand = { says: true, places: 0 };
  const phone = createSavingsPhone({
    chain: world.chain, storage, random: (n) => crypto.getRandomValues(new Uint8Array(n)), now: () => Date.now(), pinRounds: 1_000,
    keyIn: (name, owner): AccountKey => ({ kind: "account", address: owner, sign: async (bytes) => {
      asked.push({ bytes, app: name });
      if (!hand.says) throw new SignerDeclined("You said no in your wallet. Nothing was sent.");
      return app.sign(bytes);
    } }),
    where: async () => { hand.places += 1; return PARK; },
  });
  return { world, storage, phone, asked, hand, first: { app: "installed", owner: app.address, pin: PIN, alarm: ALARM } };
}
const alarmsIn = (world: FakeLatch, key: Uint8Array) => world.signed.map(({ entries }) => entries.map((e) => carriesAlarm(alarmSight(key), TESTNET.passphrase, e)));

test("the savings have a limit, a wait and two codes from their first moment, and one key", async () => {
  const { world, phone, asked, first } = await phoneOn();
  assert.equal(await phone.create(first), null);
  assert.deepEqual(asked, [], "making them takes no signature: no money of the person moves");
  const { address, view, paper } = phone.getState();
  const made = world.made.get(address!)!;
  assert.deepEqual(toNative(made.signers), [["Delegated", first.owner]]);
  const { settings } = decodeLatch(toNative(await world.chain.view(TESTNET.contracts.latch, "get", [{ t: "address", v: address! } as never])))!;
  assert.deepEqual([settings.daily, settings.delayLedgers, settings.helpers.length], [150_000_000n, LEDGERS_PER_DAY, 2]);
  assert.deepEqual(settings.codes.map(toHex), [latchCodeSigner(decodePanicCode(paper!)).publicKey, alarmCode(phone.alarmSeed()!).publicKey].map(toHex));
  assert.equal(view!.balanceCents, 10_000);
});

test("both PINs give the same receipt and the same question to the wallet app, and only one calls for help", async () => {
  const { world, phone, asked, hand, first } = await phoneOn();
  await phone.create(first);
  const key = phone.alarmSeed()!;
  const answers = [await phone.pay(8_500, PIN), await phone.pay(8_500, ALARM), await phone.pay(1_000, PIN), await phone.pay(100, ALARM)];
  const seen = answers.map((a) => {
    assert.equal(a.status, "done");
    const { id: _id, at: _at, readyAtLedger, ...rest } = (a as Extract<typeof a, { status: "done" }>).receipt;
    return { ...rest, waits: readyAtLedger !== null };
  });
  assert.deepEqual(seen[0], seen[1]);
  assert.deepEqual(seen, [{ cents: 8_500, kind: "waits", waits: true }, { cents: 8_500, kind: "waits", waits: true }, { cents: 1_000, kind: "paid", waits: false }, { cents: 100, kind: "paid", waits: false }]);
  assert.deepEqual(alarmsIn(world, key), [[false, false], [true, false], [false, false], [true, false]], "in the savings' number, never in the app's");
  const place = placeIn(key, TESTNET.passphrase, world.signed[1]!.entries[0]!)!;
  assert.ok(Math.abs(place.lat - PARK.lat) < 0.001 && Math.abs(place.lon - PARK.lon) < 0.001);
  assert.equal(new Set(asked.map(({ bytes }) => bytes.length)).size, 1, "the app is asked for as many bytes each time");
  assert.equal(hand.places, 4, "the place is looked up with either PIN");
  assert.equal(phone.getState().view!.balanceCents, 8_900);
});

test("whoever has the alarm key freezes the savings, and then nothing leaves with either PIN", async () => {
  const { world, phone, first } = await phoneOn();
  await phone.create(first);
  await phone.pay(8_500, ALARM);
  const { address } = phone.getState();
  const key = phone.alarmSeed()!;
  const held = (seed: Uint8Array | null = key) => heldOn(world.chain, address!, seed);
  assert.deepEqual(await held(), { frozen: false, leavesInSeconds: LEDGERS_PER_DAY * TESTNET.ledgerSeconds, freezes: true });
  assert.equal((await held(new Uint8Array(32).fill(1)))!.freezes, false, "somebody else's key stops nothing");
  assert.equal((await freezeHeldOn(world.chain, address!, new Uint8Array(32).fill(1))).status, "problem");
  assert.equal(await heldOn(world.chain, "GACMCQL56NLHZH2QGV5TKIWEVG247IQ44FNT3D7P3WPEXYC6JVLSDYC7", key), null, "an ordinary account has nothing that waits");
  const on = latchOn(world.chain, TESTNET.contracts.latch, { address: address!, library: 8, verifiers: { p256: "", webauthn: "" } });
  assert.equal((await on.state())!.waiting.length, 1);
  assert.equal((await freezeHeldOn(world.chain, address!, key)).status, "accepted");
  assert.deepEqual(await held(), { frozen: true, leavesInSeconds: null, freezes: true });
  const now = (await on.state())!;
  assert.deepEqual([now.frozenBy, now.waiting], [1, []]);
  const [plain, alarm] = [await phone.pay(100, PIN), await phone.pay(100, ALARM)];
  assert.deepEqual(plain, alarm);
  assert.deepEqual(plain, { status: "problem", reason: "not-ready", detail: "The savings are frozen. Nothing leaves now.", retryable: false });
  await phone.refresh();
  assert.deepEqual([phone.getState().frozen, phone.getState().view!.receipts], [true, []], "what was waiting does not wait any more");
  assert.equal((await freezeHeldOn(world.chain, address!, phone.getState().paper!)).status, "accepted", "the paper code too");
  assert.deepEqual(await held(null), { frozen: true, leavesInSeconds: null, freezes: false }, "without a key one can still look");
});

test("no PIN, a wrong one or a no in the wallet sends nothing", async () => {
  const { world, phone, asked, hand, first } = await phoneOn();
  assert.equal((await phone.pay(100, PIN)).status, "problem");
  assert.equal((await phone.create({ ...first, alarm: PIN }))!.status, "problem");
  await phone.create(first);
  assert.deepEqual(await phone.pay(100, "0000"), { status: "wrong-pin" });
  assert.deepEqual(asked, []);
  hand.says = false;
  const no = await phone.pay(100, ALARM);
  assert.equal(no.status === "problem" && no.detail, "You said no in your wallet. Nothing was sent.");
  assert.equal((await phone.pay(20_000, PIN)).status, "problem", "more than there is");
  assert.deepEqual([world.signed.length, phone.getState().view!.receipts.length], [0, 0]);
});

test("a setup that stops halfway goes on, and what is kept shows no alarm key", async () => {
  const { world, storage, phone, first } = await phoneOn();
  world.silent = 1;
  assert.equal((await phone.create(first))!.status, "problem");
  const key = phone.alarmSeed()!;
  const again = await phoneOn(world, storage);
  assert.equal(again.phone.getState().phase, "creating");
  assert.equal(await again.phone.create(), null);
  assert.deepEqual([again.phone.alarmSeed(), again.phone.getState().paper, world.made.size], [null, phone.getState().paper, 1]);
  const kept = storage.getItem(SAVINGS_KEY)!;
  assert.ok(!kept.includes(toHex(key)) && !kept.includes(PIN) && !kept.includes(ALARM));
  assert.equal(fromHex(JSON.parse(kept).alarmCode).length, 65);
  // The alarm PIN still opens it, on a phone that was started again.
  await again.phone.pay(8_500, ALARM);
  assert.deepEqual(alarmsIn(world, key), [[true, false]]);
  again.phone.reset();
  assert.equal(storage.getItem(SAVINGS_KEY), null);
});
