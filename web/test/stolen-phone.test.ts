// The stolen phone on the first page, with a network that answers from a script.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { audit } from "./audit";
import { skipped, test } from "./browser";
import { evidenceFixture } from "./fixture";
import { start } from "./harness";

const shots = fileURLToPath(new URL("../.shots/", import.meta.url));
let site: Awaited<ReturnType<typeof start>>;
let root: string;
let context: BrowserContext;

before(async () => {
  if (skipped) return;
  mkdirSync(shots, { recursive: true });
  root = await evidenceFixture();
  site = await start({ evidenceRoot: root });
});
after(async () => {
  await site?.stop();
  if (root) await rm(root, { recursive: true, force: true });
});

async function open(query: string, width = 360, height = 740): Promise<Page> {
  await context?.close();
  context = await site.browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" });
  await context.addInitScript("globalThis.__name = (fn) => fn");
  const page = await context.newPage();
  await page.goto(`${site.url}/${query}`);
  return page;
}
const take = (page: Page) => page.getByRole("button", { name: "Take the money" }).click();
const says = (page: Page, text: string | RegExp) => page.locator(".stolen [role=status]", { hasText: text }).waitFor();

for (const [width, height] of [[320, 640], [360, 740], [1440, 900]] as const) {
  test(`at ${width}: one tap tries everything the phone can sign, and the money stays`, async () => {
    const page = await open("?actionMs=30", width, height);
    await says(page, "Its stolen phone is yours now.");
    assert.deepEqual(await audit(page, true), [], "before");
    await page.locator("#rob").screenshot({ path: `${shots}${width}-stolen-1-before.png` });
    await take(page);
    await says(page, "You signed all four with the owner’s key, and the main network refused them. The money is still there.");
    assert.deepEqual((await page.locator(".tries li").allInnerTexts()).map((text) => text.replace(/\s+/g, " ")), [
      "Send 0.01 to yourself REFUSED Frozen, #107", "Ask for all of it, for later REFUSED Frozen, #107",
      "Lift the freeze REFUSED It takes a second key, #3002", "Put your friends in charge REFUSED Frozen, #107",
    ]);
    assert.deepEqual(await audit(page, true), [], "after");
    await page.locator("#rob").screenshot({ path: `${shots}${width}-stolen-2-after.png` });
    assert.equal(await page.getByRole("link", { name: "See the vault" }).getAttribute("href"), `https://stellar.expert/explorer/public/contract/C${"E".repeat(55)}`);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".tries li").length < 4);
    await says(page, "The money is still there.");
  });
}

test("a way in would be shown as one", async () => {
  const page = await open("?actionMs=30&holes=thaw");
  await take(page);
  await says(page, "You found a way in.");
  assert.equal(await page.locator(".tries .mark", { hasText: "Works" }).count(), 1);
});

test("a network that does not answer is not a refusal", async () => {
  const page = await open("?actionMs=30&down");
  await take(page);
  await says(page, "The main network did not answer.");
  assert.equal(await page.locator(".tries li").count(), 2);
  await page.getByRole("button", { name: "Try again" }).waitFor();
});
