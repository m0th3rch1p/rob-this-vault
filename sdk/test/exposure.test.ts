// The wallet check: what one stolen key can move, from public data. It must never call a wallet safer than it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { amount, checkWallet, encodeStrKey, explain, judge, looksSecret, type HorizonAccount, type WalletVerdict } from "../src/index";
import { MAINNET_READ } from "../src/network";

const dollar = MAINNET_READ.dollar;
const G = encodeStrKey("account", new Uint8Array(32).fill(7));
const key = (weight: number, type = "ed25519_public_key") => ({ key: `K${weight}${type}`, weight, type });
const wallet = (med: number, signers: HorizonAccount["signers"], more: Partial<HorizonAccount> = {}): HorizonAccount => ({
  subentry_count: 1, thresholds: { low_threshold: 0, med_threshold: med, high_threshold: med }, signers,
  balances: [
    { balance: "9.0000000", asset_type: "credit_alphanum4", asset_code: "AQUA", asset_issuer: "GOTHER" },
    { balance: "50.0000000", selling_liabilities: "1.0000000", asset_type: "native" },
    { balance: "1234.5678901", selling_liabilities: "34.0000000", asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: dollar.issuer },
  ],
  ...more,
});
const verdict = (med: number, ...signers: HorizonAccount["signers"]) => judge(wallet(med, signers), dollar).verdict;

test("one key that can sign a payment takes everything", () => {
  assert.deepEqual(verdict(0, key(1)), { kind: "one-key", keys: 1 });
  assert.deepEqual(verdict(2, key(1), key(2)), { kind: "one-key", keys: 2 }, "the strongest key counts");
  assert.deepEqual(verdict(10, key(10, "sha256_hash")), { kind: "one-key", keys: 1 });
});

test("several keys, or none", () => {
  assert.deepEqual(verdict(2, key(1), key(1), key(1)), { kind: "several-keys", needed: 2, keys: 3 });
  assert.deepEqual(verdict(5, key(1), key(3), key(2), key(0)), { kind: "several-keys", needed: 2, keys: 3 });
  assert.deepEqual(verdict(0, key(0)), { kind: "locked" });
  assert.deepEqual(verdict(2, key(1), key(5, "preauth_tx")), { kind: "locked" }, "a transaction signed in advance is not a key");
});

test("counts what can leave: dollars first, without open offers, the reserve and blocked assets", () => {
  const { holdings } = judge(wallet(0, [key(1)]), dollar);
  assert.deepEqual(holdings.map((h) => [h.code, h.units]), [["USDC", 12_005_678_901n], ["XLM", 475_000_000n], ["AQUA", 90_000_000n]]);
  const blocked = judge(wallet(0, [key(1)], { balances: [
    { balance: "5.0", asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: dollar.issuer, is_authorized: false },
    { balance: "1.0", asset_type: "native" }, { balance: "3.0", asset_type: "liquidity_pool_shares" },
  ] }), dollar);
  assert.deepEqual([blocked.holdings, blocked.poolShares], [[], true]);
  // A lookalike is not a dollar and does not come first.
  const fake = judge(wallet(0, [key(1)], { balances: [
    { balance: "5.0", asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: "GFAKE" }, { balance: "9.0", asset_type: "native" },
  ] }), dollar);
  assert.equal(fake.holdings[0]!.code, "XLM");
});

test("secrets are recognised, and never leave the device", async () => {
  const secret = `S${"A".repeat(55)}`;
  const phrase = "abandon ability able about above absent absorb abstract absurd abuse access accident";
  for (const text of [secret, secret.toLowerCase(), ` ${secret}\n`, `my key: ${secret}`, phrase, `${phrase} ${phrase}`]) assert.ok(looksSecret(text), text);
  for (const text of [G, "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75", "", "hello"]) assert.ok(!looksSecret(text), text);
  const asked: string[] = [];
  const fetch = async (url: string) => {
    asked.push(url);
    return { ok: true, status: 404, json: async () => ({}) };
  };
  for (const text of [secret, phrase, "hello", `${G}A`]) assert.equal((await checkWallet(text, { fetch }) as { status?: string }).status, "problem");
  assert.deepEqual(asked, []);
});

test("a server that never answers is given up on", async () => {
  const silent = () => new Promise<never>(() => {});
  const out = await checkWallet(G, { fetch: silent, limitMs: 20 });
  assert.ok(!("verdict" in out) && /did not answer/.test(out.detail));
});

test("mainnet first, then testnet; no answer is never read as safe", async () => {
  const asked: string[] = [];
  const answering = (mainnet: number, testnet: number) => async (url: string) => {
    asked.push(new URL(url).host);
    const status = url.startsWith(MAINNET_READ.horizonUrl) ? mainnet : testnet;
    return { ok: status === 200, status, json: async () => (status === 200 ? wallet(0, [key(1)]) : {}) };
  };
  const look = async (mainnet: number, testnet: number) => checkWallet(` ${G.toLowerCase()} `, { fetch: answering(mainnet, testnet) });
  const real = await look(200, 200);
  assert.ok("verdict" in real && real.network === "mainnet" && real.address === G);
  assert.deepEqual(asked, ["horizon.stellar.org"]);
  const trial = await look(404, 200);
  assert.ok("verdict" in trial && trial.network === "testnet");
  asked.length = 0;
  const known = await checkWallet(G, { fetch: answering(200, 200), only: "testnet" });
  assert.ok("verdict" in known && known.network === "testnet");
  assert.deepEqual(asked, ["horizon-testnet.stellar.org"], "somebody who knows where it is asks only there");
  const none = await look(404, 404);
  assert.ok(!("verdict" in none) && /never been used/.test(none.detail));
  const down = await look(503, 200);
  assert.ok(!("verdict" in down) && /did not answer/.test(down.detail), "a broken mainnet answer must not fall through to testnet");
});

test("the answer in words, for the page and for the command", () => {
  const say = (verdict: WalletVerdict, units = 1n) => explain({ address: "", network: "testnet", explorerUrl: "", verdict, holdings: units ? [{ code: "USDC", issuer: null, units }] : [], smart: false, latchSignatures: null, poolShares: false });
  const latched = (atOnceCents: number, delaySeconds: number, frozen = false): WalletVerdict => ({ kind: "latched", atOnceCents, delaySeconds, frozen });
  assert.deepEqual([say(latched(1500, 86_400)).title, say(latched(1500, 86_400)).text], ["At most $15 at once.", "This wallet has a latch. Anything else waits 24 hours, and a paper code stops it."]);
  assert.equal(say({ kind: "latched", atOnceCents: 1, delaySeconds: 60, frozen: false, code: "KALE" }).title, "At most 0.01 KALE at once.");
  assert.match(say(latched(1500, 60)).text, /waits about a minute,/);
  assert.equal(say(latched(0, 600)).title, "Nothing more today.");
  assert.equal(say(latched(0, 600), 0n).title, "Nothing. It is empty.");
  assert.equal(say(latched(0, 600, true)).title, "Nothing. It is frozen.");
  assert.deepEqual([say({ kind: "one-key", keys: 1 }).title, say({ kind: "one-key", keys: 1 }).bad], ["Everything. At once.", true]);
  assert.equal(say({ kind: "one-key", keys: 1 }, 0n).title, "Everything you put in.");
  assert.equal(say({ kind: "contract" }).bad, false);
  assert.deepEqual([amount({ code: "XLM", issuer: null, units: 12_345_678_999n }), amount({ code: "XLM", issuer: null, units: 5n })], ["1,234.56 XLM", "less than 0.01 XLM"]);
});
