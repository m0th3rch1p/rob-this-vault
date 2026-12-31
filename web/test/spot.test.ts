// "Which one is calling for help?" The page works out the answer itself; here it is compared with what was recorded.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { audit } from "./audit";
import { isOwnFile, skipped, test } from "./browser";
import { evidenceFixture } from "./fixture";
import { start } from "./harness";

const shots = fileURLToPath(new URL("../.shots/", import.meta.url));
const { rounds, result, phones } = JSON.parse(readFileSync(new URL("../../testnet-demands.json", import.meta.url), "utf8")) as {
  rounds: Array<{ vault: string; tx: string; pin: "pin" | "alarm" }>; result: { details: number; right: number; high: number }; phones: Record<string, { lat: number; lon: number }>;
};
const recorded = new Map(rounds.map((r) => [r.tx, r]));
let site: Awaited<ReturnType<typeof start>>;
let context: BrowserContext;

before(async () => {
  mkdirSync(shots, { recursive: true });
  if (!skipped) site = await start();
});
after(async () => site?.stop());

async function open(width = 360, height = 740) {
  await context?.close();
  context = await site.browser.newContext({ viewport: { width, height } });
  await context.addInitScript("globalThis.__name = (fn) => fn");
  const page = await context.newPage();
  await page.goto(`${site.url}/#spot`);
  return page;
}
const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const cards = (page: Page) => page.locator(".payment");
/** The recorded demands behind the two cards. */
const shown = async (page: Page) => (await page.locator(".payment .proof a").evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href.split("/").at(-1)!))).map((tx) => recorded.get(tx)!);
const pick = (page: Page, n: number) => page.getByRole("button", { name: `Payment ${n} calls for help` }).click();
const clean = async (page: Page, where: string) => assert.deepEqual(await audit(page, true), [], where);

for (const [width, height] of [[360, 740], [1440, 900]] as const) {
  test(`at ${width}: every pair has one alarm, and the page finds the recorded one`, async () => {
    const page = await open(width, height);
    const asked: string[] = [];
    page.on("request", (r) => !isOwnFile(r.url()) && asked.push(r.url()));
    await clean(page, "before");
    await page.screenshot({ path: `${shots}${width}-spot.png`, fullPage: true });
    const vaults = new Set<string>();
    let right = 0;
    for (let game = 1; game <= 12; game++) {
      await heading(page).filter({ hasText: "Which one is calling for help?" }).waitFor();
      const two = await shown(page);
      assert.equal(two[0]!.vault, two[1]!.vault);
      assert.deepEqual(two.map((r) => r.pin).sort(), ["alarm", "pin"]);
      assert.equal(await page.locator(".stamp").count(), 0, "nothing is said before the pick");
      vaults.add(two[0]!.vault);
      const mine = game % 2;
      const alarm = two.findIndex((r) => r.pin === "alarm");
      right += Number(mine === alarm);
      await pick(page, mine + 1);
      await heading(page).filter({ hasText: mine === alarm ? "Yes. But that was luck." : "No. It was the other one." }).waitFor();
      assert.equal(await heading(page).evaluate((el) => el === document.activeElement), true, "a screen reader hears the answer");
      assert.deepEqual(await page.locator(".stamp").allTextContents(), alarm === 0 ? ["Calls for help", "Ordinary"] : ["Ordinary", "Calls for help"]);
      assert.deepEqual(await page.locator(".payment .number:last-child dd").allTextContents().then((all) => all.map((text) => text.replace(/-?\d+\.\d+/g, "N"))), alarm === 0 ? ["Help! I am at N, N", "Nothing"] : ["Nothing", "Help! I am at N, N"]);
      // The place that the page reads is where the phone of that vault was, as far as 39 bits can say.
      const { lat, lon } = phones[two[0]!.vault]!;
      const [a, b] = (await cards(page).nth(alarm).locator(".number:last-child dd").innerText()).match(/-?\d+\.\d+/g)!.map(Number) as [number, number];
      assert.ok(Math.abs(a - lat) < 0.0005 && Math.abs(b - lon) < 0.0005, `${a}, ${b} for ${lat}, ${lon}`);
      if (game > 1) await page.getByText(`You were right ${right} of ${game} times.`).waitFor();
      if (game === 1) {
        await clean(page, "after");
        await page.screenshot({ path: `${shots}${width}-spot-answer.png`, fullPage: true });
      }
      await page.getByRole("button", { name: "Two other payments" }).click();
    }
    assert.equal(vaults.size, 12);
    assert.deepEqual(asked, [], "it needs no network");
  });
}

test("it says how a program did, and leads to the page where you pay", async () => {
  const page = await open();
  await pick(page, 1);
  await page.getByText(`It looked at ${rounds.length} payments like these, and compared ${result.details} things about each, from its fee to its last byte. It was right ${result.right} times. When we swapped the answers at random, it was right up to ${result.high} times.`).waitFor();
  await page.getByRole("link", { name: "Now they make you pay" }).click();
  await heading(page).filter({ hasText: "They make you pay." }).waitFor();
});

test("the home page leads there, but not without the recording", async () => {
  const page = await open();
  await page.goto(`${site.url}/`);
  await page.getByRole("link", { name: "Try to spot the alarm" }).click();
  await heading(page).filter({ hasText: "Which one is calling for help?" }).waitFor();
  const root = await evidenceFixture();
  const bare = await start({ evidenceRoot: root });
  try {
    const other = await bare.browser.newPage();
    await other.goto(`${bare.url}/#spot`);
    await other.getByRole("heading", { level: 1, name: "The payment calls for help." }).waitFor();
    assert.equal(await other.getByRole("link", { name: "Try to spot the alarm" }).count(), 0);
  } finally {
    await bare.stop();
    await rm(root, { recursive: true, force: true });
  }
});
