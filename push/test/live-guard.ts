// The guard on testnet: real vaults, real payments and a real freeze, with the service in this process instead of on
// Cloudflare. It takes about nine minutes, because it waits for the freeze. Not part of `npm test`.
//   npx tsx push/test/live-guard.ts
import assert from "node:assert/strict";
import { browserDeps } from "../../sdk/src/browser-deps";
import { FORCED_VAULT_KEY, createForcedPhone } from "../../sdk/src/forced";
import { memoryStorage } from "../../sdk/src/index";
import { TESTNET } from "../../sdk/src/network";
import type { FetchLike } from "../../sdk/src/rpc";
import { freezeWorks, sendFreeze } from "../../sdk/src/freeze";
import { guardPass, keylessChain, watchWith } from "../../sdk/src/watch";
import type { WatchView } from "../../sdk/src/engine-types";
import { Hub, LIMITS } from "../src/hub";
import { webhookSecret } from "../src/telegram";
import { toBase64Url } from "../../sdk/src/bytes";
import { BOT, FakeStore, ORIGIN } from "./fake";

const ROUND_MS = 10_000;
const HELPER = 1;
const STRANGER = 2;
const PINS = { pin: "2580", alarm: "7319" } as const;
const began = Date.now();
const say = (text: string) => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${text}`);
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const told: Array<{ chat: number; text: string }> = [];
let requests = 0;
const counted: FetchLike = (url, init) => { requests += 1; return fetch(url, init as RequestInit); };
let sending = { requests: 0, answer: null as unknown };
const hub = new Hub({
  store: new FakeStore(), net: TESTNET, rpcFetch: counted,
  pushFetch: async (_url, init) => {
    requests += 1;
    const { chat_id, text } = JSON.parse(init.body as string);
    told.push({ chat: chat_id, text });
    return { status: 200 };
  },
  freeze: {
    works: (vault, signed, fetchFn) => freezeWorks(keylessChain(fetchFn), vault, signed),
    send: async (vault, signed, fetchFn) => {
      sending = { requests: 0, answer: null };
      sending.answer = await sendFreeze(keylessChain((url, init) => { sending.requests += 1; return fetchFn(url, init); }), vault, signed);
    },
  },
  now: () => Date.now(), secrets: { telegram: BOT },
});
const ask = async (path: string, body?: object) => (await hub.handle(new Request(`https://guard.example${path}`, {
  headers: { Origin: ORIGIN }, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
}), "10.0.0.1")).json() as Promise<{ ok: boolean; guarded?: boolean; code?: string }>;
const start = async (chat: number, what: string) => hub.handle(new Request("https://guard.example/telegram", {
  method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": await webhookSecret(BOT) }, body: JSON.stringify({ message: { chat: { id: chat, type: "private" }, text: `/start ${what}` } }),
}), "149.154.160.1");

async function phone() {
  const storage = memoryStorage();
  const it = createForcedPhone({ ...browserDeps({ storage, storageKey: FORCED_VAULT_KEY }), storage, sleep, floorMs: 0, watched: async (vault) => (await ask(`/guard?vault=${vault}`)).guarded === true });
  const made = await it.create("browser-key", PINS);
  assert.equal(made.status, "accepted", JSON.stringify(made));
  const vault = it.engine.getState().vault!.address;
  const seed = it.alarmSeed()!;
  const pass = (await guardPass(vault, seed))!;
  const sight = toBase64Url(pass.sight);
  assert.deepEqual(await ask("/guard", { vault, sight, freeze: toBase64Url(pass.freeze) }), { ok: true });
  const { code } = await ask("/chat-code", { vault, sight });
  await start(HELPER, code!);
  await start(STRANGER, vault);
  const pay = async (cents: number, pin: keyof typeof PINS) => {
    const answer = await it.pay(cents, PINS[pin]);
    assert.equal(answer.status, "done", JSON.stringify(answer));
    return answer.status === "done" ? answer.receipt : null!;
  };
  return { vault, seed, pay };
}

let most = 0;
let running = true;
const rounds = (async () => {
  while (running) {
    const from = requests;
    await hub.alarm();
    most = Math.max(most, requests - from);
    await sleep(ROUND_MS);
  }
})();

try {
  const [calm, forced] = await Promise.all([phone(), phone()]);
  say(`two guarded vaults: ${calm.vault} and ${forced.vault}`);
  const [a, b] = await Promise.all([calm.pay(8500, "pin"), forced.pay(8500, "pin")]);
  const c = await forced.pay(8500, "alarm");
  const d = await forced.pay(1000, "alarm");
  const at = Date.now();
  assert.deepEqual([a.kind, b.kind, c.kind, d.kind], ["waits", "waits", "waits", "paid"]);
  say("$85 from each with the PIN; then $85 and $10 from the second with the alarm PIN");
  const alarm = () => told.find((m) => m.chat === HELPER && m.text.startsWith("The alarm PIN was used"));
  while (!alarm()) { assert.ok(Date.now() - at < 90_000, "no alarm"); await sleep(500); }
  say(`the helper is told: ${alarm()!.text.split("\n").at(-1)}`);

  /** What a page sees of the vault, with and without the key. */
  const look = (vault: string, seed: Uint8Array | null) => new Promise<WatchView>((done, fail) => {
    const stop = watchWith({ net: TESTNET, chain: keylessChain(fetch as FetchLike), now: () => Date.now(), schedule: (run, ms) => { const t = setTimeout(run, ms); return () => clearTimeout(t); } },
      vault, (u) => { stop(); if (u.status === "ok") done(u.view); else fail(new Error(u.detail)); }, 60_000, seed);
  });
  const [hers, public_, other] = await Promise.all([look(forced.vault, forced.seed), look(forced.vault, null), look(calm.vault, calm.seed)]);
  assert.deepEqual(hers.signed.map((p) => p.alarm), [false, true, true]);
  assert.deepEqual([public_.hidden, public_.forced, public_.freeze, public_.queue.length], [null, false, "none", 2]);
  assert.deepEqual([other.hidden, other.signed.map((p) => p.alarm)], [null, [false]]);
  for (const p of hers.signed) say(`${p.alarm ? "alarm " : "      "} ${p.usdCents! / 100} dollars, number ${p.number}, ${p.txHash}`);
  const leaves = Math.min(...hers.queue.map((q) => q.executableAtLedger));

  let frozen: WatchView;
  do { await sleep(5_000); frozen = await look(forced.vault, forced.seed); } while (frozen.freeze === "none" && frozen.latestLedger < leaves);
  assert.equal(frozen.freeze, "panic");
  assert.ok(frozen.latestLedger < leaves, "in time");
  say(`frozen by the service ${leaves - frozen.latestLedger} ledgers before the first payment could leave, ${frozen.latestLedger - hers.hidden!.freezesAtLedger} after its time; ${sending.requests} requests, at most ${most} in a round (${LIMITS.requestsPerRound} planned)`);
  assert.deepEqual([frozen.queue.length, frozen.forced, frozen.hidden], [0, true, null]);
  assert.ok(sending.requests <= LIMITS.requestsPerFreeze && most <= 50);
  assert.equal((await look(calm.vault, null)).freeze, "none");
  assert.ok(!told.some((m) => m.chat === STRANGER && m.text.startsWith("The alarm PIN was used")), "a stranger is never told of a hidden alarm");
  while (!told.some((m) => m.chat === STRANGER && m.text.startsWith("The alarm PIN froze the vault"))) { assert.ok(Date.now() - at < 700_000); await sleep(1_000); }
  say("now that it is public, everybody is told");
  console.log("PASS");
} catch (e) {
  console.error("FAIL", e, sending.answer, told.slice(-4));
  process.exitCode = 1;
} finally {
  running = false;
  await rounds;
  process.exit();
}
