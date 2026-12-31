// "Keep your wallet" on a real page and testnet, with the practice wallet: the owner, the sister with her link in a browser
// profile of her own, and somebody who has only the address. examples/varial/unchanged.ts does the same with a real wallet.
//   npm run test:own -w web                      the published page
//   npm run test:own -w web -- http://localhost:8788
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { people } from "./live-people";

const { person, problems, say, shot, close, failed } = await people("own");
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name }).waitFor();
const press = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true }).click();
const [PIN, ALARM] = ["2580", "7319"];

try {
  const owner = await person("owner", "#own");
  await owner.getByLabel("Your PIN", { exact: true }).fill(PIN);
  await owner.getByLabel("Your alarm PIN").fill(ALARM);
  await press(owner, "Use a practice wallet");
  await press(owner, "Confirm");
  const began = Date.now();
  owner.setDefaultTimeout(60_000);
  await heading(owner, "“Send me everything.”");
  say(`the savings are there, and the account in the wallet is their only key (${((Date.now() - began) / 1000).toFixed(0)} s)`);
  const phone = owner.locator(".payphone");
  const pay = async (amount: string, pin: string) => {
    await phone.getByRole("button", { name: `Send ${amount}` }).click();
    for (const digit of pin) await owner.locator(".keys").getByRole("button", { name: digit, exact: true }).click();
    await owner.getByRole("heading", { name: "Confirm the signature" }).waitFor();
    const wallet = (await owner.getByRole("dialog").innerText()).replace(/[0-9a-f]{16}…/, "CODE");
    await press(owner, "Confirm");
    const from = Date.now();
    await phone.getByRole("button", { name: "Done" }).waitFor();
    const said = await phone.innerText();
    say(`${amount} with the ${pin === PIN ? "PIN" : "alarm PIN"}: ${said.split("\n").filter(Boolean).slice(1, 4).join(", ")} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
    await press(owner, "Done");
    return `${wallet}\n${said}`;
  };
  const { hash } = new URL((await owner.getByRole("link", { name: "Open her page" }).getAttribute("href"))!);
  const address = /C[A-Z2-7]{55}/.exec(hash)![0];
  say(`the savings: ${address}`);
  const [sister, anybody] = await Promise.all([person("sister", hash), person("anybody", `#watch/${address}`)]);
  await Promise.all([heading(sister, "No call for help."), heading(anybody, "Nothing is waiting.")]);
  const usual = await pay("$85", PIN);
  await Promise.all([heading(sister, "A payment is waiting."), heading(anybody, "A payment is waiting.")]);
  say("everybody who looks sees that a payment waits");
  const paid = Date.now();
  assert.equal(await pay("$85", ALARM), usual, "the wallet asks the same and the phone says the same");
  await heading(sister, "A payment calls for help.");
  say(`the sister hears it, ${((Date.now() - paid) / 1000).toFixed(0)} s after the alarm PIN: ${(await sister.locator(".found p").first().innerText()).replace(/\s+/g, " ")}`);
  say(`the payment: ${await sister.getByRole("link", { name: "the payment that called" }).getAttribute("href")}`);
  await heading(anybody, "A payment is waiting.");
  assert.doesNotMatch(await anybody.locator("main").innerText(), /calls for help|forc/i);
  say("anybody else still sees only that something waits");
  await Promise.all([shot(owner, "owner"), shot(sister, "sister"), shot(anybody, "anybody")]);
  await press(sister, "Freeze the wallet");
  await Promise.all([sister, anybody, owner].map((page) => page.getByText("The wallet is frozen.").first().waitFor()));
  await heading(owner, "The savings are still there.");
  say("the sister froze it with the key in her link, and everybody can see that");
  await phone.getByRole("button", { name: "Send $10" }).click();
  for (const digit of PIN) await owner.locator(".keys").getByRole("button", { name: digit, exact: true }).click();
  await phone.getByText("Not sent. The savings are frozen. Nothing leaves now.").waitFor();
  await shot(owner, "frozen");
  assert.deepEqual(problems, []);
  say("done");
} catch (error) {
  await failed();
  throw error;
} finally {
  await close();
}
