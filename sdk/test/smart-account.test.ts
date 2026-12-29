// Other people's smart accounts: whoever can empty one alone must be found, and what cannot be read is never called safe.
import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeStrKey, toBase64, toHex } from "../src/bytes";
import { TESTNET } from "../src/network";
import type { Rpc } from "../src/rpc";
import { accountPower, readAccountRules, type AccountRule } from "../src/smart-account";
import { hostInvoke } from "../src/tx";
import { encodeScVal, sc, type ScVal } from "../src/xdr";

const contract = (n: number) => encodeStrKey("contract", new Uint8Array(32).fill(n));
const ME = contract(1);
const DOLLAR = TESTNET.dollar.contract;
const SHOP = contract(9);
const key = (id: string) => ({ id, address: null });
const rule = (more: Partial<AccountRule>): AccountRule => ({ scope: "anything", signers: [key("a")], needed: 1, limit: null, latched: false, ...more });
const power = (...rules: AccountRule[]) => accountPower(rules, ME, [DOLLAR]);

test("one signer with full control is found, whatever else is there", () => {
  const one = { kind: "one", address: null };
  assert.deepEqual(power(rule({})), one);
  assert.deepEqual(power(rule({ signers: [key("a"), key("b")], needed: 2 }), rule({ signers: [key("c")] })), one);
  assert.deepEqual(power(rule({ needed: null }), rule({})), one, "an unknown rule does not hide an open one");
  assert.deepEqual(power(rule({ signers: [key("a"), key("b")], needed: 2 }), rule({ scope: { contract: ME } })), one, "who can change the rules can do anything");
  assert.deepEqual(power(rule({ signers: [{ id: "g", address: "G1" }] })), { kind: "one", address: "G1" });
  assert.deepEqual(power(rule({ signers: [{ id: "g", address: "G1" }] }), rule({})), one, "a bare key is the shorter way");
});

test("one signer over a token takes that token; a limit or another contract does not count", () => {
  const two = rule({ signers: [key("a"), key("b")], needed: 2 });
  assert.deepEqual(power(two, rule({ scope: { contract: DOLLAR } })), { kind: "tokens", tokens: [DOLLAR] });
  const several = { kind: "several", needed: 2, keys: 2 };
  assert.deepEqual(power(two, rule({ scope: { contract: DOLLAR }, limit: { units: 5n, ledgers: 10 } })), several);
  assert.deepEqual(power(two, rule({ scope: { contract: SHOP } })), several);
  assert.deepEqual(power(two, rule({ scope: "other" })), several);
});

test("a rule that cannot be read is never a protection", () => {
  assert.deepEqual(power(rule({ needed: null })), { kind: "unknown" });
  assert.deepEqual(power(), { kind: "unknown" });
  const two = rule({ signers: [key("a"), key("b")], needed: 2 });
  assert.deepEqual(power(two, rule({ needed: null })), { kind: "unknown" });
  assert.deepEqual(power(two, rule({ scope: { contract: DOLLAR }, needed: null })), { kind: "unknown" });
});

// ---- reading, against a server that answers simulated calls ---------------------------

const vec = (...v: ScVal[]) => sc.vec(v);
const external = (n: number) => vec(sc.symbol("External"), sc.address(contract(50)), sc.bytes(new Uint8Array(65).fill(n)));
const context = (type: ScVal, signers: ScVal[], policies: string[], until: number | null = null) => sc.struct({
  id: sc.u32(0), name: { t: "string", v: "rule" } as ScVal, context_type: type, signers: vec(...signers), policies: vec(...policies.map(sc.address)), valid_until: until === null ? sc.void() : sc.u32(until),
});
const ANY = vec(sc.symbol("Default"));

function server(answers: Array<[string, string, ScVal[], ScVal | "refused"]>): Rpc {
  return {
    async simulate(envelope: Uint8Array) {
      const asked = toHex(envelope);
      const hit = answers.find(([to, fn, args]) => asked.includes(toHex(hostInvoke({ contract: to, fn, args }))));
      if (!hit) return { latestLedger: 1000, error: "HostError: Error(WasmVm, MissingValue)" };
      return hit[3] === "refused" ? { latestLedger: 1000, error: "HostError: Error(Contract, #3000)" } : { latestLedger: 1000, results: [{ xdr: toBase64(encodeScVal(hit[3])) }] };
    },
  } as unknown as Rpc;
}
const rules = (list: Array<ScVal | "refused">, more: Parameters<typeof server>[0] = []) => readAccountRules(server([
  [ME, "get_context_rules_count", [], sc.u32(list.filter((x) => x !== "refused").length)],
  ...list.map((value, i): [string, string, ScVal[], ScVal | "refused"] => [ME, "get_context_rule", [sc.u32(i)], value]), ...more,
]), ME);

test("rules are read past the gaps, and those that ended are left out", async () => {
  const read = await rules(["refused", context(ANY, [external(1), external(2)], []), "refused", context(ANY, [external(3)], [], 999), context(vec(sc.symbol("CallContract"), sc.address(DOLLAR)), [external(4)], [], 1000)]);
  assert.deepEqual(read!.map((r) => [r.scope, r.signers.length, r.needed]), [["anything", 2, 2], [{ contract: DOLLAR }, 1, 1]]);
  assert.equal(await readAccountRules(server([]), ME), null, "not such an account");
});

test("what the standard policies ask for", async () => {
  const [POLICY, LIMIT] = [contract(70), contract(71)];
  const at = [sc.u32(0), sc.address(ME)];
  const two = [external(1), external(2)];
  const threshold = (n: number): Parameters<typeof server>[0] => [[POLICY, "get_threshold", at, sc.u32(n)]];
  const needed = async (policies: string[], more: Parameters<typeof server>[0], signers = two) => (await rules([context(ANY, signers, policies)], more))![0]!;
  assert.equal((await needed([POLICY], threshold(1))).needed, 1, "a multisig that asks for one key protects nothing");
  assert.equal((await needed([POLICY], threshold(2))).needed, 2);
  assert.equal((await needed([POLICY], [...threshold(2), [POLICY, "get_signer_weights", at, "refused"]])).needed, null, "weights: two may mean one");
  assert.equal((await needed([POLICY], [])).needed, null, "some other policy");
  assert.equal((await needed([POLICY], threshold(1), [])).needed, null, "nobody signs: the policy decides");
  const spending = sc.struct({ spending_limit: sc.i128(500_000_000n), period_ledgers: sc.u32(17_280), spending_history: vec(), cached_total_spent: sc.i128(0n) });
  assert.deepEqual(await needed([LIMIT, POLICY], [[LIMIT, "get_spending_limit_data", at, spending], ...threshold(2)]).then(({ needed: n, limit }) => ({ n, limit })), { n: 2, limit: { units: 500_000_000n, ledgers: 17_280 } });
});
