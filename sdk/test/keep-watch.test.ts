// The guard in a terminal: what it says, and when it freezes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { toBase64Url } from "../src/bytes";
import type { Outcome, WatchAlert, WatchUpdate, WatchView } from "../src/engine-types";
import { keepWatch, readLink } from "../src/keep-watch";

const VAULT = "CCLQARE4JWWELWUDPVFEVL6GCFUX53MA7CQ6RPDMDVGNORW3YUY4PVDN";
const KEY = new Uint8Array(32).fill(255);
const NOW = 6_500_000;
const CALM: WatchView = {
  address: VAULT, explorerUrl: "", balanceCents: 10_000, capCents: 1_500, freeze: "none", queue: [], recovery: null, forced: false, hidden: null, helper: true,
  places: [], signed: [], latestLedger: NOW, secondsPerLedger: 5, checkedAt: 0,
};
const HIDDEN = { usdCents: 8_500, freezesAtLedger: NOW + 90 };
const alarm: WatchAlert = { kind: "hidden-alarm", id: "hidden-alarm", label: "", usdCents: 8_500, executableAtLedger: HIDDEN.freezesAtLedger };
const ok = (patch: Partial<WatchView> = {}, alerts: WatchAlert[] = []): WatchUpdate => ({ status: "ok", view: { ...CALM, ...patch }, alerts });
const settle = () => new Promise((done) => setImmediate(done));

function guard(helper = true, answers: Outcome["status"][] = []) {
  const said: string[] = [];
  let send: (u: WatchUpdate) => void = () => {};
  let freezes = 0;
  let over = false;
  let pass: (() => void) | null = null;
  void keepWatch({
    watch: (onUpdate) => { send = onUpdate; return () => {}; },
    freeze: async () => {
      freezes += 1;
      if (answers[freezes - 1] === "problem") return { status: "problem", reason: "rpc", detail: "The network did not answer.", retryable: true };
      await new Promise<void>((done) => { pass = done; });
      return { status: "accepted", proof: { kind: "ledger", hash: "", url: "", succeeded: true }, sponsoredBy: "" };
    },
    say: (line) => void said.push(line),
  }, helper).then(() => { over = true; });
  return {
    see: async (u: WatchUpdate) => { const from = said.length; send(u); await settle(); return said.slice(from); },
    freezes: () => freezes, land: () => pass!(), over: () => over,
  };
}

test("a link from the app, a stranger's link and an address are understood, and nothing else is", () => {
  const key = toBase64Url(KEY);
  for (const text of [`https://vault.example/#watch/${VAULT}/${key}`, `  http://localhost:8788/#watch/${VAULT}/${key}\n`, `${VAULT}/${key}`]) assert.deepEqual(readLink(text), { address: VAULT, key: KEY }, text);
  for (const text of [`https://vault.example/#watch/${VAULT}`, VAULT]) assert.deepEqual(readLink(text), { address: VAULT, key: null }, text);
  const account = `G${VAULT.slice(1)}`;
  for (const text of [`${account}/${key}`, `${account} ${key}`, `${account}  ${"ff".repeat(32)}\n`, `${account} ${"FF".repeat(32)}`]) assert.deepEqual(readLink(text), { address: account, key: KEY }, text);
  assert.deepEqual(readLink(account), { address: account, key: null });
  for (const text of ["", "hello", `${account} hello`, `${account} ${"ff".repeat(31)}`, `S${VAULT.slice(1)}`, VAULT.slice(1), `https://vault.example/${VAULT}`, `${VAULT}/${key}x`, `${VAULT}/${key.slice(1)}`, `${VAULT}/`]) assert.equal(readLink(text), null, text);
});

test("it says each thing once, and that all is well again", async () => {
  const g = guard();
  assert.deepEqual(await g.see(ok()), ["$100 in the vault. Nothing is leaving."]);
  assert.deepEqual(await g.see(ok()), []);
  assert.deepEqual(await g.see({ status: "problem", reason: "rpc", detail: "The network did not answer." }), ["Cannot check right now. The network did not answer."]);
  assert.deepEqual(await g.see({ status: "problem", reason: "rpc", detail: "The network did not answer." }), []);
  assert.deepEqual(await g.see(ok()), ["$100 in the vault. Nothing is leaving."]);
  const queue: WatchView["queue"] = [{ id: 1, kind: "transfer", label: "", usdCents: 8_500, executableAtLedger: NOW + 120 }];
  assert.deepEqual(await g.see(ok({ queue }, [{ kind: "transfer-queued", id: "transfer:1", label: "", usdCents: 8_500, executableAtLedger: NOW + 120 }])),
    ["Money is leaving the vault. $85 is waiting. It leaves in 10 minutes unless someone freezes the vault."]);
  assert.deepEqual(await g.see(ok({ queue })), []);
  assert.deepEqual(await g.see(ok()), ["$100 in the vault. Nothing is leaving."]);
  assert.equal(g.freezes(), 0, "it is not for this computer to say whether a payment is right");
});

test("after a hidden alarm it freezes the vault when it is time, once, and not before", async () => {
  const g = guard();
  const [line] = await g.see(ok({ hidden: HIDDEN }, [alarm]));
  assert.match(line!, /^The alarm PIN was used\. Someone may be forcing the owner to pay \$85\. Do not call or message their phone\. .*The vault freezes by itself in 8 minutes/);
  assert.deepEqual(await g.see(ok({ hidden: HIDDEN, latestLedger: NOW + 89 })), []);
  assert.equal(g.freezes(), 0);
  assert.deepEqual(await g.see(ok({ hidden: HIDDEN, latestLedger: NOW + 90 })), ["Freezing the vault."]);
  assert.deepEqual(await g.see(ok({ hidden: HIDDEN, latestLedger: NOW + 92 })), []);
  assert.equal(g.freezes(), 1);
  g.land();
  assert.match((await g.see(ok({ freeze: "panic", forced: true }, [{ kind: "forced", id: "forced", label: "", usdCents: null, executableAtLedger: null }])))[0]!, /^The alarm PIN froze the vault\. .*The money is safe\.$/);
  assert.deepEqual(await g.see(ok({ freeze: "panic", forced: true })), []);
  assert.equal(g.freezes(), 1);
});

test("it says where the phone was, each new place once", async () => {
  const g = guard();
  const at = (lat: number, ledger: number) => ({ lat, lon: 36.8172, within: 100, ledger });
  const first = await g.see(ok({ hidden: HIDDEN, places: [at(-1.2894, NOW - 1)] }, [alarm]));
  assert.equal(first[1], "The phone was at -1.2894, 36.8172, within about 100 metres. Give this to the police: https://www.google.com/maps/search/?api=1&query=-1.2894%2C36.8172");
  assert.deepEqual(await g.see(ok({ hidden: HIDDEN, places: [at(-1.2894, NOW - 1)] })), []);
  assert.match((await g.see(ok({ hidden: HIDDEN, places: [at(-1.3001, NOW + 5), at(-1.2894, NOW - 1)] }))).join(), /^The phone was at -1\.3001, 36\.8172/);
});

test("a freeze that does not go through is tried again", async () => {
  const g = guard(true, ["problem", "problem"]);
  await g.see(ok({ hidden: HIDDEN }, [alarm]));
  const failed = "Not frozen yet, trying again. The network did not answer.";
  assert.deepEqual(await g.see(ok({ hidden: HIDDEN, latestLedger: NOW + 90 })), ["Freezing the vault.", failed]);
  assert.deepEqual(await g.see(ok({ hidden: HIDDEN, latestLedger: NOW + 92 })), [failed]);
  await g.see(ok({ hidden: HIDDEN, latestLedger: NOW + 94 }));
  assert.equal(g.freezes(), 3);
});

test("it says when its key does not fit, and stops when there is no vault", async () => {
  const g = guard();
  const [misfit, calm] = await g.see(ok({ helper: false }));
  assert.match(misfit!, /^The key in this link does not fit the vault any more/);
  assert.equal(calm, "$100 in the vault. Nothing is leaving.");
  assert.deepEqual(await g.see(ok({ helper: false })), []);
  assert.equal(g.over(), false);
  assert.deepEqual(await g.see({ status: "problem", reason: "not-a-vault", detail: "There is no vault of this app at that address." }), ["There is no vault of this app at that address."]);
  assert.equal(g.over(), true);
  assert.deepEqual(await guard(false).see(ok({ helper: false })), ["$100 in the vault. Nothing is leaving."], "a stranger's link has none");
});
