/**
 * The app in this folder with real wallets, on Stellar's testnet. A new wallet is made in each of them, the way a person
 * does it. Then it pays 15 XLM twice through the app, once after each PIN, and the wallet signs in its own window. Who
 * calls for help is read from the public ledger afterwards, as the helper's page does it.
 *
 *   npm start                                             in this folder, in another terminal
 *   npx tsx examples/wallets-kit/try.ts albedo xbull      in the main folder, about a minute
 *   npx tsx examples/wallets-kit/try.ts varial <freighter>/extension/build      examples/varial says how to build it
 */
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { TESTNET, alarmSight, carriesAlarm, feeKeyFromSeed, placeIn, placeText, randomBytes, readKey, signedBy } from "../../sdk/src/package";
import { json, openWallet, standIn } from "../varial/wallet";

const APP = process.env.APP ?? "http://localhost:4180";
const PASSWORD = "Usual-password-1";
const PLACE = { lat: -1.2892, lon: 36.8169, within: 20 };
const [PIN, ALARM] = ["2580", "7319"];
const pictures = fileURLToPath(new URL("./.pictures/", import.meta.url));
mkdirSync(pictures, { recursive: true });

interface Wallet {
  /** As the kit calls it. */
  name: string;
  open(): Promise<BrowserContext>;
  /** In the window that opens: lets the app see the account, or signs. */
  allow(window: Page): Promise<void>;
  /** What it shows of the payment, if that is not on its first page. */
  sign(window: Page): Promise<unknown>;
}
const plain = async (): Promise<BrowserContext> => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--disable-gpu"] });
  return browser.newContext({ viewport: { width: 900, height: 900 } });
};
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name }).first().click();

/** A website: the keys stay in the browser, and it asks for the password before it signs. */
async function inAlbedo(window: Page): Promise<void> {
  await press(window, /^Confirm using/);
  await window.getByPlaceholder("Password", { exact: true }).fill(PASSWORD);
  await press(window, /^Confirm$/);
}
const wallets: Record<string, Wallet> = {
  albedo: {
    name: "Albedo",
    async open() {
      const context = await plain();
      const page = await context.newPage();
      await page.goto("https://albedo.link/signup");
      await press(page, "Proceed");
      await page.getByPlaceholder("Password", { exact: true }).fill(PASSWORD);
      await page.getByPlaceholder("Password confirmation").fill(PASSWORD);
      await press(page, "Create account");
      await press(page, "I saved recovery phrase");
      await page.getByText("public network").waitFor();
      return context;
    },
    allow: inAlbedo, sign: inAlbedo,
  },
  xbull: {
    name: "xBull",
    async open() {
      const context = await plain();
      const page = await context.newPage();
      await page.goto("https://wallet.xbull.app");
      await press(page, "Generate Wallet");
      const words = (await page.locator("textarea").inputValue()).trim().split(/\s+/);
      await press(page, "Continue");
      await page.locator("input[type=password]").fill(PASSWORD);
      await press(page, "Continue");
      for (const word of words) {
        await page.getByPlaceholder("Write and add word by word").fill(word);
        await press(page, "Add");
      }
      await page.getByPlaceholder("Type again your password").fill(PASSWORD);
      await press(page, "Confirm");
      await page.waitForURL(/\/(wallet|lab|home)/, { timeout: 30_000 });
      return context;
    },
    async allow(window) {
      await press(window, "Accept");
      // Its only account is chosen already.
      await window.getByText("Wallets and Accounts").waitFor();
      await window.waitForTimeout(1_000);
      await press(window, "Accept");
    },
    async sign(window) {
      await press(window, "Continue");
      await window.getByRole("button", { name: "Accept" }).last().waitFor();
      await window.waitForTimeout(1_500);
      const text = await window.locator("body").innerText();
      await window.screenshot({ path: `${pictures}xBull-payment.png` });
      await window.getByRole("button", { name: "Accept" }).last().click();
      await window.locator("input[type=password]").fill(PASSWORD);
      await window.locator(".ant-drawer-body button").last().click();
      return text;
    },
  },
};

async function use(wallet: Wallet): Promise<object> {
  const began = Date.now();
  const say = (line: string): void => console.log(`${wallet.name.padEnd(7)} ${String(Math.round((Date.now() - began) / 1000)).padStart(3)} s  ${line}`);
  const context = await wallet.open();
  await context.grantPermissions(["geolocation"], { origin: APP });
  await context.setGeolocation({ latitude: PLACE.lat, longitude: PLACE.lon, accuracy: PLACE.within });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  /** What stood in the wallet's window before somebody said yes. */
  const inWallet = async (name: string, ask: () => Promise<unknown>, answer: (window: Page) => Promise<unknown>): Promise<string> => {
    const [window] = await Promise.all([context.waitForEvent("page", { timeout: 30_000 }), ask()]);
    window.setDefaultTimeout(30_000);
    await window.waitForLoadState("networkidle").catch(() => {});
    await window.waitForTimeout(1_500);
    const text = await window.locator("body").innerText();
    await window.screenshot({ path: `${pictures}${wallet.name}-${name}.png` });
    const more = await answer(window).catch(async (e) => {
      await window.screenshot({ path: `${pictures}${wallet.name}-stuck.png` });
      throw e;
    });
    return `${text}\n${typeof more === "string" ? more : ""}`;
  };
  try {
    await page.goto(APP);
    await page.getByLabel("Your PIN", { exact: true }).first().fill(PIN);
    await page.getByLabel("Your alarm PIN").fill(ALARM);
    await press(page, "Choose a wallet");
    await inWallet("connect", () => page.getByText(wallet.name, { exact: true }).first().click(), wallet.allow);
    const link = page.getByRole("link", { name: "Their page" });
    await link.waitFor();
    const [, account, key] = /#watch\/(G[A-Z2-7]{55})\/([\w-]{43})$/.exec((await link.getAttribute("href"))!)!;
    const alarmKey = readKey(key!)!;
    const friend = (await feeKeyFromSeed(randomBytes(32))).address;
    await fetch(`https://friendbot.stellar.org/?addr=${friend}`);
    say(`a new account: ${TESTNET.explorer}/account/${account}`);
    const windows: string[] = [];
    const hashes: string[] = [];
    for (const pin of [PIN, ALARM]) {
      await page.getByLabel("To", { exact: true }).fill(friend);
      await page.getByLabel("XLM", { exact: true }).fill("15");
      await page.getByRole("button", { name: "Pay", exact: true }).click();
      await page.locator("dialog[open] input").fill(pin);
      windows.push(await inWallet(pin === PIN ? "usual" : "alarm", () => page.locator("dialog[open] button").click(), wallet.sign));
      const said = page.getByText(/^Sent: [0-9a-f]{64}$/);
      await said.waitFor();
      const hash = (await said.innerText()).slice(6);
      const { envelope_xdr: envelope } = await json(`/transactions/${hash}`);
      const call = signedBy(envelope, account!).find((entry) => carriesAlarm(alarmSight(alarmKey), TESTNET.passphrase, entry));
      const place = call && placeIn(alarmKey, TESTNET.passphrase, call);
      if (!!place !== (pin === ALARM)) throw new Error(`${hash} ${place ? "calls for help after the usual PIN" : "does not call for help after the alarm PIN"}`);
      say(`15 XLM after the ${pin === PIN ? "usual" : "alarm"} PIN ${place ? `calls for help from ${placeText(place)}` : "says nothing"}: ${TESTNET.explorer}/tx/${hash}`);
      hashes.push(hash);
    }
    // The number stands in the sender's address and so in the raw transaction, and is another one each time, after either PIN.
    const shown = windows.map((text) => text.replace(/\bM[A-Z2-7]{68}\b|\bM[A-Z2-7]{2,}(…|\.{2,})\w+/g, "SENDER").replace(/^[\w+/=]{80,}$/gm, "XDR").replace(/\b\d{6,}\b|\d+ (sec|min)\w*|\d\d:\d\d(:\d\d)?/g, "N"));
    say(shown[0] === shown[1] ? "Its window said the same both times, but for that number." : `Its window differed:\n${shown.join("\n-----\n")}`);
    return { name: wallet.name, wallet: account, pin: hashes[0], alarm: hashes[1], alarmKey: Buffer.from(alarmKey).toString("hex") };
  } catch (e) {
    await page.screenshot({ path: `${pictures}${wallet.name}-app.png` });
    throw e;
  } finally {
    await context.close();
    await context.browser()?.close();
  }
}

const [first, build] = process.argv.slice(2);
if (first === "varial") {
  const server = standIn();
  wallets.varial = {
    name: "Varial",
    open: async () => (await openWallet(build!, { width: 1280, height: 860 })).context,
    allow: (window) => window.getByTestId(/^grant-access-connect(-anyway)?-button$/).first().click(),
    async sign(window) {
      await window.getByText("Transaction details").click();
      await window.getByText("15.0000000 XLM").first().waitFor();
      const text = await window.locator("body").innerText();
      await window.screenshot({ path: `${pictures}Varial-payment.png` });
      await window.getByTestId("sign-transaction-sign").first().click();
      return text;
    },
  };
  server.unref();
}
const chosen = first === "varial" ? ["varial"] : process.argv.slice(2);
const results = await Promise.allSettled(chosen.map((name) => use(wallets[name]!)));
console.log(JSON.stringify(results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])), null, 2));
for (const r of results) if (r.status === "rejected") console.error(r.reason);
process.exit(results.every((r) => r.status === "fulfilled") ? 0 : 1);
