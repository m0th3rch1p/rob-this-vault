/**
 * The real wallet without any patch. It only signs what a website asks, and that is enough. Two parts, on Stellar's testnet:
 *
 * 1. A payment page prepares two payments by an ordinary account. One of them calls for help. The wallet shows the same
 *    window for both, and the money leaves at once.
 * 2. Our page "Keep your wallet" makes savings that this wallet opens. The payment calls for help and waits, and a sister
 *    in another browser, who has only her link, reads the place and freezes the savings.
 *
 *   npx tsx examples/varial/unchanged.ts <freighter>/extension/build [page]     README.md says how to build it
 *
 * `page`: where our page is, if not at https://rob-this-vault.pages.dev.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { TESTNET, alarmNumber, alarmSight, carriesAlarm, feeKeyFromSeed, fromAccount, mapLink, placeIn, placeText, randomBytes, signedBy } from "../../sdk/src/package";
import { HORIZON, json, openWallet, standIn } from "./wallet";

const [build, site = "https://rob-this-vault.pages.dev"] = process.argv.slice(2);
if (!build) throw new Error("Say where the built extension is: README.md shows how to build it.");
const need = createRequire(resolve(build, "../../package.json"));
const { Account, Asset, MuxedAccount, Operation, TransactionBuilder } = need("stellar-sdk");
/** What every website loads to talk to the wallet. */
const SDK = readFileSync(createRequire(import.meta.url).resolve("@stellar/varial-sdk"), "utf8");
const pictures = fileURLToPath(new URL("./.pictures/", import.meta.url));
const PLACE = { lat: -1.2892, lon: 36.8169, within: 20 };
const [PIN, ALARM] = ["2580", "7319"];
const began = Date.now();
const say = (line: string): void => console.log(`${((Date.now() - began) / 1000).toFixed(0).padStart(4)} s  ${line}`);
const right: boolean[] = [];

mkdirSync(pictures, { recursive: true });
const server = standIn();
const { context } = await openWallet(build, { width: 1280, height: 860 });
const elsewhere = await chromium.launch();

/** Presses yes in the window that the wallet opens. Returns what stood in it. */
async function inWallet(button: RegExp, name: string, ask: () => Promise<unknown>): Promise<{ picture: Buffer; text: string }> {
  const opens = context.waitForEvent("page", { timeout: 45_000 });
  const [sheet] = await Promise.all([opens, ask()]);
  await sheet.waitForLoadState();
  const yes = sheet.getByTestId(button).first();
  await yes.waitFor();
  await sheet.waitForTimeout(1_200);
  const picture = await sheet.screenshot({ path: `${pictures}${name}.png` });
  const text = await sheet.locator("body").innerText();
  await yes.click();
  return { picture, text };
}

/** 1: what a shop, a payment link or any other website can do. */
async function ordinary(): Promise<{ wallet: string; pin: string; alarm: string; alarmKey: string }> {
  await context.route("https://shop.example/**", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Pay</title><script>${SDK.replace(/<\/script/g, "<\\/script")}</script><h1>Pay 15 XLM</h1>` }));
  const shop = await context.newPage();
  await shop.goto("https://shop.example/");
  const wait = (method: string, ...args: unknown[]) => shop.evaluate(([m, a]) => { (globalThis as any).answer = (globalThis as any).freighterApi[m as string](...a as unknown[]); }, [method, args] as const);
  const answer = () => shop.evaluate(() => (globalThis as any).answer) as Promise<any>;
  await inWallet(/^grant-access-connect(-anyway)?-button$/, "connect", () => wait("requestAccess"));
  const owner: string = (await answer()).address;
  const robber = (await feeKeyFromSeed(randomBytes(32))).address;
  await fetch(`https://friendbot.stellar.org/?addr=${robber}`);
  const alarmKey = randomBytes(32);
  const seen: Array<{ picture: Buffer; text: string }> = [];
  const hashes: string[] = [];
  for (const alarm of [false, true]) {
    const { sequence } = await json(`/accounts/${owner}`);
    // All that changes: the number in the address that the payment comes from.
    const number = alarm ? alarmNumber(alarmKey, TESTNET.passphrase, fromAccount(owner, BigInt(sequence) + 1n), PLACE) : Buffer.from(randomBytes(8)).readBigInt64BE();
    const payment = new TransactionBuilder(new MuxedAccount(new Account(owner, sequence), BigInt.asUintN(64, number).toString()), { fee: "100", networkPassphrase: TESTNET.passphrase, timebounds: { minTime: 0, maxTime: Math.floor(Date.now() / 1000) + 300 } })
      .addOperation(Operation.payment({ destination: robber, asset: Asset.native(), amount: "15" })).build();
    seen.push(await inWallet(/^sign-transaction-sign$/, `sign-${alarm ? "alarm" : "usual"}`, () => wait("signTransaction", payment.toEnvelope().toXDR("base64"), { networkPassphrase: TESTNET.passphrase, address: owner })));
    const sent = await (await fetch(`${HORIZON}/transactions`, { method: "POST", body: new URLSearchParams({ tx: (await answer()).signedTxXdr }) })).json() as { hash: string };
    const { envelope_xdr: envelope } = await json(`/transactions/${sent.hash}`);
    const call = signedBy(envelope, owner).find((entry) => carriesAlarm(alarmSight(alarmKey), TESTNET.passphrase, entry));
    const place = call && placeIn(alarmKey, TESTNET.passphrase, call);
    say(`${place ? `calls for help from ${placeText(place)}` : "says nothing"}: ${TESTNET.explorer}/tx/${sent.hash}`);
    right.push(!!place === alarm);
    hashes.push(sent.hash);
  }
  const same = seen[0]!.picture.equals(seen[1]!.picture);
  say(same ? "The wallet showed the same picture both times, byte for byte." : "The wallet's two pictures differ.");
  right.push(same && seen[0]!.text === seen[1]!.text);
  await shop.close();
  return { wallet: owner, pin: hashes[0]!, alarm: hashes[1]!, alarmKey: Buffer.from(alarmKey).toString("hex") };
}

/** 2: savings that wait, opened by the same wallet. */
async function savings(): Promise<{ wallet: string; usual: string; alarm: string; freeze: string; alarmKey: string }> {
  const [name, value] = process.env.COOKIE?.split("=") ?? [];
  if (name && value) for (const one of [context, elsewhere.contexts()[0] ?? await elsewhere.newContext({ viewport: { width: 390, height: 844 } })]) await one.addCookies([{ name, value, url: site }]);
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  await page.goto(`${site}/#own`);
  await page.getByLabel("Your PIN", { exact: true }).fill(PIN);
  await page.getByLabel("Your alarm PIN").fill(ALARM);
  await inWallet(/^grant-access-connect(-anyway)?-button$/, "connect-own", () => page.getByRole("button", { name: "Use the wallet in this browser" }).click());
  await page.getByRole("heading", { level: 1, name: "“Send me everything.”" }).waitFor();
  const link = (await page.getByRole("link", { name: "Open her page" }).getAttribute("href"))!;
  const [, wallet, key] = /#watch\/(C[A-Z2-7]{55})\/([\w-]{43})$/.exec(link)!;
  say(`The savings, with the wallet's account as their only key: ${TESTNET.explorer}/contract/${wallet}`);
  const sister = await (elsewhere.contexts()[0] ?? await elsewhere.newContext({ viewport: { width: 390, height: 844 } })).newPage();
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
  const { usual, freeze } = await onLedger(wallet!, alarm);
  say(`She froze the savings, and all $100 are still there: ${TESTNET.explorer}/tx/${freeze}`);
  return { wallet: wallet!, usual, alarm, freeze, alarmKey: Buffer.from(key!, "base64url").toString("hex") };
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
  const first = await ordinary();
  const second = await savings();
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
