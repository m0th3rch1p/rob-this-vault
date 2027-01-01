// "Pay from the wallet you have" in a browser: the practice wallet, both PINs, and a ledger that the test plays.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { after, before, describe } from "node:test";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { TESTNET, alarmSight, carriesAlarm, placeIn, readKey, readPayment } from "../../sdk/src/index";
import { decodeStrKey, fromBase64, toBase64 } from "../../sdk/src/bytes";
import { ed25519Sign, ed25519Verify } from "../../sdk/src/ed25519";
import { paymentHash } from "../../sdk/src/send";
import { signedBy, withoutPin } from "../../sdk/src/signed";
import { feeKeyFromSeed } from "../../sdk/src/tx";
import { XdrWriter } from "../../sdk/src/xdr";
import { relay, walletApp, type Plays } from "../../sdk/test/relay";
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
async function open(width: number, options: { geolocation?: boolean; userAgent?: string; there?: string } = {}) {
  const context = await site.browser.newContext({ viewport: { width, height: 800 }, reducedMotion: "reduce", ...(options.userAgent && { userAgent: options.userAgent }), ...(options.geolocation && { geolocation: { latitude: -1.2921, longitude: 36.8219, accuracy: 15 }, permissions: ["geolocation"] }) });
  context.setDefaultTimeout(12_000);
  await context.addInitScript("globalThis.__name = (f) => f");
  const there = new Set([FRIEND, options.there ?? FRIEND]);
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
      return route.fulfill({ json: { successful: true, hash: "ab".repeat(32) }, headers: cors });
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
  // WalletConnect's relay is played too, in this process.
  const on = relay();
  await context.routeWebSocket(/^wss:\/\/relay\.walletconnect\.org/, (socket) => {
    const line = on.dial(socket.url());
    line.onmessage = ({ data }) => socket.send(String(data));
    line.onclose = () => void socket.close();
    socket.onMessage((data) => line.send(String(data)));
    socket.onClose(() => line.close());
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${site.url}/#send`);
  return { page, errors, posted, on, close: () => context.close() };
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
        // Both fields in the same moment, as a browser's autofill does it.
        await page.getByLabel("To", { exact: true }).evaluate((to: HTMLTextAreaElement, friend) => {
          const sum = document.getElementById("amount") as HTMLInputElement;
          for (const [field, value] of [[to, friend], [sum, "12.5"]] as const) { field.value = value; field.dispatchEvent(new Event("input", { bubbles: true })); }
        }, FRIEND);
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
      // The way around the PIN: the practice wallet by itself.
      await press(page, "Pay without a PIN");
      await page.getByText("In a few seconds your sister’s page says “Used without a PIN”.").waitFor();
      await snap("4-without-pin");
      const last = fromBase64(posted[2]!);
      assert.deepEqual(posted.map((xdr) => withoutPin(fromBase64(xdr), owner!, owner!)), [false, false, true]);
      assert.ok(await ed25519Verify(last.slice(-64), paymentHash("testnet", last.slice(4, -76)), decodeStrKey(owner!).payload));
      assert.deepEqual(errors, []);
      await close();
    });
  }

  for (const [device, width, userAgent] of [["phone", 360, "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36"], ["computer", 1280, undefined]] as const) {
    test(`with a wallet app, the page open on a ${device}: the same after both PINs, and a no in the app sends nothing`, async () => {
      const key = await feeKeyFromSeed(crypto.getRandomValues(new Uint8Array(32)));
      const { page, errors, posted, on, close } = await open(width, { there: key.address, ...(userAgent && { userAgent }) });
      const asks = page.getByRole("dialog");
      const asked: string[] = [];
      let give!: () => void;
      let says: "yes" | "no" = "yes";
      const plays: Plays = {
        accounts: [`stellar:testnet:${key.address}`],
        // A link that no browser leaves for by itself, so that this one stays here.
        metadata: { name: "Varial", redirect: { universal: "https://app.example/open" } },
        async answer(xdr) {
          asked.push(xdr);
          await new Promise<void>((done) => { give = done; });
          if (says === "no") return { error: { code: 5000, message: "User rejected the request" } };
          const body = fromBase64(xdr).slice(4, -4);
          const signature = await ed25519Sign(paymentHash("testnet", body), key.seed);
          return { result: { signedXDR: toBase64(new XdrWriter().u32(2).raw(body).u32(1).opaque(decodeStrKey(key.address).payload.slice(28)).varOpaque(signature).bytes()) } };
        },
      };
      await page.getByLabel("Your PIN", { exact: true }).fill("4821");
      await page.getByLabel("Your alarm PIN").fill("9053");
      await press(page, device === "phone" ? "Use my wallet app" : "Use the wallet app on my phone");
      await asks.getByRole("button", { name: "Copy the code" }).waitFor();
      assert.equal(await asks.getByRole("img").count(), device === "phone" ? 0 : 1, "a picture for its camera, or a link");
      assert.deepEqual(await audit(page, true), []);
      await page.screenshot({ path: `${shots}${width}-send-app-1-connect.png` });
      const invited = on.kept.length;
      const code = device === "phone" ? decodeURIComponent((await asks.getByRole("link", { name: "Open Varial" }).getAttribute("href"))!.split("uri=")[1]!) : null;
      if (device === "computer") {
        // Cancel, and again: a second code.
        await press(page, "Cancel");
        await page.getByText("You said no in your wallet. Nothing was sent.").waitFor();
        await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text: string) => { document.title = text; } } }); });
        await press(page, "Use the wallet app on my phone");
        await press(page, "Copy the code");
        await asks.getByRole("button", { name: "Code copied" }).waitFor();
        assert.ok(on.kept.length > invited);
      }
      walletApp(on, code ?? await page.title(), plays);
      await heading(page, "Pay from your wallet");
      const link = (await page.getByRole("link", { name: "Open her page" }).getAttribute("href"))!;
      const [, owner, alarmKey] = /#watch\/(G[A-Z2-7]{55})\/([\w-]{43})$/.exec(link)!;
      assert.equal(owner, key.address);
      await press(page, "She has it. Hide it here");
      await phone(page).evaluate((frame) => { frame.style.borderRadius = "0"; });
      const pay = async (pin: string) => {
        const before = asked.length;
        await page.getByLabel("To", { exact: true }).fill(FRIEND);
        await page.getByLabel("Sum").fill("12.5");
        await press(page, "Go on");
        await typePin(page, pin);
        await asks.getByRole("heading", { name: "Confirm in your wallet app" }).waitFor();
        while (asked.length === before) await page.waitForTimeout(20);
        // The pointer still lies on the last digit, which may be under a button of this window. And Firefox scrolls by half pixels.
        await page.mouse.move(0, 0);
        await page.evaluate(() => scrollTo(0, 0));
        const picture = await asks.screenshot({ animations: "disabled" });
        assert.equal(await asks.getByRole("link", { name: "Open Varial" }).count(), device === "phone" ? 1 : 0);
        return picture;
      };
      says = "no";
      await pay("9053");
      give();
      await phone(page).getByText("You said no in your wallet. Nothing was sent.").waitFor();
      await press(page, "Back");
      assert.deepEqual(posted, []);
      says = "yes";
      const seen: Array<{ windows: Buffer; words: string }> = [];
      for (const pin of ["4821", "9053"]) {
        const windows = await pay(pin);
        if (pin === "9053") { assert.deepEqual(await audit(page, true), []); await page.screenshot({ path: `${shots}${width}-send-app-2-confirm.png` }); }
        // The phone cut the line while its owner was in the app.
        on.cut();
        give();
        await phone(page).getByText("Sent", { exact: true }).waitFor();
        seen.push({ windows, words: await page.locator("main").innerText() });
        await press(page, "Done");
      }
      assert.equal(seen[0]!.words, seen[1]!.words);
      const far = apart(seen[0]!.windows, seen[1]!.windows);
      if (far > 16) for (const k of [0, 1]) writeFileSync(`${shots}send-app-differs-${k}.png`, seen[k]!.windows);
      assert.ok(far <= 16, `the window: ${far}`);
      const sight = alarmSight(readKey(alarmKey!)!);
      assert.deepEqual(posted.map((xdr) => signedBy(xdr, owner!).filter((entry) => carriesAlarm(sight, TESTNET.passphrase, entry)).length), [0, 1]);
      assert.deepEqual(posted.map((xdr) => readPayment(xdr)), Array(2).fill({ from: owner, to: FRIEND, amount: "12.5", coin: "XLM" }));
      assert.equal(asked.length, 3, "each question once, although the line broke");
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
