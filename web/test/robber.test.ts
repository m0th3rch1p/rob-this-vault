// The robber test in a browser: who holds the phone changes during a round, so each screen may only show what that person may see.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, describe } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { audit } from "./audit";
import { skipped, test } from "./browser";
import { FAST, start } from "./harness";

const shots = fileURLToPath(new URL("../.shots/", import.meta.url));
let site: Awaited<ReturnType<typeof start>>;
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).click();
const snap = async (page: Page, name: string) => {
  assert.deepEqual(await audit(page, true), [], name);
  await page.screenshot({ path: `${shots}360-robber-${name}.png`, fullPage: true });
};
const pins = async (page: Page) => (await page.locator(".mypins dd").allInnerTexts()) as [string, string];

async function open() {
  const context = await site.browser.newContext({ viewport: { width: 360, height: 740 }, permissions: ["clipboard-read", "clipboard-write"] });
  context.setDefaultTimeout(12_000);
  await context.addInitScript("globalThis.__name = (f) => f");
  const page = await context.newPage();
  await page.goto(`${site.url}/${FAST}#robber-test`);
  await heading(page, "The robber test");
  return page;
}
async function pay(page: Page, n: number, pin: string) {
  await heading(page, `Payment ${n} of 2`);
  for (const secret of await page.evaluate("Object.values(localStorage).join().match(/[0-9]{4}(?=\")/g) ?? []") as string[]) {
    if (secret === pin) assert.ok(!(await page.locator("main").innerText()).includes(pin), "the robber can read a PIN");
  }
  await press(page, /^Send \$85/);
  for (const d of pin) await page.locator(".keys").getByRole("button", { name: d, exact: true }).click();
  await page.locator(".payphone").getByText("Waiting").waitFor();
}

describe("the robber test", { concurrency: 2, timeout: 90_000 }, () => {
  before(async () => {
    mkdirSync(shots, { recursive: true });
    if (!skipped) site = await start();
  });
  after(async () => site?.stop());

  test("a round, from the owner's private screen to the next person", async () => {
    const page = await open();
    await snap(page, "1-start");
    await press(page, "Start with a passkey");
    await heading(page, "Person 1");
    await page.getByRole("button", { name: "Show me my two PINs" }).waitFor();
    await snap(page, "2-ready");
    await press(page, "Show me my two PINs");
    const types = await pins(page);
    assert.notEqual(types[0], types[1]);
    await snap(page, "3-alone");
    await press(page, "I know them. Show the phone");
    await pay(page, 1, types[0]);
    await snap(page, "4-paid");
    await press(page, "Done");
    await pay(page, 2, types[1]);
    await press(page, "Done");
    await heading(page, "Which payment called for help?");
    await snap(page, "5-guess");
    const alarm = await page.evaluate("scriptedRobbers.ledgers.slice(0, 2).findIndex((l) => l.config.freezeKind === 'panic')") as number;
    await press(page, alarm === 0 ? "The first one" : "The second one");
    await heading(page, "Yes, that one.");
    await page.getByLabel("What would you tell a friend about this?").fill("I looked twice and still guessed.");
    await page.getByLabel("First name, if you want it shown").fill("Ann");
    await snap(page, "6-answer");
    await press(page, "Next person");
    await heading(page, "Person 2");
    await page.getByText("1 of 1 picked the right one").waitFor();
    await press(page, "Copy all results");
    const copied = JSON.parse(await page.evaluate("navigator.clipboard.readText()"));
    assert.equal(copied.people[0].alarm, alarm + 1);
    assert.equal(copied.people[0].words, undefined, "no tick, no words");
    await page.context().close();
  });

  test("wrong guess, words with permission, a skipped round, and the end", async () => {
    const page = await open();
    await press(page, "No passkey? Use a browser key");
    await press(page, "Show me my two PINs");
    const types = await pins(page);
    await press(page, "I know them. Show the phone");
    await pay(page, 1, types[0]);
    await press(page, "Done");
    await pay(page, 2, types[1]);
    await press(page, "Done");
    await heading(page, "Which payment called for help?");
    const alarm = await page.evaluate("scriptedRobbers.ledgers.slice(0, 2).findIndex((l) => l.config.freezeKind === 'panic')") as number;
    await press(page, alarm === 0 ? "The second one" : "The first one");
    await heading(page, `No, it was the ${alarm === 0 ? "first" : "second"}.`);
    await page.getByLabel("What would you tell a friend about this?").fill("They looked the same.");
    await page.getByText("You may publish my words").click();
    await press(page, "Next person");
    await page.getByText("0 of 1 picked the right one").waitFor();
    assert.match(await page.evaluate("localStorage['orbit.robber-test.v1']"), /They looked the same\./);
    await press(page, "Show me my two PINs");
    await press(page, "I know them. Show the phone");
    await heading(page, "Payment 1 of 2");
    await press(page, "Something went wrong. Skip this round");
    await page.getByText("1 round does not count.").waitFor();
    await snap(page, "7-next");
    await press(page, "End the test");
    await press(page, "Yes, delete them");
    await heading(page, "The robber test");
    assert.equal(await page.evaluate("localStorage.length"), 0);
    await page.context().close();
  });
});
