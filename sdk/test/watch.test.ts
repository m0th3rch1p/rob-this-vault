import assert from "node:assert/strict";
import { test } from "node:test";
import type { WatchUpdate } from "../src/engine-types";
import { backupKey } from "../src/backup";
import { tokenCalls, vaultCalls } from "../src/contract";
import { alarmNumbers } from "../src/hidden-alarm";
import { placeText, type Place } from "../src/place";
import type { InvokeContract } from "../src/xdr";
import { freezeWith, watchWith } from "../src/watch";
import { FakeChain, NET, harness } from "./fake-chain";

const VAULT = "CCLQARE4JWWELWUDPVFEVL6GCFUX53MA7CQ6RPDMDVGNORW3YUY4PVDN";
const tick = () => new Promise((done) => setImmediate(done));

async function ready() {
  const chain = new FakeChain();
  const { engine } = harness({ chain });
  await engine.create("browser-key");
  const updates: WatchUpdate[] = [];
  const timers: Array<{ run: () => void; ms: number; cancelled: boolean }> = [];
  const start = (address = VAULT, alarmSeed: Uint8Array | null = null) => watchWith({
    net: NET, chain, now: () => 5,
    schedule: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    },
  }, address, (u) => updates.push(u), undefined, alarmSeed);
  const next = async () => {
    timers.at(-1)!.run();
    await tick();
    return updates.at(-1)!;
  };
  return { chain, engine, updates, timers, start, next };
}

const alertIds = (u: WatchUpdate) => (u.status === "ok" ? u.alerts.map((a) => a.id) : []);

test("each alert is reported once, and again only for a new occurrence", async () => {
  const { chain, updates, start, next } = await ready();
  start();
  await tick();
  assert.deepEqual(alertIds(updates[0]!), []);
  chain.config = { ...chain.config!, freezeKind: "panic" };
  assert.deepEqual(alertIds(await next()), ["frozen:panic"]);
  assert.deepEqual(alertIds(await next()), []);
  chain.config = { ...chain.config!, freezeKind: "none" };
  await next();
  chain.config = { ...chain.config!, freezeKind: "panic" };
  assert.deepEqual(alertIds(await next()), ["frozen:panic"]);
});

test("failures back off, recovery resets the pace, and stopping ends it", async () => {
  const { chain, updates, timers, start, next } = await ready();
  const stop = start();
  await tick();
  assert.equal(timers.at(-1)!.ms, 10_000);
  chain.failures.set("get_config", 2);
  const failed = await next();
  assert.equal(failed.status === "problem" && failed.reason, "rpc");
  await next();
  assert.equal(timers.at(-1)!.ms, 40_000);
  assert.equal((await next()).status, "ok");
  assert.equal(timers.at(-1)!.ms, 10_000);
  stop();
  assert.ok(timers.at(-1)!.cancelled);
  const count = updates.length;
  timers.at(-1)!.run();
  await tick();
  assert.equal(updates.length, count);
});

test("an address that is not a published vault is reported and not polled", async () => {
  const { chain, updates, timers, start } = await ready();
  start("nonsense");
  await tick();
  chain.code = "00".repeat(32);
  start();
  await tick();
  assert.deepEqual(updates.map((u) => u.status === "problem" && u.reason), ["not-a-vault", "not-a-vault"]);
  assert.equal(timers.length, 0);
});

test("freezing from the watch page uses only the code", async () => {
  const { chain, engine } = await ready();
  const wrong = await freezeWith({ net: NET, chain }, VAULT, "0000-0000-0000-0000-0000-0000-0000");
  assert.equal(wrong.status === "problem" && wrong.reason, "wrong-code");
  assert.equal(chain.calls.length, 0);
  assert.equal((await freezeWith({ net: NET, chain }, VAULT, engine.getState().panicCode!)).status, "accepted");
  const call = chain.calls[0]!;
  assert.deepEqual([call.call.fn, call.ruleId, call.signers.length], ["set_frozen", 7, 1]);
});

test("an alarm PIN's freeze is announced as one, and the network's silence never hides the freeze", async () => {
  const { chain, updates, start, next } = await ready();
  start();
  await tick();
  const kinds = (u: WatchUpdate) => (u.status === "ok" ? [u.view.forced, ...u.alerts.map((a) => a.kind)] : [u.reason]);
  // One freeze key: nobody is asked.
  chain.config = { ...chain.config!, freezeKind: "panic" };
  assert.deepEqual(kinds(await next()), [false, "frozen"]);
  assert.ok(!chain.log.includes("frozenBy"));
  chain.config = { ...chain.config!, freezeKind: "none", freezeKeys: [...chain.config!.freezeKeys, { kind: "p256", publicKey: new Uint8Array(65).fill(9) }] };
  assert.deepEqual(kinds(await next()), [false]);
  chain.config = { ...chain.config!, freezeKind: "panic" };
  chain.origin = null;
  assert.deepEqual(kinds(await next()), [false, "frozen"]);
  chain.origin = true;
  assert.deepEqual(kinds(await next()), [true, "forced"]);
  chain.origin = null;
  assert.deepEqual(kinds(await next()), [true], "what is known stays known");
  chain.config = { ...chain.config!, freezeKind: "none" };
  assert.deepEqual(kinds(await next()), [false]);
  chain.origin = false;
  chain.config = { ...chain.config!, freezeKind: "panic" };
  assert.deepEqual(kinds(await next()), [false, "frozen"]);
  assert.ok(updates.every((u) => u.status === "ok"));
});

test("a helper sees an alarm that nobody else can, until the vault is frozen and opened again", async () => {
  const { chain, updates, start, next } = await ready();
  const seed = new Uint8Array(32).fill(8);
  chain.config = { ...chain.config!, freezeKeys: [...chain.config!.freezeKeys, { kind: "p256", publicKey: backupKey(seed) }] };
  const view = (u: WatchUpdate) => { assert.equal(u.status, "ok"); return (u as Extract<WatchUpdate, { status: "ok" }>).view; };
  const pay = (alarm: boolean, place: Place | null = null) => chain.call({
    vault: VAULT, call: vaultCalls(VAULT).queueTransfer(NET.dollar.contract, VAULT, 850_000_000n), signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers: chain.config!.verifiers,
    ...(alarm ? { nonce: alarmNumbers(seed, NET.passphrase, new Map(), place) } : {}),
  });
  start(VAULT, seed);
  await tick();
  assert.deepEqual([view(updates[0]!).helper, view(updates[0]!).forced, view(updates[0]!).hidden], [true, false, null]);
  await pay(false);
  chain.latestLedger = async () => 1001;
  assert.equal(view(await next()).hidden, null, "an ordinary payment");
  chain.latestLedger = async () => 1002;
  await pay(true, { lat: -1.2894, lon: 36.8172, within: 20 });
  chain.latestLedger = async () => 1003;
  chain.queuedForThief = true;
  const alarmed = await next();
  // The payment waits until ledger 1120: 118 after it, and the last quarter of that is kept.
  assert.deepEqual(view(alarmed).hidden, { usdCents: 8500, freezesAtLedger: 1090 });
  assert.equal(view(alarmed).forced, true);
  assert.ok(alertIds(alarmed).includes("hidden-alarm"));
  const near = ({ lat, lon, within, ledger }: { lat: number; lon: number; within: number; ledger: number }) => [placeText({ lat, lon, within }), within, ledger];
  assert.deepEqual(view(alarmed).places.map(near), [["-1.2892, 36.8169", 100, 1003]]);

  // The same ledger, read without the key, or with the key of another vault.
  for (const other of [null, new Uint8Array(32).fill(9)]) {
    start(VAULT, other);
    await tick();
    const seen = view(updates.at(-1)!);
    assert.deepEqual([seen.helper, seen.forced, seen.hidden, seen.queue.length, seen.places], [false, false, null, 1, []]);
  }

  start(VAULT, seed);
  await tick();
  assert.equal(view(updates.at(-1)!).hidden?.usdCents, 8500, "a helper who comes later sees it too");
  assert.equal((await freezeWith({ net: NET, chain }, VAULT, seed)).status, "accepted");
  assert.deepEqual([chain.calls.at(-1)!.call.fn, chain.calls.at(-1)!.ruleId], ["set_frozen", 8]);
  chain.queuedForThief = false;
  chain.config = { ...chain.config!, freezeKind: "panic" };
  const frozen = view(await next());
  assert.deepEqual([frozen.hidden, frozen.forced, frozen.freeze], [null, true, "panic"]);
  assert.deepEqual(frozen.places.map(near), [["-1.2892, 36.8169", 100, 1003]], "the freeze does not hide where the phone was");
  chain.config = { ...chain.config!, freezeKind: "none" };
  chain.signed = [];
  chain.opened = 1004;
  chain.latestLedger = async () => 1005;
  assert.deepEqual([view(await next()).forced, view(updates.at(-1)!).hidden, view(updates.at(-1)!).places], [false, null, []], "opened again: the alarm is over");
  const wrong = await freezeWith({ net: NET, chain }, VAULT, new Uint8Array(32).fill(9));
  assert.match(wrong.status === "problem" ? wrong.detail : "", /does not belong/);
});

test("the queue was read a moment before the forced payment came in: the page still names the right time", async () => {
  const { chain, updates, start, next } = await ready();
  const seed = new Uint8Array(32).fill(8);
  chain.config = { ...chain.config!, freezeKeys: [...chain.config!.freezeKeys, { kind: "p256", publicKey: backupKey(seed) }] };
  const pay = (call: InvokeContract) => chain.call({
    vault: VAULT, call, signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers: chain.config!.verifiers, nonce: alarmNumbers(seed, NET.passphrase, new Map()),
  });
  const freezes = (u: WatchUpdate) => (u.status === "ok" ? u.view.hidden?.freezesAtLedger : u.reason);
  let ledger = 1002;
  chain.latestLedger = async () => ledger;
  await pay(tokenCalls(NET.dollar.contract).transfer(VAULT, VAULT, 100_000_000n));
  ledger = 1003;
  start(VAULT, seed);
  await tick();
  const late = 1003 + 17_280 - 720;
  assert.equal(freezes(updates.at(-1)!), late, "$10 has left at once: nothing waits");
  await pay(vaultCalls(VAULT).queueTransfer(NET.dollar.contract, VAULT, 850_000_000n));
  ledger = 1004;
  assert.deepEqual(chain.queuedForThief, false);
  // It leaves 120 ledgers after 1004, and the last quarter of the time since the first alarm is kept.
  assert.equal(freezes(await next()), 1124 - 31);
  // A minute later it is still not there: somebody has taken it back.
  ledger = 1016;
  assert.equal(freezes(await next()), late);
});

test("a helper's page still shows the vault when the ledger cannot be searched, and looks again", async () => {
  const { chain, updates, start, next } = await ready();
  const seed = new Uint8Array(32).fill(8);
  chain.config = { ...chain.config!, freezeKeys: [...chain.config!.freezeKeys, { kind: "p256", publicKey: backupKey(seed) }] };
  await chain.call({
    vault: VAULT, call: vaultCalls(VAULT).queueTransfer(NET.dollar.contract, VAULT, 850_000_000n), signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers: chain.config!.verifiers,
    nonce: alarmNumbers(seed, NET.passphrase, new Map()),
  });
  const look = chain.signedSince.bind(chain);
  chain.signedSince = async () => { throw new Error("down"); };
  start(VAULT, seed);
  await tick();
  const first = updates.at(-1)!;
  assert.equal(first.status === "ok" && first.view.forced, false);
  chain.signedSince = look;
  chain.latestLedger = async () => 1001;
  const second = await next();
  assert.equal(second.status === "ok" && second.view.forced, true);
});

test("a robbery that moves: each place once in a row, with the last time the phone was there, newest first", async () => {
  const { chain, updates, start } = await ready();
  const seed = new Uint8Array(32).fill(8);
  chain.config = { ...chain.config!, freezeKeys: [...chain.config!.freezeKeys, { kind: "p256", publicKey: backupKey(seed) }] };
  const [park, station] = [{ lat: -1.2894, lon: 36.8172, within: 20 }, { lat: -1.2913, lon: 36.8284, within: 600 }];
  let ledger = 1001;
  chain.latestLedger = async () => ledger;
  for (const place of [park, park, station, null, station, park]) {
    await chain.call({
      vault: VAULT, call: vaultCalls(VAULT).queueTransfer(NET.dollar.contract, VAULT, 10_000_000n), signers: [], ruleId: 0, epoch: new Uint8Array(32), verifiers: chain.config!.verifiers,
      nonce: alarmNumbers(seed, NET.passphrase, new Map(), place),
    });
    ledger += 10;
  }
  start(VAULT, seed);
  await tick();
  const last = updates.at(-1)!;
  assert.deepEqual(last.status === "ok" && last.view.places.map((p) => [p.lat.toFixed(2), p.lon.toFixed(2), p.within, p.ledger]), [
    ["-1.29", "36.82", 100, 1052], ["-1.29", "36.83", 1_000, 1042], ["-1.29", "36.82", 100, 1012],
  ]);
});

test("nobody was watching, so the alarm PIN froze the vault itself: a helper still reads the place", async () => {
  const { chain, updates, start } = await ready();
  const seed = new Uint8Array(32).fill(8);
  chain.config = { ...chain.config!, freezeKeys: [...chain.config!.freezeKeys, { kind: "p256", publicKey: backupKey(seed) }] };
  await chain.call({
    vault: VAULT, call: vaultCalls(VAULT).setFrozen(true), signers: [{ publicKey: backupKey(seed) } as never], ruleId: 8, epoch: new Uint8Array(32), verifiers: chain.config!.verifiers,
    nonce: alarmNumbers(seed, NET.passphrase, new Map(), { lat: 6.4541, lon: 3.3947, within: 30 }),
  });
  chain.config = { ...chain.config!, freezeKind: "panic" };
  for (const [key, want] of [[seed, 1], [null, 0]] as const) {
    start(VAULT, key);
    await tick();
    const u = updates.at(-1)!;
    assert.deepEqual(u.status === "ok" && [u.view.forced, u.view.hidden, u.view.places.length], [true, null, want]);
  }
});
