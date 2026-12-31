// "Pay from the wallet you have" in a browser: the practice wallet, both PINs, and a ledger that the test plays.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { after, before, describe } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { TESTNET, alarmSight, carriesAlarm, placeIn, readKey, readPayment } from "../../sdk/src/index";
import { signedBy } from "../../sdk/src/signed";
import { audit } from "./audit";
import { skipped, test } from "./browser";
import { start } from "./harness";
import { apart } from "./pixels";

const shots = fileURLToPath(new URL("../.shots/", import.meta.url));
let site: Awaited<ReturnType<typeof start>>;
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).click();
const heading = (page: Page, name: string | RegExp) => page.getByRole("heading", { level: 1, name }).waitFor();
const phone = (page: Page) => page.getByRole("region", { name: "Your payment" });
const typePin = async (page: Page, pin: string) => { for (const digit of pin) await phone(page).getByRole("button", { name: digit, exact: true }).click(); };
const FRIEND = "GAIRISXKPLOWZBMFRPU5XRGUUX3VMA3ZEWKBM5MSNRU3CHV6P4PYZ74D";

/** Horizon, as far as this page asks it. An account is there once friendbot has been asked, and FRIEND always is. */
async function open(width: number, options: { geolocation?: boolean } = {}) {
  const context = await site.browser.newContext({ viewport: { width, height: 800 }, reducedMotion: "reduce", ...(options.geolocation && { geolocation: { latitude: -1.2921, longitude: 36.8219, accuracy: 15 }, permissions: ["geolocation"] }) });
  context.setDefaultTimeout(12_000);
  await context.addInitScript("globalThis.__name = (f) => f");
  const there = new Set([FRIEND]);
  const posted: string[] = [];
  const cors = { "access-control-allow-origin": "*" };
  await context.route(`${TESTNET.friendbotUrl}/**`, async (route) => {
    there.add(new URL(route.request().url()).searchParams.get("addr")!);
    await route.fulfill({ json: {}, headers: cors });
  });
  await context.route(`${TESTNET.horizonUrl}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/fee_stats") return route.fulfill({ json: { fee_charged: { p80: "100" } }, headers: cors });
    if (pathname === "/transactions") {
      posted.push(new URLSearchParams(route.request().postData()!).get("tx")!);
      return route.fulfill({ json: { successful: true }, headers: cors });
    }
    const address = pathname.split("/").pop()!;
    if (!there.has(address)) return route.fulfill({ status: 404, json: {}, headers: cors });
    await route.fulfill({
      headers: cors,
      json: {
        sequence: String(4294967296 + posted.length), subentry_count: 0, thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 }, signers: [{ key: address, weight: 1, type: "ed25519_public_key" }],
        balances: [{ asset_type: "native", balance: "10000.0000000", selling_liabilities: "0.0000000" }],
      },
    });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${site.url}/#send`);
  return { page, errors, posted, close: () => context.close() };
}
const begin = async (page: Page) => {
  await page.getByLabel("Your PIN", { exact: true }).fill("4821");
  await page.getByLabel("Your alarm PIN").fill("9053");
  await press(page, "Use a practice wallet");
  await page.getByRole("dialog").getByRole("heading", { name: "Show this website your account?" }).waitFor();
  await press(page, "Confirm");
  await heading(page, "Pay from your wallet");
};

describe("paying from the wallet you have", { concurrency: 2, timeout: 90_000 }, () => {
  before(async () => {
    mkdirSync(shots, { recursive: true });
    if (!skipped) site = await start();
  });
  after(async () => site?.stop());

  for (const width of [360, 1280]) {
    test(`two PINs, the same screens, and only the alarm PIN's payment calls for help, ${width}px`, async () => {
      const { page, errors, posted, close } = await open(width, { geolocation: true });
      const snap = async (name: string) => {
        assert.deepEqual(await audit(page, true), [], name);
        await page.screenshot({ path: `${shots}${width}-send-${name}.png`, fullPage: true });
      };
      await heading(page, /Pay from the wallet you have/);
      await press(page, "Say where I am");
      await page.getByText("It will name the place of this device.").waitFor();
      await snap("1-start");
      await begin(page);
      const link = (await page.getByRole("link", { name: "Open her page" }).getAttribute("href"))!;
      const [, owner, key] = /#watch\/(G[A-Z2-7]{55})\/([\w-]{43})$/.exec(link)!;
      await snap("2-link");
      await press(page, "She has it. Hide it here");
      assert.equal(await page.getByRole("link", { name: "Open her page" }).count(), 0);
      const seen: Array<{ pictures: Buffer[]; words: string }> = [];
      // Chrome draws the round corners of the frame a little differently from time to time. Nothing stands there.
      await phone(page).evaluate((frame) => { frame.style.borderRadius = "0"; });
      for (const pin of ["4821", "9053"]) {
        const pictures: Buffer[] = [];
        const look = async () => { await page.mouse.move(0, 0); pictures.push(await phone(page).screenshot({ animations: "disabled" })); };
        await page.getByLabel("To", { exact: true }).fill(FRIEND);
        await page.getByLabel("Sum").fill("12.5");
        await look();
        await press(page, "Go on");
        await phone(page).getByText("Enter your PIN").waitFor();
        await look();
        await typePin(page, pin);
        const wallet = page.getByRole("dialog");
        await wallet.getByRole("heading", { name: "Confirm the payment" }).waitFor();
        await wallet.getByText("12.5 XLM").waitFor();
        await look();
        const asked = await wallet.innerText();
        await press(page, "Confirm");
        await phone(page).getByText("Sent", { exact: true }).waitFor();
        await look();
        seen.push({ pictures, words: `${asked}\n${await page.locator("main").innerText()}` });
        if (pin === "9053") await snap("3-sent");
        await press(page, "Done");
      }
      const [usual, alarm] = seen;
      assert.equal(usual!.words, alarm!.words);
      for (const [i, picture] of usual!.pictures.entries()) { const far = apart(picture, alarm!.pictures[i]!); if (far > 16) for (const k of [0, 1]) writeFileSync(`${shots}send-differs-${i}-${k}.png`, seen[k]!.pictures[i]!); assert.ok(far <= 16, `picture ${i}: ${far}`); }
      assert.deepEqual(posted.map((xdr) => readPayment(xdr)), Array(2).fill({ from: owner, to: FRIEND, amount: "12.5", coin: "XLM" }));
      const sight = alarmSight(readKey(key!)!);
      const heard = posted.map((xdr) => signedBy(xdr, owner!).filter((entry) => carriesAlarm(sight, TESTNET.passphrase, entry)));
      assert.deepEqual(heard.map((found) => found.length), [0, 1]);
      const place = placeIn(readKey(key!)!, TESTNET.passphrase, heard[1]![0]!)!;
      assert.ok(Math.hypot(place.lat + 1.2921, place.lon - 36.8219) < 0.001, "the real place");
      // Loaded again, the page knows the account and shows no key any more.
      await page.reload();
      await heading(page, "Pay from your wallet");
      assert.equal(await page.getByRole("link", { name: "Open her page" }).count(), 0);
      assert.deepEqual(errors, []);
      await close();
    });
  }

  test("without a place the alarm names none, and what cannot work is said before the PIN", async () => {
    const { page, errors, posted, close } = await open(390);
    await page.getByText("Now it only says that you need help.").waitFor();
    await begin(page);
    const link = (await page.getByRole("link", { name: "Open her page" }).getAttribute("href"))!;
    const [, owner, key] = /#watch\/(G[A-Z2-7]{55})\/([\w-]{43})$/.exec(link)!;
    await page.getByLabel("To", { exact: true }).fill("GABC");
    await page.getByLabel("Sum").fill("5");
    await press(page, "Go on");
    await page.getByRole("alert").getByText("That is not the address of an account.").waitFor();
    await press(page, "To yourself, to try it");
    await page.getByLabel("Sum").fill("20000");
    await press(page, "Go on");
    await page.getByRole("alert").getByText("Your account does not hold that much.").waitFor();
    await page.getByLabel("Sum").fill("1");
    await press(page, "Go on");
    await typePin(page, "1111");
    await phone(page).getByText("Wrong PIN. Try again.").waitFor();
    await typePin(page, "9053");
    await press(page, "Reject");
    await phone(page).getByText("You said no in your wallet. Nothing was sent.").waitFor();
    assert.deepEqual(posted, []);
    await press(page, "Back");
    await press(page, "Go on");
    await typePin(page, "9053");
    await press(page, "Confirm");
    await phone(page).getByText("Sent", { exact: true }).waitFor();
    const [entry] = signedBy(posted[0]!, owner!);
    assert.ok(carriesAlarm(alarmSight(readKey(key!)!), TESTNET.passphrase, entry!));
    assert.equal(placeIn(readKey(key!)!, TESTNET.passphrase, entry!), null);
    assert.deepEqual(errors, []);
    await close();
  });
});
