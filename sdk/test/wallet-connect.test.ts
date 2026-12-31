// Our side of WalletConnect: against values made with WalletConnect's own library (@walletconnect/utils and relay-auth 2.21.8 and
// 1.1.0), and against a relay and a wallet that are played here. web/test/live-phone.ts runs it over the real relay.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fromHex, toHex } from "../src/bytes";
import { memoryStorage } from "../src/store";
import { RELAY, WALLET_APP_KEY, WalletAppSaid, agreement, createWalletConnect, invitationCode, relayPass, seal, sharedKey, topicOf, unseal } from "../src/wallet-connect";
import { relay, walletApp, type Plays } from "./relay";

const OWNER = "GAIRISXKPLOWZBMFRPU5XRGUUX3VMA3ZEWKBM5MSNRU3CHV6P4PYZ74D";
const PROJECT = "0123456789abcdef0123456789abcdef";
const made = {
  mine: "01".repeat(32),
  theirs: "f8a9535a2d2ff605e8e144d54f4ef5c62313a2055dbb21fddd3fd9c299eb015d",
  key: "a62680c8a122abf45b2e40f9b3a592a85ca5d93cd8301855d0caa319897f0c18",
  topic: "535d255d265a5a8dae26b7537bc2295a65b140b859a1ba94c18eab6eed1f1221",
  sealed: "AAABAgMEBQYHCAkKCxW3VexO8KNqY/bUmHYWBg1h8XF7ULz34S4I8yjGhqhTtOWRL/3RjCe2cP94SiPPXGj+YNXCXw==",
  pass: "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJkaWQ6a2V5Ono2TWt2RHFHVDU0Y1hlc1lHdkFCcEYxVWFwVk53akNxUmNhZmk0UHg2VGh2NVQzWiIsInN1YiI6ImFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWJhYmFiYWIiLCJhdWQiOiJ3c3M6Ly9yZWxheS53YWxsZXRjb25uZWN0Lm9yZyIsImlhdCI6MTc2NzIyNTYwMCwiZXhwIjoxNzY3MzEyMDAwfQ.TyTsIFU95JoQaFjfzvO_S8manSvQ76BxHM8nDYhRPlrWNf_tWd5SLjnJzH-6EWORppWfoPX23UPSuYGNAYZMAw",
};

test("keys, topics, envelopes and the relay's pass are the ones that WalletConnect's library makes", async () => {
  const key = sharedKey(fromHex(made.mine), fromHex(made.theirs));
  assert.equal(toHex(key), made.key);
  assert.equal(topicOf(key), made.topic);
  const message = { id: 1, jsonrpc: "2.0", result: true };
  assert.equal(seal(key, message, Uint8Array.from({ length: 12 }, (_, i) => i)), made.sealed);
  assert.deepEqual(unseal(key, made.sealed), message);
  assert.equal(await relayPass(new Uint8Array(32).fill(7), "ab".repeat(32), 1767225600), made.pass);
  assert.equal(invitationCode(fromHex("dd".repeat(32)), 1767225900), `wc:${topicOf(fromHex("dd".repeat(32)))}@2?relay-protocol=irn&symKey=${"dd".repeat(32)}&expiryTimestamp=1767225900`);
});

test("an envelope with one changed byte, or of another kind, is not opened", () => {
  const key = fromHex(made.key);
  const bytes = Buffer.from(made.sealed, "base64");
  for (const at of [0, 5, 20, bytes.length - 1]) {
    const changed = Buffer.from(bytes);
    changed[at]! ^= 1;
    assert.throws(() => unseal(key, changed.toString("base64")), `byte ${at}`);
  }
});

test("only a Stellar account that can sign a payment, on a network we know, counts as a wallet", () => {
  const says = (accounts: unknown, methods: unknown = ["stellar_signXDR"]) => agreement({ namespaces: { stellar: { accounts, methods } } });
  assert.deepEqual(says([`stellar:pubnet:${OWNER}`]), { owner: OWNER, where: "mainnet" });
  assert.deepEqual(says(["stellar:futurenet:x", `stellar:testnet:${OWNER}`]), { owner: OWNER, where: "testnet" });
  for (const bad of [says([`stellar:futurenet:${OWNER}`]), says([`eip155:1:${OWNER}`]), says([`stellar:testnet:${OWNER.slice(0, -1)}A`]), says([]), says("x"), says([null, 7]), says([`stellar:testnet:${OWNER}`], ["stellar_signAndSubmitXDR"]), agreement(undefined), agreement({ namespaces: {} })]) assert.equal(bad, null);
});

function world(storage = memoryStorage()) {
  const on = relay();
  let n = 1;
  let back = () => {};
  const clock = { now: 1_800_000_000_000 };
  const wc = createWalletConnect({
    projectId: PROJECT, site: { name: "A page", description: "d", url: "https://a.example", icons: [] }, storage, now: () => clock.now, line: on.dial, pause: async () => {},
    random: (size) => Uint8Array.from({ length: size }, (_, i) => (n * 31 + i * 7) & 255).map((byte) => byte ^ (n++ & 255)),
    back: (listener) => { back = listener; return () => { back = () => {}; }; },
  });
  return { on, wc, storage, clock, back: () => back() };
}
const connected = async (plays: Plays = {}, storage = memoryStorage()) => {
  const all = world(storage);
  const invitation = await all.wc.invite();
  const wallet = walletApp(all.on, invitation.code, { accounts: [`stellar:testnet:${OWNER}`], ...plays });
  return { ...all, wallet, app: await invitation.agreed };
};
const says = (words: RegExp) => (e: unknown) => e instanceof WalletAppSaid && words.test(e.message);

test("a wallet is invited, says which account, and signs", async () => {
  const { on, wc, wallet, app } = await connected();
  assert.deepEqual({ owner: app.owner, where: app.where, name: app.name, link: app.link }, { owner: OWNER, where: "testnet", name: "Varial", link: "freighterwallet://wc-redirect" });
  assert.deepEqual(wallet.seen[0].params.optionalNamespaces, { stellar: { chains: ["stellar:pubnet", "stellar:testnet"], methods: ["stellar_signXDR"], events: [] } }, "it may ask for one signature at a time, and for nothing else");
  assert.deepEqual(wallet.seen[1], { id: 5, jsonrpc: "2.0", result: true }, "the wallet hears that we have it");
  assert.equal(await wc.sign(app, "AAAA").signed, "signed AAAA");
  const { params } = wallet.seen[2];
  assert.deepEqual([params.chainId, params.request.method, params.request.params], ["stellar:testnet", "stellar_signXDR", { xdr: "AAAA" }]);
  assert.equal(on.lines(), 0, "no line stays open when nothing is asked");
  const url = new URL(on.urls[0]!);
  assert.deepEqual([url.origin, url.searchParams.get("projectId")], [RELAY, PROJECT]);
  const visitor = (at: number) => JSON.parse(Buffer.from(new URL(on.urls[at]!).searchParams.get("auth")!.split(".")[1]!, "base64url").toString()).iss;
  assert.equal(visitor(1), visitor(0), "the relay lets only the same visitor back in");
  assert.ok(!on.kept.some(({ message }) => /AAAA|stellar|GAIR/.test(Buffer.from(message, "base64").toString("latin1"))), "the relay can read nothing");
});

test("the wallet is known after the page was loaded again, until it runs out or is forgotten", async () => {
  const { storage, app } = await connected();
  const later = world(storage);
  assert.deepEqual(later.wc.known(), app);
  later.clock.now = app.until * 1000;
  assert.equal(later.wc.known(), null);
  later.clock.now = 1_800_000_000_000;
  later.wc.forget();
  assert.equal(later.wc.known(), null);
  storage.setItem(WALLET_APP_KEY, "{broken");
  assert.equal(later.wc.known(), null);
});

test("a no in the wallet, to the page or to the payment, is said in plain words", async () => {
  const { wc, on } = world();
  const invitation = await wc.invite();
  walletApp(on, invitation.code, { refuse: true });
  await assert.rejects(invitation.agreed, says(/^You said no in your wallet\. Nothing was sent\.$/));
  const { wc: second, app } = await connected({ answer: () => ({ error: { code: 5000, message: "User rejected the request" } }) });
  await assert.rejects(second.sign(app, "AAAA").signed, says(/^You said no/));
  const { wc: third, app: other } = await connected({ answer: () => ({ error: { code: 5000, message: "Please switch to <b>Test Net</b>" } }) });
  await assert.rejects(third.sign(other, "AAAA").signed, says(/^Your wallet says: Please switch to bTest Net\/b\. Nothing was sent\.$/), "its words, without anything that a page could take for more");
});

test("a wallet without an account that can sign here, or with another key than it said, is not taken", async () => {
  for (const plays of [{ accounts: [`stellar:futurenet:${OWNER}`] }, { accounts: [] }, { otherKey: true }]) {
    const { wc, on, storage } = world();
    const invitation = await wc.invite();
    walletApp(on, invitation.code, { accounts: [`stellar:testnet:${OWNER}`], ...plays });
    await assert.rejects(invitation.agreed, says(/no Stellar account that can sign here/));
    assert.equal(storage.getItem(WALLET_APP_KEY), null);
  }
});

test("a link from the wallet is only used if it opens an app or a safe website", async () => {
  const link = async (redirect: object) => (await connected({ metadata: { name: "W\u202e<script>", redirect } })).app;
  assert.deepEqual([(await link({ native: "lobstr://" })).link, (await link({ universal: "https://lobstr.co/uni/wc" })).link], ["lobstr://", "https://lobstr.co/uni/wc"]);
  for (const bad of ["javascript:alert(1)", "javascript://%0aalert(1)", "JavaScript://x", "data://text/html,x", "http://a.example", "https://a.example/\"onclick=", 7, null]) assert.equal((await link({ native: bad })).link, null, String(bad));
  assert.equal((await link({})).name, "Wscript");
});

test("the line breaks while the wallet waits for a tap: the answer still comes, and the question is asked once", async () => {
  let give: (() => void) | null = null;
  const { on, wc, wallet, app, back } = await connected({ answer: () => { give = () => wallet.say({ id: wallet.seen.at(-1).id, jsonrpc: "2.0", result: { signedXDR: "late" } }, 1109); return null; } });
  for (const how of ["cut", "back"] as const) {
    const before = wallet.seen.length;
    const { signed, asked } = wc.sign(app, "AAAA");
    await asked;
    // A phone cuts the line of a page that it puts away. The wallet answers meanwhile.
    if (how === "cut") { on.fail(3); on.cut(); }
    give!();
    if (how === "back") back();
    assert.equal(await signed, "late");
    assert.equal(wallet.seen.length, before + 1);
  }
});

test("back on the page while a line is being opened: one line, and one question", async () => {
  const { on, wc, wallet, app, back } = await connected({ answer: () => null });
  const { signed, asked } = wc.sign(app, "AAAA");
  back();
  await Promise.resolve();
  back();
  await asked;
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(on.lines(), 1);
  assert.equal(wallet.seen.filter((one) => one.method === "wc_sessionRequest").length, 1);
  wallet.say({ id: wallet.seen.at(-1).id, jsonrpc: "2.0", result: { signedXDR: "signed" } }, 1109);
  assert.equal(await signed, "signed");
  assert.equal(on.lines(), 0);
});

test("the line is there before the question: one line, used once, and gone when nobody needs it", async () => {
  const { on, wc, wallet, app } = await connected();
  const before = on.urls.length;
  wc.prepare(app);
  wc.prepare(app);
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual([on.lines(), on.urls.length], [1, before + 1]);
  assert.equal(wallet.seen.filter((one) => one.method === "wc_sessionRequest").length, 0, "nothing is asked yet");
  assert.equal(await wc.sign(app, "AAAA").signed, "signed AAAA");
  assert.deepEqual([on.lines(), on.urls.length], [0, before + 1], "the same line");
  assert.equal(await wc.sign(app, "BBBB").signed, "signed BBBB", "and a new one for the next question");
  // The wallet leaves while nothing is asked: the page finds nobody the next time.
  wc.prepare(app);
  await new Promise((done) => setTimeout(done, 20));
  wallet.say({ id: 79, jsonrpc: "2.0", method: "wc_sessionDelete", params: { code: 6000, message: "bye" } }, 1112);
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual([wc.known(), on.lines()], [null, 0]);
});

test("a line that could not be taken up before is tried again with the question", async () => {
  const { on, wc, app } = await connected();
  on.fail(5);
  wc.prepare(app);
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(on.lines(), 0);
  assert.equal(await wc.sign(app, "AAAA").signed, "signed AAAA");
});

test("without a way to the relay it says so, and leaves no line behind", async () => {
  const { on, wc } = world();
  on.fail(99);
  await assert.rejects(wc.invite(), says(/does not answer\. Look at your connection/));
  assert.equal(on.lines(), 0);
});

test("the wallet ends the connection, or asks whether we are there", async () => {
  const { wc, wallet, app, storage } = await connected({ answer: () => null });
  const { signed, asked } = wc.sign(app, "AAAA");
  await asked;
  wallet.say({ id: 77, jsonrpc: "2.0", method: "wc_sessionPing", params: {} }, 1114);
  await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual(wallet.seen.at(-1), { id: 77, jsonrpc: "2.0", result: true });
  wallet.say({ id: 78, jsonrpc: "2.0", method: "wc_sessionDelete", params: { code: 6000, message: "bye" } }, 1112);
  await assert.rejects(signed, says(/ended the connection to this page\. Nothing was sent/));
  assert.equal(storage.getItem(WALLET_APP_KEY), null);
});

test("giving up closes the line, before and after a wallet has answered", async () => {
  const { on, wc } = world();
  const invitation = await wc.invite();
  invitation.cancel();
  await assert.rejects(invitation.agreed, says(/You said no/));
  assert.equal(on.lines(), 0);
  const { on: second, wc: other, app } = await connected({ answer: () => null });
  const question = other.sign(app, "AAAA");
  await question.asked;
  question.stop();
  await assert.rejects(question.signed, says(/You said no/));
  assert.equal(second.lines(), 0);
});
