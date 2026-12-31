// The checks behind `./demo.sh verify` and the page "Check it yourself": do they notice a record that is not true? The ledger is made up here.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import { TESTNET, concat, encodeInvocation, encodeStrKey, sc, toBase64, toHex } from "@rob-this-vault/sdk";
import { checksOf, type Records } from "../../scripts/checks";
import { clues, guess, sorted, type Demand, type Demands } from "../../scripts/guess";
import { alarmNumber, fromAccount, hideAlarm } from "../../sdk/src/hidden-alarm";
import { feeKeyFromSeed, hostInvoke, signedEnvelope, unsignedEnvelope } from "../../sdk/src/tx";
import { XdrWriter, encodeAuthEntry } from "../../sdk/src/xdr";

const address = (n: number) => encodeStrKey("contract", new Uint8Array(32).fill(n));
const [WALLET, ROBBER] = [address(5), address(7)];
const KEY = new Uint8Array(32).fill(9);
const PARK = { lat: -1.2892, lon: 36.8169, within: 20 };

interface OnLedger { successful: boolean; envelope_xdr: string; result_xdr: string; fee_charged: string; max_fee: string; created_at: string; ledger: number }
const ledger = new Map<string, OnLedger>();
let made = 0;
/** A payment on the made-up ledger. Returns its hash. `number`: the one that an ordinary payment carries, random like in a wallet. */
function paid({ alarm = false, amount = 85n, successful = true, wallet = WALLET, key = KEY, number = createHash("sha256").update(`${++made}`).digest().readBigInt64BE() } = {}): string {
  // Time goes on, as on the real ledger: the alarm depends on when the signature ends.
  const until = 6_500_000 + made;
  const call = { contract: wallet, fn: "queue_transfer", args: [sc.address(address(6)), sc.address(ROBBER), sc.i128(amount)] };
  const plain = { credentials: { version: 1 as const, address: wallet, nonce: number, signatureExpirationLedger: until, signature: sc.void() }, invocation: encodeInvocation(call) };
  const entry = alarm ? hideAlarm(encodeAuthEntry(plain), key, TESTNET.passphrase, until, PARK) : encodeAuthEntry(plain);
  const envelope = unsignedEnvelope({ source: encodeStrKey("account", new Uint8Array(32).fill(1)), sequence: 7n, fee: 100, validUntil: 0, operation: { type: "invoke", host: hostInvoke(call), auth: [entry] } });
  return written(envelope, successful);
}
function written(envelope: Uint8Array, successful = true): string {
  const hash = createHash("sha256").update(envelope).digest("hex");
  ledger.set(hash, { successful, envelope_xdr: toBase64(envelope), result_xdr: "AAAA", fee_charged: "100", max_fee: "100", created_at: "2026-12-30T10:00:00Z", ledger: 100 + made });
  return hash;
}

const real = globalThis.fetch;
before(() => {
  globalThis.fetch = (async (url: string) => {
    assert.ok(String(url).startsWith(`${TESTNET.horizonUrl}/transactions/`), `not asked here: ${url}`);
    const tx = ledger.get(String(url).split("/").at(-1)!);
    return Response.json(tx ?? {}, { status: tx ? 200 : 404 });
  }) as typeof fetch;
});
after(() => { globalThis.fetch = real; });

/** What the first part of the checks says about these records. */
async function first(records: Partial<Records["deployment"]>): Promise<Array<[boolean, string]>> {
  const found: Array<[boolean, string]> = [];
  await checksOf({ deployment: { contracts: {}, vaults: { demo: WALLET, production: WALLET }, steps: [], ...records } })[0]!.run((_claim, holds, detail = "") => found.push([holds, detail]));
  return found;
}

test("a story holds only if each of its transactions is on the ledger with the recorded outcome", async () => {
  const yes = paid();
  const no = paid({ successful: false });
  const nowhere = "f".repeat(64);
  assert.deepEqual(await first({ steps: [{ step: "pays", tx: yes }, { step: "is stopped", tx: no, expected: "refused" }, { step: "never sent" }] }), [[true, "2 transactions, all on the ledger as recorded: 1 succeeded, 1 was rejected"]]);
  assert.deepEqual(await first({ steps: [{ step: "pays", tx: yes }, { step: "is stopped", tx: yes, expected: "refused" }] }), [[false, `is stopped (${yes.slice(0, 8)}) succeeded`]]);
  assert.deepEqual(await first({ steps: [{ step: "pays", tx: no }] }), [[false, `pays (${no.slice(0, 8)}) failed`]]);
  assert.deepEqual(await first({ steps: [{ step: "pays", tx: nowhere }] }), [[false, "pays (ffffffff) is not on the ledger"]]);
  assert.deepEqual((await first({ steps: [{ step: "never sent" }] })).map(([holds]) => holds), [false], "an empty record proves nothing");
});

test("of two payments, exactly the second has to call for help, and they have to ask for the same", async () => {
  const freeze = paid();
  const pair = async (withPin: string, withAlarm: string, frozen = freeze, key = KEY) =>
    (await first({ pictures: { vault: WALLET, withPin, withAlarm, freeze: frozen, alarmKey: toHex(key) } }))[0]!;
  assert.deepEqual(await pair(paid(), paid({ alarm: true })), [true, "it calls from -1.2892, 36.8169"]);
  for (const [why, ...args] of [
    ["no alarm in either", paid(), paid()],
    ["an alarm in both", paid({ alarm: true }), paid({ alarm: true })],
    ["the wrong way round", paid({ alarm: true }), paid()],
    ["another amount", paid({ amount: 84n }), paid({ alarm: true })],
    ["one was rejected", paid({ successful: false }), paid({ alarm: true })],
    ["the freeze is not there", paid(), paid({ alarm: true }), "f".repeat(64)],
    ["another key", paid(), paid({ alarm: true }), freeze, new Uint8Array(32)],
  ] as Array<[string, string, string, string?, Uint8Array?]>) assert.equal((await pair(...(args as [string, string])))[0], false, why);
});

test("an ordinary account's payments are told apart by the number in its address", async () => {
  const owner = await feeKeyFromSeed(new Uint8Array(32).fill(3));
  const sent = async ({ alarm = false, to = encodeStrKey("account", new Uint8Array(32).fill(7)), at = PARK as typeof PARK | null, fee = 100, validUntil = 0, plain = false } = {}) => {
    const sequence = BigInt(++made);
    const { envelope } = await signedEnvelope(TESTNET.passphrase, { source: owner.address, sequence, fee, validUntil, operation: { type: "merge", into: to } }, owner);
    if (plain) return written(envelope);
    const number = alarm ? alarmNumber(KEY, TESTNET.passphrase, fromAccount(owner.address, sequence), at) : createHash("sha256").update(`${sequence}`).digest().readBigInt64BE();
    return written(concat(envelope.slice(0, 4), new XdrWriter().u32(0x100).u64(number).bytes(), envelope.slice(8)));
  };
  const pair = async (pin: string, alarm: string) => (await first({ ordinary: { wallet: owner.address, pin, alarm, alarmKey: toHex(KEY), place: PARK } }))[0]!;
  const calls = [true, "it calls from -1.2892, 36.8169"];
  assert.deepEqual(await pair(await sent(), await sent({ alarm: true })), calls);
  assert.deepEqual(await pair(await sent({ validUntil: 1_798_675_683 }), await sent({ alarm: true, validUntil: 1_798_675_695 })), calls, "each has its own time limit");
  assert.deepEqual(await pair(await sent(), await sent()), [false, "there is no alarm in the second one"]);
  assert.deepEqual(await pair(await sent({ alarm: true }), await sent({ alarm: true })), [false, "the first one calls for help"]);
  for (const other of [{ to: encodeStrKey("account", new Uint8Array(32).fill(8)) }, { fee: 101 }]) assert.deepEqual(await pair(await sent(other), await sent({ alarm: true })), [false, "they do not ask for the same"]);
  assert.deepEqual(await pair(await sent({ plain: true }), await sent({ alarm: true })), [false, "one of them carries no number of this wallet"]);

  // A wallet that does not know where it is.
  const nowhere = async (pin: string, alarm: string) => (await first({ varial: { wallet: owner.address, pin, alarm, alarmKey: toHex(KEY), version: "1" } }))[0]!;
  assert.deepEqual(await nowhere(await sent(), await sent({ alarm: true, at: null })), [true, "it calls for help"]);
  assert.deepEqual(await nowhere(await sent(), await sent()), [false, "there is no alarm in the second one"]);
  assert.equal((await nowhere(await sent({ alarm: true, at: null }), await sent({ alarm: true, at: null })))[0], false, "an alarm in both");
});

/** Two demands with each PIN from every vault. `slower`: what the alarm PIN takes longer, in seconds. `small`: ordinary payments count up instead of carrying a random number. */
function book(vaults: number, { slower = 0, small = false } = {}): Demands & { public: OnLedger[] } {
  const rounds: Demand[] = [];
  const phones: Demands["phones"] = {};
  for (let v = 0; v < vaults; v++) {
    const [vault, key] = [address(100 + v), new Uint8Array(32).fill(100 + v)];
    phones[vault] = { key: toHex(key), name: "a park", lat: PARK.lat, lon: PARK.lon };
    for (const pin of ["pin", "alarm", "alarm", "pin"] as const) {
      const tx = paid({ alarm: pin === "alarm", wallet: vault, key, ...(small && { number: BigInt(1_000 + rounds.length) }) });
      // Between 2.0 and 2.6 seconds, by the hash. A pattern of our own would give the PIN away: the program found the one that we had here.
      rounds.push({ vault, pin, seconds: 2 + (parseInt(tx.slice(0, 8), 16) % 7) / 10 + (pin === "alarm" ? slower : 0), tx });
    }
  }
  return { network: "testnet", date: "2026-12-30", phones, rounds, unfinished: [], public: rounds.map((r) => ledger.get(r.tx)!) };
}

test("with the keys, one wrong answer in the record is noticed", () => {
  const demands = book(6);
  assert.equal(sorted(demands, demands.public), 24);
  demands.rounds[5] = { ...demands.rounds[5]!, pin: demands.rounds[5]!.pin === "pin" ? "alarm" : "pin" };
  assert.equal(sorted(demands, demands.public), 23);
});

test("the guessing program finds a PIN that gives itself away, and nothing where there is nothing", async () => {
  const tried = async ({ rounds, public: seen }: ReturnType<typeof book>) => {
    const { right, low, high } = await guess(rounds, rounds.map((r, i) => clues(r, seen[i]!)));
    return { found: right > high, say: `${right} of ${rounds.length}, against ${low} to ${high}` };
  };
  for (const flaw of [{ slower: 0.8 }, { small: true }]) {
    const { found, say } = await tried(book(20, flaw));
    assert.ok(found, `${JSON.stringify(flaw)}: ${say}`);
  }
  // Once in a while chance does better than the range, so this is asked of six.
  const same: Array<Awaited<ReturnType<typeof tried>>> = [];
  for (let i = 0; i < 6; i++) same.push(await tried(book(20)));
  assert.ok(same.filter(({ found }) => found).length <= 2, same.map(({ say }) => say).join("; "));
});
