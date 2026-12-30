// The watch page: what a trusted person sees, in every state, against the scripted vault.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { audit } from "./audit";
import { isNoise, skipped, test } from "./browser";
import { FAST, ready, start } from "./harness";
import { PANIC_CODE } from "./scripted-engine";

let app: Awaited<ReturnType<typeof start>>;
let context: BrowserContext;
let owner: Page;
const errors: string[] = [];
const shots = fileURLToPath(new URL("../.shots/", import.meta.url));

before(async () => {
  if (skipped) return;
  app = await start();
  await mkdir(shots, { recursive: true });
});
after(() => app?.stop());

/** Counts permission prompts and records notifications, without showing any. */
const SPY = `
  globalThis.__name = (fn) => fn;
  window.asked = 0;
  window.shown = [];
  const real = Notification.requestPermission.bind(Notification);
  Notification.requestPermission = () => { window.asked++; return real(); };
  ServiceWorkerRegistration.prototype.showNotification = function (title, options) { window.shown.push(title + " | " + options.body); return Promise.resolve(); };
`;

async function fresh(width = 360, height = 740) {
  await context?.close();
  context = await app.browser.newContext({ viewport: { width, height }, hasTouch: width < 800, reducedMotion: "reduce", permissions: ["notifications", "clipboard-read", "clipboard-write"] });
  await context.addInitScript(SPY);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && errors.push(m.text()));
  return page;
}

async function watching(width = 360, height = 740) {
  owner = await fresh(width, height);
  await ready(owner, app.url);
  const address = (await owner.evaluate("scripted.getState().vault.address")) as string;
  const sister = await context.newPage();
  sister.setDefaultTimeout(15_000);
  sister.on("pageerror", (e) => errors.push(e.message));
  sister.on("console", (m) => m.type() === "error" && !isNoise(m.text()) && errors.push(m.text()));
  await sister.goto(`${app.url}${FAST}#watch/${address}`);
  return { sister, address };
}

const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name }).waitFor();
const clean = async (page: Page, where: string) => assert.deepEqual(await audit(page, true), [], where);
const act = (code: string) => owner.evaluate(code);
const snap = async (page: Page, name: string) => {
  const width = page.viewportSize()!.width;
  await page.screenshot({ path: `${shots}${width}-watch-${name}.png` });
};

for (const [width, height] of [[360, 740], [1440, 900]] as const) {
  test(`at ${width}: calm, alarm, freeze from the watch page`, async () => {
    const { sister } = await watching(width, height);
    await heading(sister, "Nothing is leaving.");
    await clean(sister, "calm");
    await snap(sister, "calm");
    assert.equal(await sister.evaluate("window.asked"), 0, "never asks on load");

    await sister.getByRole("button", { name: "Notify me when something changes" }).click();
    await sister.getByText("Notifications are on.").waitFor();
    await sister.getByText("Keep this page open.").waitFor();

    await owner.locator('[data-action="queue-drain"]').click();
    await heading(sister, "Money is leaving.");
    await sister.getByText("$85", { exact: true }).waitFor();
    await sister.getByText(/in about (9|10) min/).waitFor();
    await sister.getByText("Is this you? If it is not, enter the panic code.").waitFor();
    await sister.waitForFunction("window.shown.length === 1");
    assert.match((await sister.evaluate("window.shown[0]")) as string, /^Money is leaving the vault \| \$85 is waiting\. It leaves in (9|10) minutes unless someone freezes the vault\.$/);
    await clean(sister, "alarm");
    const button = (await sister.getByRole("button", { name: "Freeze the vault" }).boundingBox())!;
    assert.ok(button.y + button.height <= height, `what to do now is on the first screen: ${button.y + button.height}`);
    await snap(sister, "alarm");

    await sister.getByLabel("Panic code").fill("0000-0000");
    await sister.getByRole("button", { name: "Freeze the vault" }).click();
    await sister.getByRole("heading", { name: "Not frozen" }).waitFor();
    await clean(sister, "wrong code");
    await sister.getByLabel("Panic code").fill(PANIC_CODE.toLowerCase().replaceAll("-", " "));
    await sister.getByRole("button", { name: "Freeze the vault" }).click();
    await heading(sister, "Frozen. Nothing can leave.");
    await sister.getByText("You froze it.").waitFor();
    await clean(sister, "frozen");
    await snap(sister, "frozen");

    // The owner's own page follows, without claiming that it did the freezing.
    await owner.getByRole("heading", { name: "Nothing can leave." }).waitFor();
    await owner.getByText("The freeze came from another page").waitFor();

    await owner.getByRole("button", { name: "Start recovery" }).click();
    await heading(sister, "Moving to a new phone.");
    await sister.getByText("Nothing can leave meanwhile.").waitFor();
    assert.equal(await sister.getByLabel("Panic code").count(), 0, "already frozen by panic: nothing to type");
    await clean(sister, "recovering");
    await snap(sister, "recovering");
  });
}

test("the alarm PIN was used: what to do comes first, and nothing suggests calling the owner", async () => {
  for (const [width, height] of [[360, 740], [1440, 900]] as const) {
    const { sister } = await watching(width, height);
    await heading(sister, "Nothing is leaving.");
    await sister.getByRole("button", { name: "Notify me when something changes" }).click();
    await sister.getByText("Notifications are on.").waitFor();
    // Who froze it is read from the ledger, which this script does not have; sdk/test/who-froze.test.ts covers that.
    await sister.evaluate("scriptedWatch.forced = true");
    await sister.evaluate(`scriptedWatch.freeze("${(await owner.evaluate("scripted.getState().vault.address")) as string}", "${PANIC_CODE}")`);
    await heading(sister, "The alarm PIN was used.");
    const first = (await sister.getByText("Do not call or message their phone.").boundingBox())!;
    assert.ok(first.y + first.height <= height, `the first advice is on the first screen: ${first.y + first.height}`);
    await sister.waitForFunction("window.shown.length === 1");
    assert.match((await sister.evaluate("window.shown[0]")) as string, /The alarm PIN froze the vault/);
    assert.equal(await sister.getByText(/call the owner now/i).count(), 0);
    assert.equal(await sister.getByLabel("Panic code").count(), 0, "it is frozen already");
    await clean(sister, "forced");
    await snap(sister, "forced");
  }
});

test("a helper's link: an alarm that nobody else sees, what to do about it, and one tap that freezes the vault", async () => {
  const KEY = "A".repeat(43);
  for (const [width, height] of [[360, 740], [1440, 900]] as const) {
    const { sister: stranger, address } = await watching(width, height);
    const helper = await context.newPage();
    helper.on("pageerror", (e) => errors.push(e.message));
    await helper.goto(`${app.url}${FAST}#watch/${address}/${KEY}`);
    await heading(helper, "Nothing is leaving.");
    assert.equal(new URL(helper.url()).hash, `#watch/${address}`, "the key does not stay in the address bar");
    await helper.getByText("You are the helper of someone’s vault.").waitFor();
    await helper.getByRole("button", { name: "Notify me when something changes" }).click();
    await helper.getByText("Notifications are on.").waitFor();
    await clean(helper, "helper, calm");
    for (const page of [stranger, helper]) await page.evaluate("scriptedWatch.hidden = 87");
    await heading(helper, "The alarm PIN was used.");
    await helper.getByText("Someone may be forcing the owner to pay $85.").waitFor();
    await helper.getByText("about 7 min").waitFor();
    // The phone did not know where it was.
    await helper.getByText("Think where the owner could be.").waitFor();
    assert.equal(await helper.locator(".found").count(), 0);
    const first = (await helper.getByText("Do not call or message their phone.").boundingBox())!;
    assert.ok(first.y + first.height <= height, `the first advice is on the first screen: ${first.y + first.height}`);
    await helper.waitForFunction("window.shown.length === 1");
    assert.match((await helper.evaluate("window.shown[0]")) as string, /^The alarm PIN was used \| Someone may be forcing the owner to pay \$85\. .*Only you can see this\. The vault’s page shows where, if their phone knew\. The vault freezes by itself in 7 minutes, before money can leave\.$/);
    await clean(helper, "helper, hidden alarm");
    await snap(helper, "hidden");
    // It does, and then it is taken somewhere else.
    const maps: string[] = [];
    await helper.route("https://www.openstreetmap.org/**", (route) => { maps.push(route.request().url()); return route.fulfill({ contentType: "text/html", body: "<title>map</title>" }); });
    await helper.evaluate("scriptedWatch.places = [{ lat: -1.28943, lon: 36.81721, within: 100, ago: 24 }]");
    await helper.getByText("Call the police and give them this place").waitFor();
    assert.match(await helper.locator(".found").innerText(), /^Their phone was at\s*-1\.2894, 36\.8172[^]* about 2 min ago, within about 100 metres\./);
    await helper.evaluate("scriptedWatch.places = [{ lat: -1.28943, lon: 36.81721, within: 100, ago: 24 }, { lat: -1.3, lon: 36.8, within: 1000, ago: 240 }]");
    await helper.getByText("Before that: ").waitFor();
    assert.equal(await helper.getByRole("link", { name: /^-1\.2894, 36\.8172/ }).getAttribute("href"), "https://www.google.com/maps/search/?api=1&query=-1.2894%2C36.8172");
    await clean(helper, "helper, with a place");
    await snap(helper, "place");
    assert.deepEqual(maps, [], "no map company hears of it before somebody asks for a map");
    await helper.getByRole("button", { name: "Show the map" }).click();
    await helper.frameLocator("iframe.map").locator("title").waitFor({ state: "attached" });
    assert.equal(maps.length, 1);
    const map = new URL(maps[0]!).searchParams;
    const [west, south, east, north] = map.get("bbox")!.split(",").map(Number) as [number, number, number, number];
    assert.equal(map.get("marker"), "-1.28943,36.81721");
    assert.ok(west < 36.81721 && east > 36.81721 && south < -1.28943 && north > -1.28943 && north - south < 0.02);
    await helper.getByRole("button", { name: "Hide the map" }).click();
    await helper.getByRole("button", { name: "Copy for the police" }).click();
    await helper.getByRole("button", { name: "Copied" }).waitFor();
    assert.match(await helper.evaluate("navigator.clipboard.readText()"), /^TEST with play money\. Someone may be forcing a person to pay\. Their phone was at -1\.2894, 36\.8172, within about 100 metres, at \d\d? \w+,? (at )?\d\d:\d\d\. Map: https:\/\/www\.google\.com\/maps\/search\//);
    await stranger.evaluate("scriptedWatch.places = [{ lat: -1.28943, lon: 36.81721, within: 100, ago: 24 }]");
    await heading(stranger, "Nothing is leaving.");
    assert.doesNotMatch(await stranger.locator("body").innerText(), /alarm|helper|forcing|36\.8/i);

    // Opened again without the key in the link: this device remembers it.
    await helper.reload();
    await heading(helper, "Nothing is leaving.");
    await helper.evaluate("scriptedWatch.hidden = 0");
    await helper.getByText("The vault freezes by itself any moment now").waitFor();
    assert.equal(await helper.getByLabel("Panic code").count(), 0, "nothing to type");
    await helper.getByRole("button", { name: "Freeze the vault" }).click();
    await heading(helper, "Frozen. Nothing can leave.");
    await heading(stranger, "Frozen. Nothing can leave.");
  }
  // A key that the vault does not know: it is still a watch page, and it says what is missing.
  const { sister, address } = await watching();
  await sister.evaluate(`localStorage["orbit-helper:${address}"] = "${KEY}"`);
  await sister.addInitScript("addEventListener('DOMContentLoaded', () => { if (window.scriptedWatch) scriptedWatch.misfit = true; })");
  await sister.reload();
  await sister.getByText("The key in your link does not fit this vault any more.").waitFor();
  await heading(sister, "Nothing is leaving.");
  await clean(sister, "misfit");
});

test("a helper who looks at the map keeps it open while the vault freezes", async () => {
  const { address } = await watching();
  const helper = await context.newPage();
  helper.on("pageerror", (e) => errors.push(e.message));
  let maps = 0;
  await helper.route("https://www.openstreetmap.org/**", (route) => { maps += 1; return route.fulfill({ contentType: "text/html", body: "<title>map</title>" }); });
  await helper.goto(`${app.url}${FAST}#watch/${address}/${"A".repeat(43)}`);
  await heading(helper, "Nothing is leaving.");
  await helper.evaluate("Object.assign(scriptedWatch, { hidden: 87, forced: true, places: [{ lat: -1.28943, lon: 36.81721, within: 100, ago: 24 }] })");
  await helper.getByRole("button", { name: "Show the map" }).click();
  await helper.frameLocator("iframe.map").locator("title").waitFor({ state: "attached" });
  await helper.getByRole("button", { name: "Freeze the vault" }).click();
  await helper.getByText("The money is safe: the vault is frozen and nothing can leave.").waitFor();
  await helper.getByRole("button", { name: "Hide the map" }).waitFor();
  assert.equal(maps, 1, "it is the same map, not loaded again");
});

test("the service is late with the freeze: a helper's open page does it, and a stranger's does not", async () => {
  const { sister: stranger, address } = await watching();
  const helper = await context.newPage();
  helper.on("pageerror", (e) => errors.push(e.message));
  await helper.goto(`${app.url}${FAST}#watch/${address}/${"A".repeat(43)}`);
  await heading(helper, "Nothing is leaving.");
  for (const page of [stranger, helper]) await page.evaluate("scriptedWatch.hidden = -7");
  await heading(helper, "The alarm PIN was used.");
  await helper.waitForTimeout(600);
  await heading(helper, "The alarm PIN was used.");
  await stranger.evaluate("scriptedWatch.hidden = -8");
  await stranger.waitForTimeout(600);
  await heading(stranger, "Nothing is leaving.");
  await helper.evaluate("scriptedWatch.hidden = -8");
  await heading(helper, "Frozen. Nothing can leave.");
  await heading(stranger, "Frozen. Nothing can leave.");
});

test("the delay runs out: still freezable, then honestly reported as taken", async () => {
  const { sister } = await watching();
  await owner.locator('[data-action="queue-drain"]').click();
  await heading(sister, "Money is leaving.");
  await act("scripted.advance(130)");
  await sister.reload();
  await sister.getByText("can happen right now").waitFor();
  await owner.getByRole("button", { name: "Collect the $85" }).click();
  await heading(sister, "Money has left the vault.");
  await sister.getByText("$85 was taken when the delay ran out.").waitFor();
  await clean(sister, "taken");
  await snap(sister, "taken");
  await sister.reload();
  await heading(sister, "Money has left the vault.");
});

test("several things waiting: money first, and the freeze button still on the first screen", async () => {
  for (const [width, height] of [[360, 740], [1440, 900]] as const) {
    const { sister } = await watching(width, height);
    for (const id of ["swap-guardians", "raise-limit", "queue-drain"]) {
      await owner.locator(`[data-action="${id}"]`).click();
      await owner.locator(`#slip[data-attempt="${id}"]`).waitFor();
    }
    await heading(sister, "Money is leaving.");
    await sister.locator(".leaving li").nth(2).waitFor();
    const rows = await sister.locator(".leaving li .what").allInnerTexts();
    assert.deepEqual(rows, ["$85", "Replace the guardians", "Raise the daily limit to $100"]);
    const button = (await sister.getByRole("button", { name: "Freeze the vault" }).boundingBox())!;
    assert.ok(button.y + button.height <= height, `freeze button ends at ${button.y + button.height}`);
    await clean(sister, `several at ${width}`);
    await snap(sister, "several");

    await owner.locator(".pending li").nth(1).waitFor();
    await owner.evaluate("scrollTo(0, 0)");
    await clean(owner, `thief with several at ${width}`);
    await owner.screenshot({ path: `${shots}${width}-several-thief.png`, fullPage: true });
    await owner.getByRole("button", { name: "Switch to the victim" }).click();
    await owner.getByRole("button", { name: "Read it from the card" }).click();
    await owner.getByRole("button", { name: "Freeze the vault" }).click();
    await owner.locator(".wiped li").nth(2).waitFor();
    await clean(owner, `wiped at ${width}`);
    await owner.screenshot({ path: `${shots}${width}-several-wiped.png` });
  }
});

test("a queued rule change raises the alarm too", async () => {
  const { sister } = await watching();
  await owner.locator('[data-action="raise-limit"]').click();
  await heading(sister, "Someone is changing the rules.");
  await sister.getByText("Raise the daily limit").waitFor();
});

test("not checking is never shown as calm, and an alarm is not dropped when the line goes", async () => {
  const { sister } = await watching();
  await heading(sister, "Nothing is leaving.");
  await sister.evaluate("scriptedWatch.down = 'offline'");
  await heading(sister, "Cannot check right now.");
  await sister.getByText("What is below may be old.").waitFor();
  await clean(sister, "stale");
  await snap(sister, "stale");
  await sister.evaluate("scriptedWatch.down = false");
  await heading(sister, "Nothing is leaving.");

  await owner.locator('[data-action="queue-drain"]').click();
  await heading(sister, "Money is leaving.");
  await sister.evaluate("scriptedWatch.down = 'rpc'");
  await sister.getByText("What is below may be old.").waitFor();
  await heading(sister, "Money is leaving.");

  // A phone that slept: the last check is old although nothing failed.
  await sister.evaluate("scriptedWatch.down = false; scriptedWatch.checkedAgo = 300000");
  await sister.getByText("Not checked for 5 min.").waitFor();
});

test("a link that is not a vault says so", async () => {
  let page = await fresh();
  for (const address of ["nonsense", `C${"B".repeat(55)}`]) {
    page = await context.newPage();
    await page.goto(`${app.url}${FAST}#watch/${address}`);
    await heading(page, "This link is not a vault.");
  }
  await clean(page, "not a vault");
  await snap(page, "not-a-vault");
});

test("loading comes before any answer", async () => {
  const page = await fresh();
  // Hold the clock so the first check never fires.
  await page.addInitScript("window.setTimeout = () => 0; window.setInterval = () => 0;");
  await page.goto(`${app.url}${FAST}#watch/C${"B".repeat(55)}`);
  await heading(page, "Checking the vault…");
});

test("the two ways in: the paper card and the queued theft, neither a step in the story", async () => {
  owner = await fresh();
  await owner.goto(app.url + FAST);
  await owner.getByRole("button", { name: "Create the vault with a passkey" }).click();
  await owner.getByRole("button", { name: "Someone you trust can get alerts about this vault. Copy link" }).click();
  await owner.getByRole("button", { name: "Watch link copied" }).waitFor();
  const next = (await owner.getByRole("button", { name: "Hand the phone to the thief" }).boundingBox())!;
  assert.ok(next.y + next.height <= 740, `the link must not push the next step off a phone screen: ${next.y + next.height}`);
  const address = await owner.evaluate("scripted.getState().vault.address");
  assert.equal(await owner.evaluate("navigator.clipboard.readText()"), `${app.url}/#watch/${address}`);
  await clean(owner, "card");
  await snap(owner, "card-link");
  await owner.getByRole("button", { name: "Hand the phone to the thief" }).click();
  await owner.locator('[data-action="queue-drain"]').click();
  const link = owner.getByRole("link", { name: /What your sister sees/ });
  assert.equal(await link.getAttribute("target"), "_blank");
  const [opened] = await Promise.all([context.waitForEvent("page"), link.click()]);
  await heading(opened, "Money is leaving.");
  assert.match(opened.url(), new RegExp(`#watch/${address}$`));
  await owner.getByRole("button", { name: "Now be the victim. Stop it." }).waitFor();
});

test("no script errors or policy violations on the watch page", () => {
  assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)), []);
});
