// Paying from an ordinary account in somebody's own wallet app. Horizon is played here; examples/varial/unchanged.ts does it for real.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SignerDeclined } from "../src/auth";
import { decodeStrKey, fromBase64, toBase64, toHex } from "../src/bytes";
import { LEDGERS, type Where } from "../src/calls";
import { ed25519Sign } from "../src/ed25519";
import { alarmSight, carriesAlarm, placeIn } from "../src/hidden-alarm";
import { MAINNET_READ, TESTNET } from "../src/network";
import { createSend, paymentBody, paymentHash, readPayment, type Order, type SendDeps } from "../src/send";
import { signedBy } from "../src/signed";
import { memoryStorage } from "../src/store";
import { feeKeyFromSeed, type FeeKey } from "../src/tx";
import { XdrWriter } from "../src/xdr";

const seed = (n: number) => new Uint8Array(32).fill(n);
const PLACE = { lat: -1.2892, lon: 36.8169, within: 20 };
const [owner, friend, exchange, stranger] = await Promise.all([1, 2, 3, 4].map((n) => feeKeyFromSeed(seed(n)))) as [FeeKey, FeeKey, FeeKey, FeeKey];
const [PIN, ALARM] = ["2580", "7319"];

/** A wallet app that signs what it is given, as they do. */
async function signs(key: FeeKey, where: Where, xdr: string): Promise<string> {
  const body = fromBase64(xdr).slice(4, -4);
  const signature = await ed25519Sign(paymentHash(where, body), key.seed);
  return toBase64(new XdrWriter().u32(2).raw(body).u32(1).opaque(decodeStrKey(key.address).payload.slice(28)).varOpaque(signature).bytes());
}

function world(where: Where, more: Partial<SendDeps> = {}) {
  const net = LEDGERS[where];
  const dollar = where === "mainnet" ? MAINNET_READ.dollar : TESTNET.dollar;
  const native = (balance: string) => ({ asset_type: "native", balance, selling_liabilities: "0.0000000" });
  const usdc = (balance: string) => ({ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: dollar.issuer, balance, selling_liabilities: "0.0000000", is_authorized: true });
  const one = (key: FeeKey, balances: object[], extra: object = {}) => ({
    sequence: "4294967296", subentry_count: balances.length - 1, thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 }, signers: [{ key: key.address, weight: 1, type: "ed25519_public_key" }], balances, ...extra,
  });
  const accounts = new Map<string, any>([
    [owner.address, one(owner, [native("50.0000000"), usdc("20.0000000")])],
    [friend.address, one(friend, [native("5.0000000")])],
    [exchange.address, one(exchange, [native("5000.0000000"), usdc("9.0000000")], { data: { "config.memo_required": "MQ==" } })],
  ]);
  const market: { p80: string | undefined } = { p80: "250" };
  const seen: string[] = [];
  const posted: string[] = [];
  let answer: () => { status: number; body: unknown } | "lost" = () => ({ status: 200, body: { successful: true } });
  const ledger = new Set<string>();
  const storage = memoryStorage();
  const asked: string[] = [];
  const phone = createSend({
    storage, pinRounds: 1, random: (n) => crypto.getRandomValues(new Uint8Array(n)), now: () => 1_798_700_000_000, pause: async () => {},
    place: async () => PLACE,
    sign: (_app, _owner, at, xdr) => { asked.push(xdr); return signs(owner, at, xdr); },
    fetch: async (url, init) => {
      seen.push(`${init?.method ?? "GET"} ${url.replace(net.horizonUrl, "")}`);
      const give = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body, text: async () => JSON.stringify(body) });
      if (url.endsWith("/fee_stats")) return give(200, { fee_charged: { p80: market.p80 } });
      if (init?.method === "POST") {
        posted.push(decodeURIComponent(String(init.body).slice(3)));
        const out = answer();
        if (out === "lost") throw new TypeError("fetch failed");
        return give(out.status, out.body);
      }
      const tx = /\/transactions\/([0-9a-f]{64})$/.exec(url)?.[1];
      if (tx) return ledger.has(tx) ? give(200, { successful: true }) : give(404, {});
      const it = accounts.get(url.split("/").pop()!);
      return it ? give(200, it) : give(404, {});
    },
    ...more,
  });
  return {
    phone, accounts, market, seen, posted, asked, ledger, storage, answers: (next: typeof answer) => { answer = next; },
    ready: async () => assert.equal(await phone.create({ app: "installed", owner: owner.address, where, pin: PIN, alarm: ALARM }), null),
  };
}
const order: Order = { to: friend.address, amount: "12.5", coin: "XLM" };

for (const where of ["mainnet", "testnet"] as const) {
  test(`${where}: both PINs ask the wallet for the same payment, and only the one after the alarm PIN calls for help`, async () => {
    const it = world(where);
    await it.ready();
    const key = it.phone.alarmSeed()!;
    const questions: string[][] = [];
    for (const pin of [PIN, ALARM]) {
      it.seen.length = 0;
      const out = await it.phone.pay(order, pin);
      assert.ok(out.status === "done", JSON.stringify(out));
      questions.push(it.seen.map((one) => one.replace(/[0-9a-f]{64}/, "HASH")).sort());
      assert.equal(out.sent.url, `${LEDGERS[where].explorer}/tx/${out.sent.hash}`);
    }
    assert.deepEqual(questions[0], questions[1], "the network is asked the same with either PIN");
    const [usual, alarm] = it.asked;
    assert.deepEqual(readPayment(usual!), { from: owner.address, to: friend.address, amount: "12.5", coin: "XLM" });
    // The number is 8 bytes behind the envelope's kind and the address's kind. Everything else is the same.
    const without = (xdr: string) => { const bytes = fromBase64(xdr); bytes.fill(0, 8, 16); return toHex(bytes); };
    assert.equal(without(usual!), without(alarm!));
    const heard = it.posted.map((xdr) => signedBy(xdr, owner.address).filter((entry) => carriesAlarm(alarmSight(key), LEDGERS[where].passphrase, entry)));
    assert.deepEqual(heard.map((found) => found.length), [0, 1]);
    const place = placeIn(key, LEDGERS[where].passphrase, heard[1]![0]!)!;
    assert.ok(Math.hypot(place.lat - PLACE.lat, place.lon - PLACE.lon) < 0.001);
  });
}

test("the fee it offers goes in three steps, so the wallet shows the same number twice, and it never passes 0.01 XLM", async () => {
  const it = world("mainnet");
  await it.ready();
  const offered: number[] = [];
  for (const p80 of ["100", "36779", "40779", "9000000", undefined]) {
    it.market.p80 = p80;
    assert.equal((await it.phone.pay(order, PIN)).status, "done");
    offered.push(Number(BigInt(`0x${toHex(fromBase64(it.posted.at(-1)!).slice(48, 52))}`)));
  }
  assert.deepEqual(offered, [1_000, 100_000, 100_000, 100_000, 100_000]);
});

test("the alarm works without a place too, and a wrong PIN asks nobody anything", async () => {
  const it = world("mainnet", { place: async () => { throw new Error("no"); } });
  await it.ready();
  it.seen.length = 0;
  assert.deepEqual(await it.phone.pay(order, "1111"), { status: "wrong-pin" });
  assert.deepEqual(it.seen, []);
  assert.equal((await it.phone.pay(order, ALARM)).status, "done");
  const [entry] = signedBy(it.posted[0]!, owner.address);
  const key = it.phone.alarmSeed()!;
  assert.ok(carriesAlarm(alarmSight(key), MAINNET_READ.passphrase, entry!));
  assert.equal(placeIn(key, MAINNET_READ.passphrase, entry!), null);
});

test("what the wallet gives back is sent only if it is this payment, signed by this account", async () => {
  const other = (change: (body: Uint8Array) => void) => async (_a: string, _o: string, where: Where, xdr: string) => {
    const bytes = fromBase64(xdr);
    change(bytes);
    return signs(owner, where, toBase64(bytes));
  };
  const answers: Array<SendDeps["sign"]> = [
    other((bytes) => { bytes[bytes.length - 9]! ^= 1; }), // another sum
    other((bytes) => { bytes[12]! ^= 1; }), // another number: the call for help would be lost
    async (_a, _o, where, xdr) => signs(friend, where, xdr),
    async (_a, _o, _w, xdr) => signs(owner, "testnet", xdr),
    async (_a, _o, where, xdr) => { const bytes = fromBase64(await signs(owner, where, xdr)); bytes[bytes.length - 72]! ^= 1; return toBase64(bytes); }, // the network looks for the key by these four bytes
    async (_a, _o, _w, xdr) => xdr,
    async () => "AAAA",
  ];
  for (const sign of answers) {
    const it = world("mainnet", { sign });
    await it.ready();
    const out = await it.phone.pay(order, ALARM);
    assert.ok(out.status === "problem" && /Nothing was sent/.test(out.detail), JSON.stringify(out));
    assert.deepEqual(it.posted, []);
  }
  const it = world("mainnet", { sign: async () => { throw new SignerDeclined("You said no in your wallet. Nothing was sent."); } });
  await it.ready();
  const out = await it.phone.pay(order, PIN);
  assert.ok(out.status === "problem" && out.detail === "You said no in your wallet. Nothing was sent.");
});

test("a payment that cannot work is refused before anybody types a PIN, in words", async () => {
  const it = world("mainnet");
  await it.ready();
  const says = async (change: Partial<Order>, wanted: RegExp) => {
    const out = await it.phone.check({ ...order, ...change });
    assert.ok(out?.status === "problem" && wanted.test(out.detail), `${JSON.stringify(change)}: ${JSON.stringify(out)}`);
    assert.equal((await it.phone.pay({ ...order, ...change }, PIN)).status, "problem");
  };
  assert.equal(await it.phone.check(order), null);
  assert.equal(await it.phone.check({ ...order, to: ` ${owner.address} ` }), null, "to yourself, to try it");
  await says({ to: "GABC" }, /not the address/);
  await says({ to: `${friend.address.slice(0, -1)}${friend.address.endsWith("A") ? "B" : "A"}` }, /not the address/);
  await says({ to: MAINNET_READ.dollar.contract }, /not the address of an account/);
  await says({ to: stranger.address }, /Nobody uses that address/);
  await says({ to: exchange.address }, /asks for a memo/);
  for (const amount of ["", "0", "-1", "1,000", "1e3", "0.00000001", "abc"]) await says({ amount }, /as a number/);
  await says({ amount: "48.5" }, /can send 48.5 XLM, less a little/);
  await says({ amount: "21", coin: "USDC" }, /at most 20 USDC/);
  await says({ amount: "2", coin: "USDC" }, /does not take USDC/);
  it.accounts.get(owner.address)!.signers.push({ key: friend.address, weight: 1, type: "ed25519_public_key" });
  it.accounts.get(owner.address)!.thresholds.med_threshold = 2;
  await says({}, /more than one signature/);
  assert.deepEqual(it.posted, []);
});

test("it is sent once: when the answer is lost it looks, and does not send again", async () => {
  const it = world("mainnet");
  await it.ready();
  it.answers(() => {
    const body = fromBase64(it.posted.at(-1)!);
    it.ledger.add(toHex(paymentHash("mainnet", body.slice(4, body.length - 76))));
    return "lost";
  });
  assert.equal((await it.phone.pay(order, ALARM)).status, "done");
  assert.equal(it.posted.length, 1);
  it.answers(() => ({ status: 504, body: {} }));
  const out = await it.phone.pay(order, PIN);
  assert.ok(out.status === "problem" && out.reason === "timeout" && /Look in your wallet/.test(out.detail));
  assert.equal(it.posted.length, 2);
  for (const [codes, words] of [[{ transaction: "tx_bad_seq" }, /same moment/], [{ transaction: "tx_failed", operations: ["op_underfunded"] }, /does not hold/], [{ transaction: "tx_failed", operations: ["op_strange"] }, /refused it \(op_strange\)/]] as const) {
    it.answers(() => ({ status: 400, body: { extras: { result_codes: codes } } }));
    const refused = await it.phone.pay(order, PIN);
    assert.ok(refused.status === "problem" && words.test(refused.detail), JSON.stringify(refused));
  }
});

test("the PINs and the alarm key are sealed, a new page knows the account, and an empty account is told where it is empty", async () => {
  const it = world("mainnet");
  await it.ready();
  const key = toHex(it.phone.alarmSeed()!);
  const kept = it.storage.getItem("orbit.send.v1")!;
  for (const secret of [key, Buffer.from(key, "hex").toString("base64"), PIN, ALARM]) assert.ok(!kept.includes(secret));
  it.phone.forgetSeed();
  assert.equal(it.phone.alarmSeed(), null);
  assert.equal(createSend({ storage: it.storage } as unknown as SendDeps).getState().owner, owner.address);
  it.phone.reset();
  assert.equal(it.storage.getItem("orbit.send.v1"), null);
  it.accounts.delete(owner.address);
  const out = await it.phone.create({ app: "installed", owner: owner.address, where: "mainnet", pin: PIN, alarm: ALARM });
  assert.ok(out?.status === "problem" && /empty on the main network/.test(out.detail));
});

test("USDC is the one of the network that the wallet is set to", () => {
  for (const [where, issuer] of [["mainnet", MAINNET_READ.dollar.issuer], ["testnet", TESTNET.dollar.issuer]] as const) {
    const body = paymentBody(where, { from: owner.address, number: 5n, to: friend.address, coin: "USDC", units: 10_000_000n, fee: 100, sequence: 9n, validUntil: 1 });
    const other = paymentBody(where, { from: owner.address, number: 5n, to: friend.address, coin: "XLM", units: 10_000_000n, fee: 100, sequence: 9n, validUntil: 1 });
    assert.equal(body.length - other.length, 40);
    assert.deepEqual(readPayment(toBase64(new XdrWriter().u32(2).raw(body).u32(0).bytes())), { from: owner.address, to: friend.address, amount: "1", coin: "USDC" });
    assert.ok(issuer.startsWith("G"));
  }
});
