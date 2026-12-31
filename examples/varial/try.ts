/**
 * The real wallet pays twice on Stellar's testnet: after its usual password, and after the alarm password. A robber
 * watches: every pair of screens has to be the same picture. Then the helper looks for the call for help.
 *
 *   npx tsx examples/varial/try.ts <freighter>/extension/build     README.md says how to build it
 *   npx tsx examples/varial/try.ts                                 only the server, for the wallet in a browser of your own
 *
 * It needs a Chromium: npx playwright-core install chromium
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "playwright-core";
import { TESTNET, alarmSight, carriesAlarm, feeKeyFromSeed, randomBytes, signedBy } from "../../sdk/src/package";
import { apart } from "../../web/test/pixels";
import { PASSWORD, json, openSettings, openWallet, standIn } from "./wallet";

/** Chromium draws a rounded corner a little differently now and then: we saw 10 of 255. */
const SAME = 16;
const HELPER_PAGE = "https://rob-this-vault.pages.dev/#watch/";
const ALARM = "Alarm-password-2";
const pictures = fileURLToPath(new URL("./.pictures/", import.meta.url));
const say = (line: string): void => console.log(line);

const server = standIn();

if (!process.argv[2]) {
  say("Standing in for the wallet's server on http://localhost:3002. Ctrl+C stops it.");
  await new Promise(() => {});
}
const { context, page } = await openWallet(process.argv[2]!, { width: 360, height: 600 });
mkdirSync(pictures, { recursive: true });
// The fee that the network suggests changes from one ledger to the next, whatever the password. Here it stands still.
const fees = await json("/fee_stats");
await context.route("**/fee_stats", (route) => route.fulfill({ json: fees, headers: { "access-control-allow-origin": "*" } }));
try {
  const account = (await page.evaluate(() => (globalThis as any).chrome.storage.session.get("session-store"))
    .then((store: any) => JSON.parse(store["session-store"]).session.publicKey)) as string;
  say(`A new wallet on testnet: ${account}`);

  const alarmKey = await setAlarmPassword(page);
  say("Its owner set an alarm password and gave the alarm key to a helper.");

  // A sheet that slides in stays drawn as it was on the way, so that no two pictures of it are the same, with either password. Here it jumps.
  await page.addStyleTag({ content: "* { transition: none !important; animation: none !important; will-change: auto !important; }" });
  const robber = (await feeKeyFromSeed(randomBytes(32))).address;
  await fetch(`https://friendbot.stellar.org/?addr=${robber}`);
  const seen: Record<string, Buffer[]> = {};
  for (const password of [PASSWORD, ALARM]) {
    const look = async (name: string): Promise<void> => {
      const picture = await still(page);
      seen[name] ??= [];
      seen[name].push(picture);
      writeFileSync(`${pictures}${name}-${password === PASSWORD ? "usual" : "alarm"}.png`, picture);
    };
    await unlock(page, password, look);
    await pay(page, robber, look);
    say(`Paid 85 XLM after the ${password === PASSWORD ? "usual" : "alarm"} password.`);
  }

  const { _embedded: { records } } = await json(`/accounts/${account}/transactions?order=desc&limit=2`);
  const calls = records.reverse().map((tx: any) => signedBy(Buffer.from(tx.envelope_xdr, "base64"), account).some((entry) => carriesAlarm(alarmSight(Buffer.from(alarmKey, "hex")), TESTNET.passphrase, entry)));
  for (const [i, tx] of records.entries()) say(`${calls[i] ? "CALLS FOR HELP" : "nothing       "}  ${TESTNET.explorer}/tx/${tx.hash}`);
  const different = Object.entries(seen).filter(([, [one, other]]) => apart(one!, other!) > SAME).map(([name]) => name);
  say(different.length ? `These screens differ: ${different.join(", ")}` : `The robber saw the same ${Object.keys(seen).length} pictures both times: ${Object.keys(seen).join(", ")}.`);
  say(`Its helper's page: ${HELPER_PAGE}${account}/${alarmKey}`);
  const good = !calls[0] && calls[1] && !different.length;
  say(good ? "Every step went as expected." : "NOT as expected.");
  if (process.argv.includes("--record")) say(JSON.stringify({ wallet: account, pin: records[0].hash, alarm: records[1].hash, alarmKey }));
  process.exitCode = good ? 0 : 1;
} finally {
  await context.close();
  server.close();
}

/** The screen once nothing on it moves any more: the wallet's sheets slide in. */
async function still(page: Page): Promise<Buffer> {
  let picture = await page.screenshot({ caret: "hide" });
  for (let same = 0, tries = 0; same < 3 && tries < 40; tries++) {
    await page.waitForTimeout(250);
    const next = await page.screenshot({ caret: "hide" });
    same = next.equals(picture) ? same + 1 : 0;
    picture = next;
  }
  return picture;
}

async function setAlarmPassword(page: Page): Promise<string> {
  await openSettings(page);
  await page.getByRole("link", { name: "Security" }).click();
  await page.getByRole("link", { name: "Alarm password" }).click();
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#alarmPassword").fill(ALARM);
  await page.screenshot({ path: `${pictures}settings.png` });
  await page.getByRole("button", { name: "Set alarm password" }).click();
  await page.getByText(HELPER_PAGE).waitFor();
  await page.screenshot({ path: `${pictures}link.png` });
  const key = await page.getByTestId("alarm-key").innerText();
  await page.getByRole("button", { name: "Done" }).click();
  return key.trim();
}

type Look = (name: string) => Promise<void>;

async function unlock(page: Page, password: string, look: Look): Promise<void> {
  await openSettings(page);
  await page.getByTestId("settings-log-out").click();
  await page.getByText("Welcome back").waitFor();
  await page.locator("#password-input").fill(password);
  await look("unlock");
  await page.getByTestId("enter-password-submit").click();
  await page.getByTestId("account-assets").waitFor();
}

async function pay(page: Page, robber: string, look: Look): Promise<void> {
  await page.getByTestId("nav-link-send").click({ force: true });
  await page.getByTestId("SendRow-native").click();
  await page.getByTestId("send-to-input").fill(robber);
  await page.getByText("Continue").click({ force: true });
  await page.getByTestId("send-amount-amount-input").fill("85");
  await page.getByText("Review Send").click({ force: true });
  await page.getByText("You are sending").waitFor();
  await look("review");
  await page.getByTestId("SubmitAction").click();
  await page.getByText("Sent!").waitFor();
  await look("sent");
  await page.getByText("Done").click();
}
