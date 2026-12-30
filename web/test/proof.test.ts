// "Check it yourself": the page, with answers made up in scripted-records.ts. What it checks is tested in checks.test.ts.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { audit } from "./audit";
import { skipped, test } from "./browser";
import { start } from "./harness";

const shots = fileURLToPath(new URL("../.shots/", import.meta.url));
let site: Awaited<ReturnType<typeof start>>;
let context: BrowserContext;
before(async () => {
  mkdirSync(shots, { recursive: true });
  if (!skipped) site = await start();
});
after(async () => site?.stop());

async function open(claims = "", width = 360, height = 740) {
  await context?.close();
  context = await site.browser.newContext({ viewport: { width, height } });
  await context.addInitScript("globalThis.__name = (fn) => fn");
  const page = await context.newPage();
  await page.goto(`${site.url}/?claims=${claims}#proof`);
  return page;
}
const done = (page: Page) => page.locator('main[aria-busy="false"]').waitFor();
const tally = (page: Page) => page.locator(".tally p").innerText();
const status = (page: Page) => page.getByRole("status").innerText();
const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: Record<string, number> }).asked);
const clean = async (page: Page, where: string) => assert.deepEqual(await audit(page, true), [], where);

for (const [width, height] of [[360, 740], [1440, 900]] as const) {
  test(`at ${width}: it starts by itself and shows each claim with its answer`, async () => {
    const page = await open("held", width, height);
    await page.getByText("Asking Stellar’s servers…").waitFor();
    assert.equal(await tally(page), "0 claims hold so far");
    await clean(page, "asking");
    await page.evaluate(() => (window as unknown as { answer: () => void }).answer());
    await done(page);
    assert.equal(await tally(page), "4 of 4 claims hold");
    assert.equal(await status(page), "Everything we claim here is on the ledger.");
    assert.deepEqual(await page.getByRole("heading", { level: 2 }).allTextContents(), ["The call for help", "The vault", "You do not have to trust this page"]);
    assert.deepEqual(await page.locator(".claims").first().locator("li p:first-child").allTextContents(), ["Holds: Both payments ask for the same", "Holds: Only one of them calls for help", "Holds: The story on a phone"]);
    assert.equal(await page.getByRole("link", { name: "See it: Only one of them calls for help" }).getAttribute("href"), "https://example.invalid/tx/1");
    await clean(page, "all hold");
    await page.screenshot({ path: `${shots}${width}-proof.png`, fullPage: true });
  });
}

test("a claim that does not hold is not hidden", async () => {
  const page = await open("wrong");
  await done(page);
  assert.equal(await tally(page), "3 of 4 claims hold");
  assert.equal(await status(page), "1 claim does not hold. It is marked below.");
  assert.match(await page.locator("li.failed").innerText(), /^Does not hold: Only one of them calls for help/);
  await clean(page, "one does not hold");
});

test("without an answer it says so, and asks again only what is missing", async () => {
  const page = await open("stuck");
  await done(page);
  assert.equal(await tally(page), "3 claims hold so far");
  assert.equal(await status(page), "For the rest there was no answer from Stellar’s servers.");
  await page.getByText("No answer", { exact: true }).waitFor();
  await clean(page, "no answer");
  await page.getByRole("button", { name: "Ask again" }).click();
  await page.getByText("4 of 4").waitFor();
  assert.equal(await status(page), "Everything we claim here is on the ledger.");
  assert.deepEqual(await asked(page), { list: 1, payments: 1, phone: 1, vault: 2 });
});

test("a list that does not load can be loaded again", async () => {
  const page = await open("lost");
  await page.getByText("The list of claims did not load.").waitFor();
  await clean(page, "lost");
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByText("4 of 4").waitFor();
});

test("if its own file does not arrive, the page says so", async () => {
  await context?.close();
  context = await site.browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await context.newPage();
  await page.route("**/proof.js", (route) => route.abort());
  await page.goto(`${site.url}/#proof`);
  await page.getByText("This page did not load.").waitFor();
  await page.unroute("**/proof.js");
  await page.getByRole("link", { name: "Try again" }).click();
  await done(page);
  assert.equal(await tally(page), "4 of 4 claims hold");
});
