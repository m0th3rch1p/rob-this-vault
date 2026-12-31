// The Durable Object's logic against an in-memory store, clock, chain and push service.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PER_MINUTE } from "../src/front";
import { Hub, LIMITS, type VaultRecord } from "../src/hub";
import { MAILBOX } from "../src/mailbox";
import { calm, endpointOf, device, vaultAddress, world, ORIGIN } from "./fake";

const VAULT = vaultAddress(0);
const theft = { id: 3, cents: 8500, at: 1100 };

async function watched(patch = {}) {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm(patch));
  assert.equal((await w.subscribe(VAULT)).status, 200);
  const vault = w.rpc.vaults.get(VAULT)!;
  return { ...w, vault, record: () => w.store.data.get(`vault:${VAULT}`) as VaultRecord | undefined };
}

test("state that was already there is not news, but money already waiting is, once", async () => {
  const w = await watched({ freeze: 2, recovery: 2000, changes: [1] });
  assert.deepEqual(await w.kinds(), []);
  assert.deepEqual(await w.kinds(), []);

  const t = await watched({ transfers: [theft] });
  assert.deepEqual(await t.tick(), [{ to: endpointOf(1), kind: "transfer-queued", amount: 8500, at: 1_800_000_500_000, item: 3, vault: VAULT }]);
  assert.deepEqual(await t.kinds(), []);
  await t.subscribe(VAULT);
  assert.deepEqual(await t.kinds(), [], "renewing does not repeat it");
});

test("approvals wait in a mailbox for a day, and strangers can only take up room", async () => {
  const w = await world();
  const box = "0123456789abcdef0123456789abcdef";
  const at = (path: string, init: RequestInit = {}) => w.hub.handle(new Request(`https://push.example${path}`, init), "10.0.0.1");
  const leave = (note: unknown, to = box, origin = ORIGIN) => at(`/mailbox/${to}`, { method: "POST", headers: { Origin: origin }, body: JSON.stringify({ note }) });
  const read = async (id = box) => ((await (await at(`/mailbox/${id}`)).json()) as { notes: string[] }).notes;
  assert.deepEqual(await read(), []);
  assert.equal((await leave("first")).status, 200);
  assert.equal((await leave("first")).status, 200, "the same note again is one note");
  assert.deepEqual(await read(), ["first"]);
  for (const bad of ["", "a b", "x".repeat(MAILBOX.noteChars + 1), 7, null]) assert.equal((await leave(bad)).status, 400);
  assert.equal((await leave("x".repeat(9_000))).status, 413);
  assert.equal((await leave("x", box, "https://elsewhere.example")).status, 403);
  for (const wrong of ["", "short", box.toUpperCase(), `${box}/x`]) assert.equal((await at(`/mailbox/${wrong}`)).status, 404);
  assert.equal((await at(`/mailbox/${box}`, { method: "DELETE" })).status, 405);
  w.clock.now += 61_000;
  for (let i = 1; i < MAILBOX.notes; i++) assert.equal((await leave(`note${i}`)).status, 200);
  assert.equal((await leave("one-more")).status, 409);
  w.clock.now += MAILBOX.lifetimeMs;
  assert.deepEqual(await read(), []);
  assert.equal((await leave("later", "f".repeat(32))).status, 200);
  assert.equal(w.store.data.has(`box:${box}`), false, "what expired is thrown out");
});

test("a theft from queue to collection, then a freeze and a recovery", async () => {
  const w = await watched();
  w.vault.transfers = [theft];
  assert.deepEqual(await w.kinds(), ["transfer-queued"]);
  assert.deepEqual(await w.kinds(), []);
  w.rpc.ledger = 1100;
  Object.assign(w.vault, { transfers: [], cents: 1500 });
  assert.deepEqual(await w.kinds(), ["collected"]);
  w.vault.changes = [5];
  assert.deepEqual(await w.kinds(), ["change-queued"]);
  Object.assign(w.vault, { changes: [], freeze: 2 });
  assert.deepEqual(await w.kinds(), ["frozen"]);
  w.vault.recovery = 2000;
  assert.deepEqual(await w.kinds(), ["recovery-started"]);
  Object.assign(w.vault, { recovery: null, freeze: 0, owner: 7 });
  assert.deepEqual(await w.kinds(), ["recovered"]);
  w.vault.freeze = 2;
  assert.deepEqual(await w.kinds(), ["frozen"], "a new freeze is new news");
});

test("the alarm PIN's freeze is told apart from the card's, from public records alone", async () => {
  const w = await watched({ alarmPin: true });
  Object.assign(w.vault, { freeze: 2, frozenBy: ["alarm"] });
  assert.deepEqual(await w.kinds(), ["forced"], "one message, not two");
  const { looks } = w.rpc;
  assert.deepEqual(await w.kinds(), []);
  assert.equal(w.rpc.looks, looks, "nobody asks again once it is known");
  Object.assign(w.vault, { freeze: 0, frozenBy: ["alarm", "opened"] });
  assert.deepEqual(await w.kinds(), ["unfrozen"]);
  Object.assign(w.vault, { freeze: 2, frozenBy: ["alarm", "opened", "card"] });
  assert.deepEqual(await w.kinds(), ["frozen"], "an older alarm says nothing about this freeze");
  w.vault.frozenBy = ["alarm", "opened", "card", "alarm"];
  assert.deepEqual(await w.kinds(), ["forced"], "the alarm PIN on a vault the card has already frozen still calls for help");
  await w.subscribe(VAULT);
  assert.deepEqual(await w.kinds(), [], "someone renewing does not repeat it");

  const slow = await watched({ alarmPin: true });
  Object.assign(slow.vault, { freeze: 2, frozenBy: "unknown" });
  assert.deepEqual(await slow.kinds(), ["frozen"], "the plain news does not wait");
  slow.vault.frozenBy = ["alarm"];
  assert.deepEqual(await slow.kinds(), ["forced"]);

  const card = await watched();
  card.vault.freeze = 2;
  assert.deepEqual(await card.kinds(), ["frozen"]);
  assert.equal(card.rpc.looks, 0, "a vault without an alarm PIN costs nothing");
});

test("looking for alarms takes turns and leaves room for the messages", async () => {
  const w = await world();
  const vaults = Array.from({ length: 7 }, (_, i) => vaultAddress(i));
  for (const [i, vault] of vaults.entries()) {
    w.rpc.vaults.set(vault, calm({ alarmPin: true }));
    assert.equal((await w.subscribe(vault, i + 1)).status, 200);
  }
  for (const vault of vaults) Object.assign(w.rpc.vaults.get(vault)!, { freeze: 2, frozenBy: ["alarm"] });
  const heard: string[] = [];
  for (let i = 0; i < 4; i++) heard.push(...(await w.tick()).filter((m) => m.kind === "forced").map((m) => m.vault));
  assert.deepEqual([...heard].sort(), [...vaults].sort());
});

test("failed, malformed, missing, archived and older answers neither lose nor repeat an alert", async () => {
  const w = await watched();
  w.vault.transfers = [theft];
  for (const broken of ["down", { body: null }, { body: { result: { latestLedger: 2000, entries: [] } } }] as const) {
    w.rpc.broken = broken;
    assert.deepEqual(await w.kinds(), []);
    assert.equal(w.store.alarmAt, w.clock.now + LIMITS.pollMs, "the chain goes on");
  }
  w.rpc.broken = null;
  w.vault.liveUntil = 1;
  assert.deepEqual(await w.kinds(), [], "archived");
  delete w.vault.liveUntil;
  assert.deepEqual(await w.kinds(), ["transfer-queued"]);

  // A lagging server: the vault as it was before the queue, at an earlier ledger.
  w.vault.transfers = [];
  w.rpc.ledger = 500;
  assert.deepEqual(await w.kinds(), []);
  w.rpc.ledger = 1200;
  w.vault.transfers = [theft];
  assert.deepEqual(await w.kinds(), [], "still the same item");
});

test("an alert the push service did not take is sent again, a delivered one is not", async () => {
  const w = await watched();
  w.answers.set(endpointOf(1), "down");
  w.vault.freeze = 2;
  assert.deepEqual(await w.kinds(), ["frozen"]);
  assert.equal(w.record()!.subscribers[0]!.outbox.length, 1);
  w.answers.set(endpointOf(1), 500);
  assert.deepEqual(await w.kinds(), ["frozen"]);
  assert.deepEqual(await w.kinds(), [], "backing off");
  w.answers.delete(endpointOf(1));
  assert.deepEqual(await w.kinds(), ["frozen"]);
  assert.deepEqual(await w.kinds(), []);
  assert.equal(w.record()!.subscribers[0]!.outbox.length, 0);
});

test("a message survives a restart of the object", async () => {
  const w = await watched({ transfers: [theft] });
  w.clock.now += LIMITS.apartMs;
  await new Hub(w.deps).alarm();
  assert.deepEqual((await w.opened()).map((m) => m.kind), ["watching", "transfer-queued"]);
});

test("a browser gets one message at a time, the call for help first, because a phone can lose one of two that come together", async () => {
  const w = await world();
  const [payments, forced] = [vaultAddress(1), vaultAddress(2)];
  w.rpc.vaults.set(payments, calm());
  w.rpc.vaults.set(forced, calm({ alarmPin: true }));
  for (const vault of [payments, forced]) assert.equal((await w.subscribe(vault)).status, 200);
  assert.equal((await w.type(7, `/start ${payments}`)).status, 200);
  Object.assign(w.rpc.vaults.get(payments)!, { transfers: [theft, { ...theft, id: 4 }], changes: [1] });
  Object.assign(w.rpc.vaults.get(forced)!, { freeze: 2, frozenBy: ["alarm"] });
  const rounds: string[][] = [];
  for (let i = 0; i < 5; i++) rounds.push(await w.kinds());
  assert.deepEqual(rounds, [["forced"], ["transfer-queued"], ["transfer-queued"], ["change-queued"], []]);
  assert.equal(w.chats.filter((c) => c.text.startsWith("Money is leaving")).length, 2 * 5, "a chat loses nothing, and gets everything at once");

  // The first message comes with the subscription, so the next one waits too.
  const late = await watched({ transfers: [theft] });
  assert.equal(late.store.alarmAt, late.clock.now + LIMITS.apartMs);
  await late.hub.alarm();
  assert.deepEqual((await late.opened()).map((m) => m.kind), ["watching"]);
  assert.deepEqual(await late.kinds(LIMITS.apartMs), ["transfer-queued"]);
});

test("a call for help does not wait behind news that could not be sent", async () => {
  const w = await watched({ alarmPin: true });
  w.answers.set(endpointOf(1), 500);
  w.vault.changes = [7];
  for (let i = 0; i < 4; i++) await w.tick();
  w.answers.delete(endpointOf(1));
  Object.assign(w.vault, { freeze: 2, frozenBy: ["alarm"] });
  assert.deepEqual(await w.kinds(), ["forced"], "the other one is still backing off");
});

test("someone joining does not swallow news for those already watching", async () => {
  const w = await watched();
  w.vault.freeze = 2;
  w.rpc.ledger += 1;
  await w.subscribe(VAULT, 2);
  assert.deepEqual((await w.tick()).map((m) => [m.to, m.kind]), [[endpointOf(1), "frozen"]]);
});

test("what still matters is said again, and not once it is over", async () => {
  const over = async (w: Awaited<ReturnType<typeof watched>>, rounds: number) => {
    const said: string[] = [];
    for (let i = 0; i < rounds; i++) for (const m of await w.tick()) said.push(`${Math.round((w.clock.now - 1_800_000_000_000) / 60_000)} min ${m.kind}`);
    return said;
  };
  // Ten minutes to wait, as in the demo: 120 ledgers.
  const waiting = () => ({ transfers: [{ ...theft, at: 1120 }] });
  assert.deepEqual(await over(await watched(waiting()), 28), ["0 min transfer-queued", "5 min transfer-queued", "8 min transfer-queued"]);

  const day = await watched({ transfers: [{ ...theft, at: 1000 + 17_280 }] });
  const hours: number[] = [];
  for (let i = 1; i <= 48; i++) if ((await day.kinds(30 * 60_000)).length) hours.push(i / 2);
  assert.deepEqual(hours, [0.5, 1, 6, 12, 20], "at the first look, then through the day");

  const stopped = await watched(waiting());
  assert.deepEqual(await over(stopped, 5), ["0 min transfer-queued"]);
  Object.assign(stopped.vault, { transfers: [], freeze: 2 });
  assert.deepEqual(await over(stopped, 40), ["2 min frozen"], "the reminders are gone with the payment");
  assert.equal(stopped.record()!.subscribers[0]!.outbox.length, 0);

  const forced = await watched({ alarmPin: true });
  Object.assign(forced.vault, { freeze: 2, frozenBy: ["alarm"] });
  assert.deepEqual(await over(forced, 40), ["0 min forced", "2 min forced", "10 min forced"]);
  Object.assign(forced.vault, { freeze: 0, frozenBy: ["alarm", "opened"] });
  assert.deepEqual(await over(forced, 60), ["14 min unfrozen"], "safe again: the last reminder is not sent");
});

test("a reminder for later does not hold up other news", async () => {
  const w = await watched({ transfers: [{ ...theft, at: 1120 }] });
  assert.deepEqual(await w.kinds(), ["transfer-queued"]);
  w.vault.changes = [7];
  assert.deepEqual(await w.kinds(), ["change-queued"]);
});

test("one stale alert is dropped after a day", async () => {
  const w = await watched();
  w.answers.set(endpointOf(1), 500);
  w.vault.freeze = 2;
  await w.tick();
  assert.deepEqual(await w.kinds(LIMITS.messageMs + 1), []);
  assert.equal(w.record()!.subscribers[0]!.outbox.length, 0);
});

test("a subscription the push service calls gone is deleted, and the alarm stops with the last one", async () => {
  for (const status of [404, 410]) {
    const w = await watched();
    await w.tick(60_000);
    w.answers.set(endpointOf(1), status);
    w.vault.freeze = 2;
    await w.tick();
    assert.equal(w.record(), undefined);
    assert.equal(w.store.alarmAt, null);
  }
});

test("a browser that has only just signed up is not given up when the push service does not know it yet", async () => {
  const w = await watched();
  w.answers.set(endpointOf(1), 410);
  w.vault.freeze = 2;
  await w.tick();
  assert.equal(w.record()!.subscribers.length, 1);
  w.answers.clear();
  assert.deepEqual(await w.kinds(60_000), ["frozen"]);
});

test("subscriptions expire after seven days unless renewed", async () => {
  const w = await watched();
  await w.subscribe(VAULT, 2);
  await w.tick(LIMITS.lifetimeMs - 100_000);
  await w.subscribe(VAULT, 2);
  await w.tick(200_000);
  assert.deepEqual(w.record()!.subscribers.map((s) => s.endpoint), [endpointOf(2)]);
  await w.tick(LIMITS.lifetimeMs);
  assert.equal(w.record(), undefined);
  assert.equal(w.store.alarmAt, null);
});

test("the alarm runs only while someone is subscribed", async () => {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm());
  assert.equal(w.store.alarmAt, null);
  await w.subscribe(VAULT);
  assert.equal(w.store.alarmAt, w.clock.now + LIMITS.pollMs);
  assert.equal((await w.post("/unsubscribe", { vault: VAULT, endpoint: endpointOf(1) })).status, 200);
  assert.equal(w.store.alarmAt, null);
  assert.equal(w.store.data.size, 0, "nothing is kept");
  const calls = w.rpc.calls.length;
  await w.hub.alarm();
  assert.equal(w.store.alarmAt, null);
  assert.equal(w.rpc.calls.length, calls);
});

test("only a browser that can be reached gets a place, and it is told so once", async () => {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm());
  for (const answer of [404, 410, 403, 500, "down"] as const) {
    w.answers.set(endpointOf("made-up"), answer);
    const refused = await w.subscribe(VAULT, "made-up");
    assert.deepEqual([refused.status, refused.body!.error], [502, "undeliverable"]);
  }
  assert.equal(w.store.data.size, 0);
  const from = w.pushes.length;
  assert.equal((await w.subscribe(VAULT)).status, 200);
  assert.equal((await w.subscribe(VAULT)).status, 200);
  assert.deepEqual((await w.opened(from)).map((m) => m.kind), ["watching"]);
  // Asked for again, it is a test alert.
  const { json } = w.devices.get(endpointOf(1))!;
  assert.equal((await w.post("/subscribe", { vault: VAULT, subscription: json, hello: true })).status, 200);
  assert.deepEqual((await w.opened(from)).map((m) => m.kind), ["watching", "watching"]);
  assert.equal((w.store.data.get(`vault:${VAULT}`) as VaultRecord).subscribers.length, 1);
});

test("twenty per vault and five hundred in all", async () => {
  const w = await world();
  for (let v = 0; v <= 100; v++) w.rpc.vaults.set(vaultAddress(v), calm());
  const { json } = await device(endpointOf("any"));
  const add = (v: number, n: number) => w.post("/subscribe", { vault: vaultAddress(v), subscription: { ...json, endpoint: endpointOf(`${v}-${n}`) } });
  for (let n = 0; n < LIMITS.perVault; n++) assert.equal((await add(0, n)).status, 200);
  const extra = await add(0, LIMITS.perVault);
  assert.deepEqual([extra.status, extra.body!.error], [409, "vault-full"]);
  assert.equal((await add(0, 0)).status, 200, "renewing is always possible");
  for (let v = 1; v < LIMITS.total / LIMITS.perVault; v++) for (let n = 0; n < LIMITS.perVault; n++) await add(v, n);
  const over = await add(100, 0);
  assert.deepEqual([over.status, over.body!.error], [409, "full"]);
});

test("one browser can watch twenty vaults, and leaves the other places to others", async () => {
  const w = await world();
  for (let v = 0; v <= LIMITS.perBrowser; v++) w.rpc.vaults.set(vaultAddress(v), calm());
  const [one, other] = await Promise.all(["one", "other"].map(async (name) => (await device(endpointOf(name))).json));
  const add = (v: number, subscription = one) => w.post("/subscribe", { vault: vaultAddress(v), subscription });
  for (let v = 0; v < LIMITS.perBrowser; v++) assert.equal((await add(v)).status, 200);
  const over = await add(LIMITS.perBrowser);
  assert.deepEqual([over.status, over.body!.error], [409, "full"]);
  assert.equal((await add(0)).status, 200, "renewing is always possible");
  assert.equal((await add(LIMITS.perBrowser, other)).status, 200);
});

test("one alarm sends no more than its budget, and the rest follow", async () => {
  const w = await world();
  for (let v = 0; v < 12; v++) {
    w.rpc.vaults.set(vaultAddress(v), calm({ transfers: [theft] }));
    for (let n = 0; n < 5; n++) await w.subscribe(vaultAddress(v), `${v}-${n}`);
  }
  // One of them is the look at the vaults itself.
  const budget = LIMITS.requestsPerRound - 1;
  assert.equal((await w.tick()).length, budget);
  assert.equal((await w.tick()).length, 60 - budget);
  assert.equal((await w.tick()).length, 0);
});

test("only real vaults of this app can be watched", async () => {
  const w = await world();
  const { json } = await device(endpointOf(1));
  const ask = (vault: unknown) => w.post("/subscribe", { vault, subscription: json });
  for (const vault of ["nonsense", `C${"B".repeat(55)}`, VAULT.slice(0, -1) + (VAULT.endsWith("A") ? "B" : "A"), "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5", 7, undefined]) {
    assert.equal((await ask(vault)).body!.error, "bad-vault", String(vault));
  }
  assert.equal(w.rpc.calls.length, 0, "a bad address costs no network call");
  assert.equal((await ask(VAULT)).body!.error, "not-a-vault");
  w.rpc.broken = "down";
  const down = await ask(VAULT);
  assert.deepEqual([down.status, down.body!.error], [503, "unavailable"]);
  assert.equal(w.store.data.size, 0);
});

test("push endpoints are limited to the browser vendors", async () => {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm());
  const { json } = await device(endpointOf(1));
  const ask = (patch: object) => w.post("/subscribe", { vault: VAULT, subscription: { ...json, ...patch } });
  for (const endpoint of [
    "http://fcm.googleapis.com/x", "https://example.org/x", "https://fcm.googleapis.com.evil.example/x", "https://evilfcm.googleapis.com/x",
    "https://fcm.googleapis.com:8443/x", `https://user${"@"}fcm.googleapis.com/x`, "https://push.apple.com/x", "https://evil.example/.push.apple.com",
    "https://127.0.0.1/x", "https://localhost/x", `https://fcm.googleapis.com/${"a".repeat(2100)}`, "not a url",
  ]) assert.equal((await ask({ endpoint })).body!.error, "bad-subscription", endpoint);
  for (const keys of [{}, { p256dh: json.keys.p256dh, auth: "short" }, { p256dh: "B".repeat(87), auth: json.keys.auth }]) {
    assert.equal((await ask({ keys })).body!.error, "bad-subscription", JSON.stringify(keys));
  }
  for (const host of ["updates.push.services.mozilla.com", "web.push.apple.com", "db5p.notify.windows.com"]) {
    assert.equal((await ask({ endpoint: `https://${host}/x` })).status, 200, host);
  }
});

test("oversized and unreadable bodies are refused", async () => {
  const w = await world();
  assert.equal((await w.post("/subscribe", "x".repeat(LIMITS.bodyBytes + 1))).status, 413);
  for (const body of ["", "{", "null", "[]"]) assert.equal((await w.post("/subscribe", body)).status, 400, body);
  assert.equal((await w.post("/unsubscribe", { vault: VAULT, endpoint: "https://example.org" })).body!.error, "bad-endpoint");
});

test("only the app and localhost may call from a page", async () => {
  const w = await world();
  for (const origin of [ORIGIN, "http://localhost:8788", "http://localhost"]) {
    assert.equal((await w.post("/unsubscribe", { vault: VAULT, endpoint: endpointOf(1) }, { origin })).headers.get("Access-Control-Allow-Origin"), origin);
  }
  for (const origin of ["https://evil.example", "https://localhost:8788", "http://localhost.evil.example", "null", null]) {
    const answer = await w.post("/unsubscribe", { vault: VAULT, endpoint: endpointOf(1) }, { origin });
    assert.deepEqual([answer.status, answer.headers.get("Access-Control-Allow-Origin")], [403, null], String(origin));
  }
  const preflight = async (origin: string) => w.hub.handle(new Request("https://push.example/subscribe", { method: "OPTIONS", headers: { Origin: origin } }), "1.2.3.4");
  assert.equal((await preflight(ORIGIN)).status, 204);
  assert.equal((await preflight("https://evil.example")).status, 403);
});

test("one caller is slowed down, and no address is stored", async () => {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm());
  const { json } = await device(endpointOf(1));
  const ask = (ip: string) => w.post("/subscribe", { vault: VAULT, subscription: json }, { ip });
  for (let i = 0; i < PER_MINUTE; i++) assert.equal((await ask("2001:db8:1:2::1")).status, 200);
  assert.equal((await ask("2001:db8:1:2:ffff::9")).status, 429, "the same /64");
  assert.equal((await ask("203.0.113.9")).status, 200);
  assert.doesNotMatch(JSON.stringify([...w.store.data]), /2001|203\.0\.113/);
  w.clock.now += 60_000;
  assert.equal((await ask("2001:db8:1:2::1")).status, 200);
});

test("without its secrets the service says so, and health answers either way", async () => {
  const w = await world();
  const health = async (hub: Hub) => (await hub.handle(new Request("https://push.example/health"), "x")).json() as Promise<{ configured: boolean }>;
  assert.equal((await health(w.hub)).configured, true);
  w.deps.secrets = {};
  const bare = new Hub(w.deps);
  assert.equal((await health(bare)).configured, false);
  const { json } = await device(endpointOf(1));
  const answer = await w.post("/subscribe", { vault: VAULT, subscription: json }, { to: bare });
  assert.deepEqual([answer.status, answer.body!.error], [503, "not-configured"]);
});
