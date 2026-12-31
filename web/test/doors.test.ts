// The links on the first page: each leads to the top of another page, and "back" leads home again.
import assert from "node:assert/strict";
import { after, before } from "node:test";
import type { Page } from "playwright-core";
import { skipped, test } from "./browser";
import { start } from "./harness";

const HOME = /The payment calls for help/;
const DOORS = [
  ["Pay with a robber watching", "#forced"],
  ["Try to spot the alarm", "#spot"],
  ["Pay from it, with an alarm PIN", "#send"],
  ["Use it for savings that wait", "#own"],
  ["Protect a smart wallet", "#latch"],
  ["Check your own wallet", "#check"],
  ["Check all of it in your browser", "#proof"],
] as const;
let site: Awaited<ReturnType<typeof start>>;
before(async () => {
  if (!skipped) site = await start();
});
after(async () => site?.stop());

const heading = (page: Page) => page.getByRole("heading", { level: 1 });
async function until(what: string, yes: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await yes().catch(() => false)) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  assert.fail(what);
}

for (const [width, height] of [[360, 640], [1440, 900]] as const) {
  test(`at ${width}: each link opens a page at its top, and "back" leads home`, async () => {
    const context = await site.browser.newContext({ viewport: { width, height } });
    try {
      const page = await context.newPage();
      await page.goto(`${site.url}/`);
      await heading(page).filter({ hasText: HOME }).waitFor();
      for (const [name, hash] of DOORS) {
        const link = page.getByRole("link", { name }).first();
        await link.scrollIntoViewIfNeeded();
        await link.click();
        await heading(page).filter({ hasNotText: HOME }).waitFor();
        assert.equal(new URL(page.url()).hash, hash);
        await until(`${name}: starts at the top`, () => page.evaluate(() => scrollY === 0));
        await page.goBack();
        await heading(page).filter({ hasText: HOME }).waitFor();
        assert.equal(new URL(page.url()).hash, "");
      }
    } finally {
      await context.close();
    }
  });
}

test("a link inside the first page does not load it again", async () => {
  const context = await site.browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${site.url}/`);
    await heading(page).waitFor();
    await page.evaluate(() => Object.assign(globalThis, { sameLoad: true }));
    for (const hash of ["#main", ""]) {
      await (hash ? page.evaluate(() => location.assign("#main")) : page.goBack());
      await until(`the address ends with ${hash || "nothing"}`, async () => new URL(page.url()).hash === hash);
    }
    await new Promise((done) => setTimeout(done, 300));
    assert.equal(await page.evaluate(() => "sameLoad" in globalThis), true);
  } finally {
    await context.close();
  }
});
