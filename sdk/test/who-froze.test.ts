// Telling the alarm PIN's freeze from the card's, against a server that behaves like the public one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { concat, encodeStrKey, toBase64 } from "../src/bytes";
import { alarmNumber, placeIn } from "../src/hidden-alarm";
import { Rpc } from "../src/rpc";
import { frozenBy } from "../src/who-froze";
import { XdrWriter, encodeAuthEntry, encodeInvocation, sc, writeScVal, type AuthEntry, type ScVal } from "../src/xdr";

const TESTNET = "Test SDF Network ; September 2015";
const VAULT = encodeStrKey("contract", new Uint8Array(32).fill(5));
const NOW = 6_491_868;
const CARD = Uint8Array.from({ length: 65 }, (_, i) => i + 1);
const ALARM = Uint8Array.from({ length: 65 }, (_, i) => 200 - i);
const xdr = (v: ScVal) => toBase64(writeScVal(new XdrWriter(), v).bytes());
const SEED = new Uint8Array(32).fill(3);
const signed = { address: VAULT, expirationLedger: NOW + 100, invocation: encodeInvocation({ contract: VAULT, fn: "set_frozen", args: [sc.bool(true)] }) };
/** As the phone signs it: the number says where it is. */
const freeze = (key: Uint8Array): AuthEntry => ({
  credentials: { version: 1, address: VAULT, nonce: alarmNumber(SEED, TESTNET, signed, { lat: 1, lon: 2, within: 10 }), signatureExpirationLedger: signed.expirationLedger, signature: sc.bytes(key) },
  invocation: signed.invocation,
});

type Step = { ago: number; by: "card" | "alarm" | "opened"; tx?: string };

/** Looks through 10,000 ledgers at most, says nothing about the rest, and answers oldest first. */
function server(history: Step[]) {
  const asked: string[] = [];
  const steps = history.map((s, i) => ({ ...s, ledger: NOW - s.ago, tx: s.tx ?? `${s.by}-${i}` })).sort((a, b) => a.ledger - b.ledger);
  const rpc = new Rpc("https://rpc.example", async (_url, init) => {
    const { method, params } = JSON.parse(init!.body!) as { method: string; params: { startLedger: number; endLedger?: number; hash: string } };
    asked.push(method);
    const reply = (result: object) => ({ ok: true, status: 200, json: async () => ({ result: { latestLedger: NOW, ...result } }) });
    if (method === "getTransaction") {
      const key = steps.find((s) => s.tx === params.hash)!.by === "alarm" ? ALARM : CARD;
      return reply({ status: "SUCCESS", envelopeXdr: toBase64(concat(new Uint8Array(32), encodeAuthEntry(freeze(key)), new Uint8Array(8))) });
    }
    const end = Math.min(params.endLedger ?? NOW + 1, params.startLedger + 10_000);
    const noise = { ledger: NOW - 1, topic: [xdr(sc.symbol("queue_wiped"))], value: xdr(sc.void()), txHash: "noise", id: "n", ledgerClosedAt: "" };
    return reply({ events: [
      ...steps.filter((s) => s.ledger >= params.startLedger && s.ledger < end).map((s) => ({
        ledger: s.ledger, topic: [xdr(sc.symbol("frozen_changed"))], value: xdr(sc.struct({ frozen: sc.bool(s.by !== "opened") })), txHash: s.tx, id: s.tx, ledgerClosedAt: "",
      })),
      ...(NOW - 1 >= params.startLedger && NOW - 1 < end ? [noise] : []),
    ] });
  });
  return { ask: () => frozenBy(rpc, VAULT, ALARM, NOW), asked };
}

test("who made the freeze the vault is in now", async () => {
  const answers: Array<[string, Step[], boolean | null]> = [
    ["the alarm PIN", [{ ago: 3, by: "alarm" }], true],
    ["the card", [{ ago: 3, by: "card" }], false],
    ["the card, then the alarm PIN", [{ ago: 90, by: "card" }, { ago: 3, by: "alarm" }], true],
    ["the alarm PIN, then the card", [{ ago: 90, by: "alarm" }, { ago: 3, by: "card" }], true],
    ["an alarm that is over", [{ ago: 90, by: "alarm" }, { ago: 50, by: "opened" }, { ago: 3, by: "card" }], false],
    ["half a day ago", [{ ago: 12_100, by: "alarm" }], true],
    ["opened half a day ago, then the card", [{ ago: 12_100, by: "alarm" }, { ago: 11_000, by: "opened" }, { ago: 3, by: "card" }], false],
    ["too long ago to say", [{ ago: 40_000, by: "alarm" }], null],
    ["not recorded yet", [{ ago: 90, by: "opened" }], null],
    ["nothing", [], null],
  ];
  for (const [what, history, want] of answers) {
    const found = await server(history).ask();
    assert.equal(found && found !== null ? true : found, want, what);
    if (found) assert.deepEqual([found.entry.invocation, placeIn(SEED, TESTNET, found.entry)?.within], [signed.invocation, 100], what);
  }
});

test("the usual case costs two requests, and freezing over and over does not cost more than a few", async () => {
  const usual = server([{ ago: 3, by: "alarm" }]);
  await usual.ask();
  assert.deepEqual(usual.asked, ["getEvents", "getTransaction"]);
  const spam = server(Array.from({ length: 40 }, (_, i) => ({ ago: i + 2, by: "card" as const })));
  assert.equal(await spam.ask(), false);
  assert.equal(spam.asked.length, 6);
  const twice = server([{ ago: 3, by: "card", tx: "same" }, { ago: 3, by: "card", tx: "same" }]);
  await twice.ask();
  assert.equal(twice.asked.filter((m) => m === "getTransaction").length, 1);
});
