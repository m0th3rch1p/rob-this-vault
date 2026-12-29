// The latch from the outside: what the wallet check makes of it, how its state is read, and what each release of a wallet wants signed.
// That the network agrees is shown by scripts/latch.ts, on wallets that run five programs from mainnet.
import assert from "node:assert/strict";
import { test } from "node:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { authDigest, signaturePayload, softwareSigner } from "../src/auth";
import { concat, encodeStrKey, toBase64, toHex } from "../src/bytes";
import type { TestnetChain } from "../src/chain";
import type { Outcome } from "../src/engine-types";
import { attachCalls, decodeLatch, latchCodeSigner, latchOn, walletCalls, type LatchSettings } from "../src/latch";
import { TESTNET } from "../src/network";
import { WALLET_PROGRAMS, signForWallet, walletCall, type AccountLibrary, type SmartWallet } from "../src/oz-account";
import { p256Verify } from "../src/p256";
import { panicSigner } from "../src/panic";
import { accountPower, attachPlan, wayOut, type AccountRule } from "../src/smart-account";
import type { SignedCall } from "../src/submit";
import { hostInvoke } from "../src/tx";
import { encodeInvocation, encodeScVal, sc, toNative, type ScVal } from "../src/xdr";

const contract = (n: number) => encodeStrKey("contract", new Uint8Array(32).fill(n));
const ME = contract(1);
const DOLLAR = TESTNET.dollar.contract;
const key = (id: string) => ({ id, address: null });
const rule = (more: Partial<AccountRule>): AccountRule => ({ id: 0, scope: "anything", signers: [key("a")], needed: 1, limit: null, latched: false, policies: 0, ...more });
const power = (...rules: AccountRule[]) => accountPower(rules, ME, [DOLLAR]).kind;

test("the wallet check trusts a latch only where no rule goes around it", () => {
  assert.equal(power(rule({ latched: true })), "latched");
  assert.equal(power(rule({ latched: true }), rule({ scope: "other" })), "latched", "a rule that cannot move money does not matter");
  assert.equal(power(rule({ latched: true }), rule({ latched: true, signers: [key("b")] })), "latched");
  assert.equal(power(rule({ latched: true }), rule({ signers: [key("b")] })), "one", "a second rule without it is a way out");
  assert.equal(power(rule({ latched: true }), rule({ scope: { contract: DOLLAR }, signers: [key("b")] })), "tokens");
  assert.equal(power(rule({ latched: true }), rule({ scope: { contract: ME }, signers: [key("b")] })), "one");
  assert.notEqual(power(rule({ latched: true }), rule({ scope: { contract: DOLLAR }, limit: { units: 5n, ledgers: 9 } })), "latched", "the other rule adds to what can leave");
  assert.notEqual(power(rule({ latched: true, scope: { contract: DOLLAR } }), rule({ needed: null })), "latched");
});

test("every rule that can send gets the latch, the main one last", () => {
  const plan = (...rules: AccountRule[]) => attachPlan(rules, ME);
  const dollars = { scope: { contract: DOLLAR }, limit: { units: 5n, ledgers: 9 }, policies: 1 };
  assert.deepEqual(plan(rule({})), { main: 0, rules: [0], wayOut: false });
  assert.deepEqual(plan(rule({}), rule({ id: 2, ...dollars }), rule({ id: 3, ...dollars })), { main: 0, rules: [2, 3, 0], wayOut: false });
  assert.deepEqual(plan(rule({ id: 1, scope: "other" }), rule({ id: 4 })), { main: 4, rules: [4], wayOut: false }, "a rule that cannot move money does not matter");
  assert.deepEqual(plan(rule({ id: 1, ...dollars }), rule({ id: 6, scope: { contract: ME } })), { main: 6, rules: [1, 6], wayOut: false });
  assert.equal(plan(rule({ signers: [key("a"), key("b")], needed: 2 })), null, "two have to sign: not one key's decision");
  assert.equal(plan(rule({ needed: null })), null, "an unknown policy may say no to anything");
});

test("beside another policy a rescue gets a rule of its own, once", () => {
  const alone = rule({ id: 1, scope: { contract: ME }, signers: [], needed: null, latched: true });
  assert.deepEqual(attachPlan([rule({ policies: 1 })], ME), { main: 0, rules: [0], wayOut: true });
  assert.deepEqual(attachPlan([rule({ policies: 1 }), alone], ME), { main: 0, rules: [0], wayOut: false }, "stopped halfway: it goes on");
  assert.deepEqual(attachPlan([rule({ policies: 1, latched: true }), alone], ME), { main: 0, rules: [], wayOut: false }, "nothing left to do");
  assert.equal(wayOut([rule({ policies: 1, latched: true }), alone]), 1);
  assert.equal(wayOut([rule({ latched: true })]), 0);
  assert.equal(wayOut([rule({ policies: 1, latched: true })]), null);
  assert.equal(power(rule({ policies: 1, latched: true }), alone), "latched", "a rule without keys is no way around it");
});

/** A wallet whose rule carries a threshold policy, as 41 of those we copied from mainnet do. */
test("the owner signs twice there, and nobody signs the rescue", async () => {
  const [LATCH, POLICY] = [contract(7), contract(70)];
  const wallet: SmartWallet = { address: ME, library: 8, verifiers: { p256: contract(8), webauthn: contract(9) } };
  const external = sc.vec([sc.symbol("External"), sc.address(contract(8)), sc.bytes(new Uint8Array(65).fill(4))]);
  const ruleOf = (type: ScVal[], signers: ScVal[], policies: string[]) => sc.struct({ context_type: sc.vec(type), signers: sc.vec(signers), policies: sc.vec(policies.map(sc.address)), valid_until: sc.void() });
  const list: ScVal[] = [ruleOf([sc.symbol("Default")], [external], [POLICY])];
  const answers = (): Array<[string, string, ScVal[], ScVal]> => [
    [ME, "get_context_rules_count", [], sc.u32(list.length)], [POLICY, "get_threshold", [sc.u32(0), sc.address(ME)], sc.u32(1)],
    ...(executes ? [[ME, "execute", [sc.address(ME), sc.symbol("get_context_rules_count"), sc.vec([])], sc.u32(1)] as [string, string, ScVal[], ScVal]] : []),
    ...list.map((r, i): [string, string, ScVal[], ScVal] => [ME, "get_context_rule", [sc.u32(i)], r]),
  ];
  const signed: Array<{ fn: string; rule: number; keys: number }> = [];
  let refuse = "";
  let executes = false;
  const chain = {
    deps: { net: TESTNET, rpc: {
      async simulate(envelope: Uint8Array) {
        const hit = answers().find(([to, fn, args]) => toHex(envelope).includes(toHex(hostInvoke({ contract: to, fn, args }))));
        return hit ? { latestLedger: 9, results: [{ xdr: toBase64(encodeScVal(hit[3])) }] } : { latestLedger: 9, error: "HostError: Error(WasmVm, MissingValue)" };
      },
    } },
    async call(input: SignedCall): Promise<Outcome> {
      if (input.call.fn === refuse) return { status: "refused" } as Outcome;
      signed.push({ fn: input.call.fn, rule: input.ruleId, keys: input.signers.length });
      if (input.call.fn === "add_context_rule") list.push(ruleOf([sc.symbol("CallContract"), sc.address(ME)], [], [LATCH]));
      if (input.call.fn === "add_policy") list[0] = ruleOf([sc.symbol("Default")], [external], [POLICY, LATCH]);
      return { status: "accepted" } as Outcome;
    },
  } as unknown as TestnetChain;
  const settings: LatchSettings = { token: DOLLAR, daily: 5n, delayLedgers: 9, codes: [new Uint8Array(65).fill(4)], helpers: [contract(2), contract(3)] };
  const on = latchOn(chain, LATCH, wallet);
  const owner = softwareSigner(new Uint8Array(32).fill(9));

  assert.equal((await on.attach(owner, settings)).status, "problem");
  assert.deepEqual(signed, [], "a wallet that could never announce anything is left alone");
  executes = true;
  refuse = "add_policy";
  assert.equal((await on.attach(owner, settings)).status, "refused");
  refuse = "";
  assert.equal((await on.attach(owner, settings)).status, "accepted");
  assert.deepEqual(signed, [{ fn: "add_context_rule", rule: 0, keys: 1 }, { fn: "add_policy", rule: 0, keys: 1 }], "the second time it goes on where it stopped");
  assert.equal((await on.attach(owner, settings)).status, "problem", "it is on already");
  await on.finish(on.calls.addSigner(0, owner));
  assert.deepEqual(signed.at(-1), { fn: "add_signer", rule: 1, keys: 0 });

  const [first] = attachCalls(wallet, { main: 0, rules: [0], wayOut: true }, LATCH, settings);
  const [type, , until, signers, policies] = first!.args.map(toNative);
  assert.deepEqual([type, until, signers, Object.keys(policies as object)], [["CallContract", ME], null, [], [LATCH]]);
});

test("the state is read as the contract writes it", () => {
  const variant = (name: string, ...rest: ScVal[]) => sc.vec([sc.symbol(name), ...rest]);
  const call = sc.struct({ contract: sc.address(DOLLAR), function: sc.symbol("transfer"), args: sc.vec([sc.i128(5n)]) });
  const code = latchCodeSigner(new Uint8Array(16).fill(7)).publicKey;
  const state = (freeze: ScVal, rescue: ScVal[]) => decodeLatch(toNative(sc.struct({
    settings: sc.struct({ token: sc.address(DOLLAR), daily: sc.i128(150_000_000n), delay: sc.u32(17_280), codes: sc.vec([sc.bytes(code)]), helpers: sc.vec([sc.address(contract(2)), sc.address(contract(3))]) }),
    rules: sc.vec([sc.u32(0)]), freeze, stamp: sc.bytes(new Uint8Array(32).fill(4)), spends: sc.vec([]), next_id: sc.u32(3), votes: { t: "map", v: [] },
    waiting: sc.vec([sc.struct({ id: sc.u32(2), call, ready_at: sc.u32(100), expires_at: sc.u32(200) })]), rescue: sc.vec(rescue), rescue_at: sc.u32(77),
  })))!;
  const open = state(variant("No"), []);
  assert.equal(open.frozenBy, null);
  assert.equal(open.rescue, null);
  assert.equal(open.settings.daily, 150_000_000n);
  assert.deepEqual(open.settings.codes, [code]);
  assert.deepEqual(open.waiting, [{ id: 2, readyAtLedger: 100, expiresAtLedger: 200, contract: DOLLAR, fn: "transfer" }]);
  assert.equal(state(variant("ByCode", sc.u32(1)), []).frozenBy, 1, "the alarm PIN");
  assert.deepEqual(state(variant("ByHelpers"), [call]).rescue, { left: 1, readyAtLedger: 77 });
  assert.equal(decodeLatch(null), null);
});

test("each release of a wallet gets the signature it asks for", async () => {
  const owner = softwareSigner(new Uint8Array(32).fill(9));
  const call = { contract: DOLLAR, fn: "transfer", args: [sc.address(ME)] };
  const signed = async (library: AccountLibrary) => {
    const wallet: SmartWallet = { address: ME, library, verifiers: { p256: contract(8), webauthn: contract(9) } };
    const entry = await signForWallet(TESTNET.passphrase, wallet, [owner], 0, call, 5n, 1_000);
    const payload = signaturePayload(TESTNET.passphrase, { ...entry.credentials!, signature: sc.void() }, encodeInvocation(call));
    const signature = entry.credentials!.signature as { t: string; v: unknown };
    const signers = (library === 5 ? (signature.v as ScVal[])[0] : (signature.v as Array<[ScVal, ScVal]>)[1]![1]) as { v: Array<[ScVal, { v: Uint8Array }]> };
    return { payload, bytes: signers.v[0]![1].v, shape: signature.t };
  };
  const [old, middle, now] = [await signed(5), await signed(7), await signed(8)];
  assert.deepEqual([old.shape, middle.shape, now.shape], ["vec", "map", "map"]);
  assert.ok(p256Verify(owner.publicKey, old.payload, old.bytes));
  assert.ok(p256Verify(owner.publicKey, sha256(concat(middle.payload, encodeScVal(sc.vec([sc.u32(0)])))), middle.bytes));
  assert.ok(p256Verify(owner.publicKey, authDigest(ME, now.payload, [0]), now.bytes));
});

test("a call that finishes a rescue carries an authorization that nobody signed", async () => {
  const wallet: SmartWallet = { address: ME, library: 8, verifiers: { p256: contract(8), webauthn: contract(9) } };
  const input = walletCall(TESTNET.passphrase, wallet, { contract: ME, fn: "add_signer", args: [] }, []);
  const [entry] = await input.authorize!(input.call, 1n, 10);
  assert.equal(entry!.credentials!.address, ME);
  assert.deepEqual(toNative(entry!.credentials!.signature), { context_rule_ids: [0], signers: {} });
});

test("old wallets name a policy and a signer, newer ones count them", () => {
  const wallet = (library: AccountLibrary): SmartWallet => ({ address: ME, library, verifiers: { p256: contract(8), webauthn: contract(9) } });
  const kinds = (library: AccountLibrary) => [walletCalls(wallet(library)).removePolicy(0, contract(7)), walletCalls(wallet(library)).removeSigner(0, softwareSigner(new Uint8Array(32).fill(3)))].map((c) => c.args[1]!.t);
  assert.deepEqual(kinds(5), ["address", "vec"]);
  assert.deepEqual(kinds(8), ["u32", "u32"]);
  assert.ok(Object.values(WALLET_PROGRAMS).length === 5);
});

test("the same paper seed is a different key for a latch and for a vault", () => {
  const seed = new Uint8Array(16).fill(1);
  assert.notDeepEqual(latchCodeSigner(seed).publicKey, panicSigner(seed).publicKey);
});
