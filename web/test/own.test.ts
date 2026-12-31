// "Keep your wallet" in a browser: the practice wallet, the wallet that is installed, both PINs, and the sister who freezes.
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
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).click();
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name }).waitFor();
const wallet = (page: Page) => page.getByRole("dialog");
const phone = (page: Page) => page.getByRole("region", { name: "Your phone" });
const typePin = async (page: Page, pin: string) => { for (const digit of pin) await phone(page).getByRole("button", { name: digit, exact: true }).click(); };
const pins = async (page: Page, pin = "4821", alarm = "9053") => {
  await page.getByLabel("Your PIN", { exact: true }).fill(pin);
  await page.getByLabel("Your alarm PIN").fill(alarm);
};

async function open(width: number, query = "") {
  const context = await site.browser.newContext({ viewport: { width, height: 800 }, reducedMotion: "reduce" });
  context.setDefaultTimeout(12_000);
  await context.addInitScript("globalThis.__name = (f) => f");
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${site.url}/${FAST}${query}#own`);
  return { page, errors, close: () => context.close() };
}

describe("the wallet you already have", { concurrency: 2, timeout: 90_000 }, () => {
  before(async () => {
    mkdirSync(shots, { recursive: true });
    if (!skipped) site = await start();
  });
  after(async () => site?.stop());

  for (const width of [360, 1280]) {
    test(`two PINs, one wallet, and a sister who stops it, ${width}px`, async () => {
      const { page, errors, close } = await open(width);
      const snap = async (name: string) => {
        assert.deepEqual(await audit(page, true), [], name);
        await page.screenshot({ path: `${shots}${width}-own-${name}.png`, fullPage: true });
      };
      await heading(page, /Keep your wallet/);
      await press(page, "Use a practice wallet");
      await page.getByRole("alert").getByText("A PIN is 4 digits.").waitFor();
      await pins(page);
      await snap("1-start");
      await press(page, "Use a practice wallet");
      await wallet(page).getByRole("heading", { name: "Show this website your account?" }).waitFor();
      await press(page, "Confirm");
      await heading(page, "“Send me everything.”");
      await snap("2-phone");

      /** What the robber sees, from the PIN pad to the answer, without the wallet's code: that is another one each time. */
      const send = async (sum: string, pin: string) => {
        const seen: string[] = [];
        const look = async () => seen.push((await phone(page).innerText()).replace(/\s+/g, " "));
        await phone(page).getByRole("button", { name: `Send ${sum}` }).click();
        await typePin(page, pin);
        await wallet(page).getByRole("heading", { name: "Confirm the signature" }).waitFor();
        await look();
        const shown = (await wallet(page).innerText()).replace(/[0-9a-f]{16}…/, "CODE").replace(/\s+/g, " ");
        assert.match(shown, /__check_auth Code CODE/);
        if (sum === "$85") await page.screenshot({ path: `${shots}${width}-own-3-wallet-${pin === "9053" ? "alarm" : "usual"}.png` });
        seen.push(shown);
        await press(page, "Confirm");
        await phone(page).getByRole("button", { name: "Done" }).waitFor();
        await look();
        await press(page, "Done");
        return seen;
      };
      const usual = await send("$85", "4821");
      assert.match(usual[2]!, /Waiting More than today’s limit\. It leaves in about 24 hours\./);
      await heading(page, "“Do it again.”");
      const sister = page.locator(".sisterphone");
      await sister.getByText("A payment above the daily limit is waiting.").waitFor();
      await sister.getByRole("heading", { name: "No call for help." }).waitFor();
      const forced = await send("$85", "9053");
      assert.deepEqual(forced, usual, "the same three screens");
      await heading(page, "The same screen twice.");
      await sister.getByRole("heading", { name: "A payment calls for help." }).waitFor();
      await sister.getByRole("link", { name: /-1\.28\d+, 36\.81\d+/ }).first().waitFor();
      await snap("4-alarm");
      await sister.getByRole("button", { name: "Freeze the wallet" }).click();
      await heading(page, "The savings are still there.");
      await sister.getByRole("heading", { name: "The wallet is frozen." }).waitFor();
      await phone(page).getByRole("button", { name: "Send $10" }).click();
      await typePin(page, "4821");
      await phone(page).getByText("Not sent. The savings are frozen. Nothing leaves now.").waitFor();
      await snap("5-frozen");
      assert.deepEqual(errors, []);
      await close();
    });
  }

  test("with a wallet in the browser it asks that one, and nothing is sent when it says no", async () => {
    const { page, errors, close } = await open(1280, "&wallet");
    await page.getByRole("button", { name: "Use the wallet in this browser" }).waitFor();
    await press(page, "Pick two for me");
    await press(page, "Use the wallet in this browser");
    await heading(page, "“Send me everything.”");
    const [pin] = await page.locator(".mypins dd").allInnerTexts();
    await phone(page).getByRole("button", { name: "Send $10" }).click();
    await typePin(page, pin!);
    await phone(page).getByText("Paid").waitFor();
    assert.equal(await page.evaluate("scriptedSavings.asked"), 1, "one question for one payment");
    await close();

    const other = await open(1280);
    await pins(other.page);
    await press(other.page, "Use a practice wallet");
    await press(other.page, "Reject");
    await other.page.getByRole("alert").getByText("You said no in your wallet. Nothing was sent.").waitFor();
    await press(other.page, "Use a practice wallet");
    await press(other.page, "Confirm");
    await phone(other.page).getByRole("button", { name: "Send $85" }).click();
    await typePin(other.page, "0000");
    await phone(other.page).getByText("Wrong PIN. Try again.").waitFor();
    await typePin(other.page, "4821");
    await press(other.page, "Reject");
    await phone(other.page).getByText("Not sent. You said no in your wallet. Nothing was sent.").waitFor();
    await press(other.page, "Start over with new savings");
    await heading(other.page, /Keep your wallet/);
    assert.deepEqual([...errors, ...other.errors], []);
    await other.close();
  });
});
