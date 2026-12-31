// The helper's side for an ordinary account: what is said about each payment, and that nothing is missed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { concat, encodeStrKey, toBase64 } from "../src/bytes";
import { alarmNumber, fromAccount } from "../src/hidden-alarm";
import { MAINNET_READ, TESTNET } from "../src/network";
import type { Place } from "../src/place";
import { feeKeyFromSeed, signedEnvelope } from "../src/tx";
import { watchAccount } from "../src/watch-account";
import { XdrWriter } from "../src/xdr";

const KEY = new Uint8Array(32).fill(4);
const PARK: Place = { lat: -1.2892, lon: 36.8169, within: 20 };
const owner = await feeKeyFromSeed(new Uint8Array(32).fill(3));
const to = encodeStrKey("account", new Uint8Array(32).fill(7));

/** The next payment of that account. `alarm`: undefined for an ordinary one, null for a call without a place. */
let sequence = 0n;
async function payment(alarm?: Place | null, passphrase = TESTNET.passphrase, key = KEY) {
  sequence += 1n;
  const { envelope } = await signedEnvelope(passphrase, { source: owner.address, sequence, fee: 100, validUntil: 0, operation: { type: "merge", into: to } }, owner);
  const number = alarm === undefined ? 1234n + sequence : alarmNumber(key, passphrase, fromAccount(owner.address, sequence), alarm);
  return { hash: `tx${sequence}`, created_at: "2026-12-30T23:53:24Z", paging_token: String(sequence), envelope_xdr: toBase64(concat(envelope.slice(0, 4), new XdrWriter().u32(0x100).u64(number).bytes(), envelope.slice(8))) };
}
type Sent = Awaited<ReturnType<typeof payment>>;

/** A Horizon that has these payments on one network. `rounds[i]` arrive before look i + 1. The watch ends after the last. */
async function heard(rounds: Sent[][], { there = TESTNET.horizonUrl as string, silent = 0 } = {}) {
  const ledger: Sent[] = [...rounds[0]!];
  const said: Array<{ line: string; loud: boolean }> = [];
  const asked: string[] = [];
  let round = 0;
  const over = new Error("over");
  const fetch = async (url: string) => {
    asked.push(url);
    const { origin, pathname, searchParams: ask } = new URL(url);
    if (silent > 0 && pathname.endsWith("/transactions")) { silent -= 1; return { ok: false, status: 503, json: async () => ({}) }; }
    if (origin !== there) return { ok: false, status: 404, json: async () => ({}) };
    if (!pathname.endsWith("/transactions")) return { ok: true, status: 200, json: async () => ({ id: owner.address }) };
    const limit = Number(ask.get("limit"));
    const records = ask.get("order") === "desc" ? [...ledger].reverse().slice(0, limit) : ledger.filter((tx) => BigInt(tx.paging_token) > BigInt(ask.get("cursor")!)).slice(0, limit);
    return { ok: true, status: 200, json: async () => ({ _embedded: { records } }) };
  };
  const sleep = async () => {
    if (silent > 0) return;
    round += 1;
    if (round >= rounds.length + 1) throw over;
    ledger.push(...(rounds[round] ?? []));
  };
  await watchAccount(owner.address, KEY, { fetch, sleep, say: (line, loud = false) => void said.push({ line, loud }) }).catch((e: unknown) => { if (e !== over) throw e; });
  return { said, asked, calls: said.filter((s) => s.loud).map((s) => s.line) };
}

test("a payment that calls for help is said once, loudly, with the place; ordinary ones are not", async () => {
  const { calls, said } = await heard([[await payment()], [await payment(PARK), await payment()], [await payment()]]);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /^CALL FOR HELP, 2026-12-30 23:53 UTC\..* Do not call or message their phone\. It was at -1\.2892, 36\.8169, within about 100 metres\..*https:\/\/stellar\.expert\/explorer\/testnet\/tx\/tx2$/);
  assert.deepEqual(said.filter((s) => !s.loud).map((s) => s.line), Array(2).fill("Looking at every payment of this account on testnet."), "once at the start, and again after the alarm");
});

test("a helper who comes late hears of it, and a wallet that does not know where it is still calls", async () => {
  const { calls } = await heard([[await payment(null), await payment()]]);
  assert.equal(calls.length, 1);
  assert.match(calls[0]!, /Their wallet did not say where it is\./);
});

test("more payments than fit in one answer, and a network that is silent for a while: no call is lost", async () => {
  const before = await payment();
  const many = [];
  for (let i = 0; i < 120; i++) many.push(await payment(i === 0 || i === 60 || i === 119 ? null : undefined));
  const { calls } = await heard([[before], many, [], [], []]);
  assert.equal(calls.length, 3);
  const { calls: later, said } = await heard([[await payment(null)], []], { silent: 3 });
  assert.equal(later.length, 1);
  assert.equal(said.filter((s) => /Cannot check right now/.test(s.line)).length, 1, "said once, not every five seconds");
});

test("the main network comes first, an alarm for another network or another helper is none, and an unknown account ends it", async () => {
  const real = await heard([[await payment(PARK, MAINNET_READ.passphrase)]], { there: MAINNET_READ.horizonUrl });
  assert.match(real.calls[0]!, /explorer\/public\/tx\//);
  assert.ok(real.asked.every((url) => url.startsWith(MAINNET_READ.horizonUrl)));
  assert.deepEqual((await heard([[await payment(PARK, MAINNET_READ.passphrase), await payment(PARK, TESTNET.passphrase, new Uint8Array(32).fill(9))]])).calls, []);
  assert.deepEqual((await heard([[]], { there: "https://nowhere.example" })).said.map((s) => s.line), ["Nobody has ever used this account, on the main network or on testnet."]);
});
