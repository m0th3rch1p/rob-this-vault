/** Signed calls against a mocked RPC: what counts as accepted, refused or a problem. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { softwareSigner } from "../src/auth";
import { toBase64, encodeStrKey } from "../src/bytes";
import { tokenCalls, vaultCalls } from "../src/contract";
import { TESTNET } from "../src/network";
import { Rpc, Unreachable, type FetchLike, type Simulation } from "../src/rpc";
import { ChannelsSponsor, type FeeSponsor, type SubmitResult } from "../src/sponsor";
import { submitCall, type LedgerDeps, type SignedCall } from "../src/submit";
import { feeKeyFromSeed } from "../src/tx";
import { XdrWriter, sc, writeScVal } from "../src/xdr";

const contract = (b: number) => encodeStrKey("contract", new Uint8Array(32).fill(b));
const vault = contract(1);
const token = contract(2);
const call: SignedCall = {
  vault, ruleId: 0, verifiers: { p256: contract(3), webauthn: contract(4) },
  signers: [softwareSigner(new Uint8Array(32).fill(5))],
  call: tokenCalls(token).transfer(vault, contract(6), 10n),
};

/** A diagnostic event whose data is a contract error. */
function errorEvent(code: number): string {
  const w = new XdrWriter().u32(0).u32(0).u32(0).u32(2).u32(0).u32(1);
  writeScVal(w, sc.symbol("error"));
  w.u32(2).u32(0).u32(code);
  return toBase64(w.bytes());
}

const sponsor = (name: string, result: SubmitResult, log: string[] = []): FeeSponsor => ({
  name, submit: async () => (log.push(name), result),
});

interface Script {
  simulate?: (n: number) => Simulation;
  transaction?: { status: "SUCCESS" | "FAILED" | "NOT_FOUND"; diagnosticEventsXdr?: string[] };
  nonceUsed?: boolean;
}

async function deps(script: Script, sponsors: FeeSponsor[]): Promise<LedgerDeps & { sent: number }> {
  const key = await feeKeyFromSeed(new Uint8Array(32).fill(9));
  let simulations = 0;
  const state = { sent: 0 };
  const rpc = {
    latestLedger: async () => 500,
    simulate: async () => script.simulate?.(simulations++) ?? { latestLedger: 500, results: [] },
    getTransaction: async () => ({ latestLedger: 501, status: "SUCCESS", ...script.transaction }),
    nonceUsed: async () => ({ used: script.nonceUsed ?? false, latestLedger: 501 }),
    account: async () => ({ sequence: 1n, balance: 100_000_000n }),
    send: async () => (state.sent++, { status: "PENDING", hash: "", latestLedger: 500 }),
  } as unknown as Rpc;
  return Object.assign(state, {
    rpc, net: TESTNET, sponsors, feeKey: async () => key, now: () => 0,
    random: (n: number) => new Uint8Array(n).fill(2), sleep: async () => {}, poll: { attempts: 3, delayMs: 0 },
  });
}

const refusal: Simulation = { latestLedger: 500, error: "HostError: Error(Contract, #134)" };
const sized: Simulation = { latestLedger: 500, minResourceFee: "1000", transactionData: toBase64(new Uint8Array(32)) };

test("accepted, naming who paid", async () => {
  const out = await submitCall(await deps({}, [sponsor("a", { status: "sent", hash: "ff" })]), call);
  assert.equal(out.status === "accepted" && out.sponsoredBy, "a");
});

test("an unavailable relayer falls back to the fee account", async () => {
  const log: string[] = [];
  const out = await submitCall(await deps({}, [
    sponsor("relayer", { status: "unavailable", reason: "down" }, log),
    sponsor("fee", { status: "sent", hash: "ff" }, log),
  ]), call);
  assert.deepEqual(log, ["relayer", "fee"]);
  assert.equal(out.status === "accepted" && out.sponsoredBy, "fee");
});

test("a relayer that goes quiet is retried only while the signature is unused", async () => {
  const quiet = sponsor("relayer", { status: "unknown", hash: null });
  const retried = await submitCall(await deps({ nonceUsed: false }, [quiet, sponsor("fee", { status: "sent", hash: "ff" })]), call);
  assert.equal(retried.status, "accepted");
  const log: string[] = [];
  const spent = await submitCall(await deps({ nonceUsed: true }, [quiet, sponsor("fee", { status: "sent", hash: "ff" }, log)]), call);
  assert.equal(spent.status === "problem" && spent.reason, "timeout");
  assert.deepEqual(log, []);
});

test("an HTTP error from the relayer counts as unavailable", async () => {
  const fetchDown: FetchLike = async () => ({ ok: false, status: 429, json: async () => ({ success: false }) });
  const channels = new ChannelsSponsor({ url: "https://relay.test", keyUrl: null }, fetchDown, { get: async () => "k", set: async () => {} });
  assert.equal((await channels.submit({ host: new Uint8Array(4), auth: [] })).status, "unavailable");
});

test("a software-key refusal is put on the ledger", async () => {
  const d = await deps({
    simulate: (n) => (n === 0 ? refusal : sized),
    transaction: { status: "FAILED", diagnosticEventsXdr: [errorEvent(134)] },
  }, []);
  const out = await submitCall(d, { ...call, twins: [tokenCalls(token).transfer(vault, contract(6), 1n)] });
  assert.equal(out.status, "refused");
  if (out.status === "refused") {
    assert.deepEqual([out.code, out.name, out.proof.kind, out.proof.kind === "ledger" && out.proof.succeeded], [134, "ExceedsInstantCap", "ledger", false]);
  }
});

test("a transaction that failed for another reason is not offered as proof", async () => {
  const d = await deps({
    simulate: (n) => (n === 0 ? refusal : sized),
    transaction: { status: "FAILED", diagnosticEventsXdr: [errorEvent(999)] },
  }, []);
  const out = await submitCall(d, { ...call, twins: [tokenCalls(token).transfer(vault, contract(6), 1n)] });
  assert.equal(out.status === "refused" && out.proof.kind, "simulation");
});

test("a passkey refusal asks once and sends nothing", async () => {
  let prompts = 0;
  const passkey = { kind: "webauthn" as const, publicKey: softwareSigner(new Uint8Array(32).fill(5)).publicKey, sign: async () => (prompts++, new Uint8Array(8)) };
  const d = await deps({ simulate: () => refusal }, []);
  const out = await submitCall(d, { ...call, signers: [passkey], twins: [vaultCalls(vault).setFrozen(true)] });
  assert.equal(out.status === "refused" && out.proof.kind, "simulation");
  assert.deepEqual([prompts, d.sent], [1, 0]);
});

test("a host error that is not the contract's is a problem, never a refusal", async () => {
  const d = await deps({ simulate: () => ({ latestLedger: 500, error: "HostError: Error(Budget, ExceededLimit)" }) }, []);
  assert.equal((await submitCall(d, call)).status, "problem");
});

test("an unreachable network is a problem", async () => {
  const d = await deps({}, []);
  d.rpc = { latestLedger: async () => { throw new Unreachable("down"); } } as unknown as Rpc;
  const out = await submitCall(d, call);
  assert.equal(out.status === "problem" && out.reason, "rpc");
});
