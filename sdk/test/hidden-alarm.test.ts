// The number that every payment carries: random, or an alarm and a place that only one key can see.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { networkId } from "../src/auth";
import { concat, decodeStrKey, encodeStrKey, fromBase64, toBase64, toHex } from "../src/bytes";
import { freezeAt } from "../src/freeze-at";
import { alarmNonce, alarmNumber, alarmNumbers, alarmSight, carriesAlarm, freezeNumber, fromAccount, hideAlarm, placeIn, type ToSign } from "../src/hidden-alarm";
import { signedBy, signedSince } from "../src/signed";
import { TESTNET } from "../src/network";
import { packPlace, unpackPlace, type Place } from "../src/place";
import { Rpc } from "../src/rpc";
import { feeBumpEnvelope, feeKeyFromSeed, hostInvoke, unsignedEnvelope } from "../src/tx";
import { XdrWriter, decodeAuthEntry, encodeAuthEntry, encodeInvocation, sc, writeAddress, writeScVal, type AuthEntry, type InvokeContract, type ScVal } from "../src/xdr";

const NETWORK = TESTNET.passphrase;
const address = (n: number) => encodeStrKey("contract", new Uint8Array(32).fill(n));
const [VAULT, TOKEN, ROBBER] = [5, 6, 7].map(address) as [string, string, string];
const pay = (amount: bigint, vault = VAULT): InvokeContract => ({ contract: vault, fn: "queue_transfer", args: [sc.address(TOKEN), sc.address(ROBBER), sc.i128(amount)] });
const toSign = (patch: Partial<ToSign> = {}): ToSign => ({ address: VAULT, expirationLedger: 6_500_100, invocation: encodeInvocation(pay(850_000_000n)), ...patch });
const entry = (nonce: bigint, signed = toSign(), version: 1 | 2 = 1): AuthEntry =>
  ({ credentials: { version, address: signed.address, nonce, signatureExpirationLedger: signed.expirationLedger, signature: sc.void() }, invocation: signed.invocation });
const KEY = Uint8Array.from({ length: 32 }, (_, i) => i);
/** An ordinary account, without a contract, and the number of one of its transactions. */
const ACCOUNT = encodeStrKey("account", new Uint8Array(32).fill(5));
const SEQUENCE = 28043572347404289n;
const SIGHT = alarmSight(KEY);
/** Uhuru Park, Nairobi. */
const PARK: Place = { lat: -1.2894, lon: 36.8172, within: 20 };
/** As it is read back: the middle of the cell. */
const SEEN = unpackPlace(packPlace(PARK));

test("fixed numbers, for anybody who builds the same (docs/HIDDEN-ALARM.md)", () => {
  assert.equal(toHex(SIGHT), "f6dcbe90f0936a216d8b98d0722fe4a29a752ff9f7626aa284d454867757dd8c");
  assert.deepEqual([[PARK, 0], [PARK, 1], [null, 0]].map(([place, spare]) => alarmNumber(KEY, NETWORK, toSign(), place as Place | null, spare as number).toString()), ["4394311937941071391", "-5665472985839682101", "-2771607116293032083"]);
  assert.deepEqual([PARK, null].map((place) => BigInt.asUintN(64, alarmNumber(KEY, NETWORK, fromAccount(ACCOUNT, SEQUENCE), place)).toString()), ["4852185434951488621", "11171896436814988575"]);
});

const DOC = readFileSync(new URL("../../docs/HIDDEN-ALARM.md", import.meta.url), "utf8");
const python = spawnSync("python3", ["--version"]).status === 0;
test("the Python in the document gives the same numbers, for any payment and any place", { skip: !python && "no python3 here" }, () => {
  const some = Array.from({ length: 300 }, (_, i) => {
    const key = crypto.getRandomValues(new Uint8Array(32));
    const place = i % 10 ? { lat: Math.random() * 180 - 90, lon: Math.random() * 360 - 180, within: Math.random() * (i % 3 ? 300 : 12_000) } : null;
    return { key, place, spare: i % 4, signed: i % 3 ? toSign({ expirationLedger: 6_500_000 + i }) : fromAccount(ACCOUNT, SEQUENCE + BigInt(i)) };
  });
  // What the document calls the payment: network, address, expiry and call.
  const payment = (signed: ToSign) => toHex(concat(networkId(NETWORK), writeAddress(new XdrWriter(), signed.address).u32(signed.expirationLedger).raw(signed.invocation).bytes()));
  const code = `${DOC.match(/```python\n([\s\S]*?)```/)![1]}
import json, sys
for key, payment, place, spare in json.load(sys.stdin): print(number(bytes.fromhex(key), bytes.fromhex(payment), place, spare))`;
  const { stdout, stderr } = spawnSync("python3", ["-I", "-c", code], {
    encoding: "utf8", input: JSON.stringify(some.map(({ key, place, spare, signed }) => [toHex(key), payment(signed), place ? [place.lat, place.lon, place.within] : [0, 0, null], spare])),
  });
  assert.deepEqual(stdout.trim().split("\n"), some.map(({ key, place, spare, signed }) => String(alarmNumber(key, NETWORK, signed, place, spare))), stderr);
});

test("the example in the document is this one", () => {
  assert.ok(DOC.includes(toHex(toSign().invocation)) && DOC.includes(VAULT) && DOC.includes(toHex(SIGHT)));
  const row = (name: string) => DOC.match(new RegExp(`^\\| ${name} \\| (-?\\d+) \\|$`, "m"))![1];
  assert.deepEqual(["at the park, spare 0", "at the park, spare 1", "no place, spare 0"].map(row), [[PARK, 0], [PARK, 1], [null, 0]].map(([place, spare]) => String(alarmNumber(KEY, NETWORK, toSign(), place as Place | null, spare as number))));
  assert.ok(DOC.includes(`\`${ACCOUNT}\``) && DOC.includes(String(SEQUENCE)) && DOC.includes(`**${BigInt.asUintN(64, alarmNumber(KEY, NETWORK, fromAccount(ACCOUNT, SEQUENCE), PARK))}**`), "the ordinary account");
});

test("the alarm and the place are read with the alarm key, and only in the payment they were made for", () => {
  for (const spare of [0, 1, 2, 3]) {
    const one = entry(alarmNumber(KEY, NETWORK, toSign(), PARK, spare));
    assert.ok(carriesAlarm(SIGHT, NETWORK, one));
    assert.deepEqual(placeIn(KEY, NETWORK, one), SEEN);
  }
  const nonce = alarmNumber(KEY, NETWORK, toSign(), PARK);
  assert.ok(carriesAlarm(SIGHT, NETWORK, entry(nonce, toSign(), 2)), "both kinds of authorization");
  const others: Array<[string, Uint8Array, string, AuthEntry]> = [
    ["another key", new Uint8Array(32).fill(1), NETWORK, entry(nonce)],
    ["another network", KEY, "Public Global Stellar Network ; September 2015", entry(nonce)],
    ["another vault", KEY, NETWORK, entry(nonce, toSign({ address: address(8) }))],
    ["another amount", KEY, NETWORK, entry(nonce, toSign({ invocation: encodeInvocation(pay(850_000_001n)) }))],
    ["another ledger", KEY, NETWORK, entry(nonce, toSign({ expirationLedger: 6_500_101 }))],
    ["the next number", KEY, NETWORK, entry(nonce + 1n)],
    ["no signature of its own", KEY, NETWORK, { credentials: null, invocation: toSign().invocation }],
  ];
  for (const [what, key, network, one] of others) {
    assert.equal(carriesAlarm(alarmSight(key), network, one), false, what);
    assert.equal(placeIn(key, network, one), null, what);
  }
  assert.equal(carriesAlarm(KEY, NETWORK, entry(nonce)), false, "the alarm key in the place of the sight");
});

test("a phone that does not know where it is still calls for help", () => {
  const one = entry(alarmNumber(KEY, NETWORK, toSign(), null));
  assert.ok(carriesAlarm(SIGHT, NETWORK, one));
  assert.equal(placeIn(KEY, NETWORK, one), null);
});

test("whoever has only the sight sees that it is an alarm, and learns nothing about the place", () => {
  assert.equal(placeIn(SIGHT, NETWORK, entry(alarmNumber(KEY, NETWORK, toSign(), PARK))), null);
  // The part with the place, over many payments from one spot: each bit is set half the time, as if there were no place.
  const N = 4_000;
  const set = new Array<number>(39).fill(0);
  for (let i = 0; i < N; i++) {
    const nonce = BigInt.asUintN(39, alarmNumber(KEY, NETWORK, toSign({ expirationLedger: 6_500_000 + i }), PARK));
    for (let bit = 0; bit < 39; bit++) set[bit]! += Number((nonce >> BigInt(bit)) & 1n);
  }
  for (const [bit, count] of set.entries()) assert.ok(Math.abs(count - N / 2) < 5 * Math.sqrt(N) / 2, `bit ${bit}: ${count}`);
});

test("an entry that another library made can carry an alarm: only its number and its last ledger change", () => {
  for (const version of [1, 2] as const) {
    const made = entry(1234n, toSign({ expirationLedger: 0 }), version);
    const hidden = decodeAuthEntry(hideAlarm(encodeAuthEntry(made), KEY, NETWORK, 6_500_100, PARK, 0));
    assert.deepEqual(hidden, { ...made, credentials: { ...made.credentials!, nonce: alarmNumber(KEY, NETWORK, toSign(), PARK), signatureExpirationLedger: 6_500_100 } });
    const again = decodeAuthEntry(hideAlarm(encodeAuthEntry(made), KEY, NETWORK, 6_500_100, PARK, 1));
    assert.notEqual(again.credentials!.nonce, hidden.credentials!.nonce);
    for (const one of [hidden, again]) assert.deepEqual(placeIn(KEY, NETWORK, one), SEEN);
    assert.ok(carriesAlarm(SIGHT, NETWORK, decodeAuthEntry(hideAlarm(encodeAuthEntry(made), KEY, NETWORK, 6_500_100))), "the place can be left out");
  }
  assert.throws(() => hideAlarm(encodeAuthEntry({ credentials: null, invocation: toSign().invocation }), KEY, NETWORK, 6_500_100), /no number to use/);
});

test("a wallet that hides an alarm in the same payment again gets another number without asking", () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const made = encodeAuthEntry(entry(1234n, toSign({ expirationLedger: 0 })));
  const again = Array.from({ length: 6 }, () => decodeAuthEntry(hideAlarm(made, key, NETWORK, 6_500_100, PARK)));
  assert.equal(new Set(again.map((one) => one.credentials!.nonce)).size, 6, "the network takes each number once");
  assert.deepEqual(again.slice(0, 4).map((one) => placeIn(key, NETWORK, one)), [SEEN, SEEN, SEEN, SEEN]);
  const later = decodeAuthEntry(hideAlarm(made, key, NETWORK, 6_500_101, PARK));
  assert.equal(later.credentials!.nonce, alarmNumber(key, NETWORK, toSign({ expirationLedger: 6_500_101 }), PARK, 0), "another payment starts from the first");
});

test("a mistake that would leave the alarm unheard, or would make only the alarm's payment fail, is an error at once", () => {
  const made = encodeAuthEntry(entry(77n));
  for (const ledger of [-1, Number.NaN, 1.5, 2 ** 32 + 100, undefined as unknown as number]) assert.throws(() => hideAlarm(made, KEY, NETWORK, ledger), /not the number of a ledger/, String(ledger));
  for (const spare of [-1, 4, 7, 0.5]) assert.throws(() => hideAlarm(made, KEY, NETWORK, 6_500_100, PARK, spare), /has 4 numbers/, String(spare));
  for (const name of ["testnet", "mainnet", "PUBLIC", ""]) assert.throws(() => hideAlarm(made, KEY, name, 6_500_100), /not the passphrase of a network/, name);
});

test("an entry is read as XDR, as this library has it, and as an object of Stellar's SDK, old or new", () => {
  const xdr = hideAlarm(encodeAuthEntry(entry(77n)), KEY, NETWORK, 6_500_100, PARK);
  for (const same of [xdr, decodeAuthEntry(xdr), { toXdr: () => xdr }, { toXDR: () => xdr }]) {
    assert.ok(carriesAlarm(SIGHT, NETWORK, same));
    assert.deepEqual(placeIn(KEY, NETWORK, same), SEEN);
    assert.equal(carriesAlarm(SIGHT, NETWORK, hideAlarm(same, new Uint8Array(32).fill(9), NETWORK, 6_500_100)), false);
  }
});

test("an alarm key that is too short to be a secret is turned away", () => {
  for (const key of [0, 16, 31, 33].map((n) => crypto.getRandomValues(new Uint8Array(n)))) {
    assert.throws(() => alarmSight(key), /32 random bytes/);
    assert.throws(() => alarmNumber(key, NETWORK, toSign()), /32 random bytes/);
  }
});

test("a library that asks for the number gets the one that is made for this entry, and never the same twice", () => {
  const asked = encodeAuthEntry(entry(987_654_321n));
  const nonce = alarmNonce(KEY, NETWORK, PARK);
  const first = nonce(asked);
  assert.equal(first, alarmNumber(KEY, NETWORK, toSign(), PARK));
  assert.equal(nonce({ toXdr: () => asked }), alarmNumber(KEY, NETWORK, toSign(), PARK, 1), "the same payment again, given as an object of Stellar's SDK");
  assert.ok(carriesAlarm(SIGHT, NETWORK, entry(alarmNonce(KEY, NETWORK)(asked))), "the place can be left out");
  const later = encodeAuthEntry(entry(1n, toSign({ expirationLedger: 6_500_200 })));
  assert.deepEqual(placeIn(KEY, NETWORK, entry(nonce(later), toSign({ expirationLedger: 6_500_200 }))), SEEN);
  assert.throws(() => nonce(encodeAuthEntry({ credentials: null, invocation: toSign().invocation })), /no number/);
});

test("without the key the numbers look random: every bit is set about half the time, no two bits go together, and none repeats", () => {
  const N = 4_000;
  // From one spot, the same payment in one ledger after another: as alike as payments can be.
  const numbers = Array.from({ length: N }, (_, i) => BigInt.asUintN(64, alarmNumber(KEY, NETWORK, toSign({ expirationLedger: 6_500_000 + i }), PARK)));
  assert.equal(new Set(numbers).size, N);
  const bits = Array.from({ length: 64 }, (_, bit) => numbers.map((n) => Number((n >> BigInt(bit)) & 1n)));
  // Five standard deviations of a fair coin.
  const fair = (count: number, what: string) => assert.ok(Math.abs(count - N / 2) < 5 * Math.sqrt(N) / 2, `${what}: ${count}`);
  for (const [i, a] of bits.entries()) {
    fair(a.reduce((sum, x) => sum + x, 0), `bit ${i}`);
    for (let j = 0; j < i; j++) fair(a.reduce((sum, x, at) => sum + Number(x === bits[j]![at]), 0), `bits ${i} and ${j}`);
  }
});

test("a random number is hardly ever taken for an alarm", () => {
  // Four numbers out of 2^25: once in 8,388,608 payments. Two in 20,000 would mean that something is wrong.
  let seen = 0;
  for (let i = 0; i < 20; i++) for (const nonce of crypto.getRandomValues(new BigInt64Array(1_000))) if (carriesAlarm(SIGHT, NETWORK, entry(nonce))) seen++;
  assert.ok(seen <= 1, `${seen}`);
});

test("one phone never uses a number twice, and never looks different for want of one", () => {
  const used = new Map<string, number>();
  const next = alarmNumbers(KEY, NETWORK, used, PARK);
  const six = Array.from({ length: 6 }, () => next(toSign()));
  assert.equal(new Set(six).size, 6);
  assert.deepEqual(six.map((nonce) => carriesAlarm(SIGHT, NETWORK, entry(nonce))), [true, true, true, true, false, false]);
  const later = toSign({ expirationLedger: 6_500_101 });
  assert.ok(carriesAlarm(SIGHT, NETWORK, entry(next(later), later)));
});

test("the same payment from two places does not show how far apart they are", () => {
  // Under one mask, the two numbers would be equal but for the few bits in which two near places differ.
  const used = new Map<string, number>();
  const near = { ...PARK, lon: PARK.lon + 0.001 };
  for (let i = 0; i < 200; i++) {
    const signed = toSign({ expirationLedger: 6_600_000 + i });
    const [a, b] = [PARK, near].map((place) => BigInt.asUintN(39, alarmNumbers(KEY, NETWORK, used, place)(signed)));
    const differ = (a! ^ b!).toString(2).replaceAll("0", "").length;
    assert.ok(differ >= 5, `only ${differ} of 39 bits differ`);
  }
});

test("the number of a freeze that is signed in advance belongs to one sight, and is never an alarm", () => {
  const nonce = freezeNumber(SIGHT, NETWORK, toSign());
  assert.equal(nonce, freezeNumber(SIGHT, NETWORK, toSign()));
  for (const other of [freezeNumber(alarmSight(new Uint8Array(32)), NETWORK, toSign()), freezeNumber(SIGHT, "Another network ; 2026", toSign()), freezeNumber(SIGHT, NETWORK, toSign({ expirationLedger: 1 }))]) assert.notEqual(nonce, other);
  assert.equal(carriesAlarm(SIGHT, NETWORK, entry(nonce)), false);
});

test("what an address signed is found in a plain transaction and in a fee bump, and nothing else is", async () => {
  const key = await feeKeyFromSeed(new Uint8Array(32).fill(2));
  const mine = entry(11n);
  const other = entry(12n, toSign({ address: address(8), invocation: encodeInvocation(pay(1n, address(8))) }));
  const tx = { source: key.address, sequence: 7n, fee: 100, validUntil: 0, operation: { type: "invoke" as const, host: hostInvoke(pay(850_000_000n)), auth: [other, mine].map(encodeAuthEntry) } };
  for (const envelope of [unsignedEnvelope(tx), (await feeBumpEnvelope(NETWORK, tx, 1_000n, key)).envelope]) {
    const found = signedBy(envelope, VAULT);
    assert.deepEqual(signedBy(toBase64(envelope), VAULT), found, "as a server gives it");
    assert.deepEqual(found.map((e) => e.credentials!.nonce), [11n]);
    assert.equal(toHex(found[0]!.invocation), toHex(mine.invocation));
  }
  assert.deepEqual(signedBy(unsignedEnvelope({ ...tx, operation: { ...tx.operation, auth: [] } }), VAULT), [], "named in the call, but signed nothing");
  assert.deepEqual(signedBy(new Uint8Array(0), VAULT), []);
});

/** A payment of 15 XLM on testnet, as the public ledger gives it: ebd3991a8e4e03ef74ccebdbad0369b1aa2801513584649803c44eb3f757c627. */
const REAL = {
  envelope: "AAAAAgAAAQB2/eaRLtuBXwYksLk47x8Ze0vPKXz0N+IDYp7w87ca+qbpwvFDriVpAAAAZABjoXsAAAABAAAAAQAAAAAAAAAAAAAAAGs1idUAAAAAAAAAAQAAAAAAAAABAAAAAMqm4oBMkrwOcq9vwuo8Fefxuc0PqtmEqsMlUDYulfQ0AAAAAAAAAAAI8NGAAAAAAAAAAAFDriVpAAAAQPZPytavWCBN0eUJgq4FgXh97m1uMuOxy7C2NK81DW75MlKyWyLyCNe9s2NXd89llVQGpaD3NbFm2KJRgf7g1wA=",
  from: "GADCJMFZHDXR6GL3JPHSS7HUG7RAGYU66DZ3OGX2U3U4F4KDVYSWSCLZ", number: 8574262776814076255n,
};

/** Two transactions of one wallet that Stellar's SDK made (sdk/compare), each with an alarm by the key that is 32 times 9. */
const FROM_THE_SDK = {
  "to a customer of an exchange, whose address has a number in it":
    "AAAAAgAAAAATmPYsbRpFfFG6aktfPb0vafypMhYhjciZfkFr0X2TygAAAGQAAAAAAAAACAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAABAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAAAAIdHJhbnNmZXIAAAADAAAAEgAAAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQAAABIAAAACAAAAAAAAAAftSSjGKNHCxurpAziQWZVhKVknOlxj+TY2wUYUrIc30QAAAAoAAAAAAAAAAAAAAAAyqfiAAAAAAQAAAAEAAAABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQG2uqxEakdD0QBjLqAAAAABAAAAAAAAAAECAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgAAAAh0cmFuc2ZlcgAAAAMAAAASAAAAAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAAAAEgAAAAIAAAAAAAAAB+1JKMYo0cLG6ukDOJBZlWEpWSc6XGP5NjbBRhSshzfRAAAACgAAAAAAAAAAAAAAADKp+IAAAAAAAAAAAAAAAAHRfZPKAAAAQHU15zCNb7de3iDSs3piSDEmZPLGUvAU+A6DGYrbO45AEi5u1phrFyn9BuQ0WNXcuuIos/7Mw8A3pkcSoqumTgk=",
  "signed by a delegate, as Protocol 27 allows":
    "AAAAAgAAAAATmPYsbRpFfFG6aktfPb0vafypMhYhjciZfkFr0X2TygAAAGQAAAAAAAAACAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAABAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIAAAAIdHJhbnNmZXIAAAADAAAAEgAAAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQAAABIAAAAAAAAAAO1JKMYo0cLG6ukDOJBZlWEpWSc6XGP5NjbBRhSshzfRAAAACgAAAAAAAAAAAAAAADKp+IAAAAABAAAAAwAAAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBARylHuJwchpmAGMuoAAAAAEAAAABAAAAAQQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEAAAADQAAACAFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQAAAAAAAAAAAAAAAQICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAAAACHRyYW5zZmVyAAAAAwAAABIAAAABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEAAAASAAAAAAAAAADtSSjGKNHCxurpAziQWZVhKVknOlxj+TY2wUYUrIc30QAAAAoAAAAAAAAAAAAAAAAyqfiAAAAAAAAAAAAAAAAB0X2TygAAAEBLyKCUcg0CTCpGFS9L4qMsUlVF+uFHMHNbjU2kMsXSYstGCud/9kPt0GCkh6MZuTOju73hG7VCYbFPFVyRhJUL",
};
for (const [what, envelope] of Object.entries(FROM_THE_SDK)) {
  test(`an alarm is found in a payment ${what}`, () => {
    const [found, ...more] = signedBy(fromBase64(envelope), address(1));
    const key = new Uint8Array(32).fill(9);
    assert.ok(found && carriesAlarm(alarmSight(key), NETWORK, found));
    assert.deepEqual([placeIn(key, NETWORK, found)?.lat.toFixed(3), placeIn(key, NETWORK, found)?.lon.toFixed(3), more], ["-1.289", "36.817", []]);
    assert.ok(toHex(fromBase64(envelope)).includes(toHex(encodeAuthEntry(found))), "and it is written back as it was");
  });
}

test("an ordinary account calls for help with the number in the address that it sends from", () => {
  const [real] = signedBy(fromBase64(REAL.envelope), REAL.from);
  assert.equal(BigInt.asUintN(64, real!.credentials!.nonce), REAL.number);
  assert.deepEqual(real!.invocation, fromAccount(REAL.from, SEQUENCE).invocation);

  const plain = unsignedEnvelope({ source: ACCOUNT, sequence: SEQUENCE, fee: 100, validUntil: 0, operation: { type: "merge", into: REAL.from } });
  /** The same transaction from the M address with this number. */
  const from = (number: bigint) => concat(plain.slice(0, 4), new XdrWriter().u32(0x100).u64(number).bytes(), plain.slice(8));
  const sent = from(alarmNumber(KEY, NETWORK, fromAccount(ACCOUNT, SEQUENCE), PARK));
  const paidByAnother = concat(new XdrWriter().u32(5).u32(0).opaque(decodeStrKey(REAL.from).payload).u64(1_000n).bytes(), sent, new Uint8Array(8));
  for (const envelope of [sent, paidByAnother]) {
    const found = signedBy(envelope, ACCOUNT);
    assert.equal(found.length, 1);
    assert.ok(carriesAlarm(SIGHT, NETWORK, found[0]!));
    assert.deepEqual(placeIn(KEY, NETWORK, found[0]!), SEEN);
    assert.deepEqual(signedBy(envelope, REAL.from), [], "it only receives, or pays the fee");
  }
  const later = signedBy(concat(sent.slice(0, 52), new XdrWriter().u64(SEQUENCE + 1n).bytes(), sent.slice(60)), ACCOUNT);
  assert.equal(carriesAlarm(SIGHT, NETWORK, later[0]!), false, "the same number in another transaction");
  assert.deepEqual(signedBy(plain, ACCOUNT), [], "sent from the G address");
  for (const cut of [0, 4, 30, 59]) assert.deepEqual(signedBy(sent.slice(0, cut), ACCOUNT), [], `cut off after ${cut} bytes`);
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
