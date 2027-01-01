// The ear for other wallets: who is told of a call for help, that none is lost, and that strangers can only take up room.
import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeStrKey } from "../../sdk/src/bytes";
import { ACCOUNT, FakeWallets, KEY, PARK, WALLET } from "../../sdk/test/fake-wallets";
import { CALL_LIMITS, Calls, type WalletRecord } from "../src/calls";
import { LIMITS } from "../src/hub";
import { FakeStore, ORIGIN, device, endpointOf, sightOf, vapidSecret } from "./fake";

const OTHER_KEY = new Uint8Array(32).fill(9);

async function world(ledger = new FakeWallets()) {
  const store = new FakeStore();
  const pushes: Array<{ url: string; body: Uint8Array }> = [];
  const answers = new Map<string, number>();
  const devices = new Map<string, Awaited<ReturnType<typeof device>>>();
  const secrets: { privateKey?: string; subject?: string } = { privateKey: await vapidSecret(), subject: "https://example.org" };
  const deps = {
    store, fetch: ledger.fetch, secrets, now: () => ledger.now,
    pushFetch: async (url: string, init: RequestInit) => {
      pushes.push({ url, body: init.body as Uint8Array });
      return { status: answers.get(url) ?? 201 };
    },
  };
  let calls = new Calls(deps);
  let caller = 0;
  const post = async (path: string, body: unknown, { origin = ORIGIN as string | null, ip = `10.0.${caller >> 8}.${caller++ & 255}` } = {}) => {
    const response = await calls.handle(new Request(`https://push.example/calls${path}`, { method: "POST", headers: origin ? { Origin: origin } : {}, body: typeof body === "string" ? body : JSON.stringify(body) }), ip);
    return { status: response.status, ...await response.json() as { ok: boolean; error?: string; expiresAt?: number } };
  };
  const subscribe = async (wallet: string, n: number | string = 1, key = KEY, more = {}) => {
    const endpoint = endpointOf(n);
    if (!devices.has(endpoint)) devices.set(endpoint, await device(endpoint));
    return post("/subscribe", { vault: wallet, subscription: devices.get(endpoint)!.json, sight: sightOf(key), ...more });
  };
  /** One round, a few ledgers later. What each browser got. */
  const tick = async (ledgers = 4) => {
    ledger.pass(ledgers);
    const from = pushes.length;
    await calls.alarm();
    return Promise.all(pushes.slice(from).map(async ({ url, body }) => ({ to: url, ...JSON.parse(await devices.get(url)!.open(body)) as { kind: string; vault: string } })));
  };
  const record = (wallet: string) => store.data.get(`wallet:${wallet}`) as WalletRecord | undefined;
  return { ledger, store, pushes, answers, post, subscribe, tick, record, restart: () => { calls = new Calls(deps); }, health: async () => (await calls.handle(new Request("https://push.example/calls/health"), "10.9.0.1")).json() as Promise<{ configured: boolean; lastCheck: number | null }> };
}

for (const [what, wallet] of [["an ordinary account", ACCOUNT], ["a smart wallet", WALLET]] as const) {
  test(`${what}: a helper is told once of a call for help, again after 2, 10 and 30 minutes, and of nothing else`, async () => {
    const w = await world();
    w.ledger.send(wallet, { alarm: PARK });
    w.ledger.pass(2);
    assert.equal((await w.subscribe(wallet)).status, 200);
    assert.equal(w.pushes.length, 1, "the first message shows that alerts arrive");
    assert.deepEqual(await w.tick(), [], "what was there before is on the helper's page, and no news");
    w.ledger.send(wallet);
    assert.deepEqual(await w.tick(), [], "an ordinary payment");
    w.ledger.send(wallet, { alarm: null });
    assert.deepEqual(await w.tick(), [{ to: endpointOf(1), kind: "call", amount: null, vault: wallet }]);
    assert.deepEqual(await w.tick(), []);
    const minutes = [];
    for (let i = 1; i < 60; i++) if ((await w.tick(12)).length) minutes.push(i);
    assert.deepEqual(minutes, [2, 10, 30]);
  });

  test(`${what}: only those who gave the right sight are told, and nobody can see who that is`, async () => {
    const w = await world();
    await w.subscribe(wallet, 1);
    const stranger = await w.subscribe(wallet, 2, OTHER_KEY);
    assert.equal(stranger.status, 200, "a wrong sight is not commented on: this wallet does not say which one is right");
    w.ledger.send(wallet, { alarm: PARK });
    assert.deepEqual((await w.tick()).map((m) => m.to), [endpointOf(1)]);
    w.ledger.send(wallet, { alarm: PARK, key: OTHER_KEY });
    assert.deepEqual((await w.tick()).map((m) => m.to), [endpointOf(2)]);
  });

  test(`${what}: no call is lost when the network is silent, the service starts anew or many payments come at once`, async () => {
    const w = await world();
    await w.subscribe(wallet);
    w.ledger.silent = 1_000;
    w.ledger.send(wallet, { alarm: PARK });
    assert.deepEqual(await w.tick(), []);
    w.restart();
    w.ledger.silent = 0;
    assert.equal((await w.tick()).length, 1);
    w.restart();
    assert.deepEqual(await w.tick(), [], "and not told twice");
    for (let i = 0; i < 70; i++) w.ledger.send(wallet, i === 66 ? { alarm: null } : {});
    let rounds = 0;
    while (!(await w.tick(1)).length) assert.ok(++rounds < 20, "still not told");
    assert.ok(w.store.alarmAt! - w.ledger.now <= LIMITS.pollMs);
  });
}

test("an account that signs without a PIN: who wants to know is told once, and a call for help goes first", async () => {
  const w = await world();
  await w.subscribe(ACCOUNT, 1, KEY, { every: true });
  await w.subscribe(ACCOUNT, 2);
  await w.subscribe(ACCOUNT, 3, KEY, { every: "yes" });
  await w.subscribe(WALLET, 1, KEY, { every: true });
  w.ledger.send(ACCOUNT);
  w.ledger.send(WALLET);
  assert.deepEqual(await w.tick(), [], "a PIN was typed, and a smart wallet does not show whether one was");
  w.ledger.send(ACCOUNT, { pin: false });
  const told = [{ to: endpointOf(1), kind: "no-pin", amount: null, vault: ACCOUNT }];
  assert.deepEqual(await w.tick(), told);
  for (let i = 0; i < 9; i++) {
    w.ledger.send(ACCOUNT, { pin: false });
    assert.deepEqual(await w.tick(12), [], "not for everything that follows");
  }
  w.ledger.pass(24);
  w.ledger.send(ACCOUNT, { pin: false });
  assert.deepEqual(await w.tick(), told);

  w.ledger.send(ACCOUNT, { pin: false });
  w.ledger.send(ACCOUNT, { alarm: PARK });
  // They are told at the same time, so in any order.
  assert.deepEqual((await w.tick()).map(({ to, kind }) => [to, kind]).sort(), [1, 2, 3].map((n) => [endpointOf(n), "call"]));
  w.ledger.pass(150);
  w.ledger.send(ACCOUNT, { pin: false });
  assert.deepEqual((await w.tick()).map(({ kind }) => kind), ["call", "call", "call"], "the call is said again, and nothing takes its place");
});

test("an alert that somebody signed without a PIN is tried again until it arrives, and can be switched off", async () => {
  const w = await world();
  await w.subscribe(ACCOUNT, 1, KEY, { every: true });
  w.answers.set(endpointOf(1), 500);
  w.ledger.send(ACCOUNT, { pin: false });
  await w.tick();
  w.restart();
  w.answers.clear();
  assert.deepEqual((await w.tick(24)).map(({ kind }) => kind), ["no-pin"]);
  assert.equal((await w.subscribe(ACCOUNT, 1)).status, 200);
  w.ledger.pass(150);
  w.ledger.send(ACCOUNT, { pin: false });
  assert.deepEqual(await w.tick(), []);
});

test("what the page can send, and what it is told", async () => {
  const w = await world();
  const good = { vault: WALLET, subscription: (await device(endpointOf(1))).json, sight: sightOf(KEY) };
  const status = async (body: unknown, path = "/subscribe", options = {}) => {
    const answer = await w.post(path, body, options);
    return `${answer.status} ${answer.error ?? "ok"}`;
  };
  assert.equal(await status(good, "/subscribe", { origin: null }), "403 origin");
  assert.equal(await status(good, "/subscribe", { origin: "https://elsewhere.example" }), "403 origin");
  assert.equal(await status("{"), "400 bad-request");
  assert.equal(await status("x".repeat(5_000)), "413 too-large");
  for (const vault of [undefined, "", "GABC", `${WALLET}A`, encodeStrKey("contract", new Uint8Array(32)).toLowerCase()]) assert.equal(await status({ ...good, vault }), "400 bad-wallet");
  for (const sight of [undefined, "", "short", 7]) assert.equal(await status({ ...good, sight }), "400 bad-sight");
  assert.equal(await status({ ...good, subscription: { endpoint: "https://elsewhere.example/x" } }), "400 bad-subscription");
  assert.equal(await status({ ...good, vault: encodeStrKey("contract", new Uint8Array(32).fill(77)) }), "404 no-wallet");
  assert.equal(await status(good, "/other"), "404 not-found");
  w.ledger.silent = 1_000;
  assert.equal(await status(good), "503 unavailable");
  w.ledger.silent = 0;
  w.answers.set(endpointOf(1), 410);
  assert.equal(await status(good), "502 undeliverable");
  assert.equal(w.store.data.size, 0, "nothing of all this is kept");
  w.answers.clear();
  assert.equal(await status(good), "200 ok");
  assert.equal(await status(good), "200 ok");
  assert.equal(w.pushes.filter(({ url }) => url === endpointOf(1)).length, 2, "renewing sends no second first message");
  assert.equal(await status({ ...good, hello: true }), "200 ok");
  assert.equal(w.pushes.length, 3, "a test alert was asked for");
  for (let i = 0; i < 31; i++) await w.post("/subscribe", good, { ip: "10.8.0.1" });
  assert.equal(await status(good, "/subscribe", { ip: "10.8.0.1" }), "429 rate");
});

test("who stops, is gone or has not come back for a week is forgotten, and then nothing runs any more", async () => {
  const w = await world();
  await w.subscribe(WALLET, 1);
  await w.subscribe(WALLET, 2);
  await w.subscribe(ACCOUNT, 1);
  assert.equal((await w.post("/unsubscribe", { vault: WALLET, endpoint: endpointOf(1) })).status, 200);
  assert.equal((await w.post("/unsubscribe", { vault: WALLET, endpoint: "https://elsewhere.example/x" })).error, "bad-endpoint");
  assert.deepEqual(w.record(WALLET)!.listeners.map((l) => l.endpoint), [endpointOf(2)]);
  w.answers.set(endpointOf(2), 410);
  w.ledger.send(WALLET, { alarm: null });
  await w.tick();
  assert.equal(w.record(WALLET)!.listeners.length, 1, "its push service may not know it yet");
  await w.tick(20);
  assert.equal(w.record(WALLET), undefined, "its browser is gone");
  assert.ok(w.store.alarmAt);
  await w.tick(LIMITS.lifetimeMs / 5_000);
  assert.deepEqual([w.record(ACCOUNT), w.store.alarmAt], [undefined, null]);
});

test("a push service that is down is tried again, later each time", async () => {
  const w = await world();
  await w.subscribe(ACCOUNT);
  w.answers.set(endpointOf(1), 503);
  w.ledger.send(ACCOUNT, { alarm: null });
  const tries: number[] = [];
  for (let i = 0; i < 40; i++) if ((await w.tick()).length) tries.push(i);
  assert.deepEqual(tries, [0, 1, 3, 7, 15, 31]);
  w.answers.clear();
  // It works again 13 minutes after the call: that one alert also stands for those that were due before.
  const later: number[] = [];
  for (let i = 40; i < 120; i++) if ((await w.tick()).length) later.push(i);
  assert.deepEqual(later, [63, 90]);
});

test("every wallet has its turn, within the share of requests that one round has", async () => {
  const w = await world();
  await w.subscribe(ACCOUNT, 1);
  await w.subscribe(WALLET, 2);
  // Many more of both kinds, all at the same place of the made-up ledger.
  for (let i = 0; i < CALL_LIMITS.wallets - 2; i++) {
    const wallet = i % 2 ? encodeStrKey("contract", new Uint8Array(32).fill(100 + i)) : encodeStrKey("account", new Uint8Array(32).fill(100 + i));
    w.store.data.set(`wallet:${wallet}`, structuredClone({ ...w.record(i % 2 ? WALLET : ACCOUNT)!, listeners: [w.record(ACCOUNT)!.listeners[0]!] }));
  }
  assert.equal((await w.subscribe(encodeStrKey("contract", new Uint8Array(32).fill(5)), 3)).status, 200, "one more helper for a wallet that is listened to");
  w.ledger.send(ACCOUNT, { alarm: null });
  w.ledger.send(WALLET, { alarm: null });
  const told = new Set<string>();
  let rounds = 0;
  for (; told.size < 3 && rounds < 40; rounds++) {
    const from = w.ledger.asked.length;
    for (const m of await w.tick()) told.add(m.to);
    const asked = w.ledger.asked.slice(from);
    assert.ok(asked.length <= CALL_LIMITS.requestsPerRound, `${asked.length} requests in one round`);
    assert.ok(asked.filter((url) => url.startsWith("https://horizon")).length <= CALL_LIMITS.horizonPerRound);
  }
  assert.equal(told.size, 3, `after ${rounds} rounds`);
  assert.ok(rounds <= 3, `${rounds} rounds`);
});

test("whoever floods an account with tiny payments before the alarm holds up neither it nor the others", async () => {
  const w = await world();
  await w.subscribe(ACCOUNT, 1);
  await w.subscribe(WALLET, 2);
  w.ledger.dust(ACCOUNT, 2_500);
  w.ledger.send(ACCOUNT, { alarm: PARK });
  w.ledger.send(WALLET, { alarm: PARK });
  assert.deepEqual((await w.tick()).map((m) => m.to).sort(), [endpointOf(1), endpointOf(2)]);
});

test("one browser can listen to ten wallets, and leaves the other places to others", async () => {
  const w = await world();
  await w.subscribe(ACCOUNT, 1);
  for (let i = 1; i < CALL_LIMITS.perBrowser; i++) w.store.data.set(`wallet:${encodeStrKey("contract", new Uint8Array(32).fill(100 + i))}`, structuredClone(w.record(ACCOUNT)!));
  assert.equal((await w.subscribe(WALLET, 1)).error, "full");
  assert.equal((await w.subscribe(ACCOUNT, 1)).status, 200, "what it has, it can renew");
  assert.equal((await w.subscribe(WALLET, 2)).status, 200);
});

test("with every place taken by a quiet smart wallet, each still has its turn about once a minute", async () => {
  const w = await world();
  await w.subscribe(WALLET);
  for (let i = 1; i < CALL_LIMITS.wallets; i++) w.store.data.set(`wallet:${encodeStrKey("contract", new Uint8Array(32).fill(100 + i))}`, structuredClone(w.record(WALLET)!));
  await w.tick();
  for (let i = 0; i < 5; i++) {
    w.ledger.send(WALLET, { alarm: null });
    let rounds = 1;
    while (!(await w.tick()).length) rounds += 1;
    assert.ok(rounds * LIMITS.pollMs <= 60_000, `${rounds} rounds`);
  }
});

test("places are limited, and the state says whether it listens", async () => {
  const w = await world();
  assert.deepEqual(await w.health(), { ok: true, configured: true, lastCheck: null });
  for (let n = 0; n < LIMITS.perVault; n++) assert.equal((await w.subscribe(ACCOUNT, n)).status, 200);
  assert.deepEqual([(await w.subscribe(ACCOUNT, "one-more")).error, (await w.subscribe(ACCOUNT, 0)).status], ["full", 200]);
  await w.tick();
  assert.equal((await w.health()).lastCheck, w.ledger.now);
});
