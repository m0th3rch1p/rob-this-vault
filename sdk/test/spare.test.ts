// The second server of the test network. Here each server is a function, and `asked` says who got which question.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TESTNET } from "../src/network";
import { Rpc, Unreachable, type FetchLike } from "../src/rpc";
import { withSpare } from "../src/spare";

type Answer = () => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
const works: Answer = async () => ({ ok: true, status: 200, json: async () => ({ result: { sequence: 7, status: "PENDING" } }) });
const says = (status: number, body: unknown): Answer => async () => ({ ok: status < 400, status, json: async () => body });
const gone: Answer = async () => { throw new TypeError("Failed to fetch"); };

function servers(first: Answer, second: Answer) {
  const asked: string[] = [];
  const now = { first, second };
  const fetchFn: FetchLike = (url, init) => {
    const who = url === TESTNET.rpcUrl ? "first" : url === TESTNET.spareRpcUrl ? "second" : url;
    asked.push(`${who} ${(JSON.parse(init?.body ?? "{}") as { method?: string }).method ?? ""}`.trim());
    return who === "second" ? now.second() : who === "first" ? now.first() : works();
  };
  return { asked, now, rpc: new Rpc(TESTNET.rpcUrl, withSpare(fetchFn), 20), fetchFn };
}

const breaksOff: Answer = async () => ({ ok: true, status: 200, json: async () => { throw new TypeError("network error"); } });
for (const [what, failing] of Object.entries({
  "cannot be reached": gone, "breaks off half way": breaksOff, "answers 503": says(503, null), "turns people away": says(429, null),
  "is busy": says(200, { error: { message: "preflight queue full; retry later" } }),
})) {
  test(`when the first server ${what}, the second answers, and is asked first from then on`, async () => {
    const { rpc, asked } = servers(failing, works);
    assert.equal(await rpc.latestLedger(), 7);
    assert.equal(await rpc.latestLedger(), 7);
    assert.deepEqual(asked, ["first getLatestLedger", "second getLatestLedger", "second getLatestLedger"]);
  });
}

test("a server that never answers costs one wait, not one each time", async () => {
  const silent: FetchLike = (_, init) => new Promise((_ok, no) => init!.signal!.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
  const asked: string[] = [];
  const rpc = new Rpc(TESTNET.rpcUrl, withSpare((url, init) => {
    asked.push(url);
    return url === TESTNET.rpcUrl ? silent(url, init) : works();
  }), 20);
  await rpc.latestLedger();
  await rpc.latestLedger();
  assert.deepEqual(asked, [TESTNET.rpcUrl, TESTNET.spareRpcUrl, TESTNET.spareRpcUrl]);
});

test("it goes back when the second one fails", async () => {
  const { rpc, asked, now } = servers(gone, works);
  await rpc.latestLedger();
  Object.assign(now, { first: works, second: gone });
  assert.equal(await rpc.latestLedger(), 7);
  assert.deepEqual(asked.map((a) => a.split(" ")[0]), ["first", "second", "second", "first"]);
});

test("questions that fail together change the server once", async () => {
  const { rpc, asked } = servers(gone, works);
  assert.deepEqual(await Promise.all([rpc.latestLedger(), rpc.latestLedger()]), [7, 7]);
  assert.deepEqual(asked.map((a) => a.split(" ")[0]), ["first", "first", "second", "second"]);
});

test("a payment is not sent again to the second server, but looked for there", async () => {
  const { rpc, asked } = servers(gone, works);
  await assert.rejects(rpc.send(new Uint8Array(1)), Unreachable);
  await rpc.getTransaction("aa");
  assert.deepEqual(asked, ["first sendTransaction", "second getTransaction"]);
});

test("an answer that is a refusal is an answer", async () => {
  const { rpc, asked } = servers(says(200, { error: { message: "invalid params" } }), works);
  await assert.rejects(rpc.latestLedger(), /invalid params/);
  await assert.rejects(rpc.latestLedger(), /invalid params/);
  assert.deepEqual(asked, ["first getLatestLedger", "first getLatestLedger"]);
});

test("other addresses are left alone", async () => {
  const { asked, fetchFn } = servers(gone, works);
  await withSpare(fetchFn)("https://horizon.example/x");
  assert.deepEqual(asked, ["https://horizon.example/x"]);
});
