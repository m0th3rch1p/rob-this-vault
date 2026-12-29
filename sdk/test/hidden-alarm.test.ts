// The number that every payment carries: random, or an alarm that only one key can see.
import assert from "node:assert/strict";
import { test } from "node:test";
import { concat, encodeStrKey, toBase64, toHex } from "../src/bytes";
import { alarmNumbers, alarmSight, carriesAlarm, freezeAt, hiddenNonce, hideAlarm, signedBy, signedSince, type ToSign } from "../src/hidden-alarm";
import { TESTNET } from "../src/network";
import { Rpc } from "../src/rpc";
import { feeBumpEnvelope, feeKeyFromSeed, hostInvoke, unsignedEnvelope } from "../src/tx";
import { XdrWriter, decodeAuthEntry, encodeAuthEntry, encodeInvocation, sc, writeScVal, type AuthEntry, type InvokeContract, type ScVal } from "../src/xdr";

const NETWORK = TESTNET.passphrase;
const address = (n: number) => encodeStrKey("contract", new Uint8Array(32).fill(n));
const [VAULT, TOKEN, ROBBER] = [5, 6, 7].map(address) as [string, string, string];
const pay = (amount: bigint, vault = VAULT): InvokeContract => ({ contract: vault, fn: "queue_transfer", args: [sc.address(TOKEN), sc.address(ROBBER), sc.i128(amount)] });
const toSign = (patch: Partial<ToSign> = {}): ToSign => ({ address: VAULT, expirationLedger: 6_500_100, invocation: encodeInvocation(pay(850_000_000n)), ...patch });
const entry = (nonce: bigint, signed = toSign(), version: 1 | 2 = 1): AuthEntry =>
  ({ credentials: { version, address: signed.address, nonce, signatureExpirationLedger: signed.expirationLedger, signature: sc.void() }, invocation: signed.invocation });
const SEED = Uint8Array.from({ length: 32 }, (_, i) => i);
const SIGHT = alarmSight(SEED);

test("fixed numbers, for anybody who builds the same (docs/HIDDEN-ALARM.md)", () => {
  assert.equal(toHex(SIGHT), "0b3e6812ea62d33f0c5ae40f2b3402a70ab1a5e47191cbab9372fa40fb6ede20");
  assert.deepEqual([0, 1, 2, 3].map((spare) => hiddenNonce(SIGHT, NETWORK, toSign(), spare).toString()), ["-3692499806942845997", "9074213302933948762", "-8680910822747492615", "-2624631146253813314"]);
});

test("the alarm is seen with its key, and only in the payment it was made for", () => {
  for (const spare of [0, 1, 2, 3]) assert.ok(carriesAlarm(SIGHT, NETWORK, entry(hiddenNonce(SIGHT, NETWORK, toSign(), spare))));
  const nonce = hiddenNonce(SIGHT, NETWORK, toSign());
  assert.ok(carriesAlarm(SIGHT, NETWORK, entry(nonce, toSign(), 2)), "both kinds of authorization");
  const others: Array<[string, boolean]> = [
    ["another key", carriesAlarm(alarmSight(new Uint8Array(32).fill(1)), NETWORK, entry(nonce))],
    ["the seed itself", carriesAlarm(SEED, NETWORK, entry(nonce))],
    ["another network", carriesAlarm(SIGHT, "Public Global Stellar Network ; September 2015", entry(nonce))],
    ["another vault", carriesAlarm(SIGHT, NETWORK, entry(nonce, toSign({ address: address(8) })))],
    ["another amount", carriesAlarm(SIGHT, NETWORK, entry(nonce, toSign({ invocation: encodeInvocation(pay(850_000_001n)) })))],
    ["another ledger", carriesAlarm(SIGHT, NETWORK, entry(nonce, toSign({ expirationLedger: 6_500_101 })))],
    ["the next number", carriesAlarm(SIGHT, NETWORK, entry(nonce + 1n))],
    ["no signature of its own", carriesAlarm(SIGHT, NETWORK, { credentials: null, invocation: toSign().invocation })],
  ];
  for (const [what, seen] of others) assert.equal(seen, false, what);
});

test("an entry that another library made can carry an alarm: only its number and its last ledger change", () => {
  for (const version of [1, 2] as const) {
    const made = entry(1234n, toSign({ expirationLedger: 0 }), version);
    const hidden = decodeAuthEntry(hideAlarm(encodeAuthEntry(made), SIGHT, NETWORK, 6_500_100));
    assert.deepEqual(hidden, { ...made, credentials: { ...made.credentials!, nonce: hiddenNonce(SIGHT, NETWORK, toSign()), signatureExpirationLedger: 6_500_100 } });
    const again = decodeAuthEntry(hideAlarm(encodeAuthEntry(made), SIGHT, NETWORK, 6_500_100, 1));
    assert.notEqual(again.credentials!.nonce, hidden.credentials!.nonce);
    for (const one of [hidden, again]) assert.ok(carriesAlarm(SIGHT, NETWORK, one));
  }
  assert.throws(() => hideAlarm(encodeAuthEntry({ credentials: null, invocation: toSign().invocation }), SIGHT, NETWORK, 6_500_100), /no number to use/);
});

test("without the key the numbers look random: every bit is set about half the time, and none repeats", () => {
  const N = 4_000;
  const set = new Array<number>(64).fill(0);
  const seen = new Set<bigint>();
  for (let i = 0; i < N; i++) {
    // The same payment in one ledger after another: as alike as payments can be.
    const nonce = hiddenNonce(SIGHT, NETWORK, toSign({ expirationLedger: 6_500_000 + i }));
    seen.add(nonce);
    for (let bit = 0; bit < 64; bit++) set[bit]! += Number((BigInt.asUintN(64, nonce) >> BigInt(bit)) & 1n);
  }
  assert.equal(seen.size, N);
  // Five standard deviations of a fair coin.
  for (const [bit, count] of set.entries()) assert.ok(Math.abs(count - N / 2) < 5 * Math.sqrt(N) / 2, `bit ${bit}: ${count}`);
});

test("one phone never uses a number twice, and stops rather than send an alarm nobody would see", () => {
  const next = alarmNumbers(SIGHT, NETWORK, new Set());
  const four = [next(toSign()), next(toSign()), next(toSign()), next(toSign())];
  assert.equal(new Set(four).size, 4);
  for (const nonce of four) assert.ok(carriesAlarm(SIGHT, NETWORK, entry(nonce)));
  assert.throws(() => next(toSign()));
  assert.ok(carriesAlarm(SIGHT, NETWORK, entry(next(toSign({ expirationLedger: 6_500_101 })), toSign({ expirationLedger: 6_500_101 }))));
});

test("what an address signed is found in a plain transaction and in a fee bump, and nothing else is", async () => {
  const key = await feeKeyFromSeed(new Uint8Array(32).fill(2));
  const mine = entry(11n);
  const other = entry(12n, toSign({ address: address(8), invocation: encodeInvocation(pay(1n, address(8))) }));
  const tx = { source: key.address, sequence: 7n, fee: 100, validUntil: 0, operation: { type: "invoke" as const, host: hostInvoke(pay(850_000_000n)), auth: [other, mine].map(encodeAuthEntry) } };
  for (const envelope of [unsignedEnvelope(tx), (await feeBumpEnvelope(NETWORK, tx, 1_000n, key)).envelope]) {
    const found = signedBy(envelope, VAULT);
    assert.deepEqual(found.map((e) => e.credentials!.nonce), [11n]);
    assert.equal(toHex(found[0]!.invocation), toHex(mine.invocation));
  }
  assert.deepEqual(signedBy(unsignedEnvelope({ ...tx, operation: { ...tx.operation, auth: [] } }), VAULT), [], "named in the call, but signed nothing");
  assert.deepEqual(signedBy(new Uint8Array(0), VAULT), []);
});

const NOW = 6_500_000;
const xdr = (v: ScVal) => toBase64(writeScVal(new XdrWriter(), v).bytes());
type Step = { ago: number; is: string; nonce?: bigint; tx?: string; missing?: boolean };

/** Looks through 10,000 ledgers at most, says nothing about the rest, and answers oldest first, like the public one. */
function server(history: Step[], latest = NOW) {
  const asked: string[] = [];
  const steps = history.map((s, i) => ({ ...s, ledger: NOW - s.ago, tx: s.tx ?? `tx-${i}` })).sort((a, b) => a.ledger - b.ledger);
  const rpc = new Rpc("https://rpc.example", async (_url, init) => {
    const { method, params } = JSON.parse(init!.body!) as { method: string; params: { startLedger: number; endLedger?: number; hash: string } };
    asked.push(method);
    const reply = (result: object) => ({ ok: true, status: 200, json: async () => ({ result: { latestLedger: latest, ...result } }) });
    if (method === "getTransaction") {
      const step = steps.find((s) => s.tx === params.hash)!;
      return reply(step.missing ? { status: "NOT_FOUND" } : { status: "SUCCESS", envelopeXdr: toBase64(concat(new Uint8Array(32), encodeAuthEntry(entry(step.nonce ?? 1n)), new Uint8Array(8))) });
    }
    assert.ok(params.startLedger <= latest, "the server refuses to start in the future");
    const end = Math.min(params.endLedger ?? latest + 1, params.startLedger + 10_000);
    return reply({ events: steps.filter((s) => s.ledger >= params.startLedger && s.ledger < end).map((s) => ({
      ledger: s.ledger, topic: [xdr(sc.symbol(s.is === "opened" || s.is === "frozen" ? "frozen_changed" : s.is))], value: xdr(sc.struct({ frozen: sc.bool(s.is !== "opened") })), txHash: s.tx, id: s.tx, ledgerClosedAt: "",
    })) });
  });
  return { look: (from: number, limit?: number) => signedSince(rpc, VAULT, from, NOW, limit), asked };
}
const nonces = (found: Awaited<ReturnType<typeof signedSince>>) => found.payments.map((p) => p.entry.credentials!.nonce);

test("every payment since a ledger is found once, over more than one question", async () => {
  const s = server([
    { ago: 16_000, is: "transfer_queued", nonce: 1n }, { ago: 9_000, is: "owner_spend", nonce: 2n, tx: "same" }, { ago: 9_000, is: "owner_spend", nonce: 2n, tx: "same" },
    { ago: 40, is: "change_queued", nonce: 3n }, { ago: 30, is: "queue_wiped" }, { ago: 20, is: "session_spend" },
  ]);
  const found = await s.look(NOW - 17_000);
  assert.deepEqual([nonces(found), found.opened, found.lookedTo], [[1n, 2n, 3n], false, NOW]);
  assert.equal(s.asked.filter((m) => m === "getTransaction").length, 3);
  assert.deepEqual(nonces(await s.look(NOW - 40)), [3n]);
});

test("payments from before the vault was opened again are over", async () => {
  const found = await server([{ ago: 90, is: "transfer_queued", nonce: 1n }, { ago: 60, is: "frozen" }, { ago: 50, is: "opened" }, { ago: 9, is: "owner_spend", nonce: 2n }]).look(NOW - 100);
  assert.deepEqual([nonces(found), found.opened], [[2n], true]);
});

test("a server that is behind, or too many payments at once, only mean that the next look starts earlier", async () => {
  const behind = await server([{ ago: 90, is: "owner_spend", nonce: 1n }, { ago: 50, is: "owner_spend", nonce: 2n, missing: true }, { ago: 9, is: "owner_spend", nonce: 3n }]).look(NOW - 100);
  assert.deepEqual([nonces(behind), behind.lookedTo], [[1n], NOW - 51]);
  const slow = await server([{ ago: 90, is: "owner_spend", nonce: 1n }], NOW - 60).look(NOW - 100);
  assert.equal(slow.lookedTo, NOW - 60);
  const many = server(Array.from({ length: 5 }, (_, i) => ({ ago: 90 - i, is: "owner_spend", nonce: BigInt(i) })));
  const first = await many.look(NOW - 100, 3);
  assert.deepEqual([nonces(first), first.lookedTo], [[0n, 1n, 2n], NOW - 88]);
  assert.deepEqual(nonces(await many.look(first.lookedTo + 1, 3)), [3n, 4n]);
  const crowded = await server(Array.from({ length: 6 }, (_, i) => ({ ago: i < 5 ? 90 : 80, is: "owner_spend", nonce: BigInt(i) }))).look(NOW - 100, 3);
  assert.deepEqual([nonces(crowded), crowded.lookedTo], [[0n, 1n, 2n, 3n, 4n], NOW - 81], "never stuck in one busy ledger");
});

test("the freeze comes before anything can leave, and before the day's limit starts again", () => {
  const cases: Array<[string, number, number[], number]> = [
    ["a real vault: a day's wait, frozen an hour before", 1_000, [1_000 + 17_280], 1_000 + 17_280 - 720],
    ["a demo vault: ten minutes' wait, frozen after seven and a half", 1_000, [1_120], 1_090],
    ["only small payments: before the limit starts again", 1_000, [], 1_000 + 17_280 - 720],
    ["something was already on its way", 1_000, [1_120, 1_020], 1_015],
    ["it could leave already", 1_000, [990], 990],
  ];
  for (const [what, alarm, leaves, want] of cases) assert.equal(freezeAt(alarm, leaves), want, what);
});
