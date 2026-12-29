// A guarded vault: the alarm that only its helpers hear, and the freeze before the money can leave.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CODES } from "../src/guard";
import { LIMITS, type VaultRecord } from "../src/hub";
import { WORDS } from "../src/telegram";
import { toBase64Url } from "../src/validate";
import { calm, endpointOf, vaultAddress, world, ORIGIN } from "./fake";

const VAULT = vaultAddress(0);
const [HELPER, STRANGER] = [endpointOf("helper"), endpointOf("stranger")];
const seedOf = (n: number) => new Uint8Array(32).fill(n + 1);
const SEED = seedOf(0);
const text = toBase64Url(SEED);

/** A vault that is guarded since its phone made it, a helper, and somebody who only has the public link. */
async function guarded(patch = {}) {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm({ alarmSeed: SEED, ...patch }));
  assert.equal((await w.post("/guard", { vault: VAULT, seed: text })).status, 200);
  assert.equal((await w.subscribe(VAULT, "helper", SEED)).status, 200);
  assert.equal((await w.subscribe(VAULT, "stranger")).status, 200);
  /** As many rounds as said. Returns what each of the two heard. */
  const rounds = async (n: number) => {
    const heard: Record<string, string[]> = { [HELPER]: [], [STRANGER]: [] };
    for (let i = 0; i < n; i++) for (const m of await w.tick()) heard[m.to]!.push(m.kind);
    return { helper: heard[HELPER]!, stranger: heard[STRANGER]! };
  };
  return { ...w, vault: w.rpc.vaults.get(VAULT)!, rounds, record: () => w.store.data.get(`vault:${VAULT}`) as VaultRecord };
}

test("the helper hears at once, nobody else does, and the vault is frozen before the money can leave", async () => {
  const w = await guarded();
  const answer = await w.guarded(VAULT);
  assert.equal(answer, '{"ok":true,"guarded":true}');
  const sent = w.rpc.ledger;
  w.rpc.pay(VAULT, { at: sent + 120, alarm: true });
  const first = await w.tick();
  assert.deepEqual(first.filter((m) => m.to === STRANGER).map((m) => m.kind), ["transfer-queued"]);
  const [queued, alarm] = first.filter((m) => m.to === HELPER) as unknown as Array<{ kind: string; amount: number; at: number }>;
  assert.deepEqual([queued!.kind, alarm!.kind, alarm!.amount], ["transfer-queued", "hidden-alarm", 8500]);
  // Three quarters of the wait after the payment: 90 of 120 ledgers. This round is 4 ledgers after it.
  assert.equal(alarm!.at, w.clock.now + 86 * 5_000);

  let heard = { helper: [] as string[], stranger: [] as string[] };
  while (!w.freezes.length) {
    assert.equal(w.vault.freeze, 0);
    assert.equal(await w.guarded(VAULT), answer, "whoever asks learns nothing");
    const more = await w.rounds(1);
    heard = { helper: [...heard.helper, ...more.helper], stranger: [...heard.stranger, ...more.stranger] };
  }
  assert.deepEqual(w.freezes, [{ vault: VAULT, ledger: sent + 92 }]);
  assert.ok(!heard.stranger.includes("hidden-alarm") && !heard.stranger.includes("forced"), `${heard.stranger}`);
  const after = await w.rounds(2);
  assert.deepEqual([after.helper, after.stranger], [["forced"], ["forced"]], "a freeze is public, so now everybody hears");
  assert.equal(w.freezes.length, 1);
  assert.equal(w.record().guard!.alarm, undefined);
  assert.equal(await w.guarded(VAULT), answer);
});

test("an ordinary payment is left alone, and nobody hears of an alarm", async () => {
  const w = await guarded();
  w.rpc.pay(VAULT, { at: w.rpc.ledger + 120 });
  w.rpc.pay(VAULT, { cents: 500 });
  const heard = await w.rounds(45);
  assert.deepEqual(new Set([...heard.helper, ...heard.stranger]), new Set(["transfer-queued"]));
  assert.deepEqual([w.freezes.length, w.vault.freeze], [0, 0]);
  assert.equal(w.record().guard!.looked >= 1000, true);
  const { looks } = w.rpc;
  await w.rounds(3);
  assert.equal(w.rpc.looks, looks, "a vault that has not changed is not searched again");
});

test("an alarm in a small payment freezes the vault too, before the day's limit starts again", async () => {
  const w = await guarded();
  const sent = w.rpc.ledger;
  w.rpc.pay(VAULT, { cents: 1000, alarm: true });
  assert.deepEqual((await w.rounds(1)).helper, ["hidden-alarm"]);
  w.rpc.ledger = sent + 1 + 17_280 - 720 - 8;
  await w.rounds(1);
  assert.equal(w.freezes.length, 0);
  await w.rounds(1);
  assert.equal(w.freezes.length, 1);
});

test("more payments after the alarm only move the freeze forward", async () => {
  const w = await guarded();
  const sent = w.rpc.ledger;
  w.rpc.pay(VAULT, { cents: 1000, alarm: true });
  await w.rounds(1);
  w.rpc.pay(VAULT, { at: w.rpc.ledger + 120 });
  await w.rounds(1);
  const { freezeAt } = w.record().guard!.alarm!;
  assert.ok(freezeAt > sent + 80 && freezeAt < sent + 124, `${freezeAt - sent}`);
  while (!w.freezes.length) await w.rounds(1);
  assert.ok(w.rpc.ledger < sent + 124);
});

test("only the alarm key opens this door", async () => {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm({ alarmSeed: SEED }));
  w.rpc.vaults.set(vaultAddress(1), calm());
  const ask = async (path: string, body: object, options = {}) => { const r = await w.post(path, body, options); return [r.status, r.body!.error]; };
  for (const path of ["/guard", "/chat-code"]) {
    assert.deepEqual(await ask(path, { vault: VAULT, seed: toBase64Url(seedOf(5)) }), [403, "wrong-seed"]);
    assert.deepEqual(await ask(path, { vault: vaultAddress(1), seed: text }), [403, "wrong-seed"], "a vault without an alarm PIN");
    assert.deepEqual(await ask(path, { vault: vaultAddress(2), seed: text }), [404, "not-a-vault"]);
    for (const seed of [undefined, null, "", "x", `${text}A`, 7, [text]]) assert.deepEqual(await ask(path, { vault: VAULT, seed }), [400, "bad-seed"]);
    assert.deepEqual(await ask(path, { vault: VAULT, seed: text }, { origin: null }), [403, "origin"]);
  }
  assert.equal((await w.subscribe(VAULT, 1, seedOf(5))).status, 403);
  assert.equal(await w.guarded(VAULT), '{"ok":true,"guarded":false}');
  assert.equal(await w.guarded("nonsense"), '{"ok":false,"error":"bad-vault"}');
  assert.equal(w.store.data.size, 0);
  const stranger = await w.hub.handle(new Request(`https://push.example/guard?vault=${VAULT}`), "10.9.9.9");
  assert.equal(stranger.status, 403);
  assert.equal((await w.hub.handle(new Request("https://push.example/subscribe", { headers: { Origin: ORIGIN } }), "10.9.9.9")).status, 405);
});

test("yes means that the guard can act now: it has the key, and it sees the network", async () => {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm({ alarmSeed: SEED }));
  await w.post("/guard", { vault: VAULT, seed: text });
  const yes = '{"ok":true,"guarded":true}';
  const no = '{"ok":true,"guarded":false}';
  assert.equal(await w.guarded(VAULT), yes, "even before its first round");
  w.rpc.broken = "down";
  assert.equal(await w.guarded(VAULT), no, "it cannot reach the network");
  await w.tick();
  assert.equal(await w.guarded(VAULT), no);
  w.rpc.broken = null;
  await w.tick();
  assert.equal(await w.guarded(VAULT), yes);

  // It lasts seven days from the last time somebody asked, with nobody subscribed.
  w.clock.now += LIMITS.lifetimeMs - 100_000;
  await w.tick();
  assert.equal(await w.guarded(VAULT), yes);
  w.clock.now += LIMITS.lifetimeMs - 60_000;
  assert.equal(await w.guarded(VAULT), yes, "asking renewed it");
  w.clock.now += LIMITS.lifetimeMs + 1;
  assert.equal(await w.guarded(VAULT), no);
  await w.tick();
  assert.equal(w.store.data.size, 0, "the key is deleted with it");
  assert.equal(w.store.alarmAt, null);
});

test("a vault with a new alarm PIN is not guarded by the old one", async () => {
  const w = await guarded();
  await w.rounds(1);
  w.vault.alarmSeed = seedOf(3);
  await w.rounds(1);
  assert.equal(await w.guarded(VAULT), '{"ok":true,"guarded":false}');
  assert.equal((await w.post("/guard", { vault: VAULT, seed: toBase64Url(seedOf(3)) })).status, 200);
  assert.equal(await w.guarded(VAULT), '{"ok":true,"guarded":true}');
});

test("a freeze that fails is tried again every round, and holds up no news", async () => {
  const w = await guarded();
  w.freezing.stuck = true;
  const executable = w.rpc.ledger + 120;
  w.rpc.pay(VAULT, { at: executable, alarm: true });
  while (!w.freezes.length) await w.rounds(1);
  w.vault.changes = [4];
  const heard = await w.rounds(2);
  assert.ok(heard.stranger.includes("change-queued"));
  assert.equal(w.freezes.length, 3);
  w.freezing.stuck = false;
  await w.rounds(1);
  assert.equal(w.vault.freeze, 2);
  assert.ok(w.rpc.ledger < executable, "still in time");
});

test("somebody else froze it first: there is nothing left to do, and an alarm from before is over once it is opened", async () => {
  const w = await guarded();
  w.rpc.pay(VAULT, { at: w.rpc.ledger + 120, alarm: true });
  await w.rounds(1);
  Object.assign(w.vault, { freeze: 2, transfers: [], frozenBy: ["card"] });
  assert.deepEqual((await w.rounds(1)).helper, ["frozen"]);
  await w.rounds(30);
  assert.equal(w.freezes.length, 0);
  Object.assign(w.vault, { freeze: 0, frozenBy: ["card", "opened"] });
  await w.rounds(1);
  w.vault.frozenBy = [];
  w.rpc.pay(VAULT, { cents: 100 });
  await w.rounds(30);
  assert.deepEqual([w.freezes.length, w.record().guard!.alarm], [0, undefined]);
  // And the next one counts again.
  w.rpc.pay(VAULT, { cents: 100, alarm: true });
  assert.deepEqual((await w.rounds(1)).helper, ["hidden-alarm"]);
});

test("a helper who joins late hears of an alarm that is still hidden, and a stranger does not", async () => {
  const w = await guarded();
  w.rpc.pay(VAULT, { at: w.rpc.ledger + 120, alarm: true });
  await w.rounds(10);
  await w.subscribe(VAULT, "late-helper", SEED);
  await w.subscribe(VAULT, "late-stranger");
  const heard = await w.tick();
  const [queued, alarm] = heard.filter((m) => m.to === endpointOf("late-helper")) as unknown as Array<{ kind: string; at: number }>;
  assert.deepEqual([queued!.kind, alarm!.kind], ["transfer-queued", "hidden-alarm"]);
  assert.ok(alarm!.at < w.clock.now + 50 * 5_000 && queued!.at < w.clock.now + 80 * 5_000, "counted from now, not from when it began");
  assert.deepEqual(heard.filter((m) => m.to === endpointOf("late-stranger")).map((m) => m.kind), ["transfer-queued"]);
});

test("a guard that was lost is put back by the helper's page, and finds the alarm it missed", async () => {
  const w = await guarded();
  w.rpc.pay(VAULT, { at: w.rpc.ledger + 120, alarm: true });
  w.store.data.clear();
  w.rpc.ledger += 40;
  await w.subscribe(VAULT, "helper", SEED);
  assert.deepEqual((await w.rounds(1)).helper, ["transfer-queued", "hidden-alarm"]);
});

test("a helper on Telegram: a link that works once, a ring that only they get, and a button that freezes the vault", async () => {
  const w = await guarded();
  const code = async () => (await w.post("/chat-code", { vault: VAULT, seed: text })).body!.code!;
  const link = await code();
  assert.match(link, /^[0-9a-f]{32}$/);
  assert.equal((await w.type(1, `/start ${link}`)).body.text, WORDS.helping);
  assert.equal((await w.type(2, `/start ${link}`)).body.text, WORDS.used, "whoever finds the link later gets nothing");
  const old = await code();
  w.clock.now += CODES.lifetimeMs;
  assert.equal((await w.type(2, `/start ${old}`)).body.text, WORDS.used);
  assert.equal((await w.type(2, `/start ${VAULT}`)).body.text, WORDS.watching);
  assert.equal((await w.tap(1, VAULT, "freeze")).body.text, WORDS.calm, "nothing to freeze");

  w.rpc.pay(VAULT, { at: w.rpc.ledger + 120, alarm: true });
  await w.rounds(2);
  const told = (chat: number) => w.chats.filter((c) => c.chat === chat && c.text.startsWith("The alarm PIN was used"));
  assert.equal(told(1).length, 2, "it rings every round");
  assert.deepEqual(told(1)[0]!.buttons, ["Freeze the vault now", "I’ve seen it", "Open the vault’s page"]);
  assert.match(told(1)[0]!.text, /\$85.*Do not call or message their phone.*freezes by itself in 7 minutes/s);
  assert.equal(told(2).length, 0);
  assert.equal((await w.tap(2, VAULT, "freeze")).body.text, WORDS.calm, "a stranger's tap tells them nothing and freezes nothing");
  await w.rounds(1);
  assert.equal(w.freezes.length, 0);
  await w.tap(1, VAULT);
  const before = told(1).length;
  await w.rounds(3);
  assert.equal(told(1).length, before, "seen");
  assert.equal((await w.tap(1, VAULT, "freeze")).body.text, WORDS.freezing);
  assert.ok(w.store.alarmAt! <= w.clock.now, "at once, not at the next round");
  await w.rounds(1);
  assert.equal(w.freezes.length, 1);
  await w.rounds(1);
  assert.match(w.chats.filter((c) => c.chat === 1).at(-1)!.text, /The alarm PIN froze the vault/);
});

test("there is room for a number of guards and links, and what is over makes room", async () => {
  const w = await world();
  for (let i = 0; i <= LIMITS.guards; i++) w.rpc.vaults.set(vaultAddress(i), calm({ alarmSeed: SEED }));
  const ask = async (i: number) => (await w.post("/guard", { vault: vaultAddress(i), seed: text })).status;
  for (let i = 0; i < LIMITS.guards; i++) assert.equal(await ask(i), 200);
  assert.equal(await ask(LIMITS.guards), 409);
  assert.equal(await ask(0), 200, "renewing takes no room");
  assert.equal((await w.subscribe(vaultAddress(LIMITS.guards), 1, SEED)).status, 200, "alerts still work without a guard");
  for (let i = 0; i < CODES.most; i++) assert.equal((await w.post("/chat-code", { vault: VAULT, seed: text })).status, 200);
  assert.equal((await w.post("/chat-code", { vault: VAULT, seed: text })).status, 409);
  w.clock.now += CODES.lifetimeMs;
  assert.equal((await w.post("/chat-code", { vault: VAULT, seed: text })).status, 200);
  assert.equal([...w.store.data.keys()].filter((k) => k.startsWith("code:")).length, 1);
});

test("whatever happens at once, a round stays inside the 50 requests of the smallest plan, and every vault gets its turn", async () => {
  const w = await world();
  const vaults = Array.from({ length: 9 }, (_, i) => vaultAddress(i));
  for (const [i, vault] of vaults.entries()) {
    w.rpc.vaults.set(vault, calm({ alarmSeed: seedOf(i) }));
    assert.equal((await w.subscribe(vault, `h${i}`, seedOf(i))).status, 200);
    for (let n = 0; n < 5; n++) assert.equal((await w.subscribe(vault, `s${i}-${n}`)).status, 200);
  }
  await w.tick();
  const start = w.rpc.ledger;
  for (const vault of vaults) for (let n = 0; n < 5; n++) w.rpc.pay(vault, { at: start + 120, alarm: n === 4 });
  let most = 0;
  const hidden = new Set<string>();
  for (let i = 0; i < 36; i++) {
    const before = w.rpc.calls.length + w.rpc.looks + w.pushes.length;
    const freezes = w.freezes.length;
    for (const m of await w.tick()) if (m.kind === "hidden-alarm") hidden.add(m.to);
    const used = w.rpc.calls.length + w.rpc.looks + w.pushes.length - before + (w.freezes.length - freezes) * LIMITS.requestsPerFreeze;
    most = Math.max(most, used);
  }
  assert.ok(most <= 50, `${most}`);
  assert.equal(hidden.size, vaults.length);
  assert.ok(vaults.every((v) => w.rpc.vaults.get(v)!.freeze === 2));
  // One a round, so the last of nine at once is frozen two and a half minutes after the first.
  assert.ok(w.freezes.at(-1)!.ledger < start + 130, `${w.freezes.at(-1)!.ledger - start}`);
});
