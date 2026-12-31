// Closed-page alerts on the watch page: which kind the reader got, and that it says so.
// The browser's push service and ours are stand-ins; the page, its policy and sw.js are real.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { audit } from "./audit";
import { fromBase64, toBase64 } from "../../sdk/src/bytes";
import { alarmSight } from "../../sdk/src/hidden-alarm";
import { reload, skipped, test, testInChrome } from "./browser";
import { FAST, ready, start } from "./harness";

const SERVICE = "https://rob-this-vault-push.binasta.workers.dev";
const KEY = `B${"A".repeat(86)}`;
const BUTTON = "Notify me when something changes";
const CLOSED = "Alerts are on, even when this page is closed.";

let app: Awaited<ReturnType<typeof start>>;
let context: BrowserContext;
let owner: Page;
/** What the page told the service, and how the service answers next. */
let sent: Array<{ path: string; body: any }> = [];
let service: number | "down" = 200;
const errors: string[] = [];
const shots = fileURLToPath(new URL("../.shots/", import.meta.url));

before(async () => {
  if (skipped) return;
  app = await start({ push: { url: SERVICE, key: KEY, bot: "StandInBot" } });
  await mkdir(shots, { recursive: true });
});
after(() => app?.stop());

/** A push service in the browser that hands out one subscription, and a count of what the page itself shows. */
const SPY = `
  globalThis.__name = (fn) => fn;
  window.asked = 0;
  window.shown = [];
  const real = Notification.requestPermission.bind(Notification);
  Notification.requestPermission = () => { window.asked++; return window.answer ? Promise.resolve(window.answer) : real(); };
  ServiceWorkerRegistration.prototype.showNotification = function (title, options) { window.shown.push(title + " | " + options.body); return Promise.resolve(); };
  const made = () => ({
    endpoint: "https://fcm.googleapis.com/fcm/send/stand-in",
    options: { applicationServerKey: Uint8Array.from(atob("${KEY}="), (c) => c.charCodeAt(0)).buffer },
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: "p", auth: "a" } }; },
    unsubscribe: async () => { localStorage.removeItem("stand-in"); return true; },
  });
  if (window.PushManager) {
    PushManager.prototype.getSubscription = async () => (localStorage.getItem("stand-in") ? made() : null);
    PushManager.prototype.subscribe = async (options) => {
      window.subscribedWith = { visible: options.userVisibleOnly, key: options.applicationServerKey.length };
      localStorage.setItem("stand-in", "1");
      return made();
    };
  }
`;

async function watching(options: { userAgent?: string; script?: string; width?: number } = {}) {
  await context?.close();
  sent = [];
  service = 200;
  context = await app.browser.newContext({
    viewport: { width: options.width ?? 360, height: 740 }, hasTouch: true, reducedMotion: "reduce", permissions: ["notifications"], userAgent: options.userAgent,
  });
  await context.route(`${SERVICE}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "POST") sent.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
    if (service === "down") return route.abort();
    await route.fulfill({ status: service, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: "{}" });
  });
  await context.addInitScript(SPY + (options.script ?? ""));
  owner = await context.newPage();
  owner.setDefaultTimeout(15_000);
  await ready(owner, app.url);
  const address = (await owner.evaluate("scripted.getState().vault.address")) as string;
  const sister = await context.newPage();
  sister.setDefaultTimeout(15_000);
  sister.on("pageerror", (e) => errors.push(e.message));
  // A refused or cut-off request is logged by the browser itself and is what these tests stage.
  sister.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await sister.goto(`${app.url}${FAST}#watch/${address}`);
  await sister.getByRole("heading", { level: 1, name: "Nothing is leaving." }).waitFor();
  return { sister, address };
}

const clean = async (page: Page, where: string) => assert.deepEqual(await audit(page, true), [], where);
const snap = (page: Page, name: string) => page.screenshot({ path: `${shots}${page.viewportSize()!.width}-watch-${name}.png`, fullPage: true });
const paths = () => sent.map((s) => s.path);
/** `ask` makes the page ask the service, `times` times over. Its clock moves on only between two questions: a jump in the middle of one would end it. */
async function asks(page: Page, times: number, ask: () => Promise<void>): Promise<void> {
  const answer = () => page.waitForResponse((response) => response.request().method() === "POST");
  let next = answer();
  await ask();
  await next;
  for (let left = times - 1; left > 0; left--) {
    next = answer();
    await page.clock.fastForward(8_000);
    await next;
  }
}
const drain = async (sister: Page) => {
  await owner.locator('[data-action="queue-drain"]').click();
  await sister.getByRole("heading", { level: 1, name: "Money is leaving." }).waitFor();
};

test("closed-page alerts: asked on the tap, renewed on return, stopped on request", async () => {
  const { sister, address } = await watching();
  await sister.getByText("Alerts can reach you even when this page is closed.").waitFor();
  assert.equal(await sister.evaluate("window.asked"), 0, "never asks on load");
  assert.deepEqual(paths(), []);
  await clean(sister, "off");

  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText(CLOSED).waitFor();
  await sister.getByText("They last 7 days.").waitFor();
  assert.equal(await sister.evaluate("window.asked"), 1);
  assert.deepEqual(await sister.evaluate("window.subscribedWith"), { visible: true, key: 65 });
  assert.deepEqual(sent, [{ path: "/subscribe", body: { vault: address, subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/stand-in", keys: { p256dh: "p", auth: "a" } } } }]);
  await clean(sister, "push on");
  await snap(sister, "push-on");

  await drain(sister);
  await sister.waitForTimeout(600);
  assert.deepEqual(await sister.evaluate("window.shown"), [], "the service worker shows the pushed one: the page must not add a second");

  await reload(sister);
  await sister.getByText(CLOSED).waitFor();
  assert.equal(await sister.evaluate("window.asked"), 0, "renewing needs no prompt");
  assert.deepEqual(paths(), ["/subscribe", "/subscribe"]);

  await sister.getByRole("button", { name: "Stop alerts" }).click();
  await sister.getByRole("button", { name: BUTTON }).waitFor();
  assert.deepEqual(sent.at(-1), { path: "/unsubscribe", body: { vault: address, endpoint: "https://fcm.googleapis.com/fcm/send/stand-in" } });
  assert.equal(await sister.evaluate("localStorage.getItem('stand-in')"), null, "no other vault uses it");
  await reload(sister);
  await sister.getByRole("button", { name: BUTTON }).waitFor();
  assert.equal(sent.length, 3, "stopped stays stopped");
});

test("an unreachable service falls back to the open page, and says so", async () => {
  const { sister } = await watching({ width: 320 });
  service = "down";
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText("Notifications are on.").waitFor();
  await sister.getByText("The alert service did not answer. Keep this page open.").waitFor();
  assert.equal(await sister.getByText(CLOSED).count(), 0);
  await drain(sister);
  await sister.waitForFunction("window.shown.length === 1");
  await clean(sister, "fallback");
  await snap(sister, "push-unreachable");
  await sister.getByRole("button", { name: "Stop alerts" }).click();
  await sister.getByRole("button", { name: BUTTON }).waitFor();
});

test("a browser that nobody can deliver to is not blamed on the service", async () => {
  const { sister } = await watching({ script: `PushManager.prototype.subscribe = async () => { throw new DOMException("Registration failed - push service not available", "AbortError"); };` });
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText("This browser cannot get alerts with the page closed. Another browser or phone may. Keep this page open.").waitFor();
  assert.deepEqual(paths(), []);
  await clean(sister, "no push in this browser");
});

test("a full vault is told apart from a silent service", async () => {
  const { sister } = await watching();
  service = 409;
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText("No more closed-page alerts can be added here.").waitFor();
  await clean(sister, "full");
});

test("stopping is not claimed when the service could not be told", async () => {
  const { sister } = await watching();
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText(CLOSED).waitFor();
  await sister.evaluate(`localStorage.setItem("orbit-push:another-vault", "1")`);
  service = "down";
  await sister.getByRole("button", { name: "Stop alerts" }).click();
  await sister.getByText("Could not stop the alerts.").waitFor();
  await sister.getByText(CLOSED).waitFor();
  assert.equal(await sister.evaluate("localStorage.getItem('stand-in')"), "1", "the other vault still needs it");
  service = 200;
  await sister.getByRole("button", { name: "Stop alerts" }).click();
  await sister.getByRole("button", { name: BUTTON }).waitFor();
});

test("a refused permission is said plainly and nothing is sent", async () => {
  const { sister } = await watching({ script: `window.answer = "denied";` });
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText("Notifications are blocked in this browser.").waitFor();
  assert.deepEqual(paths(), []);
});

test("a question left unanswered is explained, and a phone that blocks everything gets the way out", async () => {
  const userAgent = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36";
  const { sister } = await watching({ userAgent, script: `
    window.answer = "default";
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => window.answer });
  ` });
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText("Alerts are still off: the browser did not get permission.").waitFor();
  await sister.getByText("On this phone, open Settings, Apps, then your browser, then Notifications").waitFor();
  await clean(sister, "permission not given");
  await sister.evaluate(`window.answer = "denied"`);
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText("Notifications are blocked in this browser.").waitFor();
  await clean(sister, "blocked");
  await snap(sister, "blocked");
  assert.deepEqual(paths(), []);
  // Allowed in the settings, then back to the page.
  await sister.evaluate(`window.answer = "granted"; window.dispatchEvent(new Event("focus"))`);
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText("Alerts are on, even when this page is closed.").waitFor();
});

test("alerts that the browser has taken back are not called on, and one tap brings them back", async () => {
  const userAgent = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36";
  const { sister } = await watching({ userAgent, script: `
    window.answer = localStorage.getItem("taken-back") ? "default" : "granted";
    Object.defineProperty(Notification, "permission", { configurable: true, get: () => window.answer });
  ` });
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText(CLOSED).waitFor();
  await sister.getByText("If it says “Possible spam”").waitFor();
  await clean(sister, "push on, Android");
  await snap(sister, "push-on-android");
  // Chrome does this by itself, and tells no page.
  await sister.evaluate(`window.answer = "default"; localStorage.setItem("taken-back", "1"); window.dispatchEvent(new Event("focus"))`);
  await sister.getByText("This browser has turned your alerts off.").waitFor();
  assert.equal(await sister.getByText(CLOSED).count(), 0);
  await clean(sister, "alerts taken back");
  await snap(sister, "alerts-lost");
  await reload(sister);
  await sister.getByText("This browser has turned your alerts off.").waitFor();
  await sister.evaluate(`window.answer = "granted"`);
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText(CLOSED).waitFor();
});

test("a browser that its own push service does not know yet gets its alerts some seconds later", async () => {
  const { sister } = await watching();
  await sister.clock.install();
  service = 502;
  await asks(sister, 3, () => sister.getByRole("button", { name: BUTTON }).click());
  assert.equal(await sister.getByRole("button", { name: "Turning alerts on…" }).count(), 1);
  service = 200;
  await asks(sister, 1, () => sister.clock.fastForward(8_000));
  await sister.getByText(CLOSED).waitFor();
  assert.equal(new Set(sent.map((s) => JSON.stringify(s))).size, 1, "the same question every time");
});

test("a test alert can be asked for, and is not called sent when it was not", async () => {
  const { sister } = await watching();
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByRole("button", { name: "Send a test alert" }).click();
  await sister.getByText("Sent.", { exact: true }).waitFor();
  assert.deepEqual(sent.map((s) => s.body.hello), [undefined, true]);
  await clean(sister, "test alert");
  await snap(sister, "test-alert");
  service = 503;
  await sister.getByRole("button", { name: "Send a test alert" }).click();
  await sister.getByText("Not sent.", { exact: true }).waitFor();
  await sister.clock.install();
  service = 502;
  sent = [];
  await asks(sister, 7, () => sister.getByRole("button", { name: "Send a test alert" }).click());
  await sister.getByText("Not sent.", { exact: true }).waitFor();
  assert.equal(sent.length, 7, "it has tried for a while");
});

test("the Home Screen is mentioned on an iPhone that needs it, and nowhere else", async () => {
  const userAgent = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  const inSafari = await watching({ userAgent, script: "delete window.PushManager;" });
  await inSafari.sister.getByText("On an iPhone, alerts need this page on your Home Screen.").waitFor();
  assert.equal(await inSafari.sister.getByRole("button", { name: BUTTON }).count(), 0);
  await clean(inSafari.sister, "iPhone in Safari");
  await snap(inSafari.sister, "iphone");

  const installed = await watching({ userAgent, script: `Object.defineProperty(navigator, "standalone", { value: true });` });
  await installed.sister.getByRole("button", { name: BUTTON }).waitFor();
  assert.equal(await installed.sister.getByText("Home Screen").count(), 0);

  const elsewhere = await watching({ script: "delete window.PushManager;" });
  await elsewhere.sister.getByRole("button", { name: BUTTON }).click();
  await elsewhere.sister.getByText("Notifications are on.").waitFor();
  assert.equal(await elsewhere.sister.getByText("Home Screen").count(), 0);
});

testInChrome("the real service worker shows a push with no page involved", async () => {
  const { sister, address } = await watching();
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText(CLOSED).waitFor();
  const devtools = await context.newCDPSession(sister);
  // The browser may also name what earlier tests registered for this address, and every profile counts from 0, so an id
  // does not say whose it is. The push goes to all of them; only this profile's worker can show it on this page.
  const known = new Map<string, boolean>();
  const trace: unknown[] = [];
  const failed: string[] = [];
  devtools.on("ServiceWorker.workerRegistrationUpdated", (e) => e.registrations.forEach((r) => { known.set(r.registrationId, !r.isDeleted); trace.push([Date.now(), r.registrationId, r.isDeleted]); }));
  devtools.on("ServiceWorker.workerVersionUpdated", (e) => {
    for (const v of e.versions) trace.push([Date.now(), v.registrationId, v.status, v.runningStatus]);
  });
  devtools.on("ServiceWorker.workerErrorReported", (e) => failed.push(e.errorMessage.errorMessage));
  await devtools.send("ServiceWorker.enable");
  const deliver = async () => {
    for (const [registrationId, live] of known) {
      if (live) await devtools.send("ServiceWorker.deliverPushMessage", { origin: app.url, registrationId, data: JSON.stringify({ kind: "transfer-queued", amount: 8500, at: Date.now() + 595_000, vault: address }) });
    }
  };
  const shown = `navigator.serviceWorker.ready.then((r) => r.getNotifications()).then((all) => all.map((n) => n.title + " | " + n.body))`;
  // Polled from here: an in-page predicate that returns a promise would count as true before it settles.
  // On a busy machine the browser sometimes drops what its tools deliver, so it is sent again every 3 seconds.
  let titles: string[] = [];
  for (let i = 0; i < 150 && !titles.length; i++) {
    if (i % 30 === 3) await deliver();
    if (i === 33) console.log("sent again:", JSON.stringify(trace));
    await sister.waitForTimeout(100);
    titles = (await sister.evaluate(shown)) as string[];
  }
  assert.deepEqual(failed, [], "the worker itself reported no error");
  assert.deepEqual(titles, ["Money is leaving the vault | $85 is waiting. It leaves in 10 minutes unless someone freezes the vault."]);
});

testInChrome("the manifest loads under the policy, and nothing else went wrong", async () => {
  const { sister } = await watching();
  const devtools = await context.newCDPSession(sister);
  const manifest = await devtools.send("Page.getAppManifest");
  assert.deepEqual(manifest.errors, []);
  assert.match(manifest.data ?? "", /standalone/);
  assert.deepEqual(errors, []);
});

test("a helper's page gives the alert service what it needs to guard the vault, and never the key", async () => {
  const { sister, address } = await watching();
  const KEY = `${"A".repeat(42)}E`;
  const sight = toBase64(alarmSight(fromBase64(`${KEY}=`))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const posts = (path: string) => sent.filter((s) => s.path === path).map((s) => s.body);
  await context.route(`${SERVICE}/chat-code`, async (route) => {
    sent.push({ path: "/chat-code", body: route.request().postDataJSON() });
    await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, contentType: "application/json", body: JSON.stringify({ ok: true, code: "ab".repeat(16) }) });
  });
  assert.deepEqual([posts("/guard"), posts("/chat-code")], [[], []], "a watcher has nothing to give");
  await sister.goto("about:blank");
  await sister.goto(`${app.url}${FAST}#watch/${address}/${KEY}`);
  await sister.getByText("You are the helper of someone’s vault.").waitFor();
  const ring = sister.getByRole("link", { name: "Ring me on Telegram" });
  await sister.locator(`a[href="https://t.me/StandInBot?start=${"ab".repeat(16)}"]`).waitFor();
  assert.deepEqual([posts("/guard").at(0), posts("/chat-code").at(0)], [{ vault: address, sight, freeze: `${"BwcH".repeat(13)}Bw` }, { vault: address, sight }]);
  assert.ok(sent.findIndex((s) => s.path === "/guard") < sent.findIndex((s) => s.path === "/chat-code"), "a code is only for a vault that is guarded");
  assert.ok(!(await ring.getAttribute("href"))!.includes(KEY));
  await sister.getByRole("button", { name: BUTTON }).click();
  await sister.getByText(CLOSED).waitFor();
  assert.equal(posts("/subscribe").at(-1).sight, sight);
  assert.ok(!JSON.stringify(sent).includes(KEY.slice(0, 20)));
  await audit(sister, true).then((found) => assert.deepEqual(found, []));

  // The service is silent: better no link than one that would ring for less than it promises.
  service = "down";
  await context.unroute(`${SERVICE}/chat-code`);
  await reload(sister);
  await sister.getByText("Open this page again to connect Telegram.").waitFor();
  assert.equal(await ring.count(), 0);
});

test("the ringing bot opens on this vault", async () => {
  const { sister, address } = await watching();
  const link = sister.getByRole("link", { name: "Ring me on Telegram" });
  assert.equal(await link.getAttribute("href"), `https://t.me/StandInBot?start=${address}`);
  assert.deepEqual(await audit(sister, true), []);
  await sister.screenshot({ path: `${shots}360-watch-ring.png`, fullPage: true });
});
