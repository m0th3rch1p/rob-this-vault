import assert from "node:assert/strict";
import { test } from "node:test";
import { DEMO } from "../src/engine";
import { decodePanicCode, encodePanicCode } from "../src/panic";
import { STORAGE_KEY } from "../src/store";
import { FakeChain, fakePasskeys, harness } from "./fake-chain";

test("creating checks the vault before any money moves", async () => {
  const { engine, chain } = harness();
  const out = await engine.create("browser-key");
  assert.equal(out.status, "accepted");
  const state = engine.getState();
  assert.equal(state.phase, "ready");
  assert.ok(state.setup.every((s) => s.status === "done"));
  assert.equal(state.vault!.balanceCents, 10_000);
  assert.ok(chain.log.indexOf("get_config") < chain.log.indexOf("send"));
  assert.equal(decodePanicCode(state.panicCode!).length, 16);
});

for (const failing of ["account", "outfit", "deploy", "get_config", "send"]) {
  test(`creation resumes after "${failing}" fails`, async () => {
    const chain = new FakeChain();
    // The faucet is asked twice for two accounts: first while the prompt is open, where a failure is not final.
    chain.failures.set(failing, failing === "account" ? 4 : 1);
    const first = harness({ chain });
    const out = await first.engine.create("browser-key");
    assert.equal(out.status, "problem");
    assert.equal(first.engine.getState().phase, "creating");
    assert.equal(first.engine.getState().setup.filter((s) => s.status === "failed").length, 1);
    // A reload: a new engine over the same storage.
    const second = harness({ chain, storage: first.storage });
    assert.equal(second.engine.getState().kind, "browser-key", "the page can go on with the same kind of key");
    assert.equal((await second.engine.create("browser-key")).status, "accepted");
    assert.equal(chain.log.filter((l) => l === "deploy").length, failing === "deploy" ? 2 : 1);
    assert.equal([...chain.balances.values()][0], DEMO.balance);
  });
}

const tampers = {
  owner: (c) => ({ ...c, owner: c.guardians[0]! }),
  "guardians": (c) => ({ ...c, guardians: [c.guardians[1]!, c.guardians[0]!, c.guardians[2]!] }),
  "instant limit": (c) => ({ ...c, policy: { ...c.policy, instantDailyCap: c.policy.instantDailyCap + 1n } }),
  "token": (c) => ({ ...c, policy: { ...c.policy, token: c.verifiers.p256 } }),
  "freeze keys": (c) => ({ ...c, freezeKeys: [] }),
  "freeze state": (c) => ({ ...c, freezeKind: "panic" }),
} satisfies Record<string, FakeChain["tamper"]>;

for (const [field, tamper] of Object.entries(tampers)) {
  test(`a wrong ${field} on the network means the vault is never funded`, async () => {
    const chain = new FakeChain();
    chain.tamper = tamper;
    const { engine } = harness({ chain });
    const out = await engine.create("browser-key");
    assert.equal(out.status, "problem");
    assert.match(out.status === "problem" ? out.detail : "", new RegExp(`${field}.*No money`));
    assert.ok(!chain.log.includes("send"));
    assert.equal(engine.getState().panicCode, null);
    assert.equal((await engine.create("browser-key")).status, "problem");
    assert.ok(!chain.log.includes("send"));
  });
}

test("a dismissed passkey prompt leaves nothing behind and can be retried", async () => {
  const { engine, storage } = harness({ passkeys: fakePasskeys(true) });
  const out = await engine.create("passkey");
  assert.deepEqual([out.status, out.status === "problem" && out.reason], ["problem", "cancelled"]);
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(engine.getState().phase, "empty");
});

test("attempts are signed by the right keys and recorded across a reload", async () => {
  const { engine, chain, storage } = harness();
  await engine.create("passkey");
  await engine.attempt("buy-coffee");
  await engine.attempt("panic-freeze", { panicCode: engine.getState().panicCode! });
  await engine.attempt("start-recovery");
  await engine.attempt("finalize-recovery");
  const [coffee, freeze, recovery, finalize] = chain.calls;
  assert.deepEqual([coffee!.signers[0]!.kind, coffee!.ruleId, coffee!.call.fn], ["webauthn", 0, "transfer"]);
  assert.deepEqual([freeze!.ruleId, freeze!.call.fn], [7, "set_frozen"]);
  assert.deepEqual([recovery!.ruleId, recovery!.signers.length, recovery!.call.fn], [3, 2, "initiate_recovery"]);
  assert.deepEqual([finalize!.signers.length, finalize!.call.fn], [0, "finalize_recovery"]);
  const reloaded = harness({ chain, storage }).engine.getState();
  assert.deepEqual(reloaded.attempts.map((a) => [a.action, a.actor]), [
    ["buy-coffee", "thief"], ["panic-freeze", "victim"], ["start-recovery", "victim"], ["finalize-recovery", "anyone"],
  ]);
  assert.equal(reloaded.phase, "ready");
  assert.equal(reloaded.busy, null);
});

const staleRefusal = { status: "refused", code: 3000, name: "ContextRuleNotFound", proof: { kind: "simulation", ledger: 1 } } as const;

const accepted = { status: "accepted", sponsoredBy: "fake", proof: { kind: "simulation", ledger: 1 } } as const;
const staleWebauthn = { status: "refused", code: 3114, name: "ChallengeInvalid", proof: { kind: "simulation", ledger: 1 } } as const;
const staleFailure = { status: "problem", reason: "unknown", detail: "Error(Auth, InvalidAction)", retryable: true } as const;

test("the rule and the epoch are read afresh before every signature", async () => {
  const { engine, chain } = harness();
  await engine.create("browser-key");
  await engine.attempt("buy-coffee");
  chain.ownerRuleId = 9;
  chain.epoch = new Uint8Array(32).fill(2);
  await engine.attempt("buy-coffee");
  assert.equal(chain.calls.at(-1)!.ruleId, 9);
  assert.deepEqual(chain.calls.at(-1)!.epoch, chain.epoch);
});

test("a signature that fails because the epoch changed is retried once and is never a refusal", async () => {
  for (const failure of [staleWebauthn, staleFailure]) {
    const { engine, chain } = harness();
    await engine.create("browser-key");
    let bumped = 1;
    const bump = () => { chain.epoch = new Uint8Array(32).fill(++bumped); };
    // Changed between the read and the submission.
    chain.answer = () => {
      if (bumped !== 1) return accepted;
      bump();
      return failure;
    };
    assert.equal((await engine.attempt("buy-coffee")).status, "accepted");
    assert.equal(chain.calls.length, 2);
    // Still moving after the retry.
    chain.answer = () => {
      bump();
      return failure;
    };
    const out = await engine.attempt("buy-coffee");
    assert.equal(out.status === "problem" && out.reason, "rpc");
    assert.equal(chain.calls.length, 4);
  }
});

test("a call that may still be on its way is not sent again", async () => {
  const { engine, chain } = harness();
  await engine.create("browser-key");
  chain.answer = () => {
    chain.epoch = new Uint8Array(32).fill(5);
    return { status: "problem", reason: "timeout", detail: "not confirmed yet", retryable: true };
  };
  await engine.attempt("buy-coffee");
  assert.equal(chain.calls.length, 1);
});

test("a refusal with an unchanged rule and epoch is reported as it is", async () => {
  const { engine, chain } = harness();
  await engine.create("browser-key");
  chain.answer = () => staleRefusal;
  const before = chain.calls.length;
  assert.equal((await engine.attempt("buy-coffee")).status, "refused");
  assert.equal(chain.calls.length, before + 1);
});

test("a mistyped or wrong code is wrong-code, never a refusal, and sends nothing", async () => {
  const { engine, chain } = harness();
  await engine.create("browser-key");
  const code = engine.getState().panicCode!;
  const another = encodePanicCode(new Uint8Array(16).fill(9));
  const published: Array<string | null> = [];
  const stop = engine.subscribe((st) => published.push(st.busy));
  for (const panicCode of [undefined, "nonsense", `${code.slice(0, -1)}${code.endsWith("A") ? "B" : "A"}`, another]) {
    const out = await engine.attempt("panic-freeze", { panicCode });
    assert.equal(out.status === "problem" && out.reason, "wrong-code");
    assert.equal(published.at(-1), null, "the button is free again at once");
  }
  stop();
  assert.equal(chain.calls.length, 0);
  assert.equal((await engine.attempt("panic-freeze", { panicCode: code.toLowerCase().replaceAll("-", " ") })).status, "accepted");
});

test("collecting runs the thief's queued transfer with no signature", async () => {
  const chain = new FakeChain();
  const { engine } = harness({ chain });
  await engine.create("browser-key");
  const early = await engine.attempt("collect-drain");
  assert.equal(early.status === "problem" && early.reason, "not-ready");
  chain.queuedForThief = true;
  await engine.attempt("queue-drain");
  chain.answer = () => ({ status: "refused", code: 114, name: "TimelockNotExpired", proof: { kind: "simulation", ledger: 1 } });
  assert.equal((await engine.attempt("collect-drain")).status, "refused");
  const last = chain.calls.at(-1)!;
  assert.deepEqual([last.call.fn, last.signers.length], ["execute_transfer", 0]);
  assert.equal(engine.getState().attempts.at(-1)!.actor, "thief");
});

test("the answer to a payment and the new balance are published together, before the vault is read again", async () => {
  const { engine, chain } = harness();
  await engine.create("browser-key");
  const seen: Array<[action: string, status: string, balance: number, atOnce: number]> = [];
  engine.subscribe(({ attempts, vault }) => {
    const last = attempts.at(-1);
    if (last && !seen.some(([action]) => action === last.action)) seen.push([last.action, last.outcome.status, vault!.balanceCents, vault!.instantRemainingCents]);
  });
  const before = engine.getState().vault!;
  assert.deepEqual([before.balanceCents, before.instantRemainingCents], [10_000, 1_500]);
  await engine.attempt("buy-coffee");
  assert.equal(engine.getState().vault!.balanceCents, 10_000, "what the network says counts: this test's network moves nothing");
  chain.queuedForThief = true;
  await engine.attempt("queue-drain");
  await engine.attempt("collect-drain");
  chain.answer = () => ({ status: "refused", code: 134, name: "ExceedsInstantCap", proof: { kind: "simulation", ledger: 1 } });
  await engine.attempt("drain-now");
  assert.deepEqual(seen, [
    ["buy-coffee", "accepted", 9_000, 500], ["queue-drain", "accepted", 10_000, 1_500], ["collect-drain", "accepted", 1_500, 1_500], ["drain-now", "refused", 10_000, 1_500],
  ]);
});

test("the new owner cannot spend before the recovery is finished", async () => {
  const { engine, chain } = harness();
  await engine.create("browser-key");
  const out = await engine.attempt("new-owner-spend");
  assert.equal(out.status === "problem" && out.reason, "not-ready");
  assert.equal(chain.calls.length, 0);
});

test("one action at a time, and reset forgets everything", async () => {
  const { engine, storage } = harness();
  await engine.create("browser-key");
  const [first, second] = await Promise.all([engine.attempt("buy-coffee"), engine.attempt("drain-now")]);
  assert.equal(first.status, "accepted");
  assert.equal(second.status === "problem" && second.reason, "not-ready");
  await engine.reset();
  assert.equal(storage.getItem(STORAGE_KEY), null);
  assert.equal(engine.getState().phase, "empty");
});

test("losing the network is shown as offline, not as a refusal", async () => {
  const { engine, chain } = harness();
  await engine.create("browser-key");
  chain.failures.set("get_config", 5);
  await engine.refresh();
  await engine.refresh();
  assert.equal(engine.getState().connection, "offline");
});

test("the answer is published before the vault is re-read", async () => {
  const { engine } = harness();
  await engine.create("browser-key");
  const seen: Array<string | null> = [];
  engine.subscribe((s) => s.attempts.length === 1 && seen.push(s.busy))();
  const unsubscribe = engine.subscribe((s) => s.attempts.length === 1 && seen.push(s.busy));
  await engine.attempt("buy-coffee");
  unsubscribe();
  assert.equal(seen[0], "buy-coffee", "listeners see the outcome while the action is still finishing");
});
