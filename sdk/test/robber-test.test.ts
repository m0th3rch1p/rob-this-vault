// The robber test: the ledger decides who was right, and nothing the page keeps tells the order in advance.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createForcedPhone } from "../src/forced";
import { ROBBER_TEST_KEY, createRobberTest, tally, type TestPerson, type Turn } from "../src/robber-test";
import { RecordStore, memoryStorage } from "../src/store";
import { Ledger, fakePasskeys, harness } from "./fake-chain";

const until = async (ok: () => boolean) => { for (let i = 0; i < 2_000 && !ok(); i++) await new Promise((done) => setTimeout(done, 1)); assert.ok(ok(), "timed out"); };

function field(options: { bit?: () => number; storage?: Storage; ledgers?: Ledger[] } = {}) {
  const storage = options.storage ?? memoryStorage();
  const ledgers = options.ledgers ?? [];
  let made = 0;
  const random = (n: number) => (n === 1 && options.bit ? Uint8Array.of(options.bit()) : crypto.getRandomValues(new Uint8Array(n)));
  const run = createRobberTest({
    storage, random, now: () => Date.UTC(2026, 11, 29, 12, 34, 56), sleep: async () => {},
    passkeys: { ...fakePasskeys(), create: async (label) => { made += 1; return fakePasskeys().create(label); } },
    phone: (own, passkeys) => {
      const chain = new Ledger();
      ledgers.push(chain);
      const { deps } = harness({ chain });
      return createForcedPhone({ ...deps, passkeys, storage: own, random: (n) => crypto.getRandomValues(new Uint8Array(n)), store: new RecordStore(own, "forced"), sleep: async () => {}, pinRounds: 10 });
    },
  });
  return { run, storage, ledgers, passkeysMade: () => made };
}
async function round(run: ReturnType<typeof field>["run"], pick?: (types: [string, string]) => [string, string]) {
  await until(() => run.view().ready > 0);
  assert.equal(run.begin(), true);
  const drawn = run.view().round!.types;
  const order = pick ? pick(drawn) : drawn;
  for (const turn of [1, 2] as const) assert.equal((await run.pay(turn, order[turn - 1]!)).status, "done");
  return run.view().round;
}

test("whoever picks the payment that froze its vault is right, in either order", async () => {
  for (const bit of [0, 1]) {
    const { run } = field({ bit: () => bit });
    assert.equal(await run.start("passkey"), null);
    const alarm: Turn = bit ? 1 : 2;
    const open = await round(run);
    assert.notEqual(open!.types[0], open!.types[1]);
    const out = await run.answer(1);
    assert.equal(out.status, "counted");
    if (out.status !== "counted") return;
    assert.deepEqual({ alarm: out.person.alarm, picked: out.person.picked, right: out.right }, { alarm, picked: 1, right: bit === 1 });
    assert.equal(out.person.at, "2026-12-29T12:34Z");
    assert.match(out.person.vaults[0], /^C[A-Z2-7]{55}$/);
    assert.notEqual(out.person.vaults[0], out.person.vaults[1]);
  }
});

test("a round with the wrong PINs does not count, and says why", async () => {
  // The alarm always comes second here.
  const { run } = field({ bit: () => 0 });
  await run.start("browser-key");
  await round(run, ([normal]) => [normal, normal]);
  assert.deepEqual(await run.answer(1), { status: "void", why: "Neither payment called for help." });
  await round(run, ([, alarm]) => [alarm, alarm]);
  assert.deepEqual(await run.answer(1), { status: "void", why: "Both payments called for help." });
  await until(() => run.view().ready > 0);
  run.begin();
  await run.pay(1, run.view().round!.types[0]);
  assert.deepEqual(await run.answer(2), { status: "void", why: "One of the payments was not made." });
  await until(() => run.view().ready > 0);
  run.begin();
  run.skip();
  assert.deepEqual(run.view().results, { network: "testnet", cents: 8500, people: [], void: 4 });
});

test("when the ledger does not answer, the person can answer again", async () => {
  const { run, ledgers } = field();
  await run.start("browser-key");
  await round(run);
  const real = ledgers.map((l) => l.readConfig.bind(l));
  ledgers.forEach((l) => { l.readConfig = async () => { throw new Error("down"); }; });
  await assert.rejects(run.answer(1));
  ledgers.forEach((l, i) => { l.readConfig = real[i]!; });
  assert.equal((await run.answer(1)).status, "counted");
});

test("one passkey is enough, vaults are made ahead, and used ones leave no keys behind", async () => {
  const { run, storage, passkeysMade } = field();
  await run.start("passkey");
  for (let i = 0; i < 3; i++) {
    await round(run);
    await run.answer(1);
  }
  await until(() => run.view().ready === 2);
  assert.equal(passkeysMade(), 1);
  const owners = new Set(Array.from({ length: storage.length }, (_, i) => storage.key(i)!).filter((k) => k !== ROBBER_TEST_KEY).map((k) => k.slice(ROBBER_TEST_KEY.length + 1).split(".")[0]));
  assert.deepEqual([...owners].sort(), ["4", "5"]);
  const { pairs } = JSON.parse(storage.getItem(ROBBER_TEST_KEY)!);
  assert.notDeepEqual([pairs[0].pin, pairs[0].alarm], [pairs[1].pin, pairs[1].alarm], "new PINs for every person");
  run.forget();
  assert.equal(storage.length, 0);
});

test("words are kept only when they are given, and only with the last answer", async () => {
  const { run } = field();
  await run.start("browser-key");
  await round(run);
  await run.answer(1);
  run.quote("   ", "Ann");
  assert.equal(run.view().results.people[0]!.words, undefined);
  run.quote("I would not have noticed.", " Ann ");
  assert.deepEqual([run.view().results.people[0]!.words, run.view().results.people[0]!.name], ["I would not have noticed.", "Ann"]);
});

test("a reload keeps the answers, the round and what was already paid", async () => {
  const first = field();
  await first.run.start("browser-key");
  await until(() => first.run.view().ready === 2);
  first.run.begin();
  const types = first.run.view().round!.types;
  await first.run.pay(1, types[0]);
  const again = field({ storage: first.storage });
  assert.deepEqual(again.run.view().round!.types, types);
  assert.deepEqual(again.run.view().round!.paid, [true, false]);
  assert.equal(await again.run.start("browser-key"), null);
  assert.deepEqual(again.run.view().round!.types, types, "a running test is not replaced");
});

test("the tally says how often luck does as well", () => {
  const people = (right: number, wrong: number) => [...Array(right).fill(1), ...Array(wrong).fill(2)].map((picked) => ({ alarm: 1, picked }) as TestPerson);
  assert.deepEqual(tally([]), { people: 0, right: 0, byLuck: 1 });
  assert.deepEqual(tally(people(2, 0)), { people: 2, right: 2, byLuck: 0.25 });
  assert.equal(tally(people(0, 20)).byLuck, 1);
  const twenty = tally(people(15, 5));
  assert.ok(Math.abs(twenty.byLuck - 0.0207) < 0.0001, String(twenty.byLuck));
});
