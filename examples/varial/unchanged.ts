/**
 * The real wallet without any patch. It only signs what a website asks, and that is enough. Two parts, on Stellar's testnet:
 *
 * 1. Our page "Pay from the wallet you have" makes two payments by the wallet's own account. One of them calls for help. The
 *    wallet shows the same window for both, and the money leaves at once.
 * 2. Our page "Keep your wallet" makes savings that this wallet opens. The payment calls for help and waits, and a sister
 *    in another browser, who has only her link, reads the place and freezes the savings.
 *
 *   npx tsx examples/varial/unchanged.ts <freighter>/extension/build [page]     README.md says how to build it
 *
 * `page`: where our page is, if not at https://rob-this-vault.blackcat.co.ke.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type Page } from "playwright-core";
import { TESTNET, alarmSight, carriesAlarm, feeKeyFromSeed, mapLink, placeIn, placeText, randomBytes, readKey, signedBy } from "../../sdk/src/package";
import { json, openSettings, openWallet, standIn } from "./wallet";

const [build, site = "https://rob-this-vault.blackcat.co.ke"] = process.argv.slice(2);
if (!build) throw new Error("Say where the built extension is: README.md shows how to build it.");
const need = createRequire(resolve(build, "../../package.json"));
const pictures = fileURLToPath(new URL("./.pictures/", import.meta.url));
const PLACE = { lat: -1.2892, lon: 36.8169, within: 20 };
const [PIN, ALARM] = ["2580", "7319"];
const began = Date.now();
const say = (line: string): void => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${line}`);
const right: boolean[] = [];

mkdirSync(pictures, { recursive: true });
const server = standIn();
const { context, page: wallet, home } = await openWallet(build, { width: 1280, height: 860 });
await context.grantPermissions(["geolocation"], { origin: new URL(site).origin });
await context.setGeolocation({ latitude: PLACE.lat, longitude: PLACE.lon, accuracy: PLACE.within });
const elsewhere = await chromium.launch();
await elsewhere.newContext({ viewport: { width: 390, height: 844 } });

const CONNECT = /^grant-access-connect(-anyway)?-button$/;
async function choosePins(page: Page): Promise<void> {
  await page.getByLabel("Your PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Your alarm PIN").fill(ALARM);
}

/** Presses yes in the window that the wallet opens. Returns what stood in it. */
async function inWallet(button: RegExp, name: string, ask: () => Promise<unknown>, look?: (sheet: Page) => Promise<void>): Promise<{ picture: Buffer; text: string }> {
  const opens = context.waitForEvent("page", { timeout: 45_000 });
  const [sheet] = await Promise.all([opens, ask()]);
  await sheet.waitForLoadState();
  const yes = sheet.getByTestId(button).first();
  await yes.waitFor();
  await sheet.waitForTimeout(1_200);
  const picture = await sheet.screenshot({ path: `${pictures}${name}.png` });
  const text = await sheet.locator("body").innerText();
  await look?.(sheet);
  await yes.click();
  return { picture, text };
}

/** 1: a payment from the wallet's own account. The money leaves at once, and the alarm calls for help. */
async function ordinary(): Promise<{ wallet: string; pin: string; alarm: string; alarmKey: string }> {
  const page = await context.newPage();
  page.setDefaultTimeout(60_000);
  await page.goto(`${site}/#send`);
  await page.getByRole("button", { name: "Say where I am" }).click();
  await page.getByText("It will name the place of this device.").waitFor();
  await choosePins(page);
  await inWallet(CONNECT, "connect", () => page.getByRole("button", { name: "Use the wallet in this browser" }).click());
  const link = (await page.getByRole("link", { name: "Open her page" }).getAttribute("href"))!;
  const [, wallet, key] = /#watch\/(G[A-Z2-7]{55})\/([\w-]{43})$/.exec(link)!;
  await page.getByRole("button", { name: "She has it. Hide it here" }).click();
  const robber = (await feeKeyFromSeed(randomBytes(32))).address;
  await fetch(`https://friendbot.stellar.org/?addr=${robber}`);
  const phone = page.getByRole("region", { name: "Your payment" });
  const seen: Array<{ picture: Buffer; text: string }> = [];
  const said: string[] = [];
  const hashes: string[] = [];
  for (const pin of [PIN, ALARM]) {
    await page.getByLabel("To", { exact: true }).fill(robber);
    await page.getByLabel("Sum").fill("15");
    await page.getByRole("button", { name: "Go on" }).click();
    await phone.getByText("Enter your PIN").waitFor();
    for (const digit of pin.slice(0, 3)) await phone.getByRole("button", { name: digit, exact: true }).click();
    seen.push(await inWallet(/^sign-transaction-sign$/, `sign-${pin === PIN ? "usual" : "alarm"}`, () => phone.getByRole("button", { name: pin[3]!, exact: true }).click(), async (sheet) => {
      // The page tells people to look there before they confirm.
      await sheet.getByText("Transaction details").click();
      await sheet.getByText("15.0000000 XLM").first().waitFor();
      await sheet.waitForTimeout(800);
      await sheet.screenshot({ path: `${pictures}details.png` });
      right.push((await sheet.locator("body").innerText()).includes(robber.slice(-4)));
    }));
    await phone.getByText("Sent", { exact: true }).waitFor();
    said.push(await phone.innerText());
    const hash = (await phone.getByRole("link").getAttribute("href"))!.split("/").pop()!;
    const { envelope_xdr: envelope } = await json(`/transactions/${hash}`);
    const alarmKey = readKey(key!)!;
    const call = signedBy(envelope, wallet!).find((entry) => carriesAlarm(alarmSight(alarmKey), TESTNET.passphrase, entry));
    const place = call && placeIn(alarmKey, TESTNET.passphrase, call);
    say(`15 XLM after the ${pin === PIN ? "usual" : "alarm"} PIN ${place ? `calls for help from ${placeText(place)}` : "says nothing"}: ${TESTNET.explorer}/tx/${hash}`);
    right.push(!!place === (pin === ALARM));
    hashes.push(hash);
    await phone.getByRole("button", { name: "Done" }).click();
  }
  const same = seen[0]!.picture.equals(seen[1]!.picture) && seen[0]!.text === seen[1]!.text && said[0] === said[1];
  say(same ? "The wallet showed the same picture both times, byte for byte, and the page said the same." : "What was shown differs.");
  right.push(same);
  await page.close();
  return { wallet: wallet!, pin: hashes[0]!, alarm: hashes[1]!, alarmKey: Buffer.from(readKey(key!)!).toString("hex") };
}

/** The same wallet, set to the main network. Its account there is empty, so this goes as far as the page's answer to that. */
async function onMainNetwork(): Promise<void> {
  await wallet.goto(`${home}#/`);
  await openSettings(wallet);
  await wallet.getByTestId("settings-network-link").click();
  await wallet.getByTestId("network-settings-select").selectOption("Main Net");
  const page = await context.newPage();
  await page.goto(`${site}/#send`);
  const again = page.getByRole("button", { name: "Forget these PINs and start over" });
  await again.or(page.getByLabel("Your alarm PIN")).first().waitFor();
  if (await again.isVisible()) await again.click();
  await choosePins(page);
  // The wallet asks again for each network.
  await inWallet(CONNECT, "connect-main", () => page.getByRole("button", { name: "Use the wallet in this browser" }).click());
  const answer = page.getByRole("alert").getByText("Your account is empty on the main network.");
  await answer.waitFor();
  say("Set to the main network, the page asks there: the account is empty, it says");
  right.push(true);
  await page.close();
}

/** 2: savings that wait, opened by the same wallet. */
async function savings(): Promise<{ wallet: string; usual: string; alarm: string; freeze: string; alarmKey: string }> {
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  await page.goto(`${site}/#own`);
  await page.getByRole("button", { name: "Use my real place" }).or(page.getByRole("button", { name: "Name the park instead" })).first().waitFor();
  if (await page.getByRole("button", { name: "Use my real place" }).isVisible()) await page.getByRole("button", { name: "Use my real place" }).click();
  await choosePins(page);
  // The wallet knows this page already, so it does not ask again.
  await page.getByRole("button", { name: "Use the wallet in this browser" }).click();
  await page.getByRole("heading", { level: 1, name: "“Send me everything.”" }).waitFor();
  const link = (await page.getByRole("link", { name: "Open her page" }).getAttribute("href"))!;
  const [, address, key] = /#watch\/(C[A-Z2-7]{55})\/([\w-]{43})$/.exec(link)!;
  say(`The savings, with the wallet's account as their only key: ${TESTNET.explorer}/contract/${address}`);
  const sister = await elsewhere.contexts()[0]!.newPage();
  sister.setDefaultTimeout(90_000);
  await sister.goto(link);
  await sister.getByRole("heading", { level: 1, name: "No call for help." }).waitFor();

  const phone = page.locator(".payphone");
  const seen: string[] = [];
  for (const pin of [PIN, ALARM]) {
    await phone.getByRole("button", { name: "Send $85" }).click();
    for (const digit of pin.slice(0, 3)) await phone.getByRole("button", { name: digit, exact: true }).click();
    const { text } = await inWallet(/^sign-auth-entry-approve-button$/, `ask-${pin === PIN ? "usual" : "alarm"}`, () => phone.getByRole("button", { name: pin[3]!, exact: true }).click());
    await phone.getByRole("button", { name: "Done" }).waitFor();
    await phone.screenshot({ path: `${pictures}phone-${pin === PIN ? "usual" : "alarm"}.png`, animations: "disabled" });
    // The wallet shows a code of the payment, which is another one each time, with either PIN.
    seen.push(`${text.replace(/[0-9a-f]{12,}|[\w+/=]{20,}|\S*(…|\.\.\.)\S*/g, "CODE")}\n${await phone.innerText()}`);
    say(`$85 after the ${pin === PIN ? "usual" : "alarm"} PIN: ${(await phone.innerText()).split("\n").filter(Boolean).slice(1, 4).join(", ")}`);
    await phone.getByRole("button", { name: "Done" }).click();
    if (pin === PIN) await sister.getByRole("heading", { level: 1, name: "A payment is waiting." }).waitFor();
  }
  right.push(seen[0] === seen[1]);
  say(seen[0] === seen[1] ? "The wallet asked the same and the phone said the same, both times." : "What was shown differs.");
  writeFileSync(`${pictures}shown.txt`, seen.join("\n=====\n"));
  await sister.getByRole("heading", { level: 1, name: "A payment calls for help." }).waitFor();
  const place = await sister.locator(`a[href="${mapLink(PLACE)}"]`).first().innerText();
  const alarm = (await sister.getByRole("link", { name: "the payment that called" }).getAttribute("href"))!.split("/").pop()!;
  say(`The sister hears it, from ${place.split(" ").slice(0, 2).join(" ")}: ${TESTNET.explorer}/tx/${alarm}`);
  await sister.screenshot({ path: `${pictures}sister.png` });
  await sister.getByRole("button", { name: "Freeze the wallet" }).click();
  await sister.getByRole("heading", { level: 1, name: "The wallet is frozen." }).waitFor();
  await page.getByRole("heading", { level: 1, name: "The savings are still there." }).waitFor();
  await page.screenshot({ path: `${pictures}saved.png` });
  right.push(true);
  const { usual, freeze } = await onLedger(address!, alarm);
  say(`She froze the savings, and all $100 are still there: ${TESTNET.explorer}/tx/${freeze}`);
  return { wallet: address!, usual, alarm, freeze, alarmKey: Buffer.from(key!, "base64url").toString("hex") };
}

/** The other two transactions of the savings, from the events of the latch. */
async function onLedger(wallet: string, alarm: string): Promise<{ usual: string; freeze: string }> {
  const rpc = async (method: string, params: object): Promise<any> => (await (await fetch(TESTNET.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json() as { result: any }).result;
  const { sequence } = await rpc("getLatestLedger", {});
  const { events } = await rpc("getEvents", { startLedger: sequence - 100, filters: [{ type: "contract", contractIds: [TESTNET.contracts.latch] }], pagination: { limit: 1000 } });
  const { scValToNative, xdr } = need("stellar-sdk");
  const mine = events.map((e: any) => ({ hash: e.txHash as string, topics: e.topic.map((t: string) => scValToNative(xdr.ScVal.fromXDR(t, "base64"))) })).filter((e: any) => e.topics[1] === wallet);
  const of = (name: string) => mine.filter((e: any) => e.topics[0] === name).map((e: any) => e.hash as string);
  return { usual: of("announced").find((hash: string) => hash !== alarm)!, freeze: of("frozen").at(-1)! };
}

try {
  say("The wallet is as its makers wrote it.");
  // For a page that is not open to everybody yet.
  const [name, value] = process.env.COOKIE?.split("=") ?? [];
  if (name && value) for (const one of [context, elsewhere.contexts()[0]!]) await one.addCookies([{ name, value, url: site }]);
  // PART=ordinary, savings or main runs one of the three.
  const only = (part: string) => !process.env.PART || process.env.PART === part;
  const first = only("ordinary") ? await ordinary() : null;
  const second = only("savings") ? await savings() : null;
  if (only("main")) await onMainNetwork();
  const good = right.every(Boolean);
  console.log(good ? "Every step went as expected." : `NOT as expected: ${right.join(", ")}`);
  if (process.argv.includes("--record") || process.env.RECORD) console.log(JSON.stringify({ ordinary: first, savings: second }));
  process.exitCode = good ? 0 : 1;
} catch (error) {
  for (const [i, one] of [...context.pages(), ...elsewhere.contexts().flatMap((c) => c.pages())].entries()) await one.screenshot({ path: `${pictures}stuck-${i}.png`, timeout: 5_000 }).catch(() => {});
  throw error;
} finally {
  await Promise.all([context.close(), elsewhere.close()]);
  server.close();
}
