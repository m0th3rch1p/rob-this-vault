import assert from "node:assert/strict";
import { test } from "node:test";
import type { WatchUpdate } from "../src/engine-types";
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
  const start = (address = VAULT) => watchWith({
    net: NET, chain, now: () => 5,
    schedule: (run, ms) => {
      const timer = { run, ms, cancelled: false };
      timers.push(timer);
      return () => { timer.cancelled = true; };
    },
  }, address, (u) => updates.push(u));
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
