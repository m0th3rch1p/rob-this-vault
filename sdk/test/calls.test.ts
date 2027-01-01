// The helper's side for a wallet that is no vault of ours: what is found on the ledger, that nothing is missed, and what the terminal says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { callsForHelp, fromNowOn, listenWith, lookAt, whereIs, type Heard, type Paid } from "../src/calls";
import { alarmSight } from "../src/hidden-alarm";
import { keepListening } from "../src/keep-watch";
import { ACCOUNT, FakeWallets, KEY, PARK, WALLET } from "./fake-wallets";
import { concat, decodeStrKey, encodeStrKey } from "../src/bytes";
import { withoutPin } from "../src/signed";
import { unsignedEnvelope } from "../src/tx";
import { XdrWriter } from "../src/xdr";

const NOBODY = encodeStrKey("contract", new Uint8Array(32).fill(66));
const BOTH = [["an ordinary account", ACCOUNT], ["a smart wallet", WALLET]] as const;

/** Listens, one look at a time. */
function listener(ledger: FakeWallets, address: string, key = KEY) {
  const heard: Heard[] = [];
  let next: { run: () => void; ms: number } | null = null;
  let told: () => void = () => {};
  const waits: number[] = [];
  const stop = listenWith({ fetch: ledger.fetch, now: () => ledger.now, schedule: (run, ms) => { next = { run, ms }; waits.push(ms); return () => { next = null; }; } }, address, key, (u) => { heard.push(u); setTimeout(told); });
  const look = async (): Promise<Heard> => {
    if (heard.length === looked) {
      const more = new Promise<void>((done) => { told = done; });
      const begin = next;
      // One that is still reading has nothing to begin.
      next = null;
      begin?.run();
      await more;
    }
    return heard[looked++]!;
  };
  let looked = 0;
  return { look, stop, waits, waiting: () => next !== null };
}
const found = (heard: Heard) => (heard.status === "ok" ? { calls: heard.calls.map((c) => c.hash), fresh: heard.fresh.map((c) => c.hash) } : assert.fail(heard.detail));

test("a wallet with the latch: a payment that has to wait calls for help when it is announced, not a day later when it leaves", async () => {
  const ledger = new FakeWallets();
  ledger.send(WALLET);
  const { look } = listener(ledger, WALLET);
  await look();
  ledger.send(WALLET, { waits: true });
  const forced = ledger.send(WALLET, { waits: true, alarm: PARK });
  const heard = await look();
  assert.deepEqual(found(heard), { calls: [forced], fresh: [forced] });
  assert.ok(heard.status === "ok" && heard.calls[0]!.place);
});

for (const [what, address] of BOTH) {
  test(`${what}: only the payments that call for help are heard, once each, with the place if there is one`, async () => {
    const ledger = new FakeWallets();
    ledger.send(address);
    const early = ledger.send(address, { alarm: null });
    const { look } = listener(ledger, address);
    const first = await look();
    assert.deepEqual(found(first), { calls: [early], fresh: [early] });
    assert.equal(first.status === "ok" && first.calls[0]!.place, null, "the wallet did not say where it is");
    assert.deepEqual(found(await look()), { calls: [early], fresh: [] });

    ledger.send(address);
    const late = ledger.send(address, { alarm: PARK });
    ledger.send(address, { alarm: PARK, key: new Uint8Array(32).fill(9) });
    ledger.send(address, { alarm: PARK, where: "mainnet" });
    const next = await look();
    assert.deepEqual(found(next), { calls: [late, early], fresh: [late] }, "an alarm for another helper or another network is none");
    assert.ok(next.status === "ok" && next.calls[0]!.place && Math.abs(next.calls[0]!.place.lat - PARK.lat) < 1e-4);
    assert.match(next.status === "ok" ? next.calls[0]!.url : "", new RegExp(`/explorer/testnet/tx/${late}$`));
  });

  test(`${what}: no call is lost among many payments, or while the network does not answer`, async () => {
    const ledger = new FakeWallets();
    ledger.send(address);
    const { look, waits } = listener(ledger, address);
    await look();
    // More than one page of either kind.
    const [calls, forced] = [[] as string[], [0, 210, 249]];
    for (let i = 0; i < 250; i++) {
      const hash = ledger.send(address, forced.includes(i) ? { alarm: null } : {});
      if (forced.includes(i)) calls.unshift(hash);
    }
    ledger.silent = 100;
    assert.equal((await look()).status, "problem");
    // It answers the first questions and then stops: what was found until then is told, and the rest comes later.
    [ledger.silent, ledger.answers] = [0, address === ACCOUNT ? 1 : 60];
    assert.deepEqual(found(await look()).fresh, [calls[2]]);
    assert.equal((await look()).status, "problem");
    ledger.answers = Infinity;
    const rest: string[] = [];
    for (let behind = true; behind;) {
      const heard = await look();
      rest.unshift(...found(heard).fresh);
      behind = heard.status === "ok" && heard.behind;
    }
    assert.deepEqual(rest, calls.slice(0, 2));
    assert.ok(waits[1]! > waits[0]! && waits.at(-1) === waits[0], `it waits longer while nobody answers: ${waits.join(", ")}`);
  });
}

for (const [what, address] of BOTH) {
  test(`${what}: payments are looked for three days back, in as many questions as that takes`, async () => {
    const ledger = new FakeWallets();
    const early = ledger.send(address, { alarm: null, ago: 51_000 });
    ledger.send(address, { alarm: null, ago: 53_000 });
    assert.deepEqual(found(await listener(ledger, address).look()).calls, [early]);
  });
}

test("whoever sends an account many tiny payments cannot push its call for help out of sight", async () => {
  const ledger = new FakeWallets();
  const call = ledger.send(ACCOUNT, { alarm: PARK });
  ledger.dust(ACCOUNT, 1_000);
  assert.deepEqual(found(await listener(ledger, ACCOUNT).look()).calls, [call], "sent after the call");

  // Before the call, and more than one go can read: nobody is told that all is well until everything is read.
  const flooded = new FakeWallets();
  flooded.dust(ACCOUNT, 8_100);
  const late = flooded.send(ACCOUNT, { alarm: PARK });
  const { look, waits } = listener(flooded, ACCOUNT);
  const first = await look();
  assert.ok(first.status === "ok" && first.behind && !first.calls.length);
  const second = await look();
  assert.ok(second.status === "ok" && !second.behind);
  assert.deepEqual([found(second).calls, waits], [[late], [1_000, 10_000]]);
});

test("a call is told at once, before the rest is read", async () => {
  const ledger = new FakeWallets();
  const call = ledger.send(ACCOUNT, { alarm: PARK });
  ledger.dust(ACCOUNT, 500);
  const { look } = listener(ledger, ACCOUNT);
  const [first, second] = [await look(), await look()];
  assert.deepEqual([first, second].map((h) => h.status === "ok" && [h.behind, h.fresh.map((c) => c.hash)]), [[true, [call]], [false, []]]);
});

test("Horizon has forgotten the ledger where the last look ended: it begins again", async () => {
  const ledger = new FakeWallets();
  const { look } = listener(ledger.with(ACCOUNT), ACCOUNT);
  await look();
  ledger.pass(200_000);
  const next = ledger.send(ACCOUNT, { alarm: null });
  assert.deepEqual(found(await look()).fresh, [next]);
});

test("a server that is behind, one that has forgotten, and a transaction that comes later: the next look goes on from there", async () => {
  const ledger = new FakeWallets();
  const hash = ledger.send(WALLET, { alarm: null });
  ledger.late.add(hash);
  const { look } = listener(ledger, WALLET);
  assert.deepEqual(found(await look()).calls, []);
  ledger.late.clear();
  assert.deepEqual(found(await look()).calls, [hash]);
  ledger.pass(-3);
  assert.deepEqual(found(await look()).fresh, [], "a moment behind the server that was asked before");
  ledger.pass(200_000);
  const next = ledger.send(WALLET, { alarm: null });
  assert.deepEqual(found(await look()).fresh, [next], "nobody listened for more than a week");

  // One that never comes must not stop everything after it.
  const lost = ledger.send(WALLET, { alarm: null });
  ledger.late.add(lost);
  await look();
  ledger.pass(20);
  const after = ledger.send(WALLET, { alarm: null });
  assert.deepEqual(found(await look()).fresh, [after]);
});

test("the wallet is found on the network where it is, and an address that nobody uses ends it", async () => {
  for (const [, address] of BOTH) {
    for (const where of ["mainnet", "testnet"] as const) assert.equal(await whereIs(new FakeWallets(where).fetch, address), where);
  }
  assert.equal(await whereIs(new FakeWallets().fetch, NOBODY), null);
  const { look, waiting } = listener(new FakeWallets(), NOBODY);
  assert.deepEqual(await look(), { status: "problem", reason: "no-wallet", detail: "Nobody has ever used this address, on the main network or on testnet." });
  assert.equal(waiting(), false);
});

test("the sight alone tells our service that there is a call, a few payments at a time", async () => {
  const ledger = new FakeWallets();
  const position = await fromNowOn(ledger.fetch, "testnet", WALLET);
  for (let i = 0; i < 6; i++) ledger.send(WALLET, i === 4 ? { alarm: PARK } : {});
  const calls = (paid: Paid[]) => paid.map((p) => callsForHelp("testnet", alarmSight(KEY), p));
  const first = await lookAt(ledger.fetch, "testnet", WALLET, position, 4);
  assert.deepEqual([calls(first.paid), first.more], [[false, false, false, false], true]);
  const second = await lookAt(ledger.fetch, "testnet", WALLET, first.position, 4);
  assert.deepEqual([calls(second.paid), second.more], [[true, false], false]);
});

test("the terminal says a call for help loudly and once, and an old one as history", async () => {
  const said: Array<[string, boolean]> = [];
  let tell: (u: Heard) => void = () => {};
  const over = keepListening((onUpdate) => { tell = onUpdate; return () => {}; }, (line, loud = false) => void said.push([line, loud]), () => Date.parse("2026-12-31T00:00:00Z"));
  const call = (at: string, place: typeof PARK | null = null) => ({ hash: at, url: `https://explorer/${at}`, at: Date.parse(at), place });
  const ok = (...fresh: ReturnType<typeof call>[]): Heard => ({ status: "ok", where: "testnet", explorerUrl: "", calls: fresh, fresh, withoutPin: [], freshWithoutPin: [], behind: false, checkedAt: 0 });
  tell(ok(call("2026-12-30T23:53:00Z", PARK), call("2026-12-20T10:00:00Z")));
  assert.deepEqual(said.map(([, loud]) => loud), [false, true, false]);
  assert.match(said[0]![0], /^It called for help on 2026-12-20 10:00 UTC\. That is history now/);
  assert.match(said[1]![0], /^CALL FOR HELP, 2026-12-30 23:53 UTC\..*Do not call or message their phone\. The phone was at -1\.2892, 36\.8169, within about 20 metres\./);
  assert.equal(said[2]![0], "Looking at every payment of this wallet on testnet.");
  tell(ok());
  assert.equal(said.length, 3, "nothing new, nothing said");
  for (let i = 0; i < 2; i++) tell({ status: "problem", reason: "rpc", detail: "The network did not answer." });
  assert.deepEqual(said.slice(3), [["Cannot check right now. The network did not answer.", false]]);
  tell(ok(call("2026-12-30T23:59:00Z")));
  assert.match(said[4]![0], /Their wallet did not say where it is\./);
  const [before, later] = [call("2026-12-30T23:59:30Z"), call("2026-12-31T00:01:00Z")];
  tell({ ...ok(), freshWithoutPin: [later, before] } as Heard);
  assert.deepEqual(said.slice(6), [["USED WITHOUT A PIN, 2026-12-31 00:01 UTC. It may be the owner, or somebody who has their phone or their secret words. https://explorer/2026-12-31T00:01:00Z", true], ["Looking at every payment of this wallet on testnet.", false]]);
  tell({ status: "problem", reason: "no-wallet", detail: "Nobody." });
  await over;
});

test("an ordinary account: what it signed without a PIN is listed, and is no call for help", async () => {
  const ledger = new FakeWallets();
  const early = ledger.send(ACCOUNT, { pin: false });
  const { look } = listener(ledger, ACCOUNT);
  const used = (heard: Heard) => (heard.status === "ok" ? [heard.withoutPin, heard.freshWithoutPin].map((uses) => uses.map((use) => use.hash)) : assert.fail(heard.detail));
  assert.deepEqual(used(await look()), [[early], [early]]);
  ledger.send(ACCOUNT);
  const call = ledger.send(ACCOUNT, { alarm: PARK });
  ledger.dust(ACCOUNT, 3);
  const quiet = await look();
  assert.deepEqual(used(quiet), [[early], []], "a PIN was typed for both, and the rest came from somebody else");
  assert.deepEqual(found(quiet).fresh, [call]);
  const late = ledger.send(ACCOUNT, { pin: false });
  const next = await look();
  assert.deepEqual([used(next), found(next).fresh], [[[late, early], [late]], []]);
});

test("without a PIN: whatever this account's key signed, and nothing that only names the account", () => {
  const other = encodeStrKey("account", new Uint8Array(32).fill(7));
  const key = (address: string) => decodeStrKey(address).payload;
  const signature = (address: string) => new XdrWriter().raw(key(address).slice(28)).u32(64).raw(new Uint8Array(64).fill(1)).bytes();
  const signed = (envelope: Uint8Array, ...by: string[]) => concat(envelope.slice(0, -4), new XdrWriter().u32(by.length).bytes(), ...by.map(signature));
  const plain = (source: string, into: string) => unsignedEnvelope({ source, sequence: 1n, fee: 100, validUntil: 0, operation: { type: "merge", into } });
  const numbered = (envelope: Uint8Array) => concat(envelope.slice(0, 4), new XdrWriter().u32(0x100).u64(9n).bytes(), envelope.slice(8));
  /** Somebody else pays the fee. */
  const paidBy = (payer: string, inner: Uint8Array) => concat(new XdrWriter().u32(5).u32(0).raw(key(payer)).u64(200n).bytes(), inner, new XdrWriter().u32(0).u32(1).bytes(), signature(payer));
  const mine = plain(ACCOUNT, other);
  assert.equal(withoutPin(signed(mine, ACCOUNT), ACCOUNT), true);
  assert.equal(withoutPin(signed(numbered(mine), ACCOUNT), ACCOUNT, ACCOUNT), false, "a PIN was typed");
  assert.equal(withoutPin(signed(plain(other, ACCOUNT), other), ACCOUNT, other), false, "somebody pays this account");
  assert.equal(withoutPin(signed(plain(other, other), other, ACCOUNT), ACCOUNT, other), true, "it signed in somebody else's transaction");
  assert.equal(withoutPin(paidBy(other, signed(mine, ACCOUNT)), ACCOUNT), true, "somebody else pays the fee");
  assert.equal(withoutPin(paidBy(other, signed(numbered(mine), ACCOUNT)), ACCOUNT, ACCOUNT), false, "the same, with a PIN");
  assert.equal(withoutPin(paidBy(ACCOUNT, signed(plain(other, other), other)), ACCOUNT, other), true, "it pays the fee for somebody else");
  assert.equal(withoutPin(signed(mine, other), ACCOUNT, ACCOUNT), true, "another key that may sign for the account");
  assert.equal(withoutPin(mine, ACCOUNT), false, "nobody has signed");
  assert.equal(withoutPin(new Uint8Array(0), ACCOUNT), false);
});
