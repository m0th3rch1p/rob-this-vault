/** Signed calls against a mocked RPC: what counts as accepted, refused or a problem. */
import { queueItems } from "../src/queue-items";
import { diagnosticContractError, diagnosticSignatureFailure } from "../src/xdr";
import assert from "node:assert/strict";
import { test } from "node:test";
import { softwareSigner } from "../src/auth";
import { toBase64, encodeStrKey } from "../src/bytes";
import { tokenCalls, vaultCalls } from "../src/contract";
import { TESTNET } from "../src/network";
import { type Rpc, Unreachable, type FetchLike, type Simulation } from "../src/rpc";
import { ChannelsSponsor, type FeeSponsor, type SubmitResult } from "../src/sponsor";
import { submitCall, type LedgerDeps, type SignedCall } from "../src/submit";
import { feeKeyFromSeed, hostInvoke, unsignedEnvelope } from "../src/tx";
import { XdrWriter, encodeAuthEntry, encodeInvocation, sc, writeScVal } from "../src/xdr";

const contract = (b: number) => encodeStrKey("contract", new Uint8Array(32).fill(b));
const vault = contract(1);
const token = contract(2);
const call: SignedCall = {
  vault, ruleId: 0, epoch: new Uint8Array(32), verifiers: { p256: contract(3), webauthn: contract(4) },
  signers: [softwareSigner(new Uint8Array(32).fill(5))],
  call: tokenCalls(token).transfer(vault, contract(6), 10n),
};

/** A transaction with that payment in it, signed with this number. */
async function envelopeWith(nonce: bigint): Promise<Uint8Array> {
  const auth = encodeAuthEntry({ credentials: { version: 1, address: vault, nonce, signatureExpirationLedger: 600, signature: sc.void() }, invocation: encodeInvocation(call.call) });
  return unsignedEnvelope({
    source: (await feeKeyFromSeed(new Uint8Array(32).fill(8))).address, sequence: 1n, fee: 100, validUntil: 0,
    operation: { type: "invoke", host: hostInvoke(call.call), auth: [auth] },
  });
}

/** A diagnostic event whose data is a contract error. */
function errorEvent(code: number): string {
  const w = new XdrWriter().u32(0).u32(0).u32(0).u32(2).u32(0).u32(1);
  writeScVal(w, sc.symbol("error"));
  w.u32(2).u32(0).u32(code);
  return toBase64(w.bytes());
}

const sponsor = (name: string, result: SubmitResult, log: string[] = []): FeeSponsor => ({
  name, submit: async () => { log.push(name); return result; },
});

interface Script {
  simulate?: (n: number) => Simulation;
  transaction?: { status: "SUCCESS" | "FAILED" | "NOT_FOUND"; diagnosticEventsXdr?: string[] };
  nonceUsed?: boolean | "no answer";
  /** The transactions that the vault tells of, by hash. */
  envelopes?: Record<string, Uint8Array>;
}

async function deps(script: Script, sponsors: FeeSponsor[]): Promise<LedgerDeps & { sent: number }> {
  const key = await feeKeyFromSeed(new Uint8Array(32).fill(9));
  let simulations = 0;
  const state = { sent: 0 };
  const rpc = {
    latestLedger: async () => 500,
    simulate: async () => script.simulate?.(simulations++) ?? { latestLedger: 500, results: [] },
    getTransaction: async (hash: string) => ({ latestLedger: 501, status: "SUCCESS", ...(script.envelopes?.[hash] ? { envelopeXdr: toBase64(script.envelopes[hash]) } : {}), ...script.transaction }),
    events: async () => ({ events: Object.keys(script.envelopes ?? {}).map((txHash) => ({ txHash })), latestLedger: 501, oldestLedger: 1 }),
    nonceUsed: async () => {
      if (script.nonceUsed === "no answer") throw new Unreachable("the line is dead");
      return { used: script.nonceUsed ?? false, latestLedger: 501 };
    },
    account: async () => ({ sequence: 1n, balance: 100_000_000n }),
    send: async () => { state.sent++; return { status: "PENDING", hash: "", latestLedger: 500 }; },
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

const quiet = sponsor("relayer", { status: "unknown", hash: null });

test("a relayer that goes quiet is retried only while the signature is unused", async () => {
  const retried = await submitCall(await deps({ nonceUsed: false }, [quiet, sponsor("fee", { status: "sent", hash: "ff" })]), call);
  assert.equal(retried.status, "accepted");
  const log: string[] = [];
  const spent = await submitCall(await deps({ nonceUsed: true }, [quiet, sponsor("fee", { status: "sent", hash: "ff" }, log)]), call);
  assert.equal(spent.status === "problem" && spent.reason, "timeout");
  assert.deepEqual(log, []);
});

test("a payment whose answer was lost is found again by its number, whoever else paid meanwhile", async () => {
  // The number that these tests pick at random: eight bytes of 2.
  const mine = await envelopeWith(0x0202020202020202n);
  const other = await envelopeWith(7n);
  const out = await submitCall(await deps({ nonceUsed: true, envelopes: { aa: other, bb: mine } }, [quiet]), call);
  assert.deepEqual(out.status === "accepted" && [out.proof.kind === "ledger" && out.proof.hash, out.sponsoredBy], ["bb", "relayer"]);
});

test("when the connection drops for good, nobody claims to know what became of the payment", async () => {
  const log: string[] = [];
  const out = await submitCall(await deps({ nonceUsed: "no answer" }, [quiet, sponsor("fee", { status: "sent", hash: "ff" }, log)]), call);
  assert.deepEqual(out.status === "problem" && [out.reason, out.detail], ["timeout", "The connection was lost on the way. It may still go through."]);
  assert.deepEqual(log, [], "and it is not paid for a second time");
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

test("a refusal whose send lost its connection is looked up, not sent again", async () => {
  const d = await deps({
    simulate: (n) => (n === 0 ? refusal : sized),
    transaction: { status: "FAILED", diagnosticEventsXdr: [errorEvent(134)] },
  }, []);
  let sends = 0;
  d.rpc.send = async () => { sends++; throw new Unreachable("dropped"); };
  const out = await submitCall(d, { ...call, twins: [call.call] });
  assert.equal(out.status === "refused" && out.proof.kind, "ledger");
  assert.equal(sends, 1);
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
  const passkey = { kind: "webauthn" as const, publicKey: softwareSigner(new Uint8Array(32).fill(5)).publicKey, sign: async () => { prompts++; return new Uint8Array(8); } };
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

test("a failed signature check is told apart from a contract's refusal", () => {
  const event = (type: number, code: number) => {
    const w = new XdrWriter().u32(0).u32(0).u32(0).u32(2).u32(0).u32(1);
    return Uint8Array.from(w.u32(2).u32(type).u32(code).u32(1).bytes());
  };
  assert.ok(diagnosticSignatureFailure([event(5, 2)]));
  assert.ok(!diagnosticSignatureFailure([event(0, 3114), event(9, 6)]));
  assert.equal(diagnosticContractError([event(5, 2)]), null);
});

test("a queued transfer of another token is never shown as dollars", () => {
  const usdc = contract(8);
  const other = contract(9);
  const queued = (id: number, asset: string) =>
    ({ id, token: asset, to: contract(6), amount: 850_000_000n, executableAtLedger: 5, expiresAtLedger: 9 });
  const queue = { transfers: [queued(1, usdc), queued(2, other)], changes: [] };
  const [dollars, odd] = queueItems(queue, { dollar: usdc, policyToken: usdc });
  assert.equal(dollars!.usdCents, 8_500);
  assert.equal(odd!.usdCents, null);
  assert.ok(!odd!.label.includes("$") && odd!.label.includes(other.slice(0, 4)) && odd!.label.includes(other.slice(-4)));
  // A vault whose own token is not the dollar token has no dollar amounts at all.
  assert.equal(queueItems(queue, { dollar: usdc, policyToken: other })[1]!.usdCents, null);
});
