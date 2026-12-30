// The wallet check page. The public servers are answered here, so every kind of wallet can be shown.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "playwright-core";
import { encodeStrKey } from "@rob-this-vault/sdk";
import { EXAMPLES } from "../src/examples";
import { audit } from "./audit";
import { isOwnFile, skipped, test } from "./browser";
import { start } from "./harness";

const shots = fileURLToPath(new URL("../.shots/", import.meta.url));
const USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const address = (n: number) => encodeStrKey("account", new Uint8Array(32).fill(n));
const dollars = (balance: string) => ({ balance, asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC });
const wallet = (med: number, weights: number[], balances: object[]) => ({
  subentry_count: 1, thresholds: { low_threshold: 0, med_threshold: med, high_threshold: med }, balances,
  signers: weights.map((weight, i) => ({ key: `K${i}`, weight, type: "ed25519_public_key" })),
});
const WALLETS: Record<string, object> = {
  [address(1)]: wallet(0, [1], [dollars("1003.1554640"), { balance: "22.9000000", asset_type: "native" }]),
  [address(2)]: wallet(2, [1, 1, 1], [dollars("70.0")]),
  [address(3)]: wallet(0, [1], []),
  [EXAMPLES[0].address]: wallet(0, [1], [dollars("100.0")]),
};
let site: Awaited<ReturnType<typeof start>>;
let context: BrowserContext;
let asked: string[] = [];
let down = false;

before(async () => {
  mkdirSync(shots, { recursive: true });
  if (!skipped) site = await start();
});
after(async () => site?.stop());

async function open(hash = "#check", width = 360, height = 740) {
  await context?.close();
  asked = [];
  down = false;
  context = await site.browser.newContext({ viewport: { width, height } });
  await context.addInitScript("globalThis.__name = (fn) => fn");
  await context.route(/horizon/, (route) => {
    asked.push(route.request().url());
    const address = route.request().url().split("/").at(-1)!;
    const body = WALLETS[address];
    const there = route.request().url().includes("horizon.stellar.org") !== (address === EXAMPLES[0].address);
    return route.fulfill({ status: down ? 503 : body && there ? 200 : 404, json: body ?? {}, headers: { "access-control-allow-origin": "*" } });
  });
  const page = await context.newPage();
  await page.goto(`${site.url}/${hash}`);
  return page;
}
const check = async (page: Page, text: string) => {
  await page.getByLabel("Your public Stellar address").fill(text);
  await page.getByRole("button", { name: "Check it" }).click();
};
const says = (page: Page, name: string) => page.getByRole("heading", { level: 2, name }).waitFor();
const clean = async (page: Page, where: string) => assert.deepEqual(await audit(page, true), [], where);

for (const [width, height] of [[360, 740], [1440, 900]] as const) {
  test(`at ${width}: one key means everything, and the link can be shared`, async () => {
    const page = await open("#check", width, height);
    await clean(page, "empty");
    await check(page, address(1));
    await says(page, "Everything. At once.");
    await page.getByText("1,003.15 USDC").waitFor();
    await page.getByText("21.40 XLM").waitFor();
    await page.getByText(/^You are not alone\. On .+ we counted all [\d,]+ smart wallets/).waitFor();
    await page.getByText("Read from Stellar mainnet just now.").waitFor();
    await clean(page, "one key");
    await page.screenshot({ path: `${shots}${width}-check.png`, fullPage: true });
    assert.equal(new URL(page.url()).hash, `#check/${address(1)}`);
    await page.reload();
    await says(page, "Everything. At once.");
  });
}

test("other wallets get other answers", async () => {
  const page = await open(`#check/${address(2)}`);
  await says(page, "Nothing, with one key.");
  await page.getByText("Sending takes 2 of its 3 keys.").waitFor();
  await clean(page, "several keys");
  await check(page, address(3));
  await says(page, "Everything you put in.");
  await check(page, address(4));
  await page.getByText("This address has never been used").waitFor();
  assert.equal(await page.locator(".answer").count(), 0, "no old answer stays up");
  await check(page, "hello");
  await page.getByText("That is not a Stellar address.").waitFor();
  down = true;
  await check(page, address(1));
  await page.getByText("The Stellar network did not answer.").waitFor();
  await clean(page, "no answer");
});

test("somebody without an address can look at one of ours", async () => {
  const page = await open();
  await page.getByRole("button", { name: EXAMPLES[0].name }).click();
  await says(page, "Everything. At once.");
  assert.deepEqual(asked.map((url) => new URL(url).host), ["horizon-testnet.stellar.org"], "ours are on the test network, so only that is asked");
  assert.equal(await page.getByLabel("Your public Stellar address").inputValue(), EXAMPLES[0].address);
  assert.equal(new URL(page.url()).hash, `#check/${EXAMPLES[0].address}`);
  assert.deepEqual(await page.locator(".examples button").allTextContents(), EXAMPLES.slice(1).map((e) => e.name), "the others stay, to compare");
  await clean(page, "example");
});

test("a secret key is removed and sent nowhere", async () => {
  const page = await open();
  const everything: string[] = [];
  page.on("request", (r) => !isOwnFile(r.url()) && everything.push(r.url()));
  await check(page, `S${"A".repeat(55)}`);
  await page.getByText("We removed it and sent it nowhere.").waitFor();
  assert.equal(await page.getByLabel("Your public Stellar address").inputValue(), "");
  assert.ok(!page.url().includes("AAAA"));
  assert.deepEqual([asked, everything], [[], []]);
  await clean(page, "secret");
});

test("a browser that cannot run the page gets a sentence, not a blank screen", async () => {
  const old = await site.browser.newContext();
  const page = await old.newPage();
  await page.route("**/app.js", (route) => route.fulfill({ contentType: "text/javascript", body: "this is newer than the browser understands" }));
  await page.goto(site.url);
  const opacity = () => page.getByText("This page needs a browser from 2022 or later.").evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(await opacity(), "0", "not flashed while the page loads");
  for (let i = 0; i < 100 && await opacity() === "0"; i++) await page.waitForTimeout(100);
  assert.equal(await opacity(), "1");
  await old.close();
});
