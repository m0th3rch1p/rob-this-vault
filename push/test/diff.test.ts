import assert from "node:assert/strict";
import { test } from "node:test";
import { alertsBetween, changed, type VaultState } from "../src/diff";

const base: VaultState = { ledger: 100, owner: "a", freeze: "none", alarmKey: null, epoch: "01", forced: false, transfers: [], changes: [], recovery: null, balanceCents: 10_000 };
const at = (patch: Partial<VaultState>): VaultState => ({ ...base, ledger: 200, ...patch });
const theft = { id: 4, cents: 8500, executableAt: 150 };
const between = (a: Partial<VaultState>, b: Partial<VaultState>) =>
  alertsBetween({ ...base, ...a }, at(b)).map((x) => (x.amount === null ? x.kind : `${x.kind} ${x.amount}`));

test("every piece of news, once", () => {
  assert.deepEqual(between({}, { transfers: [theft] }), ["transfer-queued 8500"]);
  assert.deepEqual(between({}, { changes: [2] }), ["change-queued"]);
  assert.deepEqual(between({}, { recovery: 500, freeze: "recovery" }), ["recovery-started"]);
  assert.deepEqual(between({ freeze: "panic" }, { freeze: "panic", recovery: 500 }), ["recovery-started"]);
  assert.deepEqual(between({}, { freeze: "panic" }), ["frozen"]);
  assert.deepEqual(between({ freeze: "recovery", recovery: 500 }, { freeze: "panic", recovery: 500 }), ["frozen"]);
  assert.deepEqual(between({ freeze: "panic" }, {}), ["unfrozen"]);
  assert.deepEqual(between({ freeze: "recovery", recovery: 500 }, {}), ["unfrozen"]);
  assert.deepEqual(between({ freeze: "panic", recovery: 500 }, { owner: "b" }), ["recovered"]);
  assert.deepEqual(between({ transfers: [theft] }, { balanceCents: 1500 }), ["collected 8500"]);
});

test("an alarm PIN is said instead of the plain freeze, once", () => {
  const forced = { freeze: "panic" as const, forced: true };
  assert.deepEqual(between({}, forced), ["forced"]);
  assert.deepEqual(between({ freeze: "panic" }, forced), ["forced"], "known a little later, or used after the card");
  assert.deepEqual(between(forced, forced), []);
  assert.deepEqual(between(forced, {}), ["unfrozen"]);
  assert.deepEqual(between({ transfers: [theft] }, { ...forced, balanceCents: 10_000 }), ["forced"]);
});

test("nothing is said about what did not change", () => {
  const busy = { freeze: "panic" as const, transfers: [theft], changes: [1], recovery: 500 };
  assert.deepEqual(between(busy, busy), []);
  assert.equal(changed({ ...base, ...busy }, at(busy)), false);
  assert.equal(changed(base, at({ epoch: "02" })), true, "frozen and opened again between two looks");
});

test("a second item alerts although the first is still there", () => {
  assert.deepEqual(between({ transfers: [theft] }, { transfers: [theft, { ...theft, id: 5 }] }), ["transfer-queued 8500"]);
});

test("money only counts as collected when it left", () => {
  const before = { transfers: [theft] };
  assert.deepEqual(between(before, {}), [], "cancelled: the balance did not move");
  assert.deepEqual(between(before, { balanceCents: 9000 }), [], "a coffee is not the queued $85");
  assert.deepEqual(between(before, { freeze: "panic", balanceCents: 1500 }), ["frozen"], "a freeze wipes, it does not pay");
  assert.deepEqual(between({ transfers: [{ ...theft, executableAt: 900 }] }, { balanceCents: 1500 }), [], "not due yet");
  assert.deepEqual(between({ transfers: [theft, { ...theft, id: 5 }] }, { balanceCents: 1500 }), ["collected 8500"], "one paid, one cancelled");
  assert.deepEqual(between({ ...before, balanceCents: null }, { balanceCents: null }), ["collected 8500"], "no balance to judge by: rather say it");
  assert.deepEqual(between({ transfers: [{ ...theft, cents: null }] }, { balanceCents: 1500 }), [], "another token");
});
