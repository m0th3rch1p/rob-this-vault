// The bot that rings, against a stand-in for Telegram.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { LIMITS } from "../src/hub";
import { WORDS, message, understand, webhookSecret } from "../src/telegram";
import { calm, vaultAddress, world } from "./fake";

const VAULT = vaultAddress(0);
const SISTER = 700_100_200;
const theft = { id: 3, cents: 8500, at: 100_000 };

async function ringing(patch = {}) {
  const w = await world();
  w.rpc.vaults.set(VAULT, calm(patch));
  const answer = await w.type(SISTER, `/start ${VAULT}`);
  assert.deepEqual([answer.status, answer.body.method, answer.body.chat_id, answer.body.text], [200, "sendMessage", SISTER, WORDS.watching]);
  /** Rounds of 20 seconds; returns how many messages arrived. */
  const rounds = async (n: number) => {
    const from = w.chats.length;
    for (let i = 0; i < n; i++) await w.tick();
    return w.chats.slice(from);
  };
  return { ...w, vault: w.rpc.vaults.get(VAULT)!, rounds };
}

test("it rings every round until somebody answers, and then not again for the same thing", async () => {
  const w = await ringing({ alarmPin: true });
  assert.equal((await w.rounds(3)).length, 0, "nothing has happened");
  Object.assign(w.vault, { freeze: 2, frozenBy: ["alarm"] });
  const rung = await w.rounds(5);
  assert.equal(rung.length, 5);
  assert.match(rung[0]!.text, /^The alarm PIN froze the vault\n\nSomeone may be forcing the owner to pay\. Do not call their phone/);
  assert.deepEqual(rung[4]!.buttons, ["I’ve seen it", "Open the vault’s page"]);
  assert.deepEqual((await w.tap(SISTER, VAULT)).body, { method: "answerCallbackQuery", callback_query_id: "q1", text: WORDS.seen });
  assert.equal((await w.rounds(200)).length, 0, "answered: no rings and no reminders");
  Object.assign(w.vault, { freeze: 0, frozenBy: ["alarm", "opened"] });
  assert.deepEqual((await w.rounds(3)).map((m) => [m.text.split("\n")[0], m.buttons.length]), [["The vault is open again", 1]], "plain news comes once");
  w.vault.transfers = [theft];
  assert.equal((await w.rounds(3)).length, 3, "something new rings again");
});

test("without an answer it stops after ten minutes, and a long wait is said again later", async () => {
  const w = await ringing();
  w.vault.transfers = [{ ...theft, at: w.rpc.ledger + 17_280 }];
  assert.equal((await w.rounds(LIMITS.rings + 20)).length, LIMITS.rings);
  const from = w.chats.length;
  for (let i = 0; i < 24; i++) await w.tick(3_600_000);
  assert.equal(w.chats.length - from, 4, "after 1, 6, 12 and 20 hours");
});

test("it stops by itself once the money is safe", async () => {
  const w = await ringing();
  w.vault.transfers = [theft];
  assert.equal((await w.rounds(2)).length, 2);
  Object.assign(w.vault, { transfers: [], freeze: 2 });
  assert.deepEqual((await w.rounds(10)).map((m) => m.text.split("\n")[0]), ["The vault is frozen"]);
});

test("money already waiting rings for somebody who joins late, and other news is not held up", async () => {
  const w = await ringing({ transfers: [theft] });
  assert.match((await w.rounds(1))[0]!.text, /^Money is leaving the vault\n\n\$85 is waiting\. It leaves in 1\d\d hours unless/);
  w.vault.changes = [7];
  assert.deepEqual((await w.rounds(1)).map((m) => m.text.split("\n")[0]).sort(), ["Money is leaving the vault", "Someone is changing the vault’s rules"]);
});

test("a browser and a chat are told side by side, and only the chat rings", async () => {
  const w = await ringing();
  await w.subscribe(VAULT);
  w.vault.transfers = [theft];
  assert.deepEqual(await w.kinds(), ["transfer-queued"]);
  assert.deepEqual(await w.kinds(), []);
  assert.equal(w.chats.length, 2);
});

test("/stop and a blocked bot are forgotten, and an outage is not", async () => {
  const w = await ringing();
  const stored = () => JSON.stringify([...w.store.data.values()]);
  w.vault.transfers = [theft];
  w.answers.set(`chat ${SISTER}`, "down");
  await w.rounds(4);
  assert.ok(stored().includes(String(SISTER)));
  w.answers.delete(`chat ${SISTER}`);
  const before = w.chats.length;
  await w.rounds(20);
  assert.ok(w.chats.length > before + 5, "it goes on ringing when Telegram is back");
  assert.equal((await w.type(SISTER, "/stop")).body.text, WORDS.stopped);
  assert.ok(!stored().includes(String(SISTER)));
  assert.equal(w.store.alarmAt, null, "nobody is watching any more");

  const blocked = await ringing({ transfers: [theft] });
  blocked.answers.set(`chat ${SISTER}`, 403);
  await blocked.rounds(1);
  assert.equal(blocked.store.data.size, 0);
});

test("only Telegram can speak for a chat, and only private chats and real vaults count", async () => {
  const w = await ringing();
  const start = { message: { chat: { id: 5, type: "private" }, text: `/start ${VAULT}` } };
  for (const secret of ["", "0".repeat(64), await webhookSecret("another:bot")]) assert.equal((await w.telegram(start, secret)).status, 403);
  assert.deepEqual((await w.telegram({ message: { chat: { id: -5, type: "group" }, text: `/start ${VAULT}` } })).body, {});
  for (const odd of [null, 7, {}, { message: null }, { message: { chat: { id: "5", type: "private" }, text: "/stop" } }, { callback_query: { id: "q", data: "seen:x", message: { chat: { id: 5, type: "private" } } } }]) assert.equal(understand(odd), null);
  assert.equal((await w.type(6, "/start")).body.text, WORDS.help);
  assert.equal((await w.type(6, "hello")).body.text, WORDS.help);
  assert.equal((await w.type(6, `/start ${vaultAddress(9)}`)).body.text, WORDS.unknown);
  w.rpc.broken = "down";
  assert.equal((await w.type(6, `/start ${VAULT}`)).body.text, WORDS.later);
  assert.equal(JSON.stringify([...w.store.data.values()]).match(/telegram:/g)!.length, 1);
  w.deps.secrets = {};
  assert.equal((await w.type(6, "/start")).status, 403, "no bot, no chat");
});

test("Telegram takes what we send: a start link and a button fit its limits", () => {
  assert.ok(VAULT.length <= 64 && /^[\w-]+$/.test(VAULT), "a start parameter");
  const sent = message(1, { kind: "forced", amount: null, vault: VAULT, rings: true }, 0) as { reply_markup: { inline_keyboard: Array<Array<{ callback_data?: string }>> } };
  assert.ok(new TextEncoder().encode(sent.reply_markup.inline_keyboard[0]![0]!.callback_data).length <= 64);
});

test("the setup script needs a token file and never prints the token", async () => {
  const script = fileURLToPath(new URL("../scripts/telegram.mjs", import.meta.url));
  const run = (...args: string[]) => new Promise<{ code: unknown; text: string }>((done) => execFile(process.execPath, [script, ...args], (error, out, err) => done({ code: error?.code ?? 0, text: out + err })));
  const none = await run();
  assert.equal(none.code, 2);
  const wrong = await run(fileURLToPath(import.meta.url), "https://push.example");
  assert.equal(wrong.code, 1);
  assert.match(wrong.text, /does not hold a bot token/);
});
