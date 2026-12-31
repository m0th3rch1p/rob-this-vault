import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { after, before } from "node:test";
import type { Browser, Page } from "playwright-core";
import { audit } from "../../web/test/audit";
import { launchBrowser, skipped, test } from "../../web/test/browser";
import type { Guess, Tally, Words } from "../src/box";
import { ROUNDS } from "../src/rounds";
import { servePeople } from "./serve";

let browser: Browser;
let site: Awaited<ReturnType<typeof servePeople>>;
if (!skipped) {
  before(async () => { [site, browser] = await Promise.all([servePeople(), launchBrowser()]); });
  after(async () => { await browser.close(); await site.close(); });
}

async function open(query = "?try=30"): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  await page.addInitScript("globalThis.__name = (f) => f");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(`${site.url}/${query}`);
  return { page, errors };
}
const tap = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).click();

/** Everything the phone shows during one payment, in order, without repeats. */
async function watchPhone(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: string[][] = [];
    (window as unknown as { seen: string[][] }).seen = seen;
    new MutationObserver(() => {
      const phone = document.querySelector<HTMLElement>(".payphone");
      const turn = document.querySelector("h1")?.textContent ?? "";
      if (!phone || !turn.startsWith("Payment")) return;
      const which = Number(turn.split(" ")[1]) - 1;
      const list = seen[which] ?? [];
      seen[which] = list;
      // biome-ignore lint/performance/useDomNodeTextContent: only what somebody can see counts
      const text = `${phone.innerText.replace(/\s+/g, " ")} ${phone.querySelectorAll(".dots .on").length}`;
      if (list.at(-1) !== text) list.push(text);
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

test("one person's minute: two payments, a guess, an opinion, thank you", async () => {
  const { page, errors } = await open();
  await tap(page, "Watch me pay");
  await page.getByRole("heading", { name: "Payment 1 of 2" }).waitFor();
  await tap(page, "Watch the second payment");
  await page.getByRole("heading", { name: "Payment 2 of 2" }).waitFor();
  await tap(page, "I have seen both");
  await tap(page, "The second one");
  await page.getByText("Would you want an alarm PIN in your own money app?").waitFor();
  const [[id, guess]] = [...site.kept].filter(([key]) => key.startsWith("guess:")) as [[string, Guess]];
  const said = await page.getByRole("heading", { level: 1 }).innerText();
  assert.equal(guess.picked, 2);
  assert.equal(guess.right, ROUNDS[guess.second]!.pin === "alarm");
  assert.match(said, guess.right ? /^Yes, the second one/ : /^No\. It was the first one/);

  await tap(page, "Send");
  await page.getByText("Tap an answer to both questions first.").waitFor();
  await page.getByRole("radio", { name: "Yes" }).first().check();
  await page.getByRole("radio", { name: "Maybe" }).check();
  await page.getByLabel("Why, or why not?").fill("I would want my brother to have the alarm.");
  await page.getByLabel(/First name/).fill("Test");
  await tap(page, "Send. You may publish my words");
  await page.getByRole("heading", { name: "Thank you." }).waitFor();
  const tally = site.kept.get("tally") as Tally;
  assert.deepEqual([tally.people, tally.happened, tally.would], [1, { yes: 1, no: 0 }, { yes: 0, maybe: 1, no: 0 }]);
  const words = [...site.kept].filter(([key]) => key.startsWith("words:")).map(([, v]) => v as Words);
  assert.equal(words.length, 1);
  assert.equal(words[0]!.words, "I would want my brother to have the alarm.");
  assert.ok((site.kept.get(id) as Guess).said);
  assert.deepEqual(errors, []);
  await page.close();
});

test("nothing on the page says whose test it is, or how the alarm travels", async () => {
  const files = (await readdir(site.outdir)).filter((name) => !name.endsWith(".png"));
  assert.deepEqual(files.sort(), ["_headers", "_routes.json", "_worker.js", "icon.svg", "index.html", "page.css", "page.js"]);
  for (const name of files) {
    const text = await readFile(join(site.outdir, name), "utf8");
    assert.deepEqual(text.match(/stellar|soroban|vault|orbit|binasta|latch|ledger|testnet|test network|hackathon|dorahacks|github|blockchain|rob this|sister|helper|guardian|passkey|freeze|frozen|\bnonce|hidden call|where you are|your place/gi), null, name);
  }
});

test("the phone shows the same screens for both payments", async () => {
  const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
  await watchPhone(page);
  await page.goto(`${site.url}/?try=12`);
  await tap(page, "Watch me pay");
  await tap(page, "Watch the second payment");
  await page.getByRole("button", { name: "I have seen both" }).waitFor();
  const [first, second] = await page.evaluate(() => (window as unknown as { seen: [string[], string[]] }).seen);
  assert.ok(first.length >= 7, JSON.stringify(first));
  assert.deepEqual(first, second);
  await page.close();
});

test("who has played before can watch again, and is not counted again", async () => {
  const { page } = await open("?try=30");
  await page.evaluate(() => localStorage.setItem("played", "1"));
  await page.goto(site.url);
  await page.getByText("is not counted").waitFor();
  await page.close();
});

for (const width of [320, 390, 1280]) {
  test(`readable and usable at ${width} px`, async () => {
    const { page } = await open();
    await page.setViewportSize({ width, height: 800 });
    const look = async () => assert.deepEqual(await audit(page, width < 1000), []);
    await look();
    await tap(page, "Watch me pay");
    await tap(page, "Watch the second payment");
    await page.getByRole("button", { name: "I have seen both" }).waitFor();
    await look();
    await tap(page, "I have seen both");
    await look();
    await tap(page, "The first one");
    await page.getByLabel("Why, or why not?").fill("No.");
    await look();
    await page.close();
  });
}
