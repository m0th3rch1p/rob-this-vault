// Paying under threat: both PINs must look the same to the person watching, and only one may call for help.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPin, pinTrouble, sealPins } from "../src/alarm-pin";
import { isBackupKey } from "../src/backup";
import { decodeStrKey, fromHex, toHex } from "../src/bytes";
import { vaultCalls } from "../src/contract";
import { FORCED_PINS_KEY, createForcedPhone, type Receipt } from "../src/forced";
import { alarmSight, carriesAlarm, placeIn } from "../src/hidden-alarm";
import { STROOPS_PER_CENT } from "../src/network";
import type { Place } from "../src/place";
import { RecordStore, memoryStorage } from "../src/store";
import { feeKeyFromSeed } from "../src/tx";
import { Unreachable } from "../src/rpc";
import { PasskeyCancelled } from "../src/webauthn";
import { type FakeChain, Ledger, fakePasskeys, harness } from "./fake-chain";

const PIN = "2580";
const ALARM = "7319";
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const tick = () => new Promise((done) => setTimeout(done, 5));

/** `watched`: somebody has the alarm key and answers. Without it the alarm PIN freezes at once. `where`: the phone's own answer. */
async function phone(options: { prompts?: string[]; cancel?: boolean; empty?: boolean; watched?: () => Promise<boolean>; where?: () => Promise<Place | null> } = {}) {
  const chain = new Ledger();
  const storage = memoryStorage();
  const { deps } = harness({ chain, storage });
  const prompts = options.prompts ?? [];
  const passkeys = fakePasskeys();
  const asked: string[] = [];
  const located: number[] = [];
  const make = () => createForcedPhone({
    ...deps, storage, random, store: new RecordStore(storage, "forced"), sleep: async () => {}, pinRounds: 10,
    ...(options.watched ? { watched: async (vault: string) => { asked.push(vault); return options.watched!(); } } : {}),
    ...(options.where ? { where: async () => { located.push(chain.calls.length); return options.where!(); } } : {}),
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
  const seed = own.alarmSeed()!;
  const sight = alarmSight(seed);
  /** Where each payment came from, and each freeze: for whoever has the alarm key. */
  const places = () => [...chain.signed, ...chain.freezes].map((p) => placeIn(seed, chain.net.passphrase, p.entry)?.lat.toFixed(2) ?? null);
  /** For every payment on the ledger: does it carry the alarm? Only whoever has the alarm key can ask. */
  const alarms = () => chain.signed.map((p) => carriesAlarm(sight, chain.net.passphrase, p.entry));
  /** What anybody can read there: everything but the number, which has to be different every time. */
  const ledger = () => JSON.stringify(chain.signed.map(({ ledger: at, entry }) => ({ at, invocation: toHex(entry.invocation), expires: entry.credentials!.signatureExpirationLedger })))
    .replaceAll(toHex(decodeStrKey(vault).payload), "VAULT").replaceAll(toHex(decodeStrKey(thief).payload), "ROBBER");
  return { chain, storage, own, make, prompts, asked, located, vault, alarms, places, ledger, inVault: () => cents(vault), withRobber: () => cents(thief) };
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

test("the network goes silent right after the payment: neither PIN's phone says that it was not sent", async () => {
  for (const watched of [undefined, async () => true]) {
    const said = [];
    for (const pin of [PIN, ALARM]) {
      const { chain, own } = await phone(watched ? { watched } : {});
      const [call, latest] = [chain.call.bind(chain), chain.latestLedger.bind(chain)];
      let made = false;
      chain.call = (input) => call(input).finally(() => { made = true; });
      chain.latestLedger = async () => {
        if (made) throw new Unreachable("no answer");
        return latest();
      };
      const { kind, readyAtLedger } = receipt(await own.pay(8500, pin));
      said.push({ kind, readyAtLedger });
    }
    assert.equal(said[0]!.kind, "waits");
    assert.deepEqual(said[0], said[1]);
  }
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

// ---- with somebody watching, the alarm hides in the payment ---------------------------------

const watched = async () => true;
const HERE: Place = { lat: -1.2894, lon: 36.8172, within: 20 };
const where = async () => HERE;

test("watched: with either PIN the same payment goes to the ledger, and only the alarm key tells them apart", async () => {
  for (const cents of [8500, 1000]) {
    const [real, forced] = [await phone({ watched }), await phone({ watched })];
    const a = receipt(await real.own.pay(cents, PIN));
    const b = receipt(await forced.own.pay(cents, ALARM));
    assert.deepEqual({ ...a, id: "" }, { ...b, id: "" });
    assert.deepEqual(called(real.chain), [cents === 8500 ? "queue_transfer" : "transfer"]);
    assert.deepEqual(called(forced.chain), called(real.chain));
    assert.equal(forced.ledger(), real.ledger());
    assert.deepEqual([real.chain.config!.freezeKind, forced.chain.config!.freezeKind], ["none", "none"], "nothing on the ledger says that help was called");
    assert.deepEqual([real.alarms(), forced.alarms()], [[false], [true]]);
    assert.deepEqual([real.inVault(), real.withRobber()], [forced.inVault(), forced.withRobber()]);
    assert.deepEqual([real.prompts.length, forced.prompts.length], [1, 1]);
    assert.deepEqual([real.asked, forced.asked], [[real.vault], [forced.vault]], "whether anybody is watching is asked with either PIN");
  }
});

test("watched: whatever is demanded, the phone and the public ledger are the same as without an alarm", async () => {
  const seen = async (p: Awaited<ReturnType<typeof phone>>, answer: unknown) => JSON.stringify({
    answer, screen: p.own.phone(), prompts: p.prompts.length, asked: p.asked.length, located: p.located, robber: p.withRobber(), vault: p.inVault(), freeze: p.chain.config!.freezeKind, ledger: p.ledger(),
    calls: called(p.chain), stored: Object.keys(JSON.parse(p.storage.getItem(FORCED_PINS_KEY)!)), size: p.storage.getItem(FORCED_PINS_KEY)!.length,
  }, (key, value) => (key === "id" ? "" : value));
  let hidden = 0;
  for (let round = 0; round < 60; round++) {
    const where = async () => (Math.random() < 0.9 ? HERE : null);
    const [plain, forced] = [await phone({ watched, where }), await phone({ watched, where })];
    // The first round is what chance brings only once in 2,500: the same large sum each time, with the alarm PIN.
    const steps = round === 0 ? Array.from({ length: 6 }, () => ({ cents: 8500, pin: ALARM })) : Array.from({ length: 6 }, () => ({ cents: Math.random() < 0.3 ? 8500 : 100 * (1 + Math.floor(Math.random() * 17)), pin: Math.random() < 0.5 ? ALARM : PIN }));
    // The sixth may be turned away. If the first alarm comes only then, no payment can hide it: see the tests below.
    if (steps.slice(0, 5).every((s) => s.pin === PIN)) steps[5]!.pin = PIN;
    for (const [i, { cents, pin }] of steps.entries()) {
      const want = await seen(plain, await plain.own.pay(cents, PIN));
      assert.equal(await seen(forced, await forced.own.pay(cents, pin)), want, `step ${i + 1} of ${JSON.stringify(steps)}`);
    }
    assert.equal(plain.alarms().filter(Boolean).length, 0);
    const raised = forced.alarms();
    // One per alarm PIN that was followed by a payment. The sixth large one is turned away before anything is sent.
    // The fifth equal one within a ledger may be without: four have called by then. The next test is about that.
    for (const [i, carries] of raised.entries()) {
      const [step, equal] = [steps[i]!, steps.slice(0, i).filter((before, k) => raised[k] && before.cents === steps[i]!.cents).length];
      if (step.pin === PIN || equal < 4) assert.equal(carries, step.pin === ALARM, `payment ${i + 1} of ${JSON.stringify(steps)}`);
    }
    hidden += raised.filter(Boolean).length;
  }
  assert.ok(hidden > 100, `${hidden}`);
});

test("watched: the same payment again within one ledger still goes through", async () => {
  const { own, chain, alarms } = await phone({ watched });
  for (let i = 0; i < 6; i++) receipt(await own.pay(200, ALARM));
  // Four numbers for one payment are enough: the first of them has already called for help.
  assert.deepEqual(alarms(), [true, true, true, true, false, false]);
  assert.equal(new Set(chain.signed.map((p) => p.entry.credentials!.nonce)).size, 6);
});

test("watched: the alarm says where the phone is, and the everyday PIN throws that away", async () => {
  for (const cents of [8500, 1000]) {
    const [real, forced] = [await phone({ watched, where }), await phone({ watched, where })];
    receipt(await real.own.pay(cents, PIN));
    receipt(await forced.own.pay(cents, ALARM));
    assert.deepEqual([real.located, forced.located], [[0], [0]], "asked once with either PIN, before anything is sent");
    assert.deepEqual([real.alarms(), real.places(), forced.alarms(), forced.places()], [[false], [null], [true], ["-1.29"]]);
    assert.equal(forced.ledger(), real.ledger());
    const kept = (p: typeof real) => JSON.stringify(Array.from({ length: p.storage.length }, (_, i) => p.storage.getItem(p.storage.key(i)!)));
    for (const p of [real, forced]) assert.ok(!/1\.289|36\.81|within/.test(kept(p)), "no place is kept on the phone");
  }
});

test("a phone that does not know where it is, or fails to say, still calls for help", async () => {
  for (const lost of [async () => null, async () => { throw new Error("no satellites"); }]) {
    const p = await phone({ watched, where: lost });
    receipt(await p.own.pay(8500, ALARM));
    assert.deepEqual([p.alarms(), p.places()], [[true], [null]]);
  }
});

test("a freeze that everybody can see still says where only to the helper", async () => {
  // Nobody is watching.
  const alone = await phone({ where });
  receipt(await alone.own.pay(8500, ALARM));
  assert.deepEqual([called(alone.chain), alone.places()], [["set_frozen"], ["-1.29"]]);
  // The payment that should have carried the alarm was refused.
  const refused = await phone({ watched, where, cancel: true });
  assert.equal((await refused.own.pay(8500, ALARM)).status, "problem");
  await tick();
  assert.deepEqual([called(refused.chain), refused.places()], [["set_frozen"], ["-1.29"]]);
});

test("a payment that the phone turns away calls for help all the same", async () => {
  const demands = {
    "Five payments are already waiting": [8500, 8500, 8500, 8500, 8500, 8500],
    "more than the savings hold": [20_000],
  };
  for (const [words, cents] of Object.entries(demands)) {
    for (const watching of [true, false]) {
      const options = { where, watched: async () => watching };
      const [real, forced] = [await phone(options), await phone(options)];
      for (const each of cents.slice(0, -1)) for (const p of [real, forced]) receipt(await p.own.pay(each, PIN));
      const answers = [await real.own.pay(cents.at(-1)!, PIN), await forced.own.pay(cents.at(-1)!, ALARM)];
      await tick();
      assert.deepEqual(answers[1], answers[0]);
      assert.ok(answers[0]!.status === "problem" && answers[0]!.detail.includes(words));
      assert.deepEqual(forced.own.phone()!.balanceCents, real.own.phone()!.balanceCents);
      assert.deepEqual([forced.prompts.length, forced.asked.length, forced.located.length], [real.prompts.length, real.asked.length, real.located.length]);
      assert.deepEqual([real.chain.config!.freezeKind, real.places().filter(Boolean)], ["none", []]);
      assert.deepEqual([forced.chain.config!.freezeKind, forced.places().filter(Boolean)], ["panic", ["-1.29"]], `${words}, ${watching ? "watched" : "nobody watching"}`);
    }
  }
});

test("turned away after a hidden alarm: help is on its way, so nothing gives that away. Once it is too late for that, the next one is seen", async () => {
  const { chain, own, alarms } = await phone({ watched, where });
  receipt(await own.pay(8500, ALARM));
  for (let i = 0; i < 4; i++) receipt(await own.pay(8500, PIN));
  const turnedAway = async () => {
    assert.equal((await own.pay(8500, ALARM)).status, "problem");
    await tick();
    return chain.config!.freezeKind;
  };
  assert.equal(await turnedAway(), "none");
  assert.deepEqual(alarms(), [true, false, false, false, false]);
  const [now, delay] = [chain.clock(), chain.config!.policy.transferDelayLedgers];
  chain.clock = () => now + delay - 1;
  assert.equal(await turnedAway(), "none");
  chain.clock = () => now + delay;
  assert.equal(await turnedAway(), "panic");
});

test("a question that the network does not answer stops the payment, not the alarm", async () => {
  for (const question of ["readConfig", "readInstantRemaining", "dollars", "latestLedger"] as const) {
    const said = [];
    for (const pin of [PIN, ALARM]) {
      const { chain, own, places } = await phone({ watched, where });
      const answer = (chain[question] as (...args: unknown[]) => Promise<unknown>).bind(chain);
      let silent = true;
      Object.assign(chain, { [question]: async (...args: unknown[]) => {
        if (silent) { silent = false; throw new Unreachable("no answer"); }
        return answer(...args);
      } });
      said.push(await own.pay(8500, pin));
      await tick();
      assert.deepEqual([chain.config!.freezeKind, places()], pin === ALARM ? ["panic", ["-1.29"]] : ["none", []], question);
    }
    assert.equal(said[0]!.status, "problem");
    assert.deepEqual(said[1], said[0]);
  }
});

test("nobody watching, or no answer: the alarm PIN freezes at once, and the phone says the same", async () => {
  for (const answer of [async () => false, async () => { throw new Error("down"); }]) {
    const [real, forced] = [await phone({ watched: answer }), await phone({ watched: answer })];
    const a = receipt(await real.own.pay(8500, PIN));
    const b = receipt(await forced.own.pay(8500, ALARM));
    assert.deepEqual({ ...a, id: "" }, { ...b, id: "" });
    assert.deepEqual([called(real.chain), called(forced.chain)], [["queue_transfer"], ["set_frozen"]]);
    assert.equal(forced.chain.config!.freezeKind, "panic");
  }
});

test("kept from asking: a yes from the last day still counts, and nothing else does", async () => {
  type Said = boolean | "nothing";
  const start = async (...answers: Said[]) => {
    let next: Said = "nothing";
    const p = await phone({ watched: async () => { if (next === "nothing") throw new Error("blocked"); return next; } });
    for (next of answers) await p.own.askWatcher();
    // From here on the robber's network lets everything through but the service.
    next = "nothing";
    return p;
  };
  const after = async (p: Awaited<ReturnType<typeof start>>, pin: string) => {
    receipt(await p.own.pay(8500, pin));
    return [called(p.chain), p.chain.config!.freezeKind, p.alarms()];
  };
  assert.deepEqual(await after(await start(true), ALARM), [["queue_transfer"], "none", [true]]);
  assert.deepEqual(await after(await start(true), PIN), [["queue_transfer"], "none", [false]]);
  assert.deepEqual(await after(await start(false, true, "nothing"), ALARM), [["queue_transfer"], "none", [true]]);
  const atOnce = [["set_frozen"], "panic", []];
  assert.deepEqual(await after(await start(), ALARM), atOnce, "there was never a yes");
  assert.deepEqual(await after(await start(true, false), ALARM), atOnce, "the last answer was a no");
  for (const [wait, frozen] of [[17_279, false], [17_280, true]] as const) {
    const p = await start(true);
    const said = p.chain.clock();
    p.chain.clock = () => said + wait;
    assert.equal((await after(p, ALARM))[1], frozen ? "panic" : "none", `${wait} ledgers later`);
  }
  // Frozen and opened again: the freeze that the watcher held is void, so it cannot help any more.
  const again = await start(true);
  await again.chain.call({ vault: again.vault, call: vaultCalls(again.vault).setFrozen(true), signers: [] } as never);
  assert.equal((await again.own.release()).status, "accepted");
  again.chain.calls = [];
  assert.deepEqual(await after(again, ALARM), atOnce);
});

test("watched: when the payment does not go through, the vault is frozen after all", async () => {
  // The robber pulls the phone away from the fingerprint.
  const [real, forced] = [await phone({ watched, cancel: true }), await phone({ watched, cancel: true })];
  const words = [await real.own.pay(8500, PIN), await forced.own.pay(8500, ALARM)];
  assert.deepEqual(words[0], words[1]);
  await tick();
  assert.deepEqual([real.chain.config!.freezeKind, forced.chain.config!.freezeKind], ["none", "panic"]);
  // The network turns the payment down.
  const other = await phone({ watched });
  const settle = other.chain.answer;
  other.chain.answer = (call) => (call.call.fn === "queue_transfer" ? { status: "problem", reason: "rpc", detail: "busy", retryable: true } : settle(call));
  assert.equal((await other.own.pay(8500, ALARM)).status, "problem");
  await tick();
  assert.equal(other.chain.config!.freezeKind, "panic");
  assert.equal(other.chain.signed.length, 0);
});

test("watched: after the vault is frozen, either PIN still gets the same answers", async () => {
  const { chain, own, make } = await phone({ watched });
  receipt(await own.pay(8500, ALARM));
  // What the alert service or a helper does before the money can leave.
  chain.config = { ...chain.config!, freezeKind: "panic" };
  chain.queue = { transfers: [], changes: [] };
  const kinds = [];
  for (const [cents, pin] of [[1000, PIN], [8500, ALARM], [8500, PIN]] as const) kinds.push(receipt(await own.pay(cents, pin)).kind);
  assert.deepEqual(kinds, ["paid", "waits", "waits"]);
  const reopened = make();
  assert.equal((await reopened.release()).status, "accepted");
  assert.equal(chain.config!.freezeKind, "none");
});

test("the alarm key can be handed over right after the vault is made, and never again", async () => {
  const { own, make, storage } = await phone();
  const seed = own.alarmSeed()!;
  assert.equal(seed.length, 32);
  for (let i = 0; i < storage.length; i++) assert.ok(!storage.getItem(storage.key(i)!)!.includes(toHex(seed)));
  assert.equal(make().alarmSeed(), null);
  await own.reset();
  assert.equal(own.alarmSeed(), null);
});
