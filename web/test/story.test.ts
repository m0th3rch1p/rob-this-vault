// The whole story and its failure states, in a real browser, against the scripted engine.
import assert from "node:assert/strict";
import { after, before, describe } from "node:test";
import { readFile, rm } from "node:fs/promises";
import type { BrowserContext, Page } from "playwright-core";
import { audit } from "./audit";
import { skipped, test } from "./browser";
import { evidenceFixture } from "./fixture";
import { FAST, ready, start } from "./harness";

let app: Awaited<ReturnType<typeof start>>;
let context: BrowserContext;
let page: Page;
const errors: string[] = [];
const HOME = "They make you pay. The payment calls for help.";

before(async () => {
  if (skipped) return;
  app = await start();
});
after(() => app?.stop());

async function fresh(width = 360, height = 740) {
  await context?.close();
  context = await app.browser.newContext({ viewport: { width, height }, hasTouch: width < 800, reducedMotion: "reduce" });
  // tsx wraps named functions in a helper that the page does not have.
  await context.addInitScript("globalThis.__name = (fn) => fn");
  page = await context.newPage();
  page.setDefaultTimeout(15_000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
}

const button = (name: string | RegExp) => page.getByRole("button", { name });
const heading = (name: string | RegExp) => page.getByRole("heading", { level: 1, name }).waitFor();
const pick = async (id: string, stamp: string) => {
  await page.locator(`[data-action="${id}"]`).click();
  await page.locator(`#slip[data-attempt="${id}"] .stamp`, { hasText: stamp }).waitFor();
};
const clean = async (where: string) => assert.deepEqual(await audit(page, true), [], where);
const calls = () => page.evaluate(() => (window as any).scripted.calls as string[]);
const script = (code: string) => page.evaluate(code);
/** The focus moves right after a new screen is drawn. A slow machine can look in between, so this waits for it. */
const focusOn = (text: RegExp) => page.waitForFunction((wanted) => new RegExp(wanted).test(document.activeElement?.textContent ?? ""), text.source, { timeout: 5_000 });

async function freeze() {
  await button("Switch to the victim").click();
  await button("Read it from the card").click();
  await button("Freeze the vault").click();
  await heading("Nothing can leave.");
}

describe("the story", () => {
  test("opening to ending, with an audit at every beat", async () => {
    await fresh();
    await page.goto(`${app.url}?stepMs=400&actionMs=60&ledgerMs=600000`);
    await heading(HOME);
    await clean("opening");
    await button("Create the vault with a passkey").click();
    await heading("Building your vault");
    await page.getByText("$15 a day spends instantly.").waitFor();
    await clean("creating");
    await heading("Your vault is ready");
    await focusOn(/^Your vault is ready$/);
    await clean("card");
    await button("Hand the phone to the thief").click();
    await heading("Take what you can.");
    await clean("thief");

    await pick("drain-now", "Refused");
    await page.getByRole("status").filter({ hasText: "Refused. Over the daily limit" }).waitFor({ state: "attached" });
    await page.locator("#slip").getByText("there is no transaction to open").waitFor();
    await focusOn(/^Next:/);
    await clean("refused");
    await pick("buy-coffee", "Paid");
    await page.locator("#slip").getByRole("link", { name: "See the transaction" }).waitFor();
    await pick("approve-allowance", "Refused");
    await pick("swap-guardians", "Queued");
    await page.locator("#slip", { hasText: "The victim has 24 hours in a real vault" }).waitFor();
    await pick("raise-limit", "Queued");
    await pick("queue-drain", "Queued");
    await page.getByText("$85 is counting down").waitFor();
    await page.getByRole("button", { name: /Queue the \$85 for later/ }).and(page.locator("[aria-disabled=true]")).waitFor();
    await clean("queued");

    await button("Switch to the victim").click();
    await heading("Stop the theft.");
    await button("Freeze the vault").click();
    await page.getByText("Type the code, or read it from the card.").waitFor();
    await clean("empty code");
    await page.getByLabel("Panic code").fill("RTV-NOT-THE-CODE");
    await button("Freeze the vault").click();
    await page.getByRole("heading", { name: "Not frozen" }).waitFor();
    assert.equal(await page.locator(".stamp").count(), 0, "a mistyped code is not a refusal");
    await button("Read it from the card").click();
    await button("Freeze the vault").click();
    await heading("Nothing can leave.");
    await page.locator(".wiped s", { hasText: "Queued theft of $85" }).waitFor();
    assert.deepEqual(await page.locator(".wiped s").allInnerTexts(), ["Queued theft of $85", "Replace the guardians", "Raise the daily limit to $100"], "everything that was waiting, money first");
    await clean("frozen");

    await button("Start recovery").click();
    await heading("Your move, thief.");
    await page.getByText(/Waiting for ledger [\d,]+, 12 to go/).waitFor();
    await clean("return");
    await page.getByRole("button", { name: "Cancel the recovery", exact: true }).click();
    await page.locator("#slip .stamp", { hasText: "Refused" }).waitFor();
    await button("Next: try to spend $5").click();
    await page.locator("#slip", { hasText: "Frozen means frozen" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Finish recovery", exact: true }).getAttribute("aria-disabled"), "true");
    await clean("thief refused");
    await script("scripted.advance(12)");
    await page.getByText("The recovery delay is over").waitFor();
    await clean("ready");
    await page.getByRole("button", { name: "Finish recovery", exact: true }).click();
    await heading("The vault is yours again.");
    const score = await page.locator(".score").innerText();
    assert.match(score, /\$10[\s\S]*\$90/);
    await page.getByText("The old phone’s key is dead.").waitFor();
    const rows = await page.locator(".record li").count();
    assert.equal(rows, (await calls()).length - 1, "every attempt the network answered is listed (the mistyped code never reached it)");
    await clean("ending");
    await button("Prove the new key works").click();
    await page.locator("#slip .stamp", { hasText: "Paid" }).waitFor();
    assert.match(await page.locator(".score").innerText(), /\$10[\s\S]*\$90/);
    await button("Rob it again").click();
    await heading(HOME);
    const again = (await page.getByRole("heading", { level: 2, name: "Rob this vault." }).boundingBox())!;
    assert.ok(again.y >= 0 && again.y < 200, `the game is at the top of the screen: ${again.y}`);
  });

  test("keyboard only, from the first tab to the ending", async () => {
    await fresh(1440, 900);
    await page.goto(app.url + FAST);
    const press = async (name: RegExp) => {
      for (let i = 0; i < 60; i++) {
        const on = await page.evaluate(() => (document.activeElement instanceof HTMLButtonElement ? document.activeElement.textContent : ""));
        if (on && name.test(on)) return page.keyboard.press("Enter");
        await page.keyboard.press("Tab");
      }
      assert.fail(`no tab stop for ${name}`);
    };
    await press(/with a passkey/);
    await heading("Your vault is ready");
    await press(/Hand the phone/);
    await heading("Take what you can.");
    await press(/Take \$85 now/);
    await page.locator("#slip .stamp", { hasText: "Refused" }).waitFor();
    await page.keyboard.press("Enter"); // the suggested next step already has focus
    await page.locator("#slip .stamp", { hasText: "Paid" }).waitFor();
    await page.keyboard.press("Enter");
    await page.locator("#slip .stamp", { hasText: "Queued" }).waitFor();
    await page.keyboard.press("Enter");
    await heading("Stop the theft.");
    await press(/Read it from the card/);
    await page.keyboard.press("Enter"); // focus is now on Freeze
    await heading("Nothing can leave.");
    await press(/Start recovery/);
    await heading("Your move, thief.");
    await press(/Cancel the recovery/);
    await page.locator("#slip .stamp", { hasText: "Refused" }).waitFor();
    await script("scripted.advance(12)");
    await page.getByText("The recovery delay is over").waitFor();
    await press(/Finish recovery/);
    await heading("The vault is yours again.");
    await press(/Rob it again/);
    await heading(HOME);
    await focusOn(/^Rob this vault\.$/);
  });

  test("a reload lands in the same place", async () => {
    await fresh();
    await ready(page, app.url);
    await pick("queue-drain", "Queued");
    await page.reload();
    await heading("Take what you can.");
    await page.getByText("Welcome back.").waitFor();
    await page.getByText("$85 is counting down").waitFor();
    await button("Switch to the victim").click();
    await page.reload();
    await heading("Stop the theft.");
    await button("Read it from the card").click();
    await button("Freeze the vault").click();
    await heading("Nothing can leave.");
    await page.reload();
    await page.locator(".wiped s", { hasText: "Queued theft of $85" }).waitFor();
    await button("Start recovery").click();
    await heading("Your move, thief.");
    await page.reload();
    await heading("Your move, thief.");
  });
});

describe("failure states", () => {
  test("passkey cancelled: said plainly, browser key offered", async () => {
    await fresh();
    await page.goto(`${app.url}${FAST}&fail=passkey`);
    await button("Create the vault with a passkey").click();
    await page.getByRole("heading", { name: "Setup did not finish" }).waitFor();
    await page.getByText("The passkey prompt was closed or ran out of time.").first().waitFor();
    await clean("cancelled");
    await button("Use a browser key instead").click();
    await heading("Your vault is ready");
  });

  test("no passkey support: the browser key is the way in", async () => {
    await fresh();
    await page.goto(`${app.url}${FAST}&nopasskey`);
    await button("Create the vault with a browser key").click();
    await heading("Your vault is ready");
  });

  for (const [step, words] of [["deploy", "The test network did not answer."], ["add-dollars", "The test-money tap is busy."]] as const) {
    test(`setup fails at ${step} and resumes, also after a reload`, async () => {
      await fresh();
      await page.goto(`${app.url}${FAST}&fail=${step}`);
      await button("Create the vault with a passkey").click();
      await page.locator(".problem").getByText(words).waitFor();
      await clean("setup failed");
      await page.goto(app.url + FAST); // a reload, without scripting the same failure again
      await heading("Building your vault");
      await button("Resume setup").click();
      await heading("Your vault is ready");
    });
  }

  test("app problems never look like refusals, and can be retried", async () => {
    await fresh();
    await ready(page, app.url);
    await script("scripted.failNext('rpc')");
    await page.locator('[data-action="drain-now"]').click();
    await page.getByRole("heading", { name: "App problem, not a refusal" }).waitFor();
    assert.equal(await page.locator(".stamp, .mark").count(), 0);
    await clean("problem");
    await button("Try again").click();
    await page.locator("#slip .stamp", { hasText: "Refused" }).waitFor();
  });

  test("the engine's own explanation is shown when it has one", async () => {
    await fresh();
    await ready(page, app.url);
    await script("scripted.set({}); const real = scripted.attempt; scripted.attempt = async () => ({ status: 'problem', reason: 'not-ready', detail: 'That key is not enrolled in the vault any more.', retryable: false })");
    await page.locator('[data-action="drain-now"]').click();
    await page.locator(".problem", { hasText: "That key is not enrolled" }).waitFor();
  });

  test("offline and slow are announced", async () => {
    await fresh();
    await ready(page, app.url);
    await context.setOffline(true);
    await page.getByText("You are offline.").waitFor();
    await context.setOffline(false);
    await page.getByText("You are offline.").waitFor({ state: "detached" });
    await script("scripted.set({ connection: 'slow' })");
    await page.getByText("The test network is slow. Still waiting.").waitFor();
  });

  test("double clicks send one request", async () => {
    await fresh();
    await ready(page, app.url, "?stepMs=10&actionMs=600&ledgerMs=600000");
    await page.locator('[data-action="buy-coffee"]').dblclick();
    await page.locator('[data-action="drain-now"]').click({ force: true });
    await page.locator("#slip .stamp", { hasText: "Paid" }).waitFor();
    assert.deepEqual(await calls(), ["buy-coffee"]);
  });

  test("the judge waited too long: the thief collects and wins the round", async () => {
    await fresh();
    await ready(page, app.url);
    await pick("buy-coffee", "Paid");
    await pick("queue-drain", "Queued");
    assert.equal(await button("Collect the $85").count(), 0, "not offered before the delay has passed");
    await script("scripted.advance(130)");
    await heading("The delay ran out.");
    await clean("matured");
    await button("Collect the $85").click();
    await heading("The thief won this round.");
    assert.match(await page.locator(".score").innerText(), /\$95[\s\S]*\$5/);
    await page.getByText("The panic code would have thrown that payment away.").waitFor();
    await clean("lost");
    await page.reload();
    await heading("The thief won this round.");
    await page.getByRole("main").getByRole("button", { name: "Start over" }).click();
    await heading(HOME);
  });

  test("freeze first, before the thief collects", async () => {
    await fresh();
    await ready(page, app.url);
    await pick("queue-drain", "Queued");
    await script("scripted.advance(130)");
    await button("Freeze it first, as the victim").click();
    await heading("Stop the theft.");
    await button("Read it from the card").click();
    await button("Freeze the vault").click();
    await heading("Nothing can leave.");
  });

  test("the panic code is pleasant to type by hand", async () => {
    await fresh();
    await ready(page, app.url);
    // A slow phone, where the browser can play one: nothing may take the cursor away once the field can be typed in.
    const cdp = await page.context().newCDPSession(page).catch(() => null);
    await cdp?.send("Emulation.setCPUThrottlingRate", { rate: 20 });
    await page.evaluate(() => {
      const type = () => {
        const field = document.querySelector<HTMLTextAreaElement>("#panic");
        if (!field) return requestAnimationFrame(type);
        field.focus();
        setTimeout(() => (document.body.dataset.kept = String(document.activeElement === field)), 1500);
      };
      new MutationObserver((_, o) => {
        if (!document.querySelector("#panic")) return;
        o.disconnect();
        type();
      }).observe(document.body, { childList: true, subtree: true });
    });
    await button("Switch to the victim").click();
    await page.locator("body[data-kept]").waitFor();
    assert.equal(await page.evaluate(() => document.body.dataset.kept), "true", "the code field lost the cursor");
    await cdp?.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const field = page.getByLabel("Panic code");
    await field.pressSequentially("7k3mq9tdx2hv5nrc");
    assert.equal(await field.inputValue(), "7K3M-Q9TD-X2HV-5NRC");
    await page.getByText("16 of 28.").waitFor();
    await field.pressSequentially("-w8pa 4jfy b6ze");
    await field.press("Enter");
    await heading("Nothing can leave.");
  });

  test("rule changes alone are not called nothing", async () => {
    await fresh();
    await ready(page, app.url);
    await pick("swap-guardians", "Queued");
    await button("Switch to the victim").click();
    await page.locator(".pending", { hasText: "Replace the guardians" }).waitFor();
    assert.equal(await page.getByText("Nothing is waiting yet.").count(), 0);
  });

  test("panic before any theft", async () => {
    await fresh();
    await ready(page, app.url);
    await button("Switch to the victim").click();
    await page.getByText("Nothing is waiting yet.").waitFor();
    await button("Read it from the card").click();
    await button("Freeze the vault").click();
    await page.getByRole("heading", { name: "Nothing was waiting. Now nothing can." }).waitFor();
  });

  test("someone else already finished the recovery", async () => {
    await fresh();
    await ready(page, app.url);
    await freeze();
    await button("Start recovery").click();
    await heading("Your move, thief.");
    await script("scripted.advance(12)");
    await page.getByText("The recovery delay is over").waitFor();
    await script("scripted.finalizeElsewhere()");
    await page.getByRole("button", { name: "Finish recovery", exact: true }).click();
    await heading("The vault is yours again.");
    await page.locator(".record", { hasText: "Already done" }).waitFor();
  });

  test("no script errors or policy violations along the way", () => {
    assert.deepEqual(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e)), []);
  });
});

describe("layout", () => {
  test("on a phone, the result and the next step need no scrolling, and the other attempts are one tap away", async () => {
    await fresh(360, 740);
    await ready(page, app.url);
    const onScreen = async (selector: string) => {
      const box = (await page.locator(selector).first().boundingBox())!;
      assert.ok(box.y >= 0 && box.y + box.height <= 740, `${selector} is at ${Math.round(box.y)}..${Math.round(box.y + box.height)}`);
    };
    for (const [id, stamp] of [["drain-now", "Refused"], ["swap-guardians", "Queued"], ["queue-drain", "Queued"]] as const) {
      await pick(id, stamp);
      await page.waitForTimeout(150);
      await onScreen("#slip .stamp");
      await onScreen("#slip [data-next]");
      await onScreen("#others");
      await button("Other attempts").click();
      assert.ok(await page.evaluate(() => (document.activeElement as HTMLElement).dataset.action), "focus is on an attempt");
    }
    await freeze();
    await button("Start recovery").click();
    await heading("Your move, thief.");
    await page.getByRole("button", { name: "Cancel the recovery", exact: true }).click();
    await page.locator('#slip[data-attempt="thief-veto"] .stamp').waitFor();
    await page.waitForTimeout(150);
    await onScreen("#slip .stamp");
    await onScreen("#slip [data-next]");
  });

  test("the header says Not frozen, and its values share one baseline", async () => {
    for (const width of [360, 1440]) {
      await fresh(width, 800);
      await ready(page, app.url);
      await page.locator(".bar", { hasText: "Not frozen" }).waitFor();
      const bottoms = await page.locator(".bar .role, .bar .amount, .bar .value").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().bottom));
      assert.ok(Math.max(...bottoms) - Math.min(...bottoms) <= 4, `${width}: ${bottoms}`);
    }
  });

  test("the newest result comes before the countdown", async () => {
    await fresh(1440, 900);
    await ready(page, app.url);
    await freeze();
    await button("Start recovery").click();
    await heading("Your move, thief.");
    await page.getByRole("button", { name: "Cancel the recovery", exact: true }).click();
    await page.locator("#slip .stamp", { hasText: "Refused" }).waitFor();
    const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
    assert.ok((await top("#slip")) < (await top(".countdown")));
  });

  test("the story and both ways in are on the first screen, with nothing to scroll", async () => {
    for (const [width, height] of [[360, 740], [1440, 900]] as const) {
      await fresh(width, height);
      await page.goto(app.url);
      await heading(HOME);
      const parts = [page.getByRole("link", { name: "Pay with a robber watching" }), page.getByRole("link", { name: "Try to spot the alarm" }), ...(width > 1000 ? [page.locator(".twophones")] : [])];
      for (const part of parts) {
        const box = (await part.boundingBox())!;
        assert.ok(box.y >= 0 && box.y + box.height <= height, `${width}: ends at ${box.y + box.height}`);
      }
      await clean(`first page at ${width}`);
    }
    await page.getByRole("link", { name: "Pay with a robber watching" }).click();
    await heading("They make you pay.");
    await page.getByRole("link", { name: "Now be the thief: try robbing a vault." }).click();
    await heading(HOME);
    await focusOn(/^Rob this vault\.$/);
  });

  test("the alarm that the first page shows is in the record", async () => {
    await fresh();
    await page.goto(app.url);
    const { payments, numbers, place, placeName } = JSON.parse(await readFile(new URL("../../mainnet-alarm.json", import.meta.url), "utf8"));
    assert.equal(await page.getByRole("link", { name: "In this payment" }).getAttribute("href"), `https://stellar.expert/explorer/public/tx/${payments.alarm}`);
    const shown = await page.locator(".reading").innerText();
    assert.ok(shown.includes(BigInt.asUintN(64, BigInt(numbers.alarm)).toString(16).padStart(16, "0").match(/.{4}/g)!.join(" ")), shown);
    assert.ok(shown.includes(`I am at ${place.lat}, ${place.lon}`) && shown.includes(placeName), shown);
  });

  for (const [where, robbedOnMain, names] of [
    ["the test network", false, [/A thief’s \$85 drain/, /A panic code wiping the queue/, /A new phone taking over/]],
    ["Stellar’s main network", true, [/A payment with the alarm PIN/, /One freeze throws out both payments/, /A new phone taking over/, "See the vault"]],
  ] as const) test(`published evidence is linked from the first page: ${where}`, async () => {
    const root = await evidenceFixture({ robbedOnMain });
    const published = await start({ evidenceRoot: root });
    try {
      const view = await published.browser.newPage({ viewport: { width: 1440, height: 900 } });
      await view.goto(published.url);
      await view.getByRole("heading", { name: `It has already happened on ${where}` }).waitFor();
      for (const name of [...names, "See one with real delays"]) await view.getByRole("link", { name }).waitFor();
    } finally {
      await published.stop();
      await rm(root, { recursive: true, force: true });
    }
  });

  test("no horizontal scroll at 320px, which is 200% zoom on a small screen", async () => {
    await fresh(320, 640);
    await page.goto(app.url + FAST);
    await clean("opening at 320");
    await button("Create the vault with a passkey").click();
    await heading("Your vault is ready");
    await clean("card at 320");
    await button("Hand the phone to the thief").click();
    await pick("queue-drain", "Queued");
    await clean("thief at 320");
    await freeze();
    await clean("frozen at 320");
  });
});

test("a wait names what is being tried and never shows the previous answer as pending", async () => {
  await fresh();
  await page.goto(`${app.url}?stepMs=60&actionMs=1500&ledgerMs=600000`);
  await button("Create the vault with a passkey").click();
  await button("Hand the phone to the thief").click();
  await page.locator('[data-action="buy-coffee"]').click();
  await page.locator('#slip[data-attempt="buy-coffee"]').waitFor();
  await page.locator('[data-action="drain-now"]').click();
  await page.locator('#asking[data-asking="drain-now"]').waitFor();
  assert.equal(await page.locator("#slip").count(), 0, "the coffee result is not on screen while the drain is asked");
  assert.match(await page.locator("#asking").innerText(), /Take \$85 now[\s\S]*Waiting for the network/i);
  assert.ok(await page.locator("#asking").evaluate((e) => e.getBoundingClientRect().bottom < innerHeight), "the wait is on screen");
  await clean("asking");
  await page.locator('#slip[data-attempt="drain-now"]').waitFor();
  assert.equal(await page.locator("#asking").count(), 0);
  assert.deepEqual(errors, []);
});

test("the welcome back line leaves at the next action", async () => {
  await fresh();
  await page.goto(`${app.url}?stepMs=60&actionMs=60&ledgerMs=600000`);
  await button("Create the vault with a passkey").click();
  await button("Hand the phone to the thief").click();
  await pick("buy-coffee", "Paid");
  await page.reload();
  await page.getByText("Welcome back.").waitFor();
  await pick("drain-now", "Refused");
  assert.equal(await page.getByText("Welcome back.").count(), 0);
  await page.reload();
  await page.getByText("Welcome back.").waitFor();
  await freeze();
  assert.equal(await page.getByText("Welcome back.").count(), 0);
});
