// The latch page in a browser: an ordinary wallet, one signature, and the same key again.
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
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).click();
const says = (page: Page, text: string) => page.locator("#verdict", { hasText: text }).waitFor();

describe("the latch", { concurrency: 2, timeout: 90_000 }, () => {
  before(async () => {
    mkdirSync(shots, { recursive: true });
    if (!skipped) site = await start();
  });
  after(async () => site?.stop());

  test("the second click of a double click presses nothing that has come there meanwhile", async () => {
    const page = await site.browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${site.url}/${FAST}#latch`);
    await page.getByRole("button", { name: "Make a wallet to try it on" }).dblclick();
    await heading(page, "Someone has your unlocked phone.");
    assert.equal(new URL(page.url()).hash, "#latch");
    await page.close();
  });

  for (const width of [360, 1280]) {
    test(`an ordinary wallet before and after one signature, ${width}px`, async () => {
      const context = await site.browser.newContext({ viewport: { width, height: 800 } });
      context.setDefaultTimeout(12_000);
      await context.addInitScript("globalThis.__name = (f) => f");
      const page = await context.newPage();
      const snap = async (name: string) => {
        assert.deepEqual(await audit(page, true), [], name);
        await page.screenshot({ path: `${shots}${width}-latch-${name}.png`, fullPage: true });
      };
      await page.goto(`${site.url}/${FAST}#latch`);
      await heading(page, /One signature/);
      await snap("1-start");
      await press(page, "Make a wallet to try it on");
      await heading(page, "Someone has your unlocked phone.");
      await says(page, "Everything. At once.");
      await snap("2-before");
      await press(page, "Take $30");
      await heading(page, "That was easy.");
      await page.getByText("$70 in the wallet.").waitFor();
      await press(page, "Add the latch");
      await heading(page, "Same wallet. Same key. Now try.");
      await says(page, "At most $15 at once.");
      await press(page, "Take the other $70");
      await page.locator(".latest", { hasText: "Refused" }).getByRole("heading", { name: /Take the rest/ }).waitFor();
      await press(page, "Take the latch off");
      await page.locator(".latest").getByRole("heading", { name: /Take the latch off/ }).waitFor();
      await press(page, "Add a key of your own");
      await page.locator(".latest").getByRole("heading", { name: /Add a key of your own/ }).waitFor();
      assert.equal(await page.locator(".tries .no").count(), 3);
      const [answer, buttons] = await Promise.all([".latest", ".choices"].map((s) => page.locator(s).boundingBox()));
      assert.ok(answer!.y < buttons!.y, "the answer is above the buttons");
      await press(page, "Spend $10");
      await says(page, "At most $5 at once.");
      await snap("3-after");
      await press(page, "Use the paper code");
      await heading(page, "It is over for the thief.");
      await says(page, "Nothing. It is frozen.");
      await press(page, "Spend $10 as the thief");
      await page.getByText("Frozen means frozen.").waitFor();
      await snap("4-frozen");
      await press(page, "Start over with a new wallet");
      await heading(page, /One signature/);
      await context.close();
    });
  }
});
