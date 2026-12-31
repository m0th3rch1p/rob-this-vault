// The way from the page to a wallet app on a phone, with that app played here: what the window shows, and when the page leaves for the app.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SignerDeclined } from "../../sdk/src/index";
import type { WalletApp, WalletConnect } from "../../sdk/src/wallet-connect";
import { WalletAppSaid } from "../../sdk/src/wallet-connect";
import { openPhoneApp, varialLink } from "../src/phone-app";
import { picture } from "../src/phone-main";

const OWNER = "GAIRISXKPLOWZBMFRPU5XRGUUX3VMA3ZEWKBM5MSNRU3CHV6P4PYZ74D";
const OTHER = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const ANDROID = { userAgent: "Mozilla/5.0 (Linux; Android 15) Chrome/143.0 Mobile", platform: "Linux armv8l", maxTouchPoints: 5 };
const COMPUTER = { userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/143.0", platform: "Linux x86_64", maxTouchPoints: 0 };
const IPAD = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605", platform: "MacIntel", maxTouchPoints: 5 };
const CODE = `wc:${"c".repeat(64)}@2?relay-protocol=irn&symKey=${"d".repeat(64)}&expiryTimestamp=1800000300`;
const varial: WalletApp = { topic: "t", key: "k", visitor: "v", owner: OWNER, where: "testnet", name: "Varial", link: "freighterwallet://wc-redirect", until: 2e9 };
const settle = () => new Promise<void>((done) => setTimeout(done, 5));

function world(agent: typeof ANDROID, wallet: Partial<WalletConnect> & { app?: WalletApp } = {}) {
  const went: string[] = [];
  const did: string[] = [];
  let known: WalletApp | null = null;
  const app = wallet.app ?? varial;
  let sign!: (xdr: string) => void;
  let fail!: (e: Error) => void;
  const plays: WalletConnect = {
    known: () => known,
    forget: () => { known = null; did.push("forget"); },
    prepare: (one) => { did.push(`prepare ${one.name}`); },
    invite: async () => {
      did.push("invite");
      known = app;
      return { code: CODE, agreed: Promise.resolve(app), cancel: () => {} };
    },
    sign: (_, xdr) => { did.push(`sign ${xdr}`); return { signed: new Promise<string>((done, no) => { sign = done; fail = no; }), asked: Promise.resolve(), stop: () => fail(new WalletAppSaid("You said no in your wallet. Nothing was sent.")) }; },
    ...wallet,
  };
  const phone = openPhoneApp("0".repeat(32), { agent, go: (link) => went.push(link), load: async () => ({ open: () => plays, picture }) as never });
  const seen: string[] = [];
  phone.subscribe(() => { const asks = phone.asks(); seen.push(asks ? [asks.what, asks.name, asks.code && "code", asks.picture && "picture", asks.link].filter(Boolean).join(" ") : "gone"); });
  return { phone, went, did, seen, answer: (xdr: string) => sign(xdr), refuse: (e: Error) => fail(e), have: (one: WalletApp) => { known = one; } };
}

test("on a phone a link opens the app, on a computer its camera reads a picture", async () => {
  const phone = world(ANDROID);
  assert.deepEqual(await phone.phone.open(), { owner: OWNER, where: "testnet" });
  assert.deepEqual(phone.seen, ["connect", `connect code ${varialLink(CODE)}`, "gone"]);
  assert.equal(varialLink(CODE).split("uri=").length, 2, "the app takes what is behind the first uri=");
  const computer = world(COMPUTER);
  await computer.phone.open();
  assert.deepEqual(computer.seen, ["connect", "connect code picture", "gone"]);
  assert.deepEqual([phone.went, computer.went], [[], []], "nobody is sent away before they have read the window");
  assert.ok(world(IPAD).phone.onThisPhone);
});

test("signing leaves for the app once the question is there, and only while it is open", async () => {
  const { phone, went, seen, did, have, answer } = world(ANDROID);
  have(varial);
  const signed = phone.sign(OWNER, "testnet", "AAAA");
  await settle();
  assert.deepEqual([went, seen, did], [["freighterwallet://wc-redirect"], ["pay Varial freighterwallet://wc-redirect"], ["sign AAAA"]]);
  answer("signed");
  assert.equal(await signed, "signed");
  assert.equal(phone.asks(), null);
  // Answered before the relay has said that it has the question.
  const quick = world(ANDROID, { sign: () => ({ signed: Promise.resolve("at once"), asked: settle(), stop: () => {} }) });
  quick.have(varial);
  assert.equal(await quick.phone.sign(OWNER, "testnet", "AAAA"), "at once");
  await settle(); await settle();
  assert.deepEqual(quick.went, []);
});

test("before the PIN the line to the known app is taken up, with nothing on the screen", async () => {
  const { phone, did, seen, have } = world(ANDROID);
  phone.prepare(OWNER, "testnet");
  await settle();
  assert.deepEqual(did, [], "nobody is known yet");
  have(varial);
  phone.prepare(OTHER, "testnet");
  phone.prepare(OWNER, "mainnet");
  phone.prepare(OWNER, "testnet");
  await settle();
  assert.deepEqual([did, seen], [["prepare Varial"], []]);
});

test("the address of a website waits for a tap, and a computer goes nowhere", async () => {
  for (const [agent, link] of [[ANDROID, "https://lobstr.co/uni/wc"], [ANDROID, null], [COMPUTER, varial.link]] as const) {
    const { phone, went, have, answer } = world(agent);
    have({ ...varial, link });
    const signed = phone.sign(OWNER, "testnet", "AAAA");
    await settle();
    assert.equal(phone.asks()?.link, agent === ANDROID ? link : null);
    answer("signed");
    await signed;
    assert.deepEqual(went, []);
  }
});

test("without the wallet from last time it asks to connect again, and takes only the same account on the same network", async () => {
  const again = world(COMPUTER);
  const signed = again.phone.sign(OWNER, "testnet", "AAAA");
  await settle();
  assert.deepEqual(again.did, ["invite", "sign AAAA"]);
  again.answer("signed");
  await signed;
  for (const app of [{ ...varial, owner: OTHER }, { ...varial, where: "mainnet" as const }]) {
    const { phone, did } = world(COMPUTER, { app });
    await assert.rejects(phone.sign(OWNER, "testnet", "AAAA"), (e) => e instanceof SignerDeclined && /another account or network\. Choose GAIR…Z74D on Test Net/.test(e.message));
    assert.deepEqual(did, ["invite", "forget"], "nothing was asked of the wrong one, and it is not remembered");
    assert.equal(phone.asks(), null);
  }
});

test("Cancel, a no and a broken line all end with words, and with the window gone", async () => {
  const { phone, have } = world(COMPUTER);
  have(varial);
  const signed = phone.sign(OWNER, "testnet", "AAAA");
  await settle();
  phone.asks()!.cancel();
  await assert.rejects(signed, (e) => e instanceof SignerDeclined && /You said no/.test(e.message));
  assert.equal(phone.asks(), null);
  const broken = world(COMPUTER, { invite: async () => { throw new TypeError("Failed to fetch dynamically imported module"); } });
  await assert.rejects(broken.phone.open(), (e) => e instanceof SignerDeclined && /did not open\. Look at your connection/.test(e.message));
  assert.equal(broken.phone.asks(), null);
});

test("a build without a project ID offers nothing", () => {
  assert.equal(openPhoneApp(null, { agent: ANDROID }).offered, false);
});
