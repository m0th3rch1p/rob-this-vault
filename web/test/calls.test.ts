// The helper's page for a wallet that is no vault of ours: the real reader in the browser, against a made-up ledger.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { ACCOUNT, FakeWallets, KEY as SEED, PARK, WALLET } from "../../sdk/test/fake-wallets";
import { encodeStrKey, toBase64Url, toHex } from "../../sdk/src/bytes";
import { LEDGERS } from "../../sdk/src/calls";
import { alarmSight } from "../../sdk/src/hidden-alarm";
import { audit } from "./audit";
import { isNoise, reload, skipped, test } from "./browser";
import { FAST, start } from "./harness";

const SERVICE = "https://rob-this-vault-push.binasta.workers.dev";
const KEY = toBase64Url(SEED);
/** Everybody's servers, for both networks. */
const SERVERS = new Set(Object.values(LEDGERS).flatMap((net) => [net.horizonUrl, net.rpcUrl, net.spareRpcUrl]).map((url) => new URL(url).origin));
let app: Awaited<ReturnType<typeof start>>;
let context: BrowserContext;
const errors: string[] = [];
/** What a browser itself says about a request that got no answer. Here the network is cut on purpose. The second one is Firefox's. */
const NO_ANSWER = /Failed to load resource|CORS request did not succeed/;
const shots = fileURLToPath(new URL("../.shots/", import.meta.url));

before(async () => {
  if (skipped) return;
  app = await start({ push: { url: SERVICE, key: `B${"A".repeat(86)}` } });
  await mkdir(shots, { recursive: true });
});
after(() => app?.stop());

const SPY = `
  globalThis.__name = (fn) => fn;
  window.shown = [];
  ServiceWorkerRegistration.prototype.showNotification = function (title, options) { window.shown.push(title + " | " + options.body); return Promise.resolve(); };
  if (window.PushManager) { PushManager.prototype.getSubscription = async () => null; PushManager.prototype.subscribe = async () => ({
    endpoint: "https://fcm.googleapis.com/fcm/send/stand-in", toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "p", auth: "a" } }; } }); }
`;

/** Opens the page with a clock of the test's own. `next`: the page's next look at the ledger. */
async function helping(link: string, ledger: FakeWallets, { width = 360, height = 740, service = 503 } = {}) {
  await context?.close();
  context = await app.browser.newContext({ viewport: { width, height }, hasTouch: width < 800, reducedMotion: "reduce", permissions: ["notifications", "clipboard-read", "clipboard-write"] });
  const sent: Array<{ path: string; body: any }> = [];
  await context.route(({ origin }) => SERVERS.has(origin), async (route) => {
    const request = route.request();
    try {
      const answer = await ledger.fetch(request.url(), { method: request.method(), body: request.postData() ?? undefined } as never);
      await route.fulfill({ status: answer.status, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify(await answer.json()) });
    } catch {
      await route.abort();
    }
  });
  await context.route(`${SERVICE}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "POST") sent.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
    await route.fulfill({ status: service, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "{}" });
  });
  await context.addInitScript(SPY);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && !NO_ANSWER.test(m.text()) && errors.push(m.text()));
  await page.clock.install({ time: ledger.now });
  await page.goto(`${app.url}${FAST}#watch/${link}`);
  const next = async () => {
    ledger.pass(3);
    await page.clock.fastForward(15_000);
  };
  return { page, sent, next };
}
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const clean = async (page: Page, where: string) => assert.deepEqual(await audit(page, true), [], where);
const snap = (page: Page, name: string) => page.screenshot({ path: `${shots}${page.viewportSize()!.width}-calls-${name}.png`, fullPage: true });

for (const [what, address] of [["an ordinary account", ACCOUNT], ["another maker's smart wallet", WALLET]] as const) {
  test(`${what}: the helper's page is quiet until a payment calls for help, and then says where`, async () => {
    for (const [width, height] of [[360, 740], [1440, 900]] as const) {
      const ledger = new FakeWallets();
      ledger.send(address);
      const { page, next } = await helping(`${address}/${KEY}`, ledger, { width, height });
      await heading(page, "No call for help.");
      assert.equal(new URL(page.url()).hash, `#watch/${address}`, "the key does not stay in the address bar");
      await page.getByText("Testnet", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Notify me when it calls for help" }).click();
      await page.getByText("Notifications are on.").waitFor();
      await clean(page, "calm");
      await snap(page, "calm");

      ledger.send(address);
      const hash = ledger.send(address, { alarm: PARK });
      await next();
      await heading(page, "A payment calls for help.");
      const first = (await page.getByText("Do not call or message their phone.").boundingBox())!;
      assert.ok(first.y + first.height <= height, `the first advice is on the first screen: ${first.y + first.height}`);
      assert.match(await page.locator(".found").innerText(), /^Their phone was at\s*-1\.2892, 36\.8169[^]*just now, within about 100 metres\./);
      assert.equal(await page.getByRole("link", { name: "the payment that called" }).getAttribute("href"), `https://stellar.expert/explorer/testnet/tx/${hash}`);
      assert.deepEqual(((await page.evaluate("window.shown")) as string[]).map((s) => s.split(" | ")[0]), ["A payment calls for help"]);
      assert.equal(await page.getByRole("button", { name: /freeze/i }).count(), 0, "there is nothing to freeze");
      await page.getByRole("button", { name: "Copy for the police" }).click();
      assert.match(await page.evaluate("navigator.clipboard.readText()") as string, /^TEST with play money\. Someone may be forcing a person to pay\. Their phone was at -1\.2892, 36\.8169/);
      await clean(page, "alarm");
      await snap(page, "alarm");
      await page.clock.fastForward(25 * 3600_000);
      ledger.pass(18_000);
      await next();
      await heading(page, "No new call for help.");
      await page.getByRole("heading", { name: "Older calls" }).waitFor();
      assert.match(await page.locator(".heard").innerText(), /^31 Dec, \d\d:\d\d: the payment that called, from -1\.2892, 36\.8169$/);
      await clean(page, "a day later");
      await snap(page, "later");
    }
  });
}

test("on the main network the text for the police does not say that it is a test, and a wallet can keep its place to itself", async () => {
  const ledger = new FakeWallets("mainnet");
  ledger.send(ACCOUNT, { alarm: null });
  const { page, next } = await helping(`${ACCOUNT}/${KEY}`, ledger);
  await heading(page, "A payment calls for help.");
  await page.getByText("Stellar’s main network").waitFor();
  await page.getByText("Think where the owner could be.").waitFor();
  assert.deepEqual(await page.evaluate("window.shown"), [], "it was there before");
  ledger.send(ACCOUNT, { alarm: PARK });
  await next();
  await page.getByText("Call the police and give them this place").waitFor();
  await page.getByRole("button", { name: "Copy for the police" }).click();
  assert.match(await page.evaluate("navigator.clipboard.readText()") as string, /^Someone may be forcing a person to pay\./);
  await clean(page, "main network");
});

test("alerts with the page closed come from the ear for other wallets, which gets the sight and never the key", async () => {
  const { page, sent } = await helping(`${ACCOUNT}/${KEY}`, new FakeWallets().with(ACCOUNT), { service: 200 });
  await page.getByRole("button", { name: "Notify me when it calls for help" }).click();
  await page.getByText("Alerts are on, even when this page is closed.").waitFor();
  assert.deepEqual(sent, [{ path: "/calls/subscribe", body: { vault: ACCOUNT, sight: toBase64Url(alarmSight(SEED)), subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/stand-in", keys: { p256dh: "p", auth: "a" } } } }]);
  assert.ok(!JSON.stringify(sent).includes(KEY));
  await clean(page, "alerts on");
});

test("an address and a key without a link: the page asks for the key, takes it in hex too, and keeps it", async () => {
  const ledger = new FakeWallets();
  ledger.send(ACCOUNT, { alarm: null });
  const { page } = await helping(ACCOUNT, ledger);
  await heading(page, "This link has no key.");
  await clean(page, "no key");
  await snap(page, "no-key");
  await page.getByLabel("The wallet’s alarm key").fill("not a key");
  await page.getByRole("button", { name: "Listen to this wallet" }).click();
  await page.getByText("An alarm key has 64 characters, or 43.").waitFor();
  await clean(page, "wrong key");
  await page.getByLabel("The wallet’s alarm key").fill(` ${toHex(SEED)} `);
  await page.getByRole("button", { name: "Listen to this wallet" }).click();
  await heading(page, "A payment calls for help.");
  await reload(page);
  await heading(page, "A payment calls for help.");
});

test("an address that nobody uses, and a network that does not answer, are said as what they are", async () => {
  const nobody = await helping(`${encodeStrKey("account", new Uint8Array(32).fill(66))}/${KEY}`, new FakeWallets());
  await heading(nobody.page, "Nobody has used this address.");
  await clean(nobody.page, "nobody");
  const ledger = new FakeWallets();
  ledger.send(ACCOUNT);
  ledger.silent = 1_000;
  const { page, next } = await helping(`${ACCOUNT}/${KEY}`, ledger);
  await heading(page, "Cannot check right now.");
  await clean(page, "no answer");
  ledger.silent = 0;
  await next();
  await next();
  await heading(page, "No call for help.");
  ledger.silent = 1_000;
  await next();
  await heading(page, "Cannot check right now.");
  await page.getByText("What is below may be old.").waitFor();
});

test("no page error on the way", () => assert.deepEqual(errors, []));
