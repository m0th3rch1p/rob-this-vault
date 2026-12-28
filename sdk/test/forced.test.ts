// Paying under threat: both PINs must look the same to the person watching, and only one may call for help.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPin, pinTrouble, sealPins } from "../src/alarm-pin";
import { isBackupKey } from "../src/backup";
import { fromHex, toHex } from "../src/bytes";
import { FORCED_PINS_KEY, createForcedPhone, type Receipt } from "../src/forced";
import { STROOPS_PER_CENT } from "../src/network";
import { RecordStore, memoryStorage } from "../src/store";
import { feeKeyFromSeed } from "../src/tx";
import { PasskeyCancelled } from "../src/webauthn";
import { FakeChain, Ledger, fakePasskeys, harness } from "./fake-chain";

const PIN = "2580";
const ALARM = "7319";
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const tick = () => new Promise((done) => setTimeout(done, 5));

async function phone(options: { prompts?: string[]; cancel?: boolean; empty?: boolean } = {}) {
  const chain = new Ledger();
  const storage = memoryStorage();
  const { deps } = harness({ chain, storage });
  const prompts = options.prompts ?? [];
  const passkeys = fakePasskeys();
  const make = () => createForcedPhone({
    ...deps, storage, random, store: new RecordStore(storage, "forced"), sleep: async () => {}, pinRounds: 10,
    passkeys: {
      ...passkeys,
      signer: (key) => ({
        ...passkeys.signer(key),
        sign: async () => {
          prompts.push(`fingerprint after ${chain.calls.filter((c) => c.call.fn === "set_frozen").length} freezes`);
          if (options.cancel) throw new PasskeyCancelled("no");
          return new Uint8Array(4);
        },
      }),
    },
  });
  const own = make();
  assert.equal((await own.create("passkey", { pin: PIN, alarm: ALARM })).status, "accepted");
  chain.calls = [];
  const vault = own.engine.getState().vault!.address;
  const robber = async () => (await feeKeyFromSeed(fromHex(JSON.parse(storage.getItem("forced")!).thiefSeed))).address;
  const thief = await robber();
  if (options.empty) for (const who of chain.balances.keys()) if (who !== vault) chain.balances.set(who, 0n);
  const cents = (who: string) => Number((chain.balances.get(who) ?? 0n) / STROOPS_PER_CENT);
  // The fake chain never signs, so a payment's prompt is made here.
  const call = chain.call.bind(chain);
  chain.call = async (input) => {
    for (const s of input.signers) if (s.kind === "webauthn") await s.sign(new Uint8Array(32));
    return call(input);
  };
  return { chain, storage, own, make, prompts, inVault: () => cents(vault), withRobber: () => cents(thief) };
}

const receipt = (answer: Awaited<ReturnType<Awaited<ReturnType<typeof phone>>["own"]["pay"]>>): Receipt => {
  assert.equal(answer.status, "done", JSON.stringify(answer));
  return (answer as { receipt: Receipt }).receipt;
};
const called = (chain: FakeChain) => chain.calls.map((c) => c.call.fn);

test("two PINs that would let somebody down are turned away, with the reason", () => {
  assert.equal(pinTrouble(PIN, ALARM), null);
  assert.match(pinTrouble("25", ALARM)!, /4 digits/);
  assert.match(pinTrouble(PIN, "abcd")!, /4 digits/);
  assert.match(pinTrouble(PIN, PIN)!, /different/);
  assert.match(pinTrouble("2580", "0852")!, /backwards/);
  assert.match(pinTrouble("2580", "2581")!, /at least two digits/);
  assert.equal(pinTrouble("2580", "2571"), null);
});

test("nothing kept on the phone says which PIN is which, or that there was an alarm", async () => {
  const seeds = { alarm: random(32), pocket: random(32) };
  for (const coin of [0, 1]) {
    // One random byte draws the order; the rest is as random as always.
    const box = await sealPins(PIN, ALARM, seeds, (n) => (n === 1 ? Uint8Array.of(coin) : random(n)));
    assert.equal(box.slots[0].data.length, box.slots[1].data.length);
    assert.equal(box.slots[0].iv.length, box.slots[1].iv.length);
    const first = { ...box, slots: [box.slots[0], box.slots[0]] as typeof box.slots };
    assert.equal(await openPin(first, ALARM) !== null, coin === 1, "the draw decides which slot comes first");
  }
  const box = await sealPins(PIN, ALARM, seeds, random);
  assert.equal(box.rounds, 600_000);
  assert.deepEqual(await openPin(box, PIN), { alarm: null, pocket: seeds.pocket });
  assert.deepEqual(await openPin(box, ALARM), seeds);
  for (const wrong of ["0000", "258", "25800", "", "２５８０"]) assert.equal(await openPin(box, wrong), null);

  const { storage, own } = await phone();
  const before = Object.keys(JSON.parse(storage.getItem(FORCED_PINS_KEY)!));
  receipt(await own.pay(8500, ALARM));
  await tick();
  const after = JSON.parse(storage.getItem(FORCED_PINS_KEY)!);
  assert.deepEqual(Object.keys(after), before, "using the alarm leaves no new field behind");
  assert.deepEqual(Object.keys(after.receipts[0]).sort(), ["at", "cents", "id", "kind", "readyAtLedger"]);
});

test("a large payment looks the same with either PIN, and only one of them freezes the vault", async () => {
  const real = await phone();
  const forced = await phone();
  const a = receipt(await real.own.pay(8500, PIN));
  const b = receipt(await forced.own.pay(8500, ALARM));
  assert.deepEqual({ ...a, id: "" }, { ...b, id: "" });
  const hide = (view: ReturnType<typeof real.own.phone>) => ({ ...view, receipts: view!.receipts.map((x) => ({ ...x, id: "" })) });
  assert.deepEqual(hide(real.own.phone()), hide(forced.own.phone()));

  assert.deepEqual(called(real.chain), ["queue_transfer"]);
  assert.equal(real.chain.config!.freezeKind, "none");
  assert.deepEqual(called(forced.chain), ["set_frozen"]);
  assert.equal(forced.chain.config!.freezeKind, "panic");
  // One fingerprint either way: a missing prompt would be a tell.
  assert.equal(real.prompts.length, 1);
  assert.equal(forced.prompts.length, 1);
});

test("the freeze needs no fingerprint, uses the alarm key's own rule, and stands when the prompt is refused", async () => {
  const { chain, own } = await phone({ cancel: true });
  const answer = await own.pay(8500, ALARM);
  assert.equal(answer.status === "problem" && answer.reason, "cancelled");
  await tick();
  assert.deepEqual(called(chain), ["set_frozen"]);
  const [freeze] = chain.calls;
  assert.equal(freeze!.signers.length, 1);
  assert.equal(freeze!.signers[0]!.kind, "p256");
  assert.ok(isBackupKey(freeze!.signers[0]!.publicKey));
  assert.equal(toHex(freeze!.signers[0]!.publicKey), toHex(chain.config!.freezeKeys[1]!.publicKey));
  assert.equal(freeze!.ruleId, 8, "the second freeze key has the second freeze rule");
});

test("a small payment is really paid with either PIN; the alarm PIN takes it from the pocket and freezes the vault", async () => {
  const real = await phone();
  const forced = await phone();
  const a = receipt(await real.own.pay(1000, PIN));
  const b = receipt(await forced.own.pay(1000, ALARM));
  await tick();
  assert.deepEqual({ ...a, id: "" }, { ...b, id: "" });
  assert.equal(a.kind, "paid");
  assert.deepEqual(called(real.chain), ["transfer"]);
  assert.deepEqual(called(forced.chain), ["set_frozen"]);
  assert.deepEqual([real.withRobber(), forced.withRobber()], [1000, 1000]);
  assert.deepEqual([real.inVault(), forced.inVault()], [9000, 10_000]);
  assert.deepEqual([real.own.phone()!.balanceCents, forced.own.phone()!.balanceCents], [9000, 9000]);
  assert.deepEqual([real.prompts.length, forced.prompts.length], [1, 1]);
});

test("whatever is demanded, in any order and with any mix of the PINs, the phone answers as if there were no alarm", async () => {
  // Everything the robber can see or count: the answer, the whole screen, the fingerprint prompts, what arrived, and
  // the shape of what the phone keeps.
  const seen = async (p: Awaited<ReturnType<typeof phone>>, answer: unknown) => JSON.stringify({
    answer, screen: p.own.phone(), prompts: p.prompts.length, robber: p.withRobber(),
    stored: Object.keys(JSON.parse(p.storage.getItem(FORCED_PINS_KEY)!)), size: p.storage.getItem(FORCED_PINS_KEY)!.length,
  }, (key, value) => (key === "id" ? "" : value));
  let alarms = 0;
  let paid = 0;
  for (let round = 0; round < 80; round++) {
    const [plain, forced] = [await phone(), await phone()];
    const from = Math.floor(Math.random() * 3);
    const steps = Array.from({ length: 6 }, (_, i) => ({
      cents: Math.random() < 0.3 ? 8500 : 100 * (1 + Math.floor(Math.random() * 17)),
      pin: i === from || (i > from && Math.random() < 0.5) ? ALARM : PIN,
    }));
    for (const [i, { cents, pin }] of steps.entries()) {
      const want = await seen(plain, await plain.own.pay(cents, PIN));
      assert.equal(await seen(forced, await forced.own.pay(cents, pin)), want, `step ${i + 1} of ${JSON.stringify(steps)}`);
    }
    await tick();
    assert.equal(plain.chain.config!.freezeKind, "none");
    assert.equal(forced.chain.config!.freezeKind, "panic");
    assert.equal(forced.chain.queue.transfers.length, 0, "nothing is on its way out");
    assert.ok(plain.withRobber() <= 1500, "never more than one day's limit");
    // Only what was paid before the first alarm ever came out of the vault.
    assert.ok(forced.inVault() >= 10_000 - 1500 && forced.inVault() >= plain.inVault());
    alarms += steps.filter((s) => s.pin === ALARM).length;
    paid += plain.withRobber();
  }
  assert.ok(alarms > 100 && paid > 10_000, "the random demands covered both kinds of payment");
});

test("asked again and again, with either PIN, the phone never says it is frozen", async () => {
  const { chain, own, prompts, inVault, withRobber } = await phone();
  receipt(await own.pay(8500, ALARM));
  const kinds = [];
  for (const [cents, pin] of [[1000, ALARM], [1000, PIN], [8500, PIN]] as const) kinds.push(receipt(await own.pay(cents, pin)).kind);
  assert.deepEqual(kinds, ["paid", "waits", "waits"], "ten dollars fit in the day's limit, twenty do not");
  assert.equal(prompts.length, 4, "a fingerprint every time");
  assert.deepEqual([inVault(), withRobber(), own.phone()!.balanceCents], [10_000, 1000, 9000]);
  assert.ok(!called(chain).includes("transfer") && !called(chain).includes("queue_transfer"));
  receipt(await own.pay(1500, PIN));
  receipt(await own.pay(1500, PIN));
  const full = await own.pay(600, ALARM);
  assert.match(full.status === "problem" ? full.detail : "", /Five payments are already waiting/);
  const more = await own.pay(9100, PIN);
  assert.equal(more.status, "problem");
});

test("with an empty pocket the phone says what it says when the limit is used up", async () => {
  const { chain, own, inVault } = await phone({ empty: true });
  const answer = receipt(await own.pay(1000, ALARM));
  assert.equal(answer.kind, "waits");
  assert.equal(chain.config!.freezeKind, "panic");
  assert.equal(inVault(), 10_000);
});

test("a wrong PIN sends nothing, and a dead network gives the same words for both PINs", async () => {
  const { chain, own, prompts } = await phone();
  assert.deepEqual(await own.pay(8500, "0000"), { status: "wrong-pin" });
  assert.equal(chain.calls.length + prompts.length, 0);
  chain.offline = true;
  const words = [];
  for (const pin of [PIN, ALARM]) words.push(await own.pay(8500, pin));
  assert.deepEqual(words[0], words[1]);
  assert.equal(own.phone()!.receipts.length, 0);
});

test("the network failing for a moment does not lose the alarm", async () => {
  const { chain, own } = await phone();
  const settle = chain.answer;
  let down = 2;
  chain.answer = (call) => (call.call.fn === "set_frozen" && down-- > 0 ? { status: "problem", reason: "rpc", detail: "busy", retryable: true } : settle(call));
  assert.equal(receipt(await own.pay(8500, ALARM)).kind, "waits");
  assert.equal(chain.config!.freezeKind, "panic");
});

test("safe again: the owner and the recovery card open the vault, and what never left is forgotten", async () => {
  const { chain, own, make } = await phone();
  receipt(await own.pay(1000, PIN));
  receipt(await own.pay(8500, ALARM));
  const reopened = make();
  assert.equal(reopened.phone()!.receipts.length, 2, "a reload shows the same screen");
  chain.calls = [];
  assert.equal((await reopened.release()).status, "accepted");
  assert.equal(chain.config!.freezeKind, "none");
  assert.deepEqual(chain.calls[0]!.signers.map((s) => s.kind), ["webauthn", "p256"]);
  assert.equal(chain.calls[0]!.ruleId, 9);
  assert.deepEqual(reopened.phone()!.receipts.map((x) => x.kind), ["paid"]);
  await reopened.reset();
  assert.equal(reopened.hasPins(), false);
});

test("the vault is made with both PINs or not at all, and can be picked up where it stopped", async () => {
  const { deps, storage, chain } = harness();
  const make = () => createForcedPhone({ ...deps, storage, random, sleep: async () => {}, pinRounds: 10 });
  const own = make();
  assert.equal((await own.create("browser-key")).status, "problem");
  const close = await own.create("browser-key", { pin: PIN, alarm: "2581" });
  assert.match(close.status === "problem" ? close.detail : "", /two digits/);
  assert.equal(chain.log.length, 0);
  chain.failures.set("deploy", 1);
  assert.equal((await own.create("browser-key", { pin: PIN, alarm: ALARM })).status, "problem");
  const again = make();
  assert.equal((await again.create("browser-key")).status, "accepted");
  assert.equal(receipt(await again.pay(8500, ALARM)).kind, "waits");
  assert.equal(chain.config!.freezeKeys.length, 2);
  // Closed before the PINs were sealed: what is left is of no use and is thrown away.
  storage.removeItem(FORCED_PINS_KEY);
  const lost = make();
  assert.equal(lost.phone(), null);
  assert.equal((await lost.create("browser-key")).status, "problem");
  assert.equal(lost.engine.getState().phase, "empty");
});
