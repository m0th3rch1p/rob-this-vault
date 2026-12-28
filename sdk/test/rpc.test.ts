import assert from "node:assert/strict";
import { test } from "node:test";
import { Rpc, RpcFault, TimedOut, Unreachable, fetchJson, getJson } from "../src/rpc";

function busyThenOk(times: number) {
  let calls = 0;
  const rpc = new Rpc("http://rpc.invalid", async () => {
    const busy = calls++ < times;
    return { ok: true, status: 200, json: async () => (busy ? { error: { message: "[-32001] request exceeded processing limit threshold" } } : { result: { sequence: 7 } }) };
  });
  return { rpc, calls: () => calls };
}

test("a busy server is asked again for a read", async () => {
  const { rpc, calls } = busyThenOk(1);
  assert.equal(await rpc.latestLedger(), 7);
  assert.equal(calls(), 2);
});

test("the same signed bytes are offered again only when the server was busy", async () => {
  const bodies: string[] = [];
  const answers = [{ error: { message: "network answered 503" } }, { result: { status: "DUPLICATE", hash: "aa", latestLedger: 7 } }];
  const rpc = new Rpc("http://rpc.invalid", async (_url, init) => {
    bodies.push(init!.body!);
    return { ok: true, status: 200, json: async () => answers[bodies.length - 1] };
  });
  assert.equal((await rpc.send(new Uint8Array(1))).status, "PENDING");
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);

  let calls = 0;
  const refusing = new Rpc("http://rpc.invalid", async () => ({ ok: true, status: 200, json: async () => (calls++, { error: { message: "invalid params" } }) }));
  await assert.rejects(refusing.send(new Uint8Array(1)), RpcFault);
  assert.equal(calls, 1);
});

function dropThenOk(times: number) {
  let calls = 0;
  const fetchFn = async () => {
    if (calls++ < times) throw new TypeError("Failed to fetch");
    return { ok: true, status: 200, json: async () => ({ result: { sequence: 7 } }) };
  };
  return { fetchFn, rpc: new Rpc("http://rpc.invalid", fetchFn), calls: () => calls };
}

test("a dropped connection is asked again for a read, and given up on after three tries", async () => {
  const once = dropThenOk(1);
  assert.equal(await once.rpc.latestLedger(), 7);
  assert.equal(once.calls(), 2);
  const get = dropThenOk(1);
  assert.equal((await getJson(get.fetchFn, "http://horizon.invalid")).status, 200);
  const dead = dropThenOk(99);
  await assert.rejects(dead.rpc.latestLedger(), Unreachable);
  assert.equal(dead.calls(), 3);
});

test("a send is not repeated when the connection drops", async () => {
  const { rpc, calls } = dropThenOk(1);
  await assert.rejects(rpc.send(new Uint8Array(1)), Unreachable);
  assert.equal(calls(), 1);
});

test("running out of time is not repeated", async () => {
  let calls = 0;
  const silent = (_: string, init?: { signal?: AbortSignal }) => new Promise<never>((_ok, no) => {
    calls++;
    init?.signal?.addEventListener("abort", () => no(new Error("aborted")));
  });
  await assert.rejects(fetchJson(silent, "http://x.invalid", {}, 5), TimedOut);
  await assert.rejects(getJson(silent, "http://x.invalid", 5), TimedOut);
  assert.equal(calls, 2);
});
