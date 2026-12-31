import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeStrKey, toBase64 } from "../src/bytes";
import { Rpc, RpcFault, TimedOut, Unreachable, fetchJson, getJson } from "../src/rpc";
import { XdrWriter } from "../src/xdr";

function busyThenOk(times: number, says = "[-32001] request exceeded processing limit threshold") {
  let calls = 0;
  const rpc = new Rpc("http://rpc.invalid", async () => {
    const busy = calls++ < times;
    return { ok: true, status: 200, json: async () => (busy ? { error: { message: says } } : { result: { sequence: 7 } }) };
  });
  return { rpc, calls: () => calls };
}

test("a busy server is asked again for a read", async () => {
  const { rpc, calls } = busyThenOk(1);
  assert.equal(await rpc.latestLedger(), 7);
  assert.equal(calls(), 2);
});

test("a full queue is a busy server too", async () => {
  const { rpc, calls } = busyThenOk(1, "preflight queue full; retry later");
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
  const refusing = new Rpc("http://rpc.invalid", async () => ({ ok: true, status: 200, json: async () => { calls++; return { error: { message: "invalid params" } }; } }));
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

/** Headers arrive, then the body stops: what a stalled phone connection looks like. */
function stallThenOk(times: number) {
  let calls = 0;
  const rpc = new Rpc("http://rpc.invalid", async (_url, init) => ({
    ok: true, status: 200,
    json: () => (calls++ < times
      ? new Promise<never>((_ok, no) => init!.signal!.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))))
      : Promise.resolve({ result: { sequence: 7, status: "PENDING" } })),
  }), 5);
  return { rpc, calls: () => calls };
}

test("a read whose answer stalls half way is asked once more", async () => {
  const { rpc, calls } = stallThenOk(1);
  assert.equal(await rpc.latestLedger(), 7);
  assert.equal(calls(), 2);
});

test("a body that breaks off is a dropped connection, and one that is not JSON is a bad answer", async () => {
  const broken = async () => ({ ok: true, status: 200, json: async () => { throw new TypeError("network error"); } });
  await assert.rejects(fetchJson(broken, "http://x.invalid"), (e: Error) => e instanceof Unreachable && !(e instanceof RpcFault));
  const html = async () => ({ ok: false, status: 404, json: async () => JSON.parse("<html>") });
  assert.deepEqual(await fetchJson(html, "http://x.invalid"), { status: 404, body: null });
});

test("the code of a contract: its hash, nothing for the network's own tokens, null where there is no contract", async () => {
  const contract = encodeStrKey("contract", new Uint8Array(32).fill(5));
  const instance = () => new XdrWriter().u32(6).u32(0).u32(1).opaque(new Uint8Array(32).fill(5)).u32(20).u32(1).u32(19);
  const codeOf = (entry: Uint8Array | null) => new Rpc("http://rpc.invalid", async () => ({
    ok: true, status: 200, json: async () => ({ result: { latestLedger: 7, entries: entry ? [{ xdr: toBase64(entry) }] : [] } }),
  })).contractCode(contract);
  assert.equal(await codeOf(instance().u32(0).opaque(new Uint8Array(32).fill(0xab)).u32(0).bytes()), "ab".repeat(32));
  // A token contract has storage where the hash would be, and enough of it to be taken for one.
  assert.equal(await codeOf(instance().u32(1).u32(1).u32(3).opaque(new Uint8Array(60).fill(9)).bytes()), "");
  assert.equal(await codeOf(null), null);
});
