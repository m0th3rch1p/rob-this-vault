// Screenshots of every beat at three sizes: node --import tsx test/shots.ts
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { rm } from "node:fs/promises";
import { evidenceFixture } from "./fixture";
import { start } from "./harness";

const out = fileURLToPath(new URL("../.shots/", import.meta.url));
await mkdir(out, { recursive: true });
const app = await start();
const fixture = await evidenceFixture();
const published = await start({ evidenceRoot: fixture });
const sizes = [[360, 740], [768, 1024], [1440, 900]] as const;
const Q = "?stepMs=1500&actionMs=60&ledgerMs=600000";

try {
  for (const [width, height] of sizes) {
    const context = await app.browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", hasTouch: width < 800 });
    const page: Page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    let n = 0;
    const shot = async (name: string) => {
      await page.waitForTimeout(120);
      const stem = `${width}-${String(++n).padStart(2, "0")}-${name}`;
      await page.screenshot({ path: join(out, `${stem}.png`) });
      await page.screenshot({ path: join(out, `${stem}-full.png`), fullPage: true });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) console.log(`OVERFLOW ${stem}: ${over}px`);
    };
    const click = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).first().click();
    const pick = async (id: string) => {
      await page.locator(`[data-action="${id}"]`).click();
      await page.waitForTimeout(250);
    };

    await page.goto(app.url + Q);
    await page.waitForFunction(() => document.fonts.status === "loaded");
    await shot("opening");
    await click("Create the vault with a passkey");
    await page.waitForTimeout(3300);
    await shot("creating");
    await page.getByRole("button", { name: "Hand the phone to the thief" }).waitFor();
    await shot("card");
    await click("Hand the phone to the thief");
    await shot("thief");
    await pick("drain-now");
    await shot("refused");
    await pick("buy-coffee");
    await shot("coffee");
    await pick("queue-drain");
    await shot("queued");
    await pick("approve-allowance");
    await shot("backdoor");
    await click("Switch to the victim");
    await shot("victim");
    await click("Read it from the card");
    await click("Freeze the vault");
    await page.getByRole("button", { name: "Start recovery" }).waitFor();
    await shot("frozen");
    await click("Start recovery");
    await page.getByRole("button", { name: "Cancel the recovery", exact: true }).waitFor();
    await shot("return");
    await click("Cancel the recovery");
    await page.waitForTimeout(250);
    await shot("veto-refused");
    await page.evaluate(() => (window as any).scripted.advance(13));
    await shot("ready");
    await click("Finish recovery");
    await page.getByRole("button", { name: "Rob it again" }).waitFor();
    await shot("ending");

    // Side paths
    await click("Rob it again");
    await page.evaluate(() => (window as any).scripted.failNext("rpc"));
    await click("Create the vault with a passkey");
    await page.getByRole("button", { name: "Hand the phone to the thief" }).click();
    await page.evaluate(() => (window as any).scripted.failNext("rpc"));
    await pick("drain-now");
    await shot("problem");
    await pick("queue-drain");
    await page.evaluate(() => (window as any).scripted.advance(130));
    await page.waitForTimeout(150);
    await shot("matured");
    await click("Collect the $85");
    await page.getByRole("heading", { name: "The thief won this round." }).waitFor();
    await shot("lost");
    const evidence = await published.browser.newPage({ viewport: { width, height } });
    await evidence.goto(published.url);
    await evidence.screenshot({ path: join(out, `${width}-${String(++n).padStart(2, "0")}-evidence.png`) });
    await evidence.close();
    if (errors.length) console.log(width, errors);
    await context.close();
  }
} finally {
  await app.stop();
  await published.stop();
  await rm(fixture, { recursive: true, force: true });
}
