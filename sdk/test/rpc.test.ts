import assert from "node:assert/strict";
import { test } from "node:test";
import { Rpc, RpcFault } from "../src/rpc";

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

test("a transaction is never sent twice", async () => {
  const { rpc, calls } = busyThenOk(1);
  await assert.rejects(rpc.send(new Uint8Array(1)), RpcFault);
  assert.equal(calls(), 1);
});
